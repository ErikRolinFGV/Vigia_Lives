"""Plano, saude e cota: o lado operacional da plataforma."""
import os
import shlex
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request

from collector import config, db, processo, registro, yt

from .. import fama, trechos
from . import lives
from ..deps import LIMITE_SLOTS, conexao, escopo
from ..escopo import NOME_PLANO, Escopo

router = APIRouter(tags=["operacao"])
log = registro.Registro("api")


def _nao_subiu(msg):
    """O servico nao subiu pelo botao: vai para o Registro e volta como erro para a tela."""
    log.erro(msg)
    return HTTPException(500, msg)


@router.get("/plano")
def plano(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O plano da conta e o que ela ja usou dele: canais proprios e perguntas a Fama."""
    acompanhados = [r[0] for r in con.execute("SELECT canal_id FROM canal WHERE acompanhado = 1 AND removido_em IS NULL")]
    acesso = con.execute("SELECT expira_em FROM acesso WHERE usuario = ?", (e.usuario,)).fetchone()
    base = {"papel": e.papel, "expira_em": acesso["expira_em"] if acesso else None, "fama": fama.uso(con, e)}
    if e.admin:
        # admin: a capacidade e a da Lively inteira, nao a de um plano
        return {**base, "nome": "Administrador", "limite_slots": LIMITE_SLOTS, "em_uso": len(acompanhados)}
    nome = "Visitante" if e.papel == "visitante" else NOME_PLANO.get(e.plano or "gratuito", "Gratuito")
    return {**base, "nome": nome, "limite_slots": e.limite_proprio or LIMITE_SLOTS,
            "em_uso": sum(1 for c in acompanhados if c in e.proprios)}


# Sem batimento ha mais que isso, o servico e considerado parado.
BATIMENTO_MAX = timedelta(minutes=5)


# Pid do servico subido pela interface. Fica so em memoria: se a API reiniciar,
# o processo segue vivo (solto, sem janela) e o batimento continua valendo.
_servico: int | None = None
LOG_SERVICO = config.RAIZ / "data" / "lively.log"


def _batimento(con):
    return con.execute(
        "SELECT iniciado_em, ultimo_ciclo, parar_pedido_em, encerrado_em, pid FROM servico_batimento WHERE id = 1"
    ).fetchone()


def _processo_vivo(pid) -> bool:
    return processo.vivo(pid)


def _de_pe(b) -> bool:
    if not b or b["encerrado_em"]:
        return False
    t = yt.parse_ts(b["ultimo_ciclo"])
    if not (t and datetime.now(timezone.utc) - t <= BATIMENTO_MAX):
        return False
    # morto sem se despedir (janela fechada, processo derrubado): nao espera
    # os 5 min do batimento para dizer que parou
    return _processo_vivo(b["pid"])


def _subindo() -> bool:
    return _servico is not None and _processo_vivo(_servico)


@router.get("/operacao/saude")
def saude(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return _saude(con, e)


def _saude(con, e: Escopo | None = None):
    ultima = con.execute("SELECT MAX(chamado_em) FROM coleta_log").fetchone()[0]
    b = _batimento(con)
    de_pe = _de_pe(b)
    # um coletor por video: a lista mostra o que esta rodando e quanto gasta,
    # para nao parecer que a mesma live esta sendo coletada duas vezes
    hora = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(timespec="seconds")
    coletas = [dict(r) for r in con.execute(
        """SELECT l.video_id id, l.canal_id, l.titulo, l.coleta_inicio desde, c.nome canal,
                  (SELECT COALESCE(SUM(custo_unidades), 0) FROM coleta_log g WHERE g.video_id = l.video_id) unidades,
                  (SELECT COALESCE(SUM(custo_unidades), 0) FROM coleta_log g
                   WHERE g.video_id = l.video_id AND g.chamado_em >= ?) ultima_hora
           FROM live l JOIN canal c ON c.canal_id = l.canal_id
           WHERE l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NULL ORDER BY l.coleta_inicio""", (hora,))]
    # visitante: so as coletas do espaco dele (o servico e o mesmo para todos)
    if e is not None:
        coletas = [c for c in coletas if e.live(c["id"], c["canal_id"])]
    # video que carregou mais de uma transmissao (23/12: o link do esqui virou
    # Roda de Bobo e depois Quadra Aberta): a coleta e a do trecho no ar, com o
    # id, o titulo e o inicio dele, como na agenda. Sem isso a Inicio mostrava
    # a mesma coleta duas vezes, uma com o titulo de quando ela abriu.
    for c in coletas:
        l = con.execute("SELECT * FROM main.live WHERE video_id = ?", (c["id"],)).fetchone()
        ts = trechos.trechos(con, l) if l else []
        if ts:
            d = trechos.linha_trecho(l, ts[-1], len(ts))
            c.update(id=d["video_id"], titulo=d["titulo"], desde=d["coleta_inicio"])
    ativas = len(coletas)
    return {
        "api": "ok",
        "servico": {
            "de_pe": de_pe,
            "desde": b["iniciado_em"] if b and de_pe else None,
            "ultimo_ciclo": b["ultimo_ciclo"] if b else None,
            # pedido de desligar feito, ainda sem o servico sair
            "parando": bool(de_pe and b["parar_pedido_em"]),
            # processo subido pela interface, ainda sem o primeiro batimento
            "ligando": not de_pe and _subindo(),
        },
        "coletas_ativas": ativas,
        "coletas": coletas,
        "ultima_chamada_youtube": ultima,
    }


@router.post("/operacao/servico/ligar")
def ligar_servico(con: sqlite3.Connection = Depends(conexao)):
    global _servico
    if _de_pe(_batimento(con)) or _subindo():
        raise HTTPException(409, "A Lively já está ligada.")
    if not config.API_KEY:
        raise HTTPException(400, "YT_API_KEY não configurada no .env: sem ela a Lively não liga.")
    con.execute("UPDATE servico_batimento SET parar_pedido_em = NULL WHERE id = 1")
    con.commit()
    # no servidor ele e um servico do sistema (deploy/README.md): o
    # botao liga o servico. Um processo solto ficaria no grupo do servico
    # da API e morreria junto quando ela reiniciasse.
    cmd = os.environ.get("LIVELY_LIGAR_CMD")
    if cmd:
        r = subprocess.run(shlex.split(cmd), capture_output=True, text=True, timeout=30)
        if r.returncode != 0:
            raise _nao_subiu(f"A Lively não ligou: {(r.stderr or r.stdout).strip()[-300:]}")
        for _ in range(20):
            time.sleep(0.5)
            if _de_pe(_batimento(con)):
                break
        return _saude(con)
    LOG_SERVICO.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG_SERVICO, "a", encoding="utf-8") as saida:
        saida.write(f"\n--- ligado pela interface em {db.agora()} ---\n")
        saida.flush()
    # pelo intermediario: o servico sobe sem pai vivo, fora da arvore da API,
    # e reiniciar ou fechar a API nao derruba o servico nem as coletas
    r = subprocess.run([sys.executable, "-m", "collector.lancar", str(LOG_SERVICO)], cwd=str(config.RAIZ),
                       capture_output=True, text=True, timeout=30,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0 or not r.stdout.strip().isdigit():
        raise _nao_subiu(f"A Lively não ligou: {(r.stderr or r.stdout).strip()[-300:]}")
    _servico = int(r.stdout.strip())
    # o primeiro batimento sai logo no inicio do primeiro ciclo
    for _ in range(20):
        time.sleep(0.5)
        if _de_pe(_batimento(con)):
            return _saude(con)
        if not _processo_vivo(_servico):
            raise _nao_subiu("A Lively parou logo depois de ligar. Veja data/lively.log.")
    return _saude(con)


@router.post("/operacao/servico/desligar")
def desligar_servico(con: sqlite3.Connection = Depends(conexao)):
    if not _de_pe(_batimento(con)):
        raise HTTPException(409, "A Lively não está ligada.")
    con.execute("UPDATE servico_batimento SET parar_pedido_em = ? WHERE id = 1", (db.agora(),))
    con.commit()
    # o servico confere o pedido a cada 5 s; no meio de um ciclo, demora mais
    for _ in range(16):
        time.sleep(0.5)
        if not _de_pe(_batimento(con)):
            break
    return _saude(con)


# ---------------------------------------------------------------- registro

def _so_admin(req: Request):
    if req.state.conta["papel"] != "admin":
        raise HTTPException(403, "Só o administrador vê o registro do sistema.")


@router.get("/operacao/eventos")
def eventos(req: Request, nivel: str | None = None, origem: str | None = None, limite: int = 200,
            con: sqlite3.Connection = Depends(conexao)):
    """Avisos e erros do servico, dos coletores e da API, do mais recente para o mais antigo."""
    _so_admin(req)
    filtros, args = [], []
    if nivel == "erro":  # "erro" inclui o critico (processo que caiu)
        filtros.append("nivel IN ('erro', 'critico')")
    elif nivel:
        filtros.append("nivel = ?"); args.append(nivel)
    if origem:
        filtros.append("origem = ?"); args.append(origem)
    onde = ("WHERE " + " AND ".join(filtros)) if filtros else ""
    linhas = con.execute(
        f"""SELECT e.*, l.titulo FROM evento e LEFT JOIN live l ON l.video_id = e.video_id
            {onde} ORDER BY e.ultimo_em DESC LIMIT ?""", (*args, max(1, min(limite, 1000)))).fetchall()
    return {"eventos": _juntar(dict(r) for r in linhas), "guardados_dias": registro.GUARDAR.days}


def _juntar(eventos):
    """
    Os eventos gravados antes de 25/12/2026 traziam o JSON do YouTube na
    mensagem e viravam uma linha a cada 15 min de cota esgotada: a leitura
    passa o JSON para o detalhe e junta o mesmo evento repetido (dentro de
    registro.JUNTAR um do outro) numa linha so, como o registro faz agora.
    """
    out, ultimo = [], {}
    for e in eventos:  # do mais recente para o mais antigo
        m = e["mensagem"]
        if ": {" in m:
            m, resto = m.split(": {", 1)
            e["mensagem"], e["detalhe"] = m, e["detalhe"] or "{" + resto
        chave = (e["nivel"], e["origem"], e["video_id"], e["mensagem"])
        g = ultimo.get(chave)
        if g and (yt.parse_ts(g["em"]) - yt.parse_ts(e["ultimo_em"])).total_seconds() <= registro.JUNTAR:
            g["em"], g["repeticoes"] = e["em"], g["repeticoes"] + e["repeticoes"]
            continue
        ultimo[chave] = e
        out.append(e)
    return out


# o nome de cada metodo da API em palavras, para o Sistema
LEITURA = {
    "liveChatMessages.list": "chat das lives",
    "videos.list": "audiência e agenda",
    "commentThreads.list": "comentários do vídeo",
    "search.list": "busca de lives parecidas",
    "channels.list": "dados dos canais",
    "playlistItems.list": "vídeos novos dos canais",
}


@router.get("/operacao/capacidade")
def capacidade(req: Request, con: sqlite3.Connection = Depends(conexao)):
    """
    A capacidade do dia em unidades da API, so para o admin: o que ja foi
    gasto hoje, por tipo de leitura e por conta, e a previsao dos proximos
    dias com o nome de todas as lives. As outras contas veem so a % do dia,
    na Agenda.
    """
    _so_admin(req)
    agora = datetime.now(timezone.utc)
    hoje = lives._dia_cota(agora.isoformat())
    ini, fim = lives.limites_do_dia(hoje)
    rows = con.execute(
        """SELECT g.metodo, g.chamado_em, g.custo_unidades u, g.video_id,
                  COALESCE(CASE WHEN l.avulsa = 1 THEN (SELECT a.usuario FROM live_acesso a
                                                       WHERE a.video_id = l.video_id ORDER BY a.em LIMIT 1) END,
                           c.dono, 'admin') conta
           FROM coleta_log g LEFT JOIN live l ON l.video_id = g.video_id
           LEFT JOIN canal c ON c.canal_id = l.canal_id
           WHERE g.chamado_em >= ? AND g.chamado_em < ?""", (ini, fim)).fetchall()
    metodo, conta = {}, {}
    total = 0
    for r in rows:
        if not r["u"]:
            continue
        total += r["u"]
        m = metodo.setdefault(r["metodo"], {"leitura": LEITURA.get(r["metodo"], r["metodo"]), "metodo": r["metodo"], "unidades": 0, "chamadas": 0})
        m["unidades"] += r["u"]
        m["chamadas"] += 1
        # sem live: agenda e dados dos canais, que servem a todas as contas
        quem = r["conta"] if r["video_id"] else "agenda e canais"
        conta[quem] = conta.get(quem, 0) + r["u"]
    return {"dia": hoje, "limite": lives.COTA_DIA, "gasto": total,
            "por_leitura": sorted(metodo.values(), key=lambda x: -x["unidades"]),
            "por_conta": [{"conta": k, "unidades": v} for k, v in sorted(conta.items(), key=lambda x: -x[1])],
            "dias": lives.cota_por_dia(con)}


@router.get("/operacao/eventos/resumo")
def eventos_resumo(req: Request, con: sqlite3.Connection = Depends(conexao)):
    """Para o selo do cabecalho: quantos erros nas ultimas 24 h e quando foi o ultimo."""
    _so_admin(req)
    dia = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat(timespec="seconds")
    n = con.execute("SELECT COUNT(*) FROM evento WHERE nivel IN ('erro', 'critico') AND ultimo_em >= ?", (dia,)).fetchone()[0]
    ultimo = con.execute("SELECT MAX(ultimo_em) FROM evento WHERE nivel IN ('erro', 'critico')").fetchone()[0]
    return {"erros_24h": n, "ultimo_erro_em": ultimo}
