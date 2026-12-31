"""
Leituras de transmissao que mais de um router usa: estado, numeracao e a
serie minuto a minuto.

O estado nao e uma coluna: e derivado do que o banco sabe. Assim uma coleta
que caiu sem atualizar `live.status` nao aparece como "no ar" para sempre.
"""
from datetime import datetime, timedelta, timezone

from collector import report, yt

from . import tipos, trechos

# Abaixo disso a coleta e PARCIAL: ficou um buraco que o relatorio precisa
# declarar. Acima, COLETADA.
LIMIAR_PARCIAL = 90.0
# link marcado que sumiu (privado/indisponivel) e nao voltou ate esta hora depois
# do horario marcado: o servico para de conferir (acompanhamento._conferir_sumidas) e a
# live sai de "agendada"
FORA_APOS = timedelta(hours=3)
JANELA = 60
# coleta que ficou menos que isto dentro da transmissao nao a acompanhou: o
# link do Barcelona x Real Sociedad (19/12) virou futevolei por 7 h e a coleta
# parou 20 s depois da troca; a parte aparecia "acompanhada em parte · 0%",
# com o pico do fim do jogo como se fosse dela (25/12/2026)
COLETA_MINIMA_S = 60
# agendada que passou disto do horario sem ir ao ar nao aconteceu: o canal
# deixou o anuncio no YouTube e nao transmitiu. Sai da lista do canal, mas
# guarda o lugar na numeracao, para o #numero das outras nao mudar (o servico
# tambem para de le-la: collector/acompanhamento.AGENDADA_ESQUECE)
AGENDADA_ESQUECE = timedelta(days=2)


def _ts(s):
    return yt.parse_ts(s) if s else None


def vai_coletar(l):
    """
    A live entra na coleta? Escolha explicita (live.coletar) vale sobre o
    modo do canal; sem escolha, segue o modo ('todas' coleta, 'escolhidas' nao).
    """
    if l["coletar"] is not None:
        return bool(l["coletar"])
    return (l["modo_coleta"] or "todas") == "todas"


def estado(l):
    """
    no_ar          coletor rodando agora
    coletada       coleta feita, cobertura >= LIMIAR_PARCIAL
    parcial        coleta feita, cobertura abaixo do limiar
    agendada       anunciada, ainda nao comecou (escolhida ou nao: ver
                   `coletar` no resumo)
    perdida        devia ser coletada e ninguem coletou (servico parado, PC
                   desligado, cota): uma falha, e a tela diz isso
    nao_escolhida  no ar ou encerrada sem coleta porque ninguem escolheu
                   coletar: decisao, nao falha
    privada        foi ao ar privada (o servico viu a pagina pedir login): sem
                   chat publico, nao havia o que coletar
    fora_do_link   marcada, mas o link sumiu na hora (privado ou indisponivel)
                   e nao voltou: o conteudo, se foi ao ar, foi em outro link
    None           live que so foi descoberta depois de acabar (nao acompanhada):
                   fica fora da lista do canal, como a agendada esquecida
                   (lives_do_canal)
    """
    if l["coleta_inicio"] and not l["coleta_fim"]:
        return "no_ar"
    j = janela_coletada_s(l) if l["coleta_inicio"] and l["status"] != "ao_vivo" else None
    if l["coleta_inicio"] and not (j is not None and j < COLETA_MINIMA_S):
        cob = l["cobertura_pct"]
        acomp = acompanhada_pct(l)
        # coleta fechada com a live ainda no ar: o resto da transmissao ja
        # esta ficando sem coleta, mesmo antes de saber a duracao final
        if l["status"] == "ao_vivo":
            return "parcial"
        if (cob is not None and cob < LIMIAR_PARCIAL) or (acomp is not None and acomp < LIMIAR_PARCIAL):
            return "parcial"
        return "coletada"
    if l["status"] == "agendada":
        sumiu = l["sumida_motivo"] if "sumida_motivo" in l.keys() else None
        marcada = _ts(l["agendada_para"])
        if sumiu in ("privada", "indisponivel") and marcada and marcada < datetime.now(timezone.utc) - FORA_APOS:
            return "fora_do_link"
        return "agendada"
    detectada, fim = _ts(l["detectada_em"]), _ts(l["fim_real"])
    privada = _ts(l["privada_visto"]) if "privada_visto" in l.keys() else None
    desde = _ts(l["privada_desde"]) if "privada_desde" in l.keys() else None
    # privada durante a transmissao. A que so ficou privada depois de acabar foi
    # ao ar aberta (21/12: a entrevista da CazeTV, privada 4 h depois do fim)
    if privada and _ts(l["inicio_real"]) and privada >= _ts(l["inicio_real"]) and not (desde and fim and desde > fim):
        return "privada"
    sem_coleta = "perdida" if vai_coletar(l) else "nao_escolhida"
    if l["status"] == "ao_vivo":
        return sem_coleta
    if detectada and fim and detectada <= fim:
        return sem_coleta
    return None


def janela_coletada_s(l):
    """Segundos em que o coletor esteve ligado durante a transmissao."""
    if "_viva_s" in l.keys():
        return l["_viva_s"]
    a = max(filter(None, [_ts(l["coleta_inicio"]), _ts(l["inicio_real"])]), default=None)
    b = min(filter(None, [_ts(l["coleta_fim"]), _ts(l["fim_real"])]), default=None)
    if not a or not b or b <= a:
        return None
    return int((b - a).total_seconds())


def acompanhada_pct(l):
    """
    Quanto da transmissao inteira a coleta acompanhou. Diferente de
    cobertura_pct, que mede so a janela em que o coletor estava ligado: uma
    coleta perfeita de 1h48 numa live de 6h51 tem cobertura 99,7% e
    acompanhou 26% da transmissao. A tela mostra os dois.
    """
    if "_acompanhada" in l.keys():
        return l["_acompanhada"]
    janela, dur = janela_coletada_s(l), l["duracao_segundos"]
    if not janela or not dur:
        return None
    return round(min(100.0, 100.0 * janela / dur), 1)


# Cobertura medida pelos dados. O numero gravado pelo coletor (cobertura_pct)
# so via a ultima execucao dele: em 20/10 o coletor caiu e voltou 5 vezes com
# a internet oscilando, a ultima volta foi limpa, e a coleta apareceu como
# "100% acompanhada, cobertura 91,5%" com 28% dos minutos da ginastica lidos.
# Agora: o coletor esta vivo entre duas chamadas ao YouTube que tiveram
# resposta (coleta_log com http_status) a ate VIVO_GAP segundos uma da outra;
# mais que isso e buraco (internet caiu, coletor reiniciando, PC dormindo).
VIVO_GAP = 150
_chamadas: dict = {}


def _chamadas_de(con, video_id):
    """Instantes (epoch) das chamadas com resposta do video; cache ate mudar o log."""
    n, ultimo = con.execute("SELECT COUNT(*), MAX(log_id) FROM main.coleta_log WHERE video_id = ?",
                            (video_id,)).fetchone()
    chave = (n, ultimo)
    if video_id not in _chamadas or _chamadas[video_id][0] != chave:
        ts = [_ts(r[0]).timestamp() for r in con.execute(
            "SELECT chamado_em FROM main.coleta_log WHERE video_id = ? AND http_status IS NOT NULL ORDER BY chamado_em",
            (video_id,))]
        _chamadas[video_id] = (chave, ts)
    return _chamadas[video_id][1]


def _viva(ts, a, b):
    tot = 0.0
    for t0, t1 in zip(ts, ts[1:]):
        if t1 - t0 <= VIVO_GAP:
            tot += max(0.0, min(t1, b) - max(t0, a))
    return tot


def _vivos(ts, a, b):
    """Os intervalos [ini, fim] (ISO) com coletor vivo dentro de [a, b]: onde a coleta esteve."""
    out = []
    for t0, t1 in zip(ts, ts[1:]):
        if t1 - t0 > VIVO_GAP:
            continue
        x0, x1 = max(t0, a), min(t1, b)
        if x1 <= x0:
            continue
        if out and x0 - out[-1][1] <= 1:
            out[-1][1] = max(out[-1][1], x1)
        else:
            out.append([x0, x1])
    iso = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds")
    return [[iso(x0), iso(x1)] for x0, x1 in out]


def medir(con, l):
    """
    A linha `l` (live ou trecho) com cobertura_pct, janela coletada e
    acompanhada medidas pelas chamadas registradas: segundos com coletor vivo
    / segundos da janela de coleta (cobertura) e / segundos da transmissao
    (acompanhada). Coleta sem chamadas registradas fica com o numero gravado.
    """
    d = dict(l)
    if not d.get("coleta_inicio"):
        return d
    ts = _chamadas_de(con, trechos.separar(d["video_id"])[0])
    if len(ts) < 2:
        return d
    agora = datetime.now(timezone.utc).timestamp()
    ini, fim = _ts(d["inicio_real"]), _ts(d["fim_real"])
    ci, cf = _ts(d["coleta_inicio"]), _ts(d["coleta_fim"])
    a_tr = (ini or ci).timestamp()
    b_tr = fim.timestamp() if fim else (cf.timestamp() if cf and d["status"] != "ao_vivo" else agora)
    a_co, b_co = max(ci.timestamp(), a_tr), min(cf.timestamp() if cf else agora, b_tr)
    viva = _viva(ts, a_co, b_co)
    d["_viva_s"] = int(viva)
    d["_coletado"] = _vivos(ts, a_co, b_co)
    if b_co > a_co:
        d["cobertura_pct"] = round(min(100.0, 100.0 * viva / (b_co - a_co)), 2)
    if b_tr > a_tr:
        d["_acompanhada"] = round(min(100.0, 100.0 * viva / (b_tr - a_tr)), 1)
    return d


def descartes(con):
    """{id: {motivo, em}} das coletas descartadas (id de live ou de trecho)."""
    return {r["id"]: {"motivo": r["motivo"], "em": r["em"]}
            for r in con.execute("SELECT id, motivo, em FROM main.descarte")}


def descarte_de(desc, d):
    """Descarte que vale para a linha: o dela, ou o do video inteiro (vale para todos os trechos)."""
    if d["video_id"] in desc:
        return {**desc[d["video_id"]], "do_video": False}
    if d.get("_pai") in desc:
        return {**desc[d["_pai"]], "do_video": True}
    return None


def _ordem(l):
    return l["inicio_real"] or l["agendada_para"] or l["criado_em"] or ""


def _partes(con, l):
    """
    A live como a lista a ve, uma linha por trecho (video que carregou mais
    de uma transmissao), com pico, mensagens e cobertura medida. Sem estado
    nem descarte, que lives_do_canal poe a cada chamada.
    """
    # main.*: numa requisicao de trecho as visoes temp mudam essas tabelas
    ts = trechos.trechos(con, l)
    if not ts:
        d = medir(con, l)
        d["pico"], d["n_msgs"] = con.execute(
            """SELECT (SELECT MAX(espectadores) FROM main.snapshot_audiencia WHERE video_id = ?),
                      (SELECT COUNT(*) FROM main.mensagem WHERE video_id = ?)""",
            (l["video_id"], l["video_id"])).fetchone()
        return [d]
    out = []
    for t in ts:
        d = medir(con, trechos.linha_trecho(l, t, len(ts)))
        lo = f"offset_segundos >= {d['_ini']}" if d["_trecho"] > 1 else "1"
        hi = f"offset_segundos < {d['_fim']}" if d["_fim"] is not None else "1"
        lidas = [tuple(r) for r in con.execute(
            f"""SELECT offset_segundos - {d['_ini']}, espectadores FROM main.snapshot_audiencia
                WHERE video_id=? AND espectadores IS NOT NULL AND {lo} AND {hi} ORDER BY offset_segundos""", (l["video_id"],))]
        # a parte que so recebeu publico da anterior nao tem pico proprio (trechos.heranca)
        h = trechos.heranca(lidas) if d["_trecho"] > 1 else None
        d["pico"] = None if h else max((v for _, v in lidas), default=None)
        d["recebeu"] = h["recebeu"] if h else None
        d["n_msgs"] = con.execute(f"SELECT COUNT(*) FROM main.mensagem WHERE video_id=? AND {lo} AND {hi}",
                                  (l["video_id"],)).fetchone()[0]
        out.append(d)
    return out


# As partes das lives que nao mudam mais: fora do ar e com a coleta fechada
# (ou sem coleta). A chave e a linha inteira da live mais a divisao gravada:
# qualquer mudanca nelas refaz a conta. So as lives no ar e as que estao
# sendo coletadas sao medidas de novo a cada chamada. Antes, cada abertura
# da agenda, da lista de canais ou de uma live da CazeTV media as 536 lives
# do canal (11/12/2026).
_partes_prontas: dict[str, tuple[tuple, list[dict]]] = {}


def _estavel(l):
    return l["status"] != "ao_vivo" and (not l["coleta_inicio"] or l["coleta_fim"])


def lives_do_canal(con, canal_id):
    """
    Transmissoes listaveis do canal, com estado e numero sequencial
    (#1 = mais antiga). Agendadas entram no fim da sequencia.
    """
    linhas = con.execute(
        """SELECT l.*, c.modo_coleta FROM main.live l JOIN canal c ON c.canal_id = l.canal_id
           WHERE l.canal_id = ?""", (canal_id,)).fetchall()
    # o que o servico viu na pagina do video (link privado, indisponivel): muda sem mudar a live
    privada, sumida = {}, {}
    for r in con.execute("SELECT video_id, motivo, desde, visto_em, voltou_em FROM main.sumida"):
        if r["motivo"] == "privada":
            privada[r["video_id"]] = (r["desde"], r["visto_em"])
        if r["voltou_em"] is None:
            sumida[r["video_id"]] = r["motivo"]
    divisoes = {r[0]: (r[1], r[2]) for r in con.execute("SELECT video_id, cortes, nomes FROM divisao")}
    desc = descartes(con)
    lista = []
    for l in linhas:
        v = l["video_id"]
        chave = (tuple(l), divisoes.get(v))
        pronto = _partes_prontas.get(v)
        if pronto and pronto[0] == chave:
            partes = pronto[1]
        else:
            partes = _partes(con, l)
            if _estavel(l):
                _partes_prontas[v] = (chave, partes)
            else:
                _partes_prontas.pop(v, None)
        for x in partes:
            d = dict(x)
            d["privada_desde"], d["privada_visto"] = privada.get(v, (None, None))
            d["sumida_motivo"] = sumida.get(v)
            d["_descarte"] = descarte_de(desc, d)
            e = estado(d)
            if e is None:
                continue
            d["estado"] = e
            lista.append(d)
    lista.sort(key=_ordem)
    for i, d in enumerate(lista, 1):
        d["numero"] = i
    return [d for d in lista if not esquecida(d)]


def esquecida(d):
    """Agendada que passou de AGENDADA_ESQUECE do horario sem ir ao ar."""
    marcada = _ts(d["agendada_para"]) if d["estado"] == "agendada" else None
    return bool(marcada and marcada < datetime.now(timezone.utc) - AGENDADA_ESQUECE)


COM_COLETA = ("coletada", "parcial", "no_ar")
SEM_COLETA = ("perdida", "nao_escolhida")


def conteudo(titulo):
    """
    O que diz que duas transmissoes passam a mesma coisa: o nucleo do titulo e,
    quando ele e so o esporte ("TENIS | FONTES D'AMORIM X DE LA FUENTE | ..."),
    tambem o confronto. Sem isso, duas partidas de tenis do mesmo dia (18/12/2026)
    apareciam como "o mesmo conteudo em outro link". O nucleo continua o mesmo
    para a divisao em partes e para os relatorios.
    """
    nuc = trechos.nucleo(titulo)
    if not nuc or " X " in f" {nuc} ":
        return nuc
    for parte in (titulo or "").split("|")[1:]:
        p = trechos.nucleo(parte)
        if " X " in f" {p} ":
            return f"{nuc} {p}"
    return nuc


def mesmo_conteudo(resumos, video_id, titulo, inicio):
    """
    Outras transmissoes do canal com o mesmo conteudo (resumos de
    resumo_live): mesmo conteudo de titulo, comecando a menos de 12 h, sem
    ser trecho do proprio video. E o link de reserva, ou o canal que marca
    um link para o pos-jogo e o transmite tambem no link do jogo.
    """
    nuc = conteudo(titulo)
    if not nuc or not inicio:
        return []
    perto = lambda x: x["inicio"] and abs((_ts(x["inicio"]) - _ts(inicio)).total_seconds()) < 12 * 3600
    link = trechos.separar(video_id)[0]
    return [{"id": x["id"], "titulo": x["titulo"], "estado": x["estado"], "inicio": x["inicio"], "fim": x["fim"],
             "trecho": x["trecho"], "link": x["link"]}
            for x in resumos if x["link"]["video_id"] != link and x["conteudo"] == nuc and perto(x)]


SOBREPOE_MIN = timedelta(minutes=15)


def mapa_links(resumos, video_id, max_links=6):
    """
    Os links (videos do YouTube) em volta de uma transmissao, para a tela
    dizer quem e quem: o link dela, com todos os trechos, e os outros links
    do canal que passaram o mesmo conteudo ou que foram coletados no mesmo
    horario. Cada link: como comecou, quando esteve no ar e os trechos.
    """
    por_link = {}
    for x in resumos:
        if x["inicio"]:
            por_link.setdefault(x["link"]["video_id"], []).append(x)
    proprio = trechos.separar(video_id)[0]
    meus = por_link.get(proprio, [])
    if not meus:
        return []
    nucs = {x["conteudo"] for x in meus if x["conteudo"]}
    agora = datetime.now(timezone.utc)
    fim_de = lambda x: _ts(x["fim"]) if x["fim"] else agora
    a, b = min(_ts(x["inicio"]) for x in meus), max(fim_de(x) for x in meus)
    perto = timedelta(hours=12)

    def entra(segs):
        for x in segs:
            if x["conteudo"] in nucs and a - perto < _ts(x["inicio"]) < b + perto:
                return True  # o mesmo conteudo em outro link
            # outra coleta no mesmo horario; encostar na virada (um link
            # acaba quando o outro abre) nao conta
            if x["estado"] in COM_COLETA and min(b, fim_de(x)) - max(a, _ts(x["inicio"])) >= SOBREPOE_MIN:
                return True
        return False

    outros = sorted((v for v, segs in por_link.items() if v != proprio and entra(segs)),
                    key=lambda v: min(_ts(x["inicio"]) for x in por_link[v]))
    out = []
    for v in [proprio] + outros[:max_links - 1]:
        segs = sorted(por_link[v], key=lambda x: (x["trecho"] or {}).get("n", 0))
        out.append({
            "video_id": v, "comecou_como": segs[0]["link"]["comecou_como"],
            "inicio": segs[0]["link"]["inicio"], "fim": segs[0]["link"]["fim"],
            "trechos": [{"id": x["id"], "n": (x["trecho"] or {}).get("n"), "titulo": x["titulo"], "nucleo": x["nucleo"],
                         "conteudo": x["conteudo"], "estado": x["estado"], "inicio": x["inicio"], "fim": x["fim"],
                         "coletado": x["coletado"]} for x in segs],
        })
    return out


def outro_link(estado_live, outras):
    """
    O que a lista diz do mesmo conteudo em outro link: "sem_coleta" se esta
    foi coletada e a outra nao (o chat de la ficou de fora), "coletado" se
    esta nao foi coletada mas a outra sim (os dados estao la), senao None.
    """
    if estado_live in COM_COLETA and any(o["estado"] in SEM_COLETA for o in outras):
        return "sem_coleta"
    if estado_live in SEM_COLETA and any(o["estado"] in COM_COLETA for o in outras):
        return "coletado"
    return None


def resumo_live(d):
    """Campos que a lista do canal e a home mostram de uma transmissao."""
    duracao = d["duracao_segundos"]
    if not duracao and d["coleta_inicio"] and d["coleta_fim"]:
        a, b = _ts(d["coleta_inicio"]), _ts(d["coleta_fim"])
        if a and b:
            duracao = int((b - a).total_seconds())
    return {
        "id": d["video_id"],
        "numero": d["numero"],
        "estado": d["estado"],
        "titulo": d["titulo"],
        "agendada_para": d["agendada_para"],
        "inicio": d["inicio_real"],
        "fim": d["fim_real"],
        "coleta_inicio": d["coleta_inicio"],
        "coleta_fim": d["coleta_fim"],
        "duracao_s": duracao,
        "cobertura": d["cobertura_pct"],
        "janela_coletada_s": janela_coletada_s(d),
        # quando a coleta esteve de pe: [[ini, fim], ...], um por buraco a menos
        "coletado": d.get("_coletado"),
        "acompanhada": acompanhada_pct(d),
        "pico": d["pico"],
        # parte que comecou com o publico da anterior e so caiu: no lugar do pico
        "recebeu": d.get("recebeu"),
        "tipo": tipos.tipo(d["titulo"]),
        "mensagens": d["n_msgs"],
        "detectada_em": d["detectada_em"],
        # o YouTube diz que esta no ar; com estado != no_ar, ninguem coleta
        "ao_vivo": d["status"] == "ao_vivo",
        # entra na coleta (escolha da live ou modo do canal) e se a escolha
        # foi feita na live (True/False) ou vem do canal (None)
        "coletar": vai_coletar(d),
        "coletar_escolha": None if d["coletar"] is None else bool(d["coletar"]),
        # coleta descartada pelo analista (reversivel): fora das listas,
        # comparacoes e totais; os dados brutos ficam
        "descartada": d.get("_descarte"),
        # trecho de um video que carregou mais de uma transmissao
        "trecho": {"n": d["_trecho"], "total": d["_total"], "video_id": d["_pai"], "ini": d["_ini"], "fim": d["_fim"]}
        if d.get("_trecho") else None,
        "nucleo": trechos.nucleo(d["titulo"]),
        "conteudo": conteudo(d["titulo"]),
        # o link (video do YouTube) de onde a transmissao vem e como ele
        # comecou: e o que diz "quem e quem" quando o canal reaproveita links
        "link": {"video_id": d.get("_pai") or d["video_id"],
                 "comecou_como": d.get("_link_titulo", d["titulo"]),
                 "inicio": d.get("_link_inicio", d["inicio_real"]),
                 "fim": d.get("_link_fim", d["fim_real"])},
        # colada pelo link, de canal que nao e acompanhado
        "avulsa": bool(d["avulsa"]),
    }


def lembrar(con, video_id, chave, fazer):
    """
    A mesma leitura da mesma live, uma vez por requisicao: a pagina da live
    le o chat e a serie em quase toda secao (eram 3 leituras do chat inteiro
    por ficha). Guarda duas lives (a secao Publico le tambem a seguinte), e
    trechos.preparar esquece tudo quando troca as visoes. Quem recebe nao
    altera o que recebeu.
    """
    m = getattr(con, "memo", None)
    if m is None:
        return fazer()
    por = m.get(video_id)
    if por is None:
        if len(m) >= 2:
            m.pop(next(iter(m)))
        por = m[video_id] = {}
    if chave not in por:
        por[chave] = fazer()
    return por[chave]


def serie(con, video_id):
    """
    Janelas de 60 s desde o inicio da live: espectadores (media das
    leituras da janela), mensagens por minuto e participacao (autores
    distintos na janela / espectadores). Janela sem leitura de audiencia
    devolve null: nunca interpolar.
    """
    return lembrar(con, video_id, "serie", lambda: _serie(con, video_id))


def _serie(con, video_id):
    snaps = con.execute(
        """SELECT offset_segundos o, espectadores e FROM snapshot_audiencia
           WHERE video_id=? AND offset_segundos >= 0 AND espectadores IS NOT NULL""",
        (video_id,)).fetchall()
    msgs = con.execute(
        """SELECT offset_segundos o, autor_pid a FROM mensagem
           WHERE video_id=? AND offset_segundos >= 0""",
        (video_id,)).fetchall()
    if not snaps:
        return None
    # A serie comeca no primeiro dado coletado, nao no inicio da live: uma
    # coleta que entrou 2 h depois nao vira 2 h de janelas vazias. O tempo
    # continua absoluto (segundos desde o inicio da live), entao link com
    # timestamp e momento detectado batem com o video.
    primeiro = min([s["o"] for s in snaps] + [m["o"] for m in msgs])
    b0 = primeiro // JANELA
    n = max(s["o"] for s in snaps) // JANELA - b0 + 1

    soma, cont = [0] * n, [0] * n
    for s in snaps:
        b = s["o"] // JANELA - b0
        soma[b] += s["e"]
        cont[b] += 1
    mpm = [0] * n
    autores = [set() for _ in range(n)]
    for m in msgs:
        b = m["o"] // JANELA - b0
        if b < n:
            mpm[b] += 1
            autores[b].add(m["a"])

    esp = [round(soma[i] / cont[i]) if cont[i] else None for i in range(n)]
    part = [round(len(autores[i]) / esp[i], 6) if esp[i] else None for i in range(n)]

    # unidades de cota gastas em cada janela, pelo horario de cada chamada.
    # E o que permite a tela ao vivo (e o replay) mostrar o custo acumulado
    # real em vez de uma regra de tres.
    cota = [0] * n
    l = con.execute("SELECT inicio_real FROM live WHERE video_id=?", (video_id,)).fetchone()
    t0 = _ts(l["inicio_real"]) if l else None
    if t0:
        for c in con.execute("SELECT chamado_em, custo_unidades FROM coleta_log WHERE video_id=?", (video_id,)):
            tc = _ts(c["chamado_em"])
            if not tc:
                continue
            b = int((tc - t0).total_seconds()) // JANELA - b0
            cota[min(max(b, 0), n - 1)] += c["custo_unidades"]
    return {"t": [(b0 + i) * JANELA for i in range(n)], "esp": esp, "mpm": mpm, "part": part, "cota": cota}


def coleta_aberta(con, video_id):
    l = con.execute("SELECT coleta_inicio, coleta_fim FROM main.live WHERE video_id=?",
                    (trechos.separar(video_id)[0],)).fetchone()
    return bool(l and l["coleta_inicio"] and not l["coleta_fim"])


def momentos_no_ar(con, video_id):
    """
    Os momentos da live com a coleta aberta, contados agora e sem gravar: a
    tabela momento so e preenchida quando a coleta fecha (report.pos_coleta).
    A mesma deteccao, sobre a serie minuto a minuto. Pedido do Erik em
    09/12/2026, para ver os picos com a live no ar.
    """
    s = serie(con, video_id)
    if not s:
        return []
    linhas = [{"bucket_inicio": t, "msgs_por_minuto": m, "espectadores_medio": e, "doacoes_micros": None}
              for t, m, e in zip(s["t"], s["mpm"], s["esp"])]
    achados = report.momentos_da_serie(linhas)
    return sorted(({"t": off, "tipo": tipo, "magnitude": round(mag, 2)} for tipo, off, mag in achados),
                  key=lambda x: x["t"])


def agora_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")
