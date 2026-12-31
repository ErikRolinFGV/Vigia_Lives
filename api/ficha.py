"""
Ficha da transmissao: os mesmos numeros, do mesmo jeito, para toda live
coletada. E a base da comparacao entre lives (e, depois, do dossie por
modelo e do chatbot): quem compara le daqui, nunca recalcula por conta.

Regras de comparacao:
  - total (pico, mensagens, apoio...) de coleta PARCIAL nao entra no
    ranking: mede a janela coletada, nao a live. A taxa (por minuto, por
    espectador) entra;
  - numero do video inteiro (views, comentarios) aparece uma vez por video, na
    parte de maior audiencia: o YouTube nao separa views por parte, e o
    compacto levava as 25 milhoes do jogo (30/12/2026);
  - a parte que so recebeu o publico da anterior nao tem pico (trechos.heranca);
  - coleta com menos de JANELA_MINIMA nao entra em ranking nenhum: uma
    taxa medida em 21 s (CNN Madrugada, 140 msg/min) e ruido;
  - com poucas lives, a comparacao e posicao e faixa (menor, mediana,
    maior), nao media com pretensao estatistica.

Nenhum texto de chat e nenhum autor entra na ficha: so agregados.
"""
import json
import statistics

from . import dossie, secoes, tipos, trechos
from .transmissoes import LIMIAR_PARCIAL, lives_do_canal, serie as serie_live

VERSAO = "ficha-v3"
JANELA_MINIMA = 15 * 60

# chave, grupo, rotulo, formato, escopo, descricao
# escopo: total (fora do ranking em coleta parcial), taxa, video (so na parte
# principal do video), contexto (mostrado, nao ranqueado)
METRICAS = [
    # nomes e descricoes para leigos, iguais aos da pagina da live (07/12/2026); a Fama le os mesmos
    ("pico", "audiencia", "Pico de espectadores", "int", "total", "O maior número de pessoas assistindo ao mesmo tempo, no tempo acompanhado."),
    ("recebeu", "audiencia", "Recebeu da parte anterior", "int", "contexto", "Quantas pessoas já assistiam quando esta parte começou, vindas do que passava antes no mesmo link. Aparece no lugar do pico quando a audiência não passou disso depois."),
    ("ficaram", "audiencia", "Audiência 15 min depois da troca", "pct", "contexto", "Quanto da audiência recebida da parte anterior ainda assistia 15 minutos depois da troca."),
    ("media", "audiencia", "Média de espectadores", "int", "taxa", "Quantas pessoas assistiam, em média, a cada minuto da live."),
    ("ao_fim", "audiencia", "Espectadores no fim", "int", "total", "Quantas pessoas assistiam na última leitura de audiência da live."),
    ("pico_em", "audiencia", "Tempo até o pico", "dur", "contexto", "Quanto tempo depois do início da live veio o pico de espectadores."),
    ("crescimento", "audiencia", "Crescimento da audiência", "x", "taxa", "Espectadores no fim ÷ espectadores no começo (média dos primeiros e dos últimos minutos acompanhados). Acima de 1× a audiência cresceu."),
    ("mensagens", "conversa", "Mensagens no chat", "int", "total", "Mensagens escritas no chat durante a live, sem contar as ações da moderação."),
    ("pessoas", "conversa", "Escreveram no chat", "int", "total", "Pessoas diferentes que mandaram pelo menos uma mensagem no chat."),
    ("mpm", "conversa", "Mensagens por minuto", "dec1", "taxa", "Quantas mensagens o chat recebeu por minuto, no tempo acompanhado."),
    ("participacao", "conversa", "Espectadores que escreveram", "pct2", "taxa", "Pessoas que escreveram ÷ pico de espectadores. Não aparece nas telas da Lively (é difícil de entender); se perguntarem, diga como \"1 a cada N\": para cada N pessoas assistindo no pico, 1 escreveu no chat."),
    ("msgs_pessoa", "conversa", "Mensagens por pessoa", "dec1", "taxa", "Quantas mensagens, em média, cada pessoa que escreveu mandou."),
    ("concentracao", "conversa", "Chat nos picos de reação", "pct", "taxa", "Quanto das mensagens caiu nos minutos em torno dos picos de reação."),
    ("momentos", "conversa", "Picos de reação", "int", "total", "Vezes em que o chat ficou bem mais agitado que o normal da live."),
    ("apagadas", "conversa", "Mensagens apagadas", "pct1", "taxa", "Mensagens apagadas pela moderação, em % de todas as mensagens."),
    ("apoio_brl", "apoio", "Apoio pago", "brl", "total", "Super Chat e Super Sticker, convertidos para reais."),
    ("apoio_mil", "apoio", "Apoio por mil espectadores", "brl", "taxa", "Apoio pago para cada 1.000 pessoas no pico de espectadores."),
    ("novos_membros", "apoio", "Novos membros", "int", "total", "Pessoas que viraram membro do canal durante a live."),
    ("enquetes", "comunidade", "Enquetes", "int", "total", "Enquetes abertas no chat durante a live."),
    ("views_24h", "depois", "Visualizações em 24 h", "int", "video", "Visualizações do vídeo 24 horas depois do fim da live."),
    ("views_7d", "depois", "Visualizações em 7 dias", "int", "video", "Visualizações do vídeo 7 dias depois do fim da live."),
    ("curtidas_24h", "depois", "Curtidas em 24 h", "int", "video", "Curtidas do vídeo 24 horas depois do fim da live."),
    ("comentarios_24h", "depois", "Comentários em 24 h", "int", "video", "Comentários do vídeo 24 horas depois do fim da live."),
    ("duracao", "coleta", "Duração no ar", "dur", "contexto", "Do início ao fim da transmissão."),
    ("acompanhada", "coleta", "Live acompanhada", "pct1", "contexto", "Quanto do tempo da live a Lively acompanhou."),
]
GRUPOS = {"audiencia": "Audiência", "conversa": "Conversa", "apoio": "Apoio", "comunidade": "Comunidade",
          "depois": "Depois da live", "coleta": "Coleta"}

# os numeros do video, que so a parte principal leva
DO_VIDEO = [k for k, _, _, _, escopo, _ in METRICAS if escopo == "video"]

_cache: dict[str, tuple[str, dict]] = {}


# a ultima leitura de audiencia so e "ao fim" ate isto antes do fim da live
AO_FIM_ATE_S = 600

def esquecer(video_id):
    """
    Tira da memoria a ficha do video e das partes dele. A assinatura nao conta
    as mensagens (seria uma contagem por live a cada abertura do Acervo): quem
    descobre que a live mudou depois de assentada (api/pilares.py) chama isto.
    """
    v = video_id.split("~")[0]
    for k in [k for k in _cache if k == v or k.startswith(v + "~")]:
        _cache.pop(k, None)


def definicoes():
    return [{"chave": k, "grupo": g, "rotulo": r, "formato": f, "escopo": e, "descricao": d}
            for k, g, r, f, e, d in METRICAS]


def _assinatura(con, video_id):
    """Muda quando algo que a ficha le muda: fim da coleta, leituras de depois, corte."""
    v, n = trechos.separar(video_id)
    r = con.execute(
        """SELECT l.coleta_fim, l.status, l.duracao_segundos,
                  (SELECT COUNT(*) || MAX(coletado_em) FROM main.video_snapshot s WHERE s.video_id = l.video_id AND s.fase != 'durante'),
                  (SELECT atualizado_em FROM divisao d WHERE d.video_id = l.video_id),
                  (SELECT COUNT(*) FROM main.enquete e WHERE e.video_id = l.video_id),
                  (SELECT COUNT(*) FROM main.momento m WHERE m.video_id = l.video_id),
                  (SELECT COUNT(*) FROM janela_agregada j WHERE j.video_id = l.video_id),
                  (SELECT COUNT(*) FROM main.coleta_log g WHERE g.video_id = l.video_id)
           FROM main.live l WHERE l.video_id = ?""", (v,)).fetchone()
    vals = list(r or [])
    # parte que ja acabou num link ainda no ar (o jogo, com o pos-jogo no ar):
    # status, duracao e chamadas da coleta mudam a cada minuto, mas sao da
    # parte seguinte. Sem isso a pagina do jogo era refeita a cada abertura
    # (~30 s com 70 mil mensagens). 09/12/2026.
    if n is not None and vals and vals[0] is None and _parte_fechada(con, v, n):
        vals[1] = vals[2] = vals[8] = None
    return VERSAO + "|" + "|".join(str(x) for x in vals)


def _parte_fechada(con, v, n):
    l = con.execute("SELECT * FROM main.live WHERE video_id = ?", (v,)).fetchone()
    return bool(l) and any(t["n"] == n and t["fim"] is not None for t in trechos.trechos(con, l))


def _categoria(con, video_id):
    r = con.execute("""SELECT bruto FROM video_snapshot WHERE video_id=? AND bruto IS NOT NULL
                       ORDER BY coletado_em DESC LIMIT 1""", (video_id,)).fetchone()
    try:
        cid = (json.loads(r["bruto"]).get("snippet") or {}).get("categoryId") if r else None
    except ValueError:
        cid = None
    return cid, secoes.CATEGORIAS.get(cid, cid)


def _pos(con, video_id, rotulo):
    return con.execute("SELECT views, comentarios, likes FROM video_snapshot WHERE video_id=? AND fase='pos' AND rotulo=?",
                       (video_id, rotulo)).fetchone()


def calcular(con, video_id, resumo):
    """A ficha de uma live coletada. `resumo` e a linha dela em lives_do_canal."""
    trechos.preparar(con, video_id)
    m = dossie.metricas(con, video_id)
    s = m["serie"]
    janela_min = (m["janela_s"] or 0) / 60
    esp = [v for v in (s["esp"] if s else []) if v is not None]
    a = m["apoio"]
    pos24 = _pos(con, video_id, "+24 h")
    pos7 = _pos(con, video_id, "+7 d")
    # o minuto do pico e a ultima leitura, como na pagina da live (secoes.momentos)
    lidos = [(x, i) for i, x in enumerate(s["esp"]) if x is not None] if s else []
    pico_i = max(lidos)[1] if lidos else None
    fim_i = lidos[-1][1] if lidos else None
    # a ultima leitura so e "o fim" se chegou perto do fim da live: na acompanhada
    # em parte que parou no meio, e so onde a coleta parou (A Coruna x Real
    # Madrid, 20/12: "no fim" 1.083.916, o proprio pico) (25/12/2026)
    if fim_i is not None and m["duracao_s"] and m["duracao_s"] - s["t"][fim_i] > AO_FIM_ATE_S:
        fim_i = None
    mod = secoes.moderacao(con, video_id, "publica")
    cat_id, cat = _categoria(con, video_id)
    pico = m["pico"]
    # a parte que so recebeu o publico da anterior: o maior numero dela nao e um pico
    h = trechos.heranca_da(con, video_id)
    # a deteccao de momentos roda quando a coleta fecha; sem ela (ou com
    # serie curta demais para a media movel), "0 picos" seria mentira
    detectou = s and con.execute("SELECT 1 FROM janela_agregada WHERE video_id=? LIMIT 1",
                                 (trechos.separar(video_id)[0],)).fetchone()
    v = {
        "pico": None if h else pico,
        "recebeu": h["recebeu"] if h else None,
        "ficaram": h["ficaram"] if h else None,
        "media": round(statistics.fmean(esp)) if esp else None,
        "ao_fim": s["esp"][fim_i] if fim_i is not None else None,
        "pico_em": s["t"][pico_i] if pico_i is not None and not h else None,
        "crescimento": round(m["esp_fim"] / m["esp_ini"], 2) if s and m.get("esp_ini") and m.get("esp_fim") else None,
        "mensagens": m["mensagens"],
        "pessoas": m["pessoas"],
        "mpm": round(m["mensagens"] / janela_min, 1) if janela_min else None,
        "participacao": round(100 * m["pessoas"] / pico, 2) if pico else None,
        "msgs_pessoa": round(m["mensagens"] / m["pessoas"], 1) if m["pessoas"] else None,
        "concentracao": (round(m["pct_em_momentos"], 1) if m.get("n_momentos_chat") else 0.0) if detectou else None,
        "momentos": m.get("n_reacoes") if detectou else None,
        "apagadas": mod.get("pct_apagadas"),
        "apoio_brl": round(a["total_brl"], 2),
        "apoio_mil": round(a["total_brl"] / (pico / 1000), 2) if pico else None,
        "novos_membros": a["novos_membros"],
        "enquetes": sum(1 for e in secoes.comunidade(con, video_id, "publica")["enquetes"]),
        "views_24h": pos24["views"] if pos24 else None,
        "views_7d": pos7["views"] if pos7 else None,
        "curtidas_24h": pos24["likes"] if pos24 else None,
        "comentarios_24h": pos24["comentarios"] if pos24 else None,
        "duracao": m["duracao_s"],
        "acompanhada": m["acompanhada"],
    }
    # views, curtidas e comentarios sao do video: so a parte principal mostra
    if resumo["views_em"]:
        v.update(dict.fromkeys(DO_VIDEO))
    parcial = resumo["estado"] == "parcial" or (m["acompanhada"] is not None and m["acompanhada"] < LIMIAR_PARCIAL)
    return {
        "versao": VERSAO,
        "id": video_id,
        "titulo": resumo["titulo"],
        "nucleo": resumo["nucleo"],
        "canal_id": resumo["canal_id"],
        "canal": resumo["canal"],
        "inicio": resumo["inicio"],
        "estado": resumo["estado"],
        "categoria_id": cat_id,
        "categoria": cat,
        "tipo": tipos.tipo(resumo["titulo"]),
        "parcial": parcial,
        "curta": (m["janela_s"] or 0) < JANELA_MINIMA,
        "trecho": resumo["trecho"] is not None,
        # trecho: de que link veio (como o link comecou), para a tela dizer quem e quem
        "trecho_n": resumo["trecho"],
        "link": {"comecou_como": resumo["link_titulo"], "inicio": resumo["link_inicio"]} if resumo["trecho"] else None,
        # a parte que leva as views do video ({id, titulo}), quando nao e esta
        "views_em": resumo["views_em"],
        # os minutos do "ficaram": 15, ou menos numa parte mais curta
        "ficaram_min": h["ficaram_min"] if h else None,
        "valores": v,
    }


def _principais(lives):
    """
    {id da parte: {id, titulo} da parte principal do mesmo video}, so para as
    que nao sao a principal: a de maior audiencia (na empatada, a primeira).
    Conta tambem a parte descartada ou perdida, para a do jogo nao passar as
    views dela para o compacto.
    """
    por = {}
    for d in lives:
        if d.get("_trecho"):
            por.setdefault(d["_pai"], []).append(d)
    out = {}
    for partes in por.values():
        p = max(partes, key=lambda d: (d["pico"] or d.get("recebeu") or 0, -d["_trecho"]))
        for d in partes:
            if d is not p:
                out[d["video_id"]] = {"id": p["video_id"], "titulo": p["titulo"]}
    return out


def _resumos(con):
    """Toda live coletada (coletada ou parcial) de qualquer canal, trechos separados."""
    canais = con.execute(
        """SELECT DISTINCT c.canal_id, c.nome FROM canal c JOIN main.live l ON l.canal_id = c.canal_id
           WHERE l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NOT NULL""").fetchall()
    out = []
    for c in canais:
        lives = lives_do_canal(con, c["canal_id"])
        principais = _principais(lives)
        for d in lives:
            # descartada sai do ranking e da comparacao
            if d["estado"] in ("coletada", "parcial") and not d["_descarte"]:
                out.append(_resumo(d, c, principais))
    return out


def _resumo(d, c, principais):
    return {"id": d["video_id"], "titulo": d["titulo"], "nucleo": trechos.nucleo(d["titulo"]),
            "canal_id": c["canal_id"], "canal": c["nome"], "inicio": d["inicio_real"],
            "estado": d["estado"], "trecho": d.get("_trecho"), "views_em": principais.get(d["video_id"]),
            "link_titulo": d.get("_link_titulo"), "link_inicio": d.get("_link_inicio")}


def da_live(con, video_id):
    """
    A ficha de uma live fora de `todas` (descartada): a pagina dela continua
    mostrando os mesmos numeros. Sem cache; None se a coleta nao encerrou.
    """
    c = con.execute("""SELECT c.canal_id, c.nome FROM main.live l JOIN canal c ON c.canal_id = l.canal_id
                       WHERE l.video_id = ?""", (trechos.separar(video_id)[0],)).fetchone()
    if not c:
        return None
    lives = lives_do_canal(con, c["canal_id"])
    d = next((d for d in lives if d["video_id"] == video_id), None)
    if not d or d["estado"] not in ("coletada", "parcial"):
        return None
    return calcular(con, video_id, _resumo(d, c, _principais(lives)))


def todas(con):
    """Fichas de todas as lives coletadas, com cache por assinatura."""
    fichas = []
    for r in _resumos(con):
        # a parte principal do video depende das outras partes, nao so desta
        ass = _assinatura(con, r["id"]) + "|" + ((r["views_em"] or {}).get("id") or "")
        hit = _cache.get(r["id"])
        if not hit or hit[0] != ass:
            hit = (ass, calcular(con, r["id"], r))
            _cache[r["id"]] = hit
        fichas.append(hit[1])
    fichas.sort(key=lambda f: f["inicio"] or "")
    return fichas


def comparavel(f, chave):
    escopo = next(e for k, _, _, _, e, _ in METRICAS if k == chave)
    if escopo == "contexto" or f["curta"]:
        return False
    if escopo == "total" and f["parcial"]:
        return False
    return f["valores"].get(chave) is not None


def posicoes(fichas, alvo):
    """
    Onde a live fica entre as outras, em tres recortes: o mesmo canal, a
    mesma categoria do YouTube e todas as coletas. Posicao 1 = maior valor.
    """
    recortes = {
        "canal": [f for f in fichas if f["canal_id"] == alvo["canal_id"]],
        "categoria": [f for f in fichas if alvo["categoria_id"] and f["categoria_id"] == alvo["categoria_id"]],
        "todas": fichas,
    }
    out = {}
    for nome, grupo in recortes.items():
        por = {}
        for k, *_ in METRICAS:
            vals = sorted(((f["valores"][k], f["id"]) for f in grupo if comparavel(f, k)), reverse=True)
            nomes = {f["id"]: f["nucleo"] for f in grupo}
            if not vals:
                continue
            nums = [x for x, _ in vals]
            v = next((x for x, i in vals if i == alvo["id"]), None)
            por[k] = {
                # empate divide a posicao: 1 + quantas ficam estritamente acima
                "posicao": 1 + sum(1 for x in nums if x > v) if v is not None else None,
                "empatadas": sum(1 for x in nums if x == v) if v is not None else 0,
                "n": len(vals),
                "min": nums[-1], "mediana": statistics.median(nums), "max": nums[0],
                # todas as do recorte, da maior para a menor (mini grafico de barras)
                "valores": [{"id": i, "nome": nomes.get(i), "v": x} for x, i in vals],
            }
        out[nome] = {"n": len(grupo), "metricas": por}
    return out


def detalhe_comparacao(con, video_id):
    """
    O que a comparacao lado a lado desenha de cada live, alem da ficha: as
    curvas minuto a minuto (espectadores e mensagens) e os picos de reacao.
    Quem escreve quanto, enquetes e views depois sairam da tela em 04/12/2026
    (ficam com a Fama).
    """
    trechos.preparar(con, video_id)
    s = serie_live(con, video_id)
    rows = [dict(r) for r in con.execute(
        """SELECT offset_segundos t, tipo, magnitude FROM momento
           WHERE video_id=? AND offset_segundos >= 0 AND tipo = 'pico_chat' ORDER BY offset_segundos""", (video_id,))]
    # os picos de reacao que a ficha conta (secoes.reacoes), na ordem do tempo, com a forca em vezes o normal
    picos = sorted(secoes.reacoes(secoes.com_vezes(rows, s)), key=lambda x: x["t"])
    return {
        "serie": {"t": s["t"], "esp": s["esp"], "mpm": s["mpm"]} if s else None,
        "momentos": [{"t": x["t"], "tipo": x["tipo"], "vezes": x["vezes_mediana"]} for x in picos],
    }
