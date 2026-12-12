"""
A pagina de uma live coletada: "o que aconteceu", com tudo o que a coleta
mede, em numeros e graficos, sem texto interpretando (decidido com o Erik em
04/12/2026 e refeito em 07/12, quando a pagina ficou simples demais e so o
relatorio da Fama mostrava tom, palavras e pessoas).

Secoes: Audiencia, Conversa, Momentos, Enquetes, Publico, Depois da live e,
quando o canal trocou o que passava no mesmo link, Quando a live mudou. O
relatorio da Fama e "o que significa": resumo, comparacao com lives
parecidas e o assunto de cada momento (api/relatorios.py).

Os numeros que tambem aparecem no Acervo e no Comparar saem da ficha
(api/ficha.py), para a mesma live dizer o mesmo numero em toda tela. A
escolha dos momentos e a mesma do relatorio da Fama.
"""
import time
from contextlib import closing
from datetime import timedelta

from collector import db, yt

from . import ficha, secoes, trechos
from .transmissoes import LIMIAR_PARCIAL, coleta_aberta, serie as serie_live

# pico de reacao conta a partir de 1,5 vez o normal da live
MIN_VEZES = 1.5
# dois momentos a menos de 10 min sao o mesmo (uma sequencia de penaltis): fica o maior
JUNTOS = 600
# o pico do chat no minuto do recorde de audiencia vira o proprio recorde
MESMO_MINUTO = 60


def selecionar_momentos(lista, recordes, n_picos=3, n_quedas=2):
    """
    Os momentos para assistir, na ordem do tempo: as maiores quedas de
    audiencia, os maiores picos de reacao e o recorde de audiencia.

    O pico de reacao e medido em vezes o normal da live, nao pelo desvio
    (magnitude), que exagera no comeco, quando a media movel ainda e baixa.
    """
    quedas = []
    for x in sorted((x for x in lista if x["tipo"] == "queda_audiencia"), key=lambda x: -x["magnitude"]):
        if len(quedas) < n_quedas and all(abs(x["t"] - q["t"]) >= JUNTOS for q in quedas):
            quedas.append(x)
    picos = []
    for x in sorted((x for x in lista if x["tipo"] == "pico_chat"), key=lambda x: -(x["vezes_mediana"] or 0)):
        if (len(picos) < n_picos and (x["vezes_mediana"] or 0) >= MIN_VEZES
                and all(abs(x["t"] - p["t"]) >= JUNTOS for p in picos)):
            picos.append(x)
    sel = sorted(quedas + picos, key=lambda x: x["t"])
    rec, rec_chat = recordes.get("audiencia"), recordes.get("chat")
    if rec:
        junto = [x for x in sel if x["tipo"] == "pico_chat" and abs(x["t"] - rec["t"]) <= MESMO_MINUTO]
        sel = [x for x in sel if x not in junto]
        sel.append({
            "t": rec["t"], "tipo": "recorde", "espectadores": rec["valor"],
            "chat_junto": rec_chat["valor"] if rec_chat and abs(rec_chat["t"] - rec["t"]) <= MESMO_MINUTO else None,
            # as palavras do pico de reacao que ele absorveu
            "palavras": (junto[0].get("palavras") or []) if junto else [],
        })
        sel.sort(key=lambda x: x["t"])
    return sel


def _ficha(con, video_id, todas):
    """A ficha da live; a descartada nao tem (saiu do ranking), entao e calculada na hora."""
    f = next((x for x in todas if x["id"] == video_id), None)
    return f or ficha.da_live(con, video_id)


def _enquetes(con, video_id):
    ini_trecho = trechos.inicio_no_video(con, video_id)
    out = []
    for e in secoes.comunidade(con, video_id, "publica")["enquetes"]:
        if not e["detalhe"]:
            continue
        ops = sorted(e["opcoes"] or [], key=lambda o: -(o.get("votos") or 0))
        tot = e["total"] or sum(o.get("votos") or 0 for o in ops)
        out.append({"t": e["t"], "pergunta": e["pergunta"], "votos": tot or None,
                    "link": trechos.link_youtube(video_id, e["t"], ini_trecho) if e["t"] is not None else None,
                    "opcoes": [{"texto": (o.get("texto") or "").strip(),
                                "pct": round(100 * (o.get("votos") or 0) / tot, 1) if tot else None} for o in ops]})
    return out


# antes e depois de uma mudanca: a media dos 5 min de cada lado, sem o minuto da troca
LADO = (60, 360)


def _mudou(video_id, todas):
    """
    Quando a live mudou: o canal trocou o titulo do link no meio da
    transmissao e passou outra coisa no mesmo video, com quem ja estava
    assistindo (a CazeTV emenda o pos-jogo, um compacto, o jogo seguinte).
    Cada parte e um trecho (api/trechos.py); sem trechos, None. Pedido do
    Erik em 07/12/2026, para ver a outra parte na mesma pagina.

    Le o link inteiro numa conexao propria: a desta pagina pode estar com as
    visoes de um trecho so (trechos.preparar). A serie vem antes de qualquer
    ficha, que tambem prepara trechos na conexao em que roda.
    """
    v, n = trechos.separar(video_id)
    with closing(db.conectar(multithread=True)) as c:
        l = c.execute("SELECT * FROM live WHERE video_id=?", (v,)).fetchone()
        ts = trechos.trechos(c, l) if l else []
        if len(ts) < 2:
            return None
        s = serie_live(c, v)
    ini = yt.parse_ts(l["inicio_real"])
    fim_link = trechos._off(l, l["fim_real"]) if l["fim_real"] else None
    fichas = {f["id"]: f for f in todas}

    def iso(o):
        return (ini + timedelta(seconds=o)).isoformat(timespec="seconds") if o is not None else l["fim_real"]

    def media(a, b):
        xs = [e for t, e in zip(s["t"], s["esp"]) if a <= t < b and e is not None] if s else []
        return round(sum(xs) / len(xs)) if xs else None

    partes = []
    for t in ts:
        tid = f"{v}{trechos.SEP}{t['n']}"
        vals = (fichas.get(tid) or {}).get("valores") or {}
        fim = t["fim"] if t["fim"] is not None else fim_link
        partes.append({"id": tid, "n": t["n"], "titulo": t["titulo"], "inicio": iso(t["ini"]), "fim": iso(t["fim"]),
                       "duracao_s": fim - t["ini"] if fim is not None else None,
                       "pico": vals.get("pico"), "media": vals.get("media"), "mpm": vals.get("mpm"),
                       "pessoas": vals.get("pessoas"), "coletada": tid in fichas, "atual": tid == video_id,
                       "nomeada": bool(t["nome"])})
    cortes = [{"t": b["ini"], "de": a["titulo"], "para": b["titulo"],
               "antes": media(b["ini"] - LADO[1], b["ini"] - LADO[0]), "depois": media(b["ini"] + LADO[0], b["ini"] + LADO[1])}
              for a, b in zip(ts, ts[1:])]
    # no trecho, a pagina so tem a propria curva: a do link inteiro mostra a troca
    return {"inicio": l["inicio_real"], "link_inteiro": n is None, "partes": partes, "cortes": cortes,
            "serie": {"t": s["t"], "esp": s["esp"]} if s and n is not None else None}


# quando cada leitura depois da live devia acontecer, em segundos depois do fim
ALVO = {"+1 h": 3600, "+6 h": 21600, "+24 h": 86400, "+2 d": 172800, "+3 d": 259200, "+5 d": 432000, "+7 d": 604800}


def _atrasada(p):
    """Leitura feita bem depois da hora marcada (servico parado): a tela diz quando foi lida."""
    alvo, d = ALVO.get(p["rotulo"]), p.get("depois_s")
    return bool(alvo and d is not None and d > alvo * 1.5 and d - alvo > 3600)


def _visualizacoes(con, video_id, mudancas):
    d = secoes.depois(con, video_id, "publica")
    por = {p["rotulo"]: p for p in d["pontos"]}
    likes = con.execute(
        """SELECT likes FROM video_snapshot WHERE video_id = ? AND likes IS NOT NULL
           ORDER BY coletado_em DESC LIMIT 1""", (trechos.separar(video_id)[0],)).fetchone()
    pontos = []
    for p in d["pontos"]:
        if p["views"] is None:
            continue
        # o servico parado fez varios pontos atrasados de uma vez (+24 h e +7 d no
        # mesmo minuto): fica um, com o rotulo mais perto da hora em que foi lido
        if pontos and p["coletado_em"] and pontos[-1]["_em"] and \
                abs((yt.parse_ts(p["coletado_em"]) - yt.parse_ts(pontos[-1]["_em"])).total_seconds()) < 600:
            pontos.pop()
        pontos.append({"rotulo": p["rotulo"], "views": p["views"], "lida_em": p["coletado_em"] if _atrasada(p) else None,
                       "_em": p["coletado_em"]})
    for p in pontos:
        del p["_em"]
    h24 = por.get("+24 h") or {}
    return {
        "ao_fim": (por.get("ao fim") or {}).get("views"),
        "h24": h24.get("views"),
        "h24_lida_em": h24.get("coletado_em") if h24.get("views") is not None and _atrasada(h24) else None,
        "d7": (por.get("+7 d") or {}).get("views"),
        # a leitura mais recente, enquanto a de 24 h nao chegou
        "ultima": next((p["views"] for p in reversed(d["pontos"]) if p["views"] is not None), None),
        "pontos": pontos,
        "curtidas": likes["likes"] if likes else None,
        "comentarios": d["comentarios"],
        "mudancas": [{"t": m["t"], "tipo": m["tipo"], "depois_da_live": m["depois_da_live"]} for m in mudancas],
        "video_inteiro": d["video_inteiro"],
    }


def _publico(pes, apo):
    membros = next((c["pessoas"] for c in pes.get("composicao") or [] if c["tipo"] == "membros"), 0)
    return {
        "faixas": pes.get("faixas") or [],
        "uma_vez_pct": (pes.get("uma_vez") or {}).get("pct"),
        "top10": pes.get("top10pct"),
        "membros_no_chat": membros,
        "voltaram": {"pct": pes["voltaram"]["pct"], "n": pes["voltaram"]["n"]} if pes.get("voltaram") else None,
        "novos_membros": apo.get("novos_membros") or 0,
        "total_brl": apo.get("total_brl") or 0,
        "superchats": apo.get("superchats") or 0,
        "presentes": (apo.get("presentes") or {}).get("assinaturas") or 0,
    }


# pagina pronta por live, com a assinatura da ficha (fim da coleta, leituras de
# depois, corte): o tom e as palavras percorrem o chat inteiro, ~2,5 s em 64 mil mensagens
_cache: dict[tuple[str, bool], tuple[str, dict, float]] = {}
# com a coleta aberta a assinatura muda a cada chamada ao YouTube: a pagina
# (o link inteiro, ~30 s com 70 mil mensagens) vale por este tempo. 09/12/2026.
VALE_NO_AR = 120


def calcular(con, video_id, publica=False):
    """
    `publica`: a projecao do link publico, sem palavras nem emojis do chat
    (so agregados, como o resto da pagina publica).
    """
    ass = ficha._assinatura(con, video_id)
    hit = _cache.get((video_id, publica))
    if hit and (hit[0] == ass or (time.monotonic() - hit[2] < VALE_NO_AR and coleta_aberta(con, video_id))):
        return hit[1]
    out = _calcular(con, video_id, publica)
    if len(_cache) > 300:
        _cache.clear()
    _cache[(video_id, publica)] = (ass, out, time.monotonic())
    return out


def _calcular(con, video_id, publica):
    # as fichas de todas as lives, uma vez so: a pagina le a desta, o botao de
    # comparar e as partes do mesmo link
    todas = ficha.todas(con)
    f = _ficha(con, video_id, todas)
    # a ficha calcula outras lives na mesma conexao: as visoes do trecho
    # precisam ser refeitas para esta
    trechos.preparar(con, video_id)
    v = (f or {}).get("valores") or {}
    l = con.execute("SELECT * FROM live WHERE video_id = ?", (video_id,)).fetchone()
    ini_trecho = trechos.inicio_no_video(con, video_id)
    s = serie_live(con, video_id)
    versao = "publica" if publica else "interna"
    mom = secoes.momentos(con, video_id, versao)
    pes = secoes.pessoas(con, video_id, "publica")
    apo = secoes.apoio(con, video_id, "publica")
    conv = secoes.conversa(con, video_id, versao)
    mod = secoes.moderacao(con, video_id, "publica")
    vid = secoes.video(con, video_id, "publica")

    recorde = mom["recordes"]["audiencia"] or {}
    pico_t = recorde.get("t")
    # sem ficha (o link inteiro de um link dividido em partes): da serie, com a mesma conta
    esp = [x for x in (s["esp"] if s else []) if x is not None]
    pico = v.get("pico") if f else recorde.get("valor")
    media = v.get("media") if f else (round(sum(esp) / len(esp)) if esp else None)
    mpm = v.get("mpm") if f else (round(sum(s["mpm"]) / len(s["mpm"]), 1) if s and s["mpm"] else None)
    pessoas = v.get("pessoas") if f else pes.get("pessoas")
    # a ultima leitura de audiencia da coleta
    fim_i = next((i for i in range(len(s["esp"]) - 1, -1, -1) if s["esp"][i] is not None), None) if s else None
    hor = vid["horarios"]

    def link(t):
        return trechos.link_youtube(video_id, t, ini_trecho)

    lista = []
    for x in selecionar_momentos(mom["lista"], mom["recordes"]):
        base = {"t": x["t"], "tipo": x["tipo"], "link": link(x["t"]), "palavras": (x.get("palavras") or [])[:4]}
        if x["tipo"] == "recorde":
            lista.append(base | {"espectadores": x["espectadores"], "chat_junto": x["chat_junto"]})
        elif x["tipo"] == "queda_audiencia":
            lista.append(base | {"queda_pct": round(100 * x["magnitude"]), "espectadores": x["espectadores"]})
        else:
            lista.append(base | {"msgs": x["msgs"], "vezes": x["vezes_mediana"], "espectadores": x["espectadores"]})

    acomp = v.get("acompanhada")
    tem_chat = bool(pes.get("disponivel") and conv.get("disponivel"))
    return {
        "id": video_id,
        "inicio": l["inicio_real"],
        "audiencia": {
            "pico": pico, "pico_t": pico_t, "media": media,
            "ao_fim": s["esp"][fim_i] if fim_i is not None else None,
            "ao_fim_t": s["t"][fim_i] if fim_i is not None else None,
            # trecho: o horario e a duracao sao do trecho, nao do video
            "atraso_s": hor["atraso_s"] if not (f and f["trecho"]) else None,
            "duracao_s": v.get("duracao") or hor["duracao_s"],
        },
        "conversa": {
            "pessoas": pessoas,
            "mensagens": v.get("mensagens") if f else pes.get("mensagens"),
            # "1 em cada N espectadores escreveu": o mesmo numero da participacao, dito de outro jeito
            "mpm": mpm,
            "mediana_mpm": mom["mediana_mpm"],
            "perguntas_pct": (conv.get("perguntas") or {}).get("pct"),
            "idiomas": conv.get("idiomas", [])[:3],
            "tom": conv.get("tom"),
            "palavras": (conv.get("palavras") or [])[:10],
            # os emojis proprios do canal (":face-blue-smiling:") nao desenham fora do YouTube
            "emojis": [x for x in conv.get("emojis") or [] if not x["e"].startswith(":")][:5],
            "marcas": [{"marca": m["marca"], "n": m["n"]} for m in (conv.get("marcas") or [])[:5]],
            "moderacao": {k: mod[k] for k in ("apagadas", "suspensoes", "banimentos", "moderadores")} if mod["eventos"] else None,
        } if tem_chat else None,
        "momentos": {
            # todos os picos de reacao detectados (a mesma conta do Acervo); a lista traz os maiores
            "picos": v.get("momentos"),
            "mediana_mpm": mom["mediana_mpm"],
            "lista": lista,
            "enquetes": _enquetes(con, video_id),
        },
        "publico": _publico(pes, apo) if tem_chat else None,
        "visualizacoes": _visualizacoes(con, video_id, vid["mudancas"]),
        # so a live que esta no Comparar (coleta encerrada, nao descartada, nao o link inteiro dividido) ganha o botao
        "comparavel": any(x["id"] == video_id for x in todas),
        "mudou": _mudou(video_id, todas),
        "coleta": {
            "acompanhada": acomp,
            "parcial": bool(f["parcial"]) if f else (acomp is not None and acomp < LIMIAR_PARCIAL),
            "trecho": bool(f and f["trecho"]),
            "trecho_n": f.get("trecho_n") if f else None,
            "minutos": len(s["t"]) if s else None,
            "minutos_sem_leitura": sum(1 for x in s["esp"] if x is None) if s else None,
        },
    }
