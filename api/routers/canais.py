"""Canais acompanhados, agenda e foto do canal."""
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel

from collector import config, db, acompanhamento, yt

from .. import conexao as cx, ficha, tipos
from ..deps import LIMITE_SLOTS, conexao, escopo
from ..escopo import Escopo
from ..transmissoes import lives_do_canal, mesmo_conteudo, outro_link, resumo_live, vai_coletar
from .lives import COTA_DIA, _estimar, cota_por_dia

router = APIRouter(tags=["canais"])

DIR_FOTOS = Path(config.RAIZ) / "uploads" / "canais"
TIPOS_FOTO = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}
MAX_FOTO = 5 * 1024 * 1024

# A agenda e relida em segundo plano quando fica velha. Quando o servico
# (processo permanente) estiver de pe, e ele que faz isso; aqui e so para a
# tela nao mostrar agenda de ontem enquanto ele nao existe.
AGENDA_VALIDADE = timedelta(minutes=20)

# A live tipica do canal (pagina do canal, 25/12/2026): a mediana das lives
# acompanhadas inteiras, com a regra do relatorio do mes (relatorio_mes.py):
# parcial mede so a janela acompanhada e curta nao diz nada, entao ficam fora.
# Uma por tipo de live (30/12/2026): jogo, reprise e som ambiente juntos nao
# descreviam nenhum deles. Com menos de tipos.MIN_TIPICA lives, a mediana e
# quase uma live so: nao mostra.
TIPICA = ("pico", "media", "pessoas", "mpm", "duracao")
_sincronizando: set[str] = set()
_trava = threading.Lock()


def _sincronizar_em_fundo(canal_id):
    if not config.API_KEY:
        return
    with _trava:
        if canal_id in _sincronizando:
            return
        _sincronizando.add(canal_id)

    def tarefa():
        con = db.conectar(multithread=True)
        try:
            acompanhamento.sincronizar_agenda(con, canal_id)
        except Exception as e:  # rede, cota, pagina mudou: tenta no proximo ciclo
            print(f"[agenda] {canal_id}: {e}")
        finally:
            con.close()
            with _trava:
                _sincronizando.discard(canal_id)

    threading.Thread(target=tarefa, daemon=True).start()


def _velha(lida_em):
    if not lida_em:
        return True
    t = yt.parse_ts(lida_em)
    return not t or datetime.now(timezone.utc) - t > AGENDA_VALIDADE


def _foto(c):
    if c["foto_local"]:
        p = Path(c["foto_local"])
        v = int(p.stat().st_mtime) if p.exists() else 0
        return f"/api/canais/{c['canal_id']}/foto?v={v}"
    return c["foto_url"]


def _canal_ou_404(con, canal_id):
    c = con.execute("SELECT * FROM canal WHERE canal_id=?", (canal_id,)).fetchone()
    if not c:
        raise HTTPException(404, "canal não encontrado")
    return c


def _com_outro_link(resumos):
    for x in resumos:
        x["outro_link"] = outro_link(x["estado"], mesmo_conteudo(resumos, x["id"], x["titulo"], x["inicio"]))
    return resumos


def _visao_canal(con, c, e: Escopo):
    lives = lives_do_canal(con, c["canal_id"])
    # canal de que a conta so colou lives pelo link, ou com recorte: so as que ela ve
    lives = [l for l in lives if e.live(l["video_id"], c["canal_id"])]
    # descartada nao entra em total nenhum do canal
    coletadas = [l for l in lives if l["estado"] in ("coletada", "parcial") and not l["_descarte"]]
    # no ar = o YouTube diz que esta no ar, com ou sem coletor. Sem coletor
    # e o pior estado possivel, e a tela precisa dizer isso, nao "fora do ar".
    no_ar = next((l for l in lives if l["estado"] == "no_ar"), None)         or next((l for l in lives if l["status"] == "ao_vivo"), None)
    agora = datetime.now(timezone.utc).isoformat(timespec="seconds")
    # a proxima que vai virar coleta; as nao escolhidas ficam so na agenda
    proximas = sorted((l for l in lives if l["estado"] == "agendada" and vai_coletar(l)
                       and (l["agendada_para"] or "") >= agora[:16]),
                      key=lambda l: l["agendada_para"] or "")
    picos = [l["pico"] for l in coletadas if l["pico"]]
    cobs = [l["cobertura_pct"] for l in coletadas if l["cobertura_pct"] is not None]
    ultima = coletadas[-1] if coletadas else None
    v = {
        "id": c["canal_id"],
        "nome": c["nome"],
        "handle": c["handle"],
        "foto": _foto(c),
        "url": "https://www.youtube.com/" + (c["handle"] or "channel/" + c["canal_id"]),
        "acompanhado": bool(c["acompanhado"]) and not c["removido_em"],
        "acompanhado_desde": c["acompanhado_desde"],
        "agenda_lida_em": c["agenda_lida_em"],
        "modo_coleta": c["modo_coleta"] or "todas",
        "estado": "no_ar" if no_ar else ("aguardando" if not lives else "fora_do_ar"),
        "no_ar": resumo_live(no_ar) if no_ar else None,
        "proxima": resumo_live(proximas[0]) if proximas else None,
        "ultima": resumo_live(ultima) if ultima else None,
        "n_coletadas": len(coletadas),
        "n_perdidas": sum(1 for l in lives if l["estado"] == "perdida"),
        "n_nao_escolhidas": sum(1 for l in lives if l["estado"] == "nao_escolhida"),
        "cobertura_media": round(sum(cobs) / len(cobs), 1) if cobs else None,
        "pico": max(picos) if picos else None,
        "lives": _com_outro_link([resumo_live(l) for l in lives]),
        "conexao": cx.visao(con, c, e),
        **e.marcas(c["canal_id"], c["dono"]),
    }
    return v


def _acompanhados(con):
    return con.execute(
        """SELECT * FROM canal WHERE acompanhado = 1 AND removido_em IS NULL
           ORDER BY acompanhado_desde, nome""").fetchall()


@router.get("/canais")
def listar(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    canais = [c for c in _acompanhados(con) if e.canal(c["canal_id"])]
    for c in canais:
        if _velha(c["agenda_lida_em"]):
            _sincronizar_em_fundo(c["canal_id"])
    lista = [_visao_canal(con, c, e) for c in canais]
    for v in lista:
        v.pop("lives")
    return {**_slots(con, e), "canais": lista}


def _slots(con, e):
    """Admin: os slots do plano, todas as contas somadas. Outras contas: os delas (canais compartilhados nao contam)."""
    if e.admin:
        return {"limite_slots": LIMITE_SLOTS, "em_uso": len(_acompanhados(con))}
    return {"limite_slots": e.limite_proprio or LIMITE_SLOTS,
            "em_uso": sum(1 for c in _acompanhados(con) if c["canal_id"] in e.proprios)}


@router.get("/agenda")
def agenda(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """
    O que os canais acompanhados vao transmitir e as ultimas coletas, mais as
    lives coladas pelo link (de canais que nao sao acompanhados: so elas, nao o
    resto do canal).
    """
    agora = datetime.now(timezone.utc).isoformat(timespec="seconds")
    proximas, recentes = [], []
    ouvidas, custos = 0, {}
    cota = cota_por_dia(con, e)
    # cabe na capacidade do dia: "sim", "parte" ou "nao" (so as marcadas)
    cabe = {x["id"]: x["cabe"] for d in cota for x in d["lives"] if x["id"]}
    so_avulsas = con.execute(
        """SELECT DISTINCT c.* FROM canal c JOIN live l ON l.canal_id = c.canal_id
           WHERE l.avulsa = 1 AND NOT (c.acompanhado = 1 AND c.removido_em IS NULL)""").fetchall()
    for c, avulsas in [(c, False) for c in _acompanhados(con)] + [(c, True) for c in so_avulsas]:
        for l in lives_do_canal(con, c["canal_id"]):
            if avulsas and not l["avulsa"]:
                continue
            if not e.live(l["video_id"], c["canal_id"]):
                continue
            item = {"canal_id": c["canal_id"], "canal": c["nome"], **resumo_live(l)}
            no_ar_sem_escolha = l["estado"] == "nao_escolhida" and l["status"] == "ao_vivo"
            # marcada e atrasada: a capacidade ainda a conta (ate 1 h), entao a lista tambem
            atrasada = l["estado"] == "agendada" and l["video_id"] in cabe
            if l["estado"] == "no_ar" or no_ar_sem_escolha or (l["estado"] == "agendada" and (l["agendada_para"] or "") >= agora[:16]) or atrasada:
                # quanto a live deve gastar da capacidade do dia, ouvida ou nao (a Agenda mostra ao lado da chave)
                if l["estado"] != "no_ar":
                    item["custo"] = _estimar(con, c["canal_id"], custos)[4]
                if l["video_id"] in cabe:
                    item["cabe"] = cabe[l["video_id"]]
                proximas.append(item)
            elif l["estado"] in ("coletada", "parcial", "perdida") and not l["_descarte"]:
                recentes.append(item)
                ouvidas += l["estado"] != "perdida"
    proximas.sort(key=lambda x: (not x["ao_vivo"], x["agendada_para"] or ""))
    recentes.sort(key=lambda x: x["inicio"] or x["agendada_para"] or "", reverse=True)
    # a agenda inteira: e nela que se escolhe o que acompanhar. `recentes` (so
    # as acompanhadas) e `ouvidas` alimentam o Inicio: "Acabaram de acontecer"
    # e os primeiros passos de uma conta nova
    recentes = [r for r in recentes if r["estado"] != "perdida"]
    ultima = recentes[0] if recentes else None
    return {"proximas": proximas, "recentes": recentes[:5], "ouvidas": ouvidas, "ultima_ouvida": ultima,
            "cota": cota, "limite": COTA_DIA}


# ---------------------------------------------------- acompanhar: busca e previa

_BUSCAS: dict[str, tuple[float, list]] = {}   # texto -> (quando, itens): o YouTube nao muda a cada tecla
_BUSCA_VALIDADE = 600
_trava_busca = threading.Lock()


def _situacao(con, e: Escopo, canal_id):
    """O que acontece se a conta pedir para acompanhar: None (pode), 'acompanha' ou 'outra_conta'."""
    c = con.execute("SELECT acompanhado, removido_em, dono FROM canal WHERE canal_id=?", (canal_id,)).fetchone()
    if not c:
        return None
    if c["acompanhado"] and not c["removido_em"] and e.canal(canal_id):
        return "acompanha"
    if not e.admin and c["dono"] != e.usuario and not e.canal(canal_id):
        ativo = c["acompanhado"] and not c["removido_em"]
        if c["dono"] or ativo or con.execute("SELECT 1 FROM live WHERE canal_id=? LIMIT 1", (canal_id,)).fetchone():
            return "outra_conta"
    return None


def _item(con, e, x):
    url = "https://www.youtube.com/" + (x["handle"] or "channel/" + x["canal_id"])
    return {"id": x["canal_id"], "nome": x["nome"], "handle": x["handle"], "foto": x["foto"],
            "inscritos": x.get("inscritos"), "verificado": bool(x.get("verificado")), "url": url,
            "situacao": _situacao(con, e, x["canal_id"])}


def _buscar(texto):
    chave = texto.lower()
    agora = time.time()
    with _trava_busca:
        guardado = _BUSCAS.get(chave)
        if guardado and agora - guardado[0] < _BUSCA_VALIDADE:
            return guardado[1]
    itens = yt.buscar_canais(texto)
    with _trava_busca:
        if len(_BUSCAS) > 300:
            for k in sorted(_BUSCAS, key=lambda k: _BUSCAS[k][0])[:100]:
                del _BUSCAS[k]
        _BUSCAS[chave] = (agora, itens)
    return itens


@router.get("/canais/sugestoes")
def sugestoes(q: str = "", con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """Canais do YouTube para o que a pessoa esta digitando (busca publica, zero cota)."""
    texto = q.strip().lstrip("@")[:80]
    if len(texto) < 2:
        return {"itens": []}
    try:
        itens = _buscar(texto)
    except Exception as erro:  # rede ou mudanca no YouTube: a tela pede o @ ou o link
        print(f"[busca de canais] {texto!r}: {erro}")
        return {"itens": [], "falhou": True}
    return {"itens": [_item(con, e, x) for x in itens]}


@router.get("/canais/previa")
def previa(entrada: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O canal que um @handle, id UC... ou link aponta, para a pessoa confirmar antes de acompanhar."""
    entrada = entrada.strip()
    if not entrada:
        raise HTTPException(422, "Informe um @handle, um id UC… ou o link do canal.")
    try:
        x = yt.canal_publico(entrada)
    except Exception:
        raise HTTPException(404, f"Não encontrei um canal do YouTube para {entrada}.")
    # inscritos e selo de verificado vem da busca, que e confiavel para o dono do canal
    try:
        mesmo = next((b for b in _buscar((x["handle"] or x["nome"] or "").lstrip("@")) if b["canal_id"] == x["canal_id"]), None)
    except Exception:
        mesmo = None
    if mesmo:
        x = {**x, "inscritos": mesmo["inscritos"], "verificado": mesmo["verificado"],
             "nome": x["nome"] or mesmo["nome"], "handle": x["handle"] or mesmo["handle"], "foto": x["foto"] or mesmo["foto"]}
    x["nome"] = x["nome"] or x["handle"] or x["canal_id"]
    return _item(con, e, x)


def _tipica(con, lives):
    # as fichas das lives que a conta ve na lista (descartada ja ficou de fora das duas)
    ids = {l["id"] for l in lives if l["estado"] in ("coletada", "parcial") and not l["descartada"]}
    fs = [f for f in ficha.todas(con) if f["id"] in ids and not f["curta"] and not f["parcial"]]
    if len(fs) < tipos.MIN_TIPICA:
        return None
    # canal de um tipo so (ou com poucas lives de cada um): a live tipica dele, sem falar de tipo
    principal = tipos.principal(fs)
    if principal is None:
        return {"tipo": None, "n": len(fs), "medianas": tipos.medianas(fs, TIPICA), "tipos": []}
    # a do tipo principal, e as dos outros para a tela trocar
    por_tipo = tipos.por_tipo(fs, TIPICA)
    return {**next(x for x in por_tipo if x["tipo"] == principal), "tipos": por_tipo}


@router.get("/canais/{canal_id}")
def detalhe(canal_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    c = _canal_ou_404(con, canal_id)
    if c["acompanhado"] and _velha(c["agenda_lida_em"]):
        _sincronizar_em_fundo(canal_id)
    v = _visao_canal(con, c, e)
    v["tipica"] = _tipica(con, v["lives"])
    return v


class NovoCanal(BaseModel):
    handle: str


@router.post("/canais", status_code=201)
def acompanhar(corpo: NovoCanal, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    entrada = corpo.handle.strip()
    if not entrada:
        raise HTTPException(422, "Informe um @handle, um id UC… ou o link do canal.")
    if not config.API_KEY:
        raise HTTPException(503, "YT_API_KEY não configurada no .env do servidor.")
    em_uso = len(_acompanhados(con))
    try:
        canal_id = yt.resolver_canal_id(entrada)
    except Exception:
        raise HTTPException(404, f"Não encontrei um canal do YouTube para {entrada}.")
    ja = con.execute("SELECT acompanhado, removido_em, dono FROM canal WHERE canal_id=?", (canal_id,)).fetchone()
    ja_acompanhado = ja and ja["acompanhado"] and not ja["removido_em"]
    if not e.admin and ja and ja["dono"] != e.usuario:
        # canal de outra conta (ou do admin) com historico: so o admin libera
        tem_dados = ja_acompanhado or con.execute("SELECT 1 FROM live WHERE canal_id=? LIMIT 1", (canal_id,)).fetchone()
        if ja["dono"] or tem_dados:
            if e.canal(canal_id):
                return _visao_canal(con, _canal_ou_404(con, canal_id), e)
            raise HTTPException(409, "Esse canal já é acompanhado por outra conta. Peça ao administrador para compartilhá-lo com você.")
    if not ja_acompanhado and em_uso >= LIMITE_SLOTS:
        raise HTTPException(409, f"A Lively já acompanha {LIMITE_SLOTS} canais, o máximo. Pare de acompanhar um para abrir espaço.")
    if e.limite_proprio and not ja_acompanhado and _slots(con, e)["em_uso"] >= e.limite_proprio:
        n = e.limite_proprio
        raise HTTPException(409, f"Seu plano acompanha até {n} {'canal' if n == 1 else 'canais'}. Pare de acompanhar um para abrir espaço.")
    try:
        acompanhamento.acompanhar(con, canal_id)
        if not e.admin:
            con.execute("UPDATE canal SET dono = ? WHERE canal_id = ?", (e.usuario, canal_id))
            con.commit()
            e.proprios.add(canal_id)
        acompanhamento.sincronizar_agenda(con, canal_id)
    except yt.ErroCota:
        raise HTTPException(503, "A cota diária da API do YouTube acabou. Tente de novo amanhã.")
    except (yt.ErroAPI, yt.ErroRede) as erro:
        raise HTTPException(502, f"O YouTube não respondeu: {erro}")
    return _visao_canal(con, _canal_ou_404(con, canal_id), e)


@router.delete("/canais/{canal_id}", status_code=204)
def parar(canal_id: str, con: sqlite3.Connection = Depends(conexao)):
    _canal_ou_404(con, canal_id)
    acompanhamento.parar(con, canal_id)
    cx.desconectar(con, canal_id)


class Modo(BaseModel):
    modo: str


@router.put("/canais/{canal_id}/modo")
def mudar_modo(canal_id: str, corpo: Modo, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """
    'todas': toda live do canal vira coleta (menos as tiradas uma a uma).
    'escolhidas': so as marcadas. As escolhas feitas live a live ficam.
    """
    if corpo.modo not in ("todas", "escolhidas"):
        raise HTTPException(422, "modo é 'todas' ou 'escolhidas'")
    c = _canal_ou_404(con, canal_id)
    # O modo vale daqui para a frente. Live que ja acabou guarda o modo da
    # epoca: uma perdida com o servico parado nao vira "nao escolhida" so
    # porque o canal mudou de modo depois.
    con.execute(
        """UPDATE live SET coletar = ? WHERE canal_id = ? AND coletar IS NULL
           AND status NOT IN ('agendada', 'ao_vivo')""",
        (1 if (c["modo_coleta"] or "todas") == "todas" else 0, canal_id))
    con.execute("UPDATE canal SET modo_coleta = ? WHERE canal_id = ?", (corpo.modo, canal_id))
    con.commit()
    return _visao_canal(con, _canal_ou_404(con, canal_id), e)


@router.post("/canais/{canal_id}/agenda")
def reler_agenda(canal_id: str, con: sqlite3.Connection = Depends(conexao)):
    _canal_ou_404(con, canal_id)
    if not config.API_KEY:
        raise HTTPException(503, "YT_API_KEY não configurada no .env do servidor.")
    try:
        n = acompanhamento.sincronizar_agenda(con, canal_id)
    except yt.ErroCota:
        raise HTTPException(503, "A cota diária da API do YouTube acabou.")
    except Exception as e:
        raise HTTPException(502, f"Não consegui ler a agenda: {e}")
    return {"atualizadas": n}


@router.get("/canais/{canal_id}/foto")
def foto(canal_id: str, con: sqlite3.Connection = Depends(conexao)):
    c = _canal_ou_404(con, canal_id)
    if c["foto_local"] and Path(c["foto_local"]).exists():
        return FileResponse(c["foto_local"])
    if c["foto_url"]:
        return RedirectResponse(c["foto_url"])
    raise HTTPException(404, "canal sem foto")


@router.put("/canais/{canal_id}/foto")
async def trocar_foto(canal_id: str, arquivo: UploadFile = File(...),
                      con: sqlite3.Connection = Depends(conexao)):
    c = _canal_ou_404(con, canal_id)
    ext = TIPOS_FOTO.get(arquivo.content_type or "")
    if not ext:
        raise HTTPException(415, "Use uma imagem JPG, PNG, WEBP ou GIF.")
    dados = await arquivo.read(MAX_FOTO + 1)
    if len(dados) > MAX_FOTO:
        raise HTTPException(413, "A imagem passa de 5 MB.")
    DIR_FOTOS.mkdir(parents=True, exist_ok=True)
    # o nome do arquivo vem do canal_id do banco, nunca do upload
    for antigo in DIR_FOTOS.glob(c["canal_id"] + ".*"):
        antigo.unlink()
    destino = DIR_FOTOS / (c["canal_id"] + ext)
    destino.write_bytes(dados)
    con.execute("UPDATE canal SET foto_local=? WHERE canal_id=?", (str(destino), canal_id))
    con.commit()
    return {"foto": _foto(_canal_ou_404(con, canal_id))}
