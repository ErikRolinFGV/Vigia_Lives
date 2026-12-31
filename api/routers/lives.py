"""Uma transmissao: cabecalho, serie, previsao de custo."""
import sqlite3
import statistics
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from collector import config, db, gemeas, acompanhamento, yt

from .. import ficha, pilares, secoes
from ..deps import conexao, escopo
from ..escopo import Escopo
from .. import trechos
from ..transmissoes import coleta_aberta, lives_do_canal, mapa_links, mesmo_conteudo, momentos_no_ar, resumo_live, serie

router = APIRouter(tags=["lives"])

COTA_DIA = 10000
# Usada so quando nao ha coleta medida para estimar custo por hora.
UNIDADES_HORA_PADRAO = 609
# Sem historico do canal, a duracao estimada de uma live agendada.
DURACAO_PADRAO_S = 2 * 3600
# Live no ar que ja passou de quase todas as do canal: o que ainda se espera dela.
RESTO_PADRAO_S = 30 * 60
# Quantas lives do canal, mais longas que a do ar, a conta do que falta pede.
RESTO_MIN_LIVES = 5


def _live_ou_404(con, video_id):
    # trecho ("V~2"): cria as visoes da janela dele nesta conexao (api/trechos.py)
    if trechos.preparar(con, video_id) is None:
        raise HTTPException(404, "trecho não encontrado")
    l = con.execute(
        """SELECT l.*, c.nome AS canal_nome, c.handle AS canal_handle
           FROM live l JOIN canal c ON c.canal_id = l.canal_id WHERE l.video_id = ?""",
        (video_id,)).fetchone()
    if not l:
        raise HTTPException(404, "transmissão não encontrada")
    return l


def _resumo(con, l, todas=None):
    """A linha da transmissao como a lista do canal a ve (estado, numero)."""
    for d in todas if todas is not None else lives_do_canal(con, l["canal_id"]):
        if d["video_id"] == l["video_id"]:
            return resumo_live(d)
    # live que nao entra na lista (nao acompanhada): sem numero
    return None


def _descarte_video(con, video_id):
    d = con.execute("SELECT motivo, em FROM main.descarte WHERE id = ?", (video_id,)).fetchone()
    return {"motivo": d["motivo"], "em": d["em"], "do_video": False} if d else None


def _sumida(con, video_id):
    """O que a pagina do video disse quando o videos.list parou de devolver a live (servico)."""
    s = con.execute("SELECT motivo, desde, visto_em FROM sumida WHERE video_id = ? AND voltou_em IS NULL",
                    (video_id,)).fetchone()
    return dict(s) if s else None


def _privada(con, video_id):
    s = con.execute("SELECT motivo, desde, visto_em FROM sumida WHERE video_id = ? AND motivo = 'privada'",
                    (video_id,)).fetchone()
    return dict(s) if s else None


def _gemeas_no_ar(con, l):
    """
    Agendada que ja passou da hora e cujo conteudo subiu em outro link do
    canal (mesmo nucleo de titulo, comecou a menos de 12 h do horario dela):
    o canal trocou de link. Em 21/10 a CazeTV pos o link reservado do
    Palmeiras x Fluminense no privado e passou o jogo em outro. Tambem a
    que continua uma live ainda no ar (titulo contem o dela): no mesmo dia o
    link do "Logo apos Palmeiras x Fluminense" virou privado e o pos-jogo
    seguiu no link do jogo. E, se o link marcado sumiu (privado ou
    indisponivel), a que entrou no ar no horario dele com o mesmo assunto
    (collector/gemeas.py): em 23/10 a ginastica foi para um link de titulo
    bem diferente.
    """
    ini = yt.parse_ts(l["agendada_para"])
    nuc = trechos.nucleo(l["titulo"])
    if l["status"] != "agendada" or not ini or not nuc or ini > datetime.now(timezone.utc):
        return []
    perto = timedelta(hours=12)
    rows = con.execute(
        """SELECT video_id, titulo, status, inicio_real FROM live
           WHERE canal_id = ? AND video_id != ? AND status IN ('ao_vivo','encerrada')
             AND inicio_real BETWEEN ? AND ?""",
        (l["canal_id"], l["video_id"], (ini - perto).isoformat(timespec="seconds"),
         (ini + perto).isoformat(timespec="seconds"))).fetchall()
    def mesmo(r):
        outro = trechos.nucleo(r["titulo"])
        if outro == nuc:
            return True
        contem = lambda a, b: b and f" {b} " in f" {a} "
        # reprise ou compacto no ar nao continua a live de ninguem (23/10: "REPRISE: MUNDIAL DE
        # GINASTICA ARTISTICA #4" contem "GINASTICA ARTISTICA" e virava gemea)
        if (r["titulo"] or "").lstrip().upper().startswith(("REPRISE", "COMPACTO", "MELHORES MOMENTOS")):
            return False
        return r["status"] == "ao_vivo" and (contem(nuc, outro) or contem(outro, nuc))
    ids = [r["video_id"] for r in rows if mesmo(r)]
    s = _sumida(con, l["video_id"])
    if s and s["motivo"] in ("privada", "indisponivel"):
        ids += [r["video_id"] for r in gemeas.pelo_horario(con, l) if r["video_id"] not in ids]
    return ids


def _nao_vai_subir(con, l):
    """Agendada que nao deve virar coleta: o YouTube a tirou do ar, ou o conteudo foi para outro link."""
    s = _sumida(con, l["video_id"])
    return bool(s and s["motivo"] in ("privada", "indisponivel")) or bool(_gemeas_no_ar(con, l))


def _sem_capacidade(con, video_id):
    """
    Quando a coleta do link parou porque a capacidade do dia acabou: o primeiro
    "quotaExceeded" do video em cada dia de cota. A historia da live diz isso
    no ponto em que o acompanhamento para (pedido do Erik em 20/12/2026).
    """
    vistos, out = set(), []
    for (t,) in con.execute("""SELECT chamado_em FROM coleta_log WHERE video_id = ? AND http_status = 403
                                 AND instr(erro, 'quotaExceeded') > 0 ORDER BY chamado_em""", (video_id,)):
        d = _dia_cota(t)
        if d not in vistos:
            vistos.add(d)
            out.append(t)
    return out


# coleta fechada: os momentos so mudam com a assinatura da ficha. A conta le a
# serie inteira (~0,1 s numa live grande), e a tela pede o detalhe a cada abertura
_momentos_prontos: dict[str, tuple[str, list]] = {}


def _momentos(con, video_id, l):
    """
    Os momentos da tela da live no ar e do replay: os picos de reacao e as
    quedas pela regra da pagina (api/secoes.py), nao cada minuto marcado. A
    tela tira as quedas do comeco e as de pouca gente assistindo; o fim so
    se sabe com a coleta fechada.
    """
    if not l["coleta_fim"]:
        return _contar_momentos(con, video_id, l)
    ass = ficha._assinatura(con, video_id)
    hit = _momentos_prontos.get(video_id)
    if hit and hit[0] == ass:
        return hit[1]
    out = _contar_momentos(con, video_id, l)
    if len(_momentos_prontos) > 600:
        _momentos_prontos.clear()
    _momentos_prontos[video_id] = (ass, out)
    return out


def _contar_momentos(con, video_id, l):
    rows = [dict(r) for r in con.execute(
        """SELECT offset_segundos t, tipo, magnitude, url_timestamp url FROM momento
           WHERE video_id = ? AND offset_segundos >= 0 ORDER BY offset_segundos""",
        (video_id,))]
    if not rows and coleta_aberta(con, video_id):
        # coleta aberta: a tabela so enche quando ela fecha; a conta e feita agora
        ini = trechos.inicio_no_video(con, video_id)
        rows = [m | {"url": trechos.link_youtube(video_id, m["t"], ini)} for m in momentos_no_ar(con, video_id)]
    fim = l["duracao_segundos"] if l["coleta_fim"] else None
    s = serie(con, video_id)
    picos = secoes.reacoes(secoes.com_vezes([x for x in rows if x["tipo"] == "pico_chat"], s))
    # as quedas pela regra da pagina, sobre a serie (as da tabela nao)
    ini = trechos.inicio_no_video(con, video_id)
    quedas = [q | {"tipo": "queda_audiencia", "url": trechos.link_youtube(video_id, q["t"], ini)}
              for q in secoes.quedas(s, fim) if secoes.queda_conta(q, fim=fim)]
    return sorted(({k: x[k] for k in ("t", "tipo", "magnitude", "url")} for x in picos + quedas), key=lambda x: x["t"])


@router.get("/lives/{video_id}")
def detalhe(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    l = _live_ou_404(con, video_id)
    todas = lives_do_canal(con, l["canal_id"])
    r = _resumo(con, l, todas)
    # links, trechos e "mesmo jogo" so entre as lives que a conta ve
    lista = [resumo_live(d) for d in todas if e.live(d["video_id"], l["canal_id"])]
    # o mesmo conteudo em outra transmissao do canal (link de reserva, trecho
    # de outro video): a tela liga as duas para nao parecerem duplicadas, e
    # avisa quando uma delas ficou sem coleta
    # agendada ainda sem inicio: compara pelo horario marcado (o canal pode
    # ter passado o conteudo em outro link)
    ref = l["inicio_real"] or (l["agendada_para"] if l["status"] == "agendada" else None)
    mesmo = mesmo_conteudo(lista, video_id, l["titulo"], ref)
    # e o link para onde o conteudo dela foi (pos-jogo que seguiu no link do jogo)
    ja = {m["id"] for m in mesmo}
    gemeas_ = set(_gemeas_no_ar(con, l)) if l["status"] == "agendada" else set()
    # a que so continua a live dela entra enquanto esta no ar; a do horario, mesmo encerrada
    pelo_horario = {r["video_id"] for r in gemeas.pelo_horario(con, l)} if gemeas_ else set()
    mesmo += [{"id": x["id"], "titulo": x["titulo"], "estado": x["estado"], "inicio": x["inicio"], "fim": x["fim"],
               "trecho": x["trecho"], "link": x["link"]}
              for x in lista if x["link"]["video_id"] in gemeas_ and x["id"] not in ja
              and (not x["fim"] or x["link"]["video_id"] in pelo_horario)]
    # trechos do mesmo video; aberto pelo id do video inteiro, lista os dele
    pai = r["trecho"]["video_id"] if r and r["trecho"] else video_id
    irmaos = [{"id": x["id"], "titulo": x["titulo"], "estado": x["estado"], "inicio": x["inicio"], "fim": x["fim"],
               "trecho": x["trecho"]}
              for x in lista if x["trecho"] and x["trecho"]["video_id"] == pai]
    tot = con.execute(
        """SELECT COUNT(*) n, COUNT(DISTINCT autor_pid) p FROM mensagem
           WHERE video_id = ? AND offset_segundos >= 0""", (video_id,)).fetchone()
    cota = con.execute(
        "SELECT COALESCE(SUM(custo_unidades), 0) u FROM coleta_log WHERE video_id = ?",
        (video_id,)).fetchone()["u"]
    tem_serie = con.execute(
        "SELECT 1 FROM snapshot_audiencia WHERE video_id = ? AND espectadores IS NOT NULL LIMIT 1",
        (video_id,)).fetchone() is not None
    tem_chat = tot["n"] > 0

    subs = ["resumo"]
    if tem_serie:
        subs += ["audiencia", "chat"]
    if tem_chat:
        subs += ["pessoas", "contexto", "qualidade"]
    # coleta encerrada tem ficha, e a ficha se compara com as outras
    # (descartada saiu da comparacao)
    if r and r["estado"] in ("coletada", "parcial") and not r["descartada"]:
        subs.append("comparar")

    return {
        "id": video_id,
        "canal": {"id": l["canal_id"], "nome": l["canal_nome"], "handle": l["canal_handle"]},
        **(r or {"numero": None, "estado": None}),
        "titulo": l["titulo"],
        "agendada_para": l["agendada_para"],
        "inicio": l["inicio_real"],
        "fim": l["fim_real"],
        "duracao_s": l["duracao_segundos"],
        "pessoas": tot["p"],
        "mensagens_live": tot["n"],
        "cota_unidades": cota,
        "momentos": _momentos(con, video_id, l),
        "tem_serie": tem_serie,
        "tem_chat": tem_chat,
        "subabas": subs,
        "url": trechos.url_video(video_id, ini=r["trecho"]["ini"] if r and r["trecho"] else None),
        "mesmo_jogo": mesmo,
        "sumida": (_sumida(con, video_id) if l["status"] in ("agendada", "ao_vivo")
                   else _privada(con, video_id) if r and r["estado"] == "privada" else None),
        "links": mapa_links(lista, video_id),
        "sem_capacidade": _sem_capacidade(con, pai),
        **({} if r else {"descartada": _descarte_video(con, video_id)}),
        "trechos": irmaos,
        # marcar ou ajustar quando a live mudou: so quem adicionou o canal (api/escopo.py)
        "pode_dividir": e.gerencia(l["canal_id"]),
    }


@router.get("/lives/{video_id}/pilares")
def pilares_da_live(video_id: str, con: sqlite3.Connection = Depends(conexao)):
    """Os quatro pilares da pagina da live coletada (api/pilares.py)."""
    _live_ou_404(con, video_id)
    return pilares.calcular(con, video_id)


@router.get("/lives/{video_id}/serie")
def serie_live(video_id: str, con: sqlite3.Connection = Depends(conexao)):
    _live_ou_404(con, video_id)
    s = serie(con, video_id)
    if not s:
        raise HTTPException(404, "esta transmissão não tem série minuto a minuto")
    return s


def unidades_por_hora(con, canal_id=None):
    """
    Custo medido, nao suposto: unidades gastas nas coletas feitas, dividido
    pelo tempo em que o coletor esteve ligado. Com canal_id, mede so as
    coletas daquele canal (chat de futebol custa bem mais que telejornal) e,
    sem historico suficiente dele, cai na media geral.
    """
    if canal_id:
        r = _medir(con, "AND l.canal_id = ?", (canal_id,))
        if r:
            return r, True
    r = _medir(con, "", ())
    return (r, True) if r else (UNIDADES_HORA_PADRAO, False)


def _medir(con, filtro, args):
    rows = con.execute(
        # sem a busca de concorrencia: ela tem custo fixo por live (ver _estimar),
        # nao por hora, e ate 18/10 rodava a cada 15 min
        f"""SELECT l.coleta_inicio, l.coleta_fim,
                  (SELECT SUM(custo_unidades) FROM main.coleta_log g WHERE g.video_id = l.video_id
                   AND g.metodo != 'search.list') u
           FROM main.live l WHERE l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NOT NULL {filtro}""",
        args).fetchall()
    horas = unidades = 0.0
    for r in rows:
        a, b = yt.parse_ts(r["coleta_inicio"]), yt.parse_ts(r["coleta_fim"])
        if a and b and r["u"]:
            horas += (b - a).total_seconds() / 3600
            unidades += r["u"]
    if horas < 0.25:
        return None
    return round(unidades / horas)


def _duracao_estimada(con, canal_id):
    durs = [r[0] for r in con.execute(
        """SELECT duracao_segundos FROM live WHERE canal_id = ? AND status = 'encerrada'
           AND duracao_segundos BETWEEN 600 AND 6 * 3600""", (canal_id,))]
    if not durs:
        return DURACAO_PADRAO_S, False
    return int(statistics.median(durs)), True


def _duracoes(con, canal_id, cache):
    """As duracoes (s) das lives encerradas do canal, de 10 min a 12 h, em ordem."""
    k = ("duracoes", canal_id)
    if k not in cache:
        cache[k] = sorted(r[0] for r in con.execute(
            """SELECT duracao_segundos FROM live WHERE canal_id = ? AND status = 'encerrada'
               AND duracao_segundos BETWEEN 600 AND 12 * 3600""", (canal_id,)))
    return cache[k]


def _resto(con, canal_id, passou, cache):
    """
    Quanto ainda falta de uma live no ar ha `passou` segundos: a mediana do que
    ainda faltava, nesse ponto, as lives do canal que duraram mais que isso.
    Antes era "duracao mediana - passou", que dava zero a partir de 2h27 na
    CazeTV, quando na mediana ainda faltavam ~2 h (pre e pos-jogo no mesmo
    link). Testado nas 589 lives da CazeTV em 20/12/2026: ate 2 h no ar as duas
    contas empatam; depois, o erro medio cai de ~2h10 para ~1h25.
    """
    mais = [d - passou for d in _duracoes(con, canal_id, cache) if d > passou]
    if len(mais) < RESTO_MIN_LIVES:
        return RESTO_PADRAO_S
    return statistics.median(mais)


def _domingo(ano, mes, n):
    """O n-esimo domingo do mes (dia do mes)."""
    primeiro = datetime(ano, mes, 1).weekday()  # segunda = 0
    return 1 + (6 - primeiro) % 7 + 7 * (n - 1)


def _zona_pacifico():
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo("America/Los_Angeles")
    except Exception:
        return None


# Resolvido uma vez: sem o pacote tzdata (Windows), o ZoneInfo tenta carregar
# o fuso de novo a cada chamada e falha; eram 2,6 s por abertura da agenda,
# uma tentativa por chamada do dia (11/12/2026).
_ZONA = _zona_pacifico()


def _pacifico(t):
    """
    `t` no horario do Pacifico, onde a cota do YouTube zera. Windows sem o
    pacote tzdata nao tem o fuso: cai para a regra dos EUA (horario de verao,
    UTC-7, do 2o domingo de marco ao 1o de novembro, as 2h locais; fora dele
    UTC-8). Antes caia para UTC-8 fixo, uma hora errado de marco a novembro.
    """
    if _ZONA is not None:
        return t.astimezone(_ZONA)
    u = t.astimezone(timezone.utc).replace(tzinfo=None)
    ini = datetime(u.year, 3, _domingo(u.year, 3, 2), 10)   # 2h PST = 10h UTC
    fim = datetime(u.year, 11, _domingo(u.year, 11, 1), 9)  # 2h PDT = 9h UTC
    return t.astimezone(timezone(timedelta(hours=-7 if ini <= u < fim else -8)))


def _dia_cota(iso):
    """A cota do YouTube zera a meia-noite do Pacifico."""
    t = yt.parse_ts(iso)
    if not t:
        return None
    return _pacifico(t).date().isoformat()


def _meia_noite_utc(dia):
    """O instante (UTC) em que o dia de cota `dia` comeca: meia-noite do Pacifico, 7 ou 8 h UTC."""
    d = datetime.fromisoformat(dia)
    for h in (7, 8):
        t = datetime(d.year, d.month, d.day, h, tzinfo=timezone.utc)
        p = _pacifico(t)
        if p.hour == 0 and p.date().isoformat() == dia:
            return t
    return datetime(d.year, d.month, d.day, 8, tzinfo=timezone.utc)


def limites_do_dia(dia):
    """[ini, fim) do dia de cota em UTC, no formato de coleta_log.chamado_em (ISO com +00:00)."""
    ini = _meia_noite_utc(dia)
    fim = _meia_noite_utc((datetime.fromisoformat(dia) + timedelta(days=1)).date().isoformat())
    return ini.isoformat(timespec="seconds"), fim.isoformat(timespec="seconds")


def buscas_concorrencia(dur):
    """Quantas buscas de concorrencia o coletor faz numa live de `dur` segundos."""
    if not config.CONCORRENCIA_LIGADA or dur < config.PRIMEIRA_CONCORRENCIA:
        return 0
    return min(config.CONCORRENCIA_MAX, 1 + int((dur - config.PRIMEIRA_CONCORRENCIA) // config.INTERVALO_CONCORRENCIA))


def _estimar(con, canal_id, cache):
    """
    (duracao estimada, duracao veio do canal, unidades/h, medida, custo).
    Custo = chat e audiencia (unidades/h medidas x duracao) + buscas de
    concorrencia (custo fixo por busca).
    """
    if canal_id not in cache:
        dur, dur_do_canal = _duracao_estimada(con, canal_id)
        un_h, medido = unidades_por_hora(con, canal_id)
        custo = round(un_h * dur / 3600) + buscas_concorrencia(dur) * config.CUSTO_CONCORRENCIA
        cache[canal_id] = (dur, dur_do_canal, un_h, medido, custo)
    return cache[canal_id]


# Leitura de agenda: a aba /streams e de graca; o videos.list em lote (1 un.)
# so roda quando ha o que confirmar. Medido de 19/11 a 02/12/2026, com a
# Lively ligada: 121 a 572 un. por dia somando os canais, perto de 1% do dia
# por canal (antes a conta supunha 300 por canal, o triplo do medido).
AGENDA_DIA_POR_CANAL = 100
# A capacidade sempre mostra hoje e os dias seguintes, mesmo sem live marcada.
DIAS_DE_CAPACIDADE = 3


def _escolhidas_agendadas(con):
    """Lives agendadas que vao virar coleta: de canal acompanhado ou coladas pelo link."""
    return con.execute(
        """SELECT l.video_id, l.titulo, l.agendada_para, l.canal_id, l.status, c.nome canal
           FROM live l JOIN canal c ON c.canal_id = l.canal_id
           WHERE l.status = 'agendada' AND ((c.acompanhado = 1 AND c.removido_em IS NULL) OR l.avulsa = 1)
             AND l.agendada_para IS NOT NULL
             AND (l.coletar = 1 OR (l.coletar IS NULL AND c.modo_coleta = 'todas'))""").fetchall()


def gasto_no_dia(con, dia):
    """Unidades ja gastas no dia de cota (meia-noite a meia-noite do Pacifico)."""
    ini, fim = limites_do_dia(dia)
    return con.execute("SELECT COALESCE(SUM(custo_unidades), 0) FROM coleta_log WHERE chamado_em >= ? AND chamado_em < ?",
                       (ini, fim)).fetchone()[0]


def esgotou_em(con, dia):
    """
    Quando a cota do dia `dia` acabou: o primeiro "quotaExceeded" que o YouTube
    devolveu no dia ou, sem ele, a chamada que fez o gasto passar do limite.
    None: nao acabou. Em 17, 19 e 20/12/2026 a cota da CazeTV acabou no meio
    da tarde, e a barra mostrava "123%" como se ainda houvesse o que gastar.
    """
    ini, fim = limites_do_dia(dia)
    r = con.execute(
        """SELECT MIN(chamado_em) FROM coleta_log WHERE chamado_em >= ? AND chamado_em < ? AND http_status = 403
             AND (instr(erro, 'quotaExceeded') > 0 OR instr(erro, 'dailyLimitExceeded') > 0)""", (ini, fim)).fetchone()[0]
    if r or gasto_no_dia(con, dia) < COTA_DIA:
        return r
    soma = 0
    for t, u in con.execute("SELECT chamado_em, custo_unidades FROM coleta_log WHERE chamado_em >= ? AND chamado_em < ? ORDER BY chamado_em",
                            (ini, fim)):
        soma += u or 0
        if soma >= COTA_DIA:
            return t
    return None


def _acaba_em(base, faixas, agenda, a, b, limite):
    """
    O instante (epoch) em que o gasto do dia chega ao limite, pelo previsto.
    `base`: ja gasto em `a`; cada faixa (ini, fim, unidades) gasta por igual
    entre ini e fim; a leitura da agenda, por igual de `a` ao fim do dia `b`.
    None: cabe no dia.
    """
    if base >= limite:
        return a

    def gasto_ate(t):
        g = base + agenda * min(1.0, max(0.0, (t - a) / (b - a)))
        for i, f, u in faixas:
            g += u * min(1.0, max(0.0, (t - i) / (f - i)))
        return g

    pontos = sorted({a, b, *(x for i, f, _ in faixas for x in (i, f))})
    ta, ga = pontos[0], gasto_ate(pontos[0])
    for t in pontos[1:]:
        g = gasto_ate(t)
        if g >= limite:
            t_lim = ta + (t - ta) * ((limite - ga) / (g - ga) if g > ga else 0)
            # passa so depois da virada do dia: o que sobra conta no dia seguinte
            return t_lim if t_lim < b else None
        ta, ga = t, g
    return None


def _iso(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds") if epoch is not None else None


def cota_por_dia(con, e: Escopo | None = None):
    """
    O que as lives escolhidas devem gastar em cada dia de cota, contra o
    limite diario: soma estimada, quantas ao mesmo tempo no pior momento e,
    no dia de hoje, o que ja foi gasto. Estimativa = duracao mediana das
    lives do canal x unidades/hora medidas nas coletas do canal (testada
    contra "lives parecidas" em 20/12/2026 e ainda a melhor; ver _resto).
    Tambem diz quando a capacidade acabou (hoje) ou deve acabar e, para
    cada live, se ela cabe: "sim", "parte" (acaba no meio dela) ou "nao".
    """
    cache, dias = {}, {}
    agora = datetime.now(timezone.utc)
    n_canais = con.execute("SELECT COUNT(*) FROM canal WHERE acompanhado = 1 AND removido_em IS NULL").fetchone()[0]
    hoje = _dia_cota(agora.isoformat())
    for k in range(DIAS_DE_CAPACIDADE):
        dias.setdefault((datetime.fromisoformat(hoje) + timedelta(days=k)).date().isoformat(), [])
    # o que as lives acompanhadas agora ainda devem gastar ate o fim (so hoje, sem nome)
    em_curso, faixas_curso = 0, []
    for o in con.execute("""SELECT canal_id, inicio_real, coleta_inicio FROM live
                            WHERE coleta_inicio IS NOT NULL AND coleta_fim IS NULL AND status = 'ao_vivo'"""):
        _, _, un_h, _, _ = _estimar(con, o["canal_id"], cache)
        desde = yt.parse_ts(o["inicio_real"] or o["coleta_inicio"])
        passou = (agora - desde).total_seconds() if desde else 0
        resto = _resto(con, o["canal_id"], passou, cache)
        custo = round(un_h * resto / 3600)
        em_curso += custo
        faixas_curso.append((agora.timestamp(), agora.timestamp() + resto, custo))
    for o in _escolhidas_agendadas(con):
        ini = yt.parse_ts(o["agendada_para"])
        # agendada que ja passou da hora e nao subiu: nao reserva cota
        if not ini or ini < agora - timedelta(hours=1) or _nao_vai_subir(con, o):
            continue
        dur, _, _, _, custo = _estimar(con, o["canal_id"], cache)
        d = dias.setdefault(_dia_cota(o["agendada_para"]), [])
        # a cota e uma so para todas as contas: o total conta tudo, mas a
        # coleta de outra conta entra sem titulo nem canal
        ve = e is None or e.live(o["video_id"], o["canal_id"])
        # atrasada: ainda vai comecar, a partir de agora
        comeca = max(ini, agora)
        d.append({"id": o["video_id"] if ve else "", "titulo": o["titulo"] if ve else None, "canal": o["canal"] if ve else "",
                  "agendada_para": o["agendada_para"], "custo": custo,
                  "fim_estimado": (ini + timedelta(seconds=dur)).isoformat(timespec="seconds"),
                  "_faixa": (comeca.timestamp(), comeca.timestamp() + dur, custo)})
    saida = []
    for dia in sorted(dias):
        lives = sorted(dias[dia], key=lambda x: x["agendada_para"])
        # pico de simultaneas: varre inicios e fins
        eventos = sorted([(yt.parse_ts(x["agendada_para"]), 1) for x in lives]
                         + [(yt.parse_ts(x["fim_estimado"]), -1) for x in lives], key=lambda e: (e[0], e[1]))
        cur = pico = 0
        pico_em = None
        for t, dlt in eventos:
            cur += dlt
            if cur > pico:
                pico, pico_em = cur, t.isoformat(timespec="seconds")
        gasto = gasto_no_dia(con, dia) if dia == hoje else 0
        curso = em_curso if dia == hoje else 0
        estimado = sum(x["custo"] for x in lives)
        # agenda: o que falta do dia (hoje) ou o dia inteiro
        resto = 1.0
        if dia == hoje:
            pt = _pacifico(agora)
            resto = 1 - (pt.hour * 3600 + pt.minute * 60) / 86400
        agenda = round(n_canais * AGENDA_DIA_POR_CANAL * resto)
        total = estimado + gasto + curso + agenda
        # quando a capacidade acaba: a de hoje pode ja ter acabado; senao, a conta do previsto
        a, b = (yt.parse_ts(x).timestamp() for x in limites_do_dia(dia))
        acabou = esgotou_em(con, dia) if dia == hoje else None
        acaba = None
        if not acabou and total > COTA_DIA:
            faixas = [x["_faixa"] for x in lives] + (faixas_curso if dia == hoje else [])
            acaba = _acaba_em(gasto, faixas, agenda, agora.timestamp() if dia == hoje else a, b, COTA_DIA)
        corte = yt.parse_ts(acabou).timestamp() if acabou else acaba
        for x in lives:
            i, f, _ = x.pop("_faixa")
            x["cabe"] = "sim" if corte is None or f <= corte else "nao" if i >= corte else "parte"
        saida.append({"dia": dia, "lives": lives, "estimado": estimado, "gasto": gasto, "em_curso": curso, "agenda": agenda,
                      "total": total, "limite": COTA_DIA,
                      "esgotou_em": acabou, "acaba_em": _iso(acaba),
                      "pico_simultaneas": pico, "pico_em": pico_em})
    return saida


@router.get("/cota/previsao")
def previsao_cota(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return {"dias": cota_por_dia(con, e)}


@router.get("/lives/{video_id}/previsao")
def previsao(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """
    Custo estimado de uma live agendada e o dia de capacidade dela, como a
    Agenda o mostra (com o que ja foi gasto, a hora em que acaba e se ela cabe).
    `reservado` e `outras` ficam para quem ainda le a conta antiga.
    """
    l = _live_ou_404(con, video_id)
    dur, dur_do_canal, un_h, medido, custo = _estimar(con, l["canal_id"], {})
    dia = _dia_cota(l["agendada_para"])
    outras = []
    if dia:
        cache = {}
        for o in _escolhidas_agendadas(con):
            if o["video_id"] != video_id and _dia_cota(o["agendada_para"]) == dia and not _nao_vai_subir(con, o):
                outras.append({"id": o["video_id"], "titulo": o["titulo"], "canal": o["canal"],
                               "agendada_para": o["agendada_para"], "custo": _estimar(con, o["canal_id"], cache)[4]})
    outras.sort(key=lambda o: o["agendada_para"])
    r = _resumo(con, l)
    escolhida = bool(r and r["coletar"])
    # que o YouTube tirou do ar, ou cujo conteudo foi para outro link, tambem nao
    fora = l["status"] == "agendada" and _nao_vai_subir(con, l)
    # nao escolhida nao reserva cota: o custo mostra quanto custaria
    reservado = (custo if escolhida and not fora else 0) + sum(o["custo"] for o in outras)
    o_dia = next((d for d in cota_por_dia(con, e) if d["dia"] == dia), None)
    cabe = next((x["cabe"] for x in (o_dia or {}).get("lives", []) if x["id"] == video_id), None)
    return {
        "escolhida": escolhida, "fora": fora,
        "unidades_hora": un_h, "unidades_hora_medida": medido,
        "duracao_estimada_s": dur, "duracao_do_canal": dur_do_canal,
        "custo": custo, "cota_dia": COTA_DIA, "dia_cota": dia,
        "outras": outras, "reservado": reservado,
        "dia": o_dia, "cabe": cabe,
    }


class Escolha(BaseModel):
    coletar: bool | None  # None: volta a seguir o modo do canal


@router.put("/lives/{video_id}/coletar")
def escolher(video_id: str, corpo: Escolha, con: sqlite3.Connection = Depends(conexao)):
    """
    Marca a live para coletar ou nao. Vale para agendada e para live no ar
    sem coletor ("Coletar agora": o servico sobe o coletor no proximo ciclo).
    Live encerrada ou com coleta feita nao muda: a escolha so faz sentido
    antes de o chat acabar.
    """
    video_id = trechos.separar(video_id)[0]
    l = _live_ou_404(con, video_id)
    if l["coleta_inicio"] and not l["coleta_fim"]:
        if corpo.coletar is False:
            raise HTTPException(409, "A coleta já está rodando. Use \"Encerrar coleta\" para parar.")
    elif l["status"] not in ("agendada", "ao_vivo"):
        raise HTTPException(409, "Esta transmissão já terminou: não dá mais para escolher coletar.")
    v = None if corpo.coletar is None else int(corpo.coletar)
    # "Coletar agora" depois de um "Encerrar coleta": a escolha nova vale
    limpa = ", parar_pedido_em = NULL" if corpo.coletar else ""
    con.execute(f"UPDATE live SET coletar = ?{limpa} WHERE video_id = ?", (v, video_id))
    con.commit()
    return _resumo(con, _live_ou_404(con, video_id))


# ------------------------------------------------------- live pelo link

# O que "Ler" trouxe fica aqui alguns minutos: confirmar nao gasta outra unidade.
_lidas: dict[str, tuple[datetime, dict]] = {}
LIDA_VALE = timedelta(minutes=15)


class Descarte(BaseModel):
    motivo: str


@router.put("/lives/{video_id}/descarte")
def descartar(video_id: str, corpo: Descarte, con: sqlite3.Connection = Depends(conexao)):
    """
    Descarta a coleta (live, trecho ou video inteiro): ela sai das listas,
    das comparacoes, do ranking e dos totais do canal. Reversivel: o dado
    bruto fica, e DELETE restaura.
    """
    l = _live_ou_404(con, video_id)
    # o video inteiro nao e linha da lista: vale se algum trecho dele foi coletado
    linhas = [d for d in lives_do_canal(con, l["canal_id"]) if video_id in (d["video_id"], d.get("_pai"))]
    if not any(d["estado"] in ("coletada", "parcial") for d in linhas):
        raise HTTPException(409, "Só uma coleta encerrada pode ser descartada.")
    motivo = corpo.motivo.strip()[:200]
    if not motivo:
        raise HTTPException(422, "Diga o motivo do descarte.")
    con.execute("INSERT OR REPLACE INTO descarte (id, motivo, em) VALUES (?,?,?)",
                (video_id, motivo, datetime.now(timezone.utc).isoformat(timespec="seconds")))
    con.commit()
    return {"id": video_id, "descartada": True}


@router.delete("/lives/{video_id}/descarte")
def restaurar(video_id: str, con: sqlite3.Connection = Depends(conexao)):
    """Desfaz o descarte. Descarte do video inteiro so sai pelo id do video."""
    if not con.execute("DELETE FROM descarte WHERE id = ?", (video_id,)).rowcount:
        pai = trechos.separar(video_id)[0]
        if pai != video_id and con.execute("SELECT 1 FROM descarte WHERE id = ?", (pai,)).fetchone():
            raise HTTPException(409, "Esta coleta foi descartada junto com o vídeo inteiro: restaure pelo vídeo inteiro.")
        raise HTTPException(409, "Esta coleta não está descartada.")
    con.commit()
    return {"id": video_id, "descartada": False}


class Link(BaseModel):
    link: str


def _ler_video(con, video_id):
    if not config.API_KEY:
        raise HTTPException(503, "YT_API_KEY não configurada no .env do servidor.")
    try:
        itens = yt.videos(con, [video_id])
    except yt.ErroCota:
        raise HTTPException(503, "A cota diária da API do YouTube acabou. Tente de novo amanhã.")
    except (yt.ErroAPI, yt.ErroRede) as e:
        raise HTTPException(502, f"O YouTube não respondeu: {e}")
    if not itens:
        raise HTTPException(404, "Não achei esse vídeo. Ele pode ser privado ou ter sido apagado.")
    item = itens[0]
    lsd = item.get("liveStreamingDetails")
    if not lsd:
        raise HTTPException(422, "Esse link é de um vídeo comum, não de uma transmissão ao vivo.")
    if lsd.get("actualEndTime"):
        raise HTTPException(409, "Essa transmissão já acabou. O chat só pode ser coletado enquanto a live está no ar.")
    _lidas[video_id] = (datetime.now(timezone.utc), item)
    return item


@router.post("/lives/link/ler")
def ler_link(corpo: Link, con: sqlite3.Connection = Depends(conexao)):
    """O que o link e, antes de confirmar: titulo, canal, horario. 1 unidade."""
    video_id = acompanhamento.id_do_link(corpo.link)
    if not video_id:
        raise HTTPException(422, "Não reconheci o link. Cole o endereço da live no YouTube (watch?v=…, youtu.be/… ou /live/…).")
    item = _ler_video(con, video_id)
    snip, lsd = item.get("snippet", {}), item["liveStreamingDetails"]
    c = con.execute("SELECT acompanhado, removido_em FROM canal WHERE canal_id=?", (snip.get("channelId"),)).fetchone()
    ja = con.execute("SELECT coletar, avulsa FROM live WHERE video_id=?", (video_id,)).fetchone()
    return {
        "id": video_id,
        "titulo": snip.get("title"),
        "canal": snip.get("channelTitle"),
        "canal_acompanhado": bool(c and c["acompanhado"] and not c["removido_em"]),
        "agendada_para": lsd.get("scheduledStartTime"),
        "no_ar": bool(lsd.get("actualStartTime")),
        "ja_marcada": bool(ja and ja["coletar"]),
    }


@router.post("/lives/link", status_code=201)
def coletar_link(corpo: Link, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """
    Marca a live do link para coleta. Canal nao acompanhado nao vira canal da
    lista nem ocupa slot: o servico acompanha so esta live.
    """
    video_id = acompanhamento.id_do_link(corpo.link)
    if not video_id:
        raise HTTPException(422, "Não reconheci o link.")
    lida = _lidas.pop(video_id, None)
    if lida and datetime.now(timezone.utc) - lida[0] <= LIDA_VALE:
        item = lida[1]
    else:
        item = _ler_video(con, video_id)
        _lidas.pop(video_id, None)
    try:
        avulsa = acompanhamento.coletar_avulsa(con, item)
    except yt.ErroCota:
        raise HTTPException(503, "A cota diária da API do YouTube acabou. Tente de novo amanhã.")
    if not e.admin:
        con.execute("INSERT OR IGNORE INTO live_acesso (usuario, video_id, em) VALUES (?, ?, ?)",
                    (e.usuario, video_id, db.agora()))
        con.commit()
    return {"id": video_id, "avulsa": avulsa}


@router.get("/lives/{video_id}/secoes/{secao}")
def secao(video_id: str, secao: str, versao: str = "interna", con: sqlite3.Connection = Depends(conexao)):
    """
    Uma secao da aba Dados. `versao=publica` tira texto de chat e qualquer
    identificador de autor: e a mesma projecao que o link publico usa.
    """
    _live_ou_404(con, video_id)
    f = secoes.SECOES.get(secao)
    if not f:
        raise HTTPException(404, f"seção desconhecida: {secao}")
    if versao not in ("interna", "publica"):
        raise HTTPException(422, "versao é 'interna' ou 'publica'")
    return secoes.ler(con, video_id, secao, versao)


@router.post("/lives/{video_id}/encerrar", status_code=202)
def encerrar(video_id: str, con: sqlite3.Connection = Depends(conexao)):
    """
    Pede ao coletor que encerre. Ele confere o pedido a cada volta do loop,
    fecha o banco e calcula a cobertura; o que ja foi capturado fica.
    """
    video_id = trechos.separar(video_id)[0]  # trecho: o coletor e do video inteiro
    l = _live_ou_404(con, video_id)
    if not l["coleta_inicio"] or l["coleta_fim"]:
        raise HTTPException(409, "não há coleta em andamento nesta transmissão")
    con.execute("UPDATE live SET parar_pedido_em=? WHERE video_id=?", (datetime.now(timezone.utc).isoformat(timespec="seconds"), video_id))
    con.commit()
    return {"pedido": True}


class Divisao(BaseModel):
    # segundos desde o inicio do video; [] = sem divisao; None = automatica
    cortes: list[int] | None
    # nome de cada parte, na ordem (a 1a comeca no inicio); vazio = o titulo do link naquela hora
    nomes: list[str | None] | None = None


@router.get("/lives/{video_id}/divisao")
def ver_divisao(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """
    O que a janela "Quando a live mudou" precisa para marcar ou ajustar a
    troca: as partes de agora, os titulos que o link teve e a curva de
    audiencia do link inteiro, para escolher a hora no grafico.
    """
    v = trechos.separar(video_id)[0]
    l = _live_ou_404(con, v)
    ts = trechos.trechos(con, l)
    s = serie(con, v)
    dur = l["duracao_segundos"] or (s["t"][-1] if s and s["t"] else None)
    return {
        "video_id": v, "inicio": l["inicio_real"], "duracao_s": dur,
        "automatico": trechos._gravado(con, v)[0] is None,
        "partes": [{"ini": t["ini"], "nome": t["nome"], "titulo": t["titulo_yt"]} for t in ts]
        or [{"ini": 0, "nome": None, "titulo": l["titulo"]}],
        "titulos": [{"t": o, "titulo": t} for o, t in trechos._titulos(con, l)],
        "serie": {"t": s["t"], "esp": s["esp"]} if s else None,
        "pode": e.gerencia(l["canal_id"]),
        "parte_min_s": trechos.CORTE_MIN,
    }


@router.put("/lives/{video_id}/divisao")
def dividir(video_id: str, corpo: Divisao, con: sqlite3.Connection = Depends(conexao)):
    """
    Marca ou ajusta onde o video se divide em partes (trechos), e o nome de
    cada uma. O dado bruto nao muda: o corte so diz que janela de tempo cada
    transmissao le. So quem adicionou o canal (e o admin): api/escopo.py.
    """
    video_id = trechos.separar(video_id)[0]
    l = _live_ou_404(con, video_id)
    if not l["inicio_real"] or not l["coleta_inicio"]:
        raise HTTPException(409, "Só dá para dividir uma live que começou e foi coletada.")
    dur = l["duracao_segundos"]
    if corpo.cortes is not None:
        cortes = sorted(corpo.cortes)  # repetido vira parte de 0 s e cai na regra do minimo
        if any(c <= 0 or (dur and c >= dur) for c in cortes):
            raise HTTPException(422, "A troca precisa cair dentro da transmissão.")
        limites = [0] + cortes + ([dur] if dur else [])
        if any(b - a < trechos.CORTE_MIN for a, b in zip(limites, limites[1:])):
            raise HTTPException(422, f"Cada parte precisa ter pelo menos {trechos.CORTE_MIN // 60} minutos.")
        if corpo.nomes is not None and len(corpo.nomes) != len(cortes) + 1:
            raise HTTPException(422, "Um nome para cada parte.")
        if any(n and len(n.strip()) > 80 for n in corpo.nomes or []):
            raise HTTPException(422, "Nome de parte com até 80 letras.")
        # os nomes vem na ordem das partes como a pessoa mandou: ordena junto com os cortes
        if corpo.nomes is not None:
            pares = sorted(zip(corpo.cortes, corpo.nomes[1:]))
            corpo.nomes = [corpo.nomes[0]] + [nm for _, nm in pares]
            corpo.cortes = [c for c, _ in pares]
    trechos.gravar(con, video_id, corpo.cortes, corpo.nomes)
    return {"trechos": [{"id": f"{video_id}{trechos.SEP}{t['n']}", **t} for t in trechos.trechos(con, l)]}
