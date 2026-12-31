"""
Relatorios da Fama: o relatorio de uma live, sob pedido (01/12/2026).

Numeros, graficos, momentos e ressalvas saem do codigo, com a mesma conta
da pagina da live. A Fama escreve so os textos (resumo e um paragrafo por
secao), num JSON de formato fixo: todo relatorio tem as mesmas secoes e
nenhum numero de grafico vem do modelo.

Desde 07/12/2026 o relatorio e "o que significa" e a pagina da live, "o que
aconteceu" (api/pilares.py). Por isso a comparacao com as lives parecidas do
canal entra por padrao, logo depois do resumo, escrita na mesma chamada (sem
parecidas, todas do canal; sem nenhuma, fica de fora). A pessoa ainda pode
refazer com outro grupo ("todas do canal" ou as que escolher); o detalhe lado
a lado continua na pagina Comparar.

Desde 08/12/2026 o topo e executivo: o veredito contra o grupo (calculado
aqui, nunca pela Fama), a manchete e de 3 a 5 conclusoes por tema da Fama,
cada uma boa, ruim ou neutra (o tom da audiencia e do chat contra o grupo
tambem sai daqui). As conclusoes dizem o que os numeros significam, sem
repetir os dos cartoes. Refazer a comparacao reescreve esse topo.

Gerar o relatorio nao gasta creditos desde 08/12/2026 (ate fama.RELATORIOS_DIA
por dia por conta); refazer a comparacao gasta 2 (api/fama.py).

"Jogos parecidos" (08/12/2026): primeiro os da mesma competicao, o trecho do
titulo depois do primeiro "|" ("LIGUE 1 26/27" vira "LIGUE 1"); sem
MIN_PARECIDAS deles, os com um dos mesmos times; sem isso, todos os jogos do
canal. Os nomes do grupo vao no relatorio, para quem le julgar se e justo.

O "contexto do resultado" (horario, dia e competicao contra o resto do grupo)
saiu em 09/12/2026: com poucos jogos, um jogo a mais ou a menos invertia a
conclusao, e o horario andava junto com a competicao, sem como separar. O
contexto que fica e o grupo com os nomes. Relatorios de 08/12 guardaram o
bloco; a leitura (_linha) o tira.
"""
import json
import re
import statistics
from contextlib import closing

from collector import db, yt

from . import fama, ficha, pilares, secoes, texto, trechos
from .escopo import Escopo
from .fama import FamaErro, _data, _hora, _rotulo, _tempo
from .transmissoes import serie as serie_live

MAX_ESCOLHIDAS = 4


def _n(v, casas=0):
    if v is None:
        return "—"
    s = f"{v:,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def _visiveis(e: Escopo):
    with closing(db.conectar(multithread=True)) as con:
        return [f for f in ficha.todas(con) if e.live(f["id"], f["canal_id"])]


_link = trechos.link_youtube
_ini_trecho = trechos.inicio_no_video


# ---------------------------------------------------------------- dados (codigo)

def dados(e: Escopo, video_id):
    """Tudo o que o relatorio mostra, calculado pela Lively. Sem texto da Fama."""
    fs = _visiveis(e)
    f = next((x for x in fs if x["id"] == video_id), None)
    if not f:
        raise FamaErro(404, "Esta live não tem coleta encerrada para gerar relatório.")
    with closing(db.conectar(multithread=True)) as con:
        ini_trecho = _ini_trecho(con, video_id)
        if trechos.preparar(con, video_id) is None:
            raise FamaErro(404, "Este trecho não existe mais.")
        l = con.execute("SELECT * FROM live WHERE video_id = ?", (video_id,)).fetchone()
        s = serie_live(con, video_id)
        mom = secoes.momentos(con, video_id, "interna")
        conv = secoes.conversa(con, video_id, "interna")
        pes = secoes.pessoas(con, video_id, "publica")
        apo = secoes.apoio(con, video_id, "publica")
    ini = l["inicio_real"]
    v = f["valores"]
    dur = v.get("duracao") or l["duracao_segundos"]
    t0 = yt.parse_ts(ini)

    # momentos para assistir: a mesma escolha da pagina da live (api/pilares.py), com os
    # 3 picos mais fortes (cada momento manda uma amostra do chat para a Fama)
    lista = mom["lista"]
    rec = mom["recordes"].get("audiencia")
    momentos = []
    for x in pilares.selecionar_momentos(lista, mom["recordes"], n_picos=3, fim=dur):
        if x["tipo"] == "queda_audiencia":
            texto = f"A audiência cai {_n(x['magnitude'] * 100)}%" + (f", para {_n(x['espectadores'])} pessoas assistindo." if x["espectadores"] else ".")
        elif x["tipo"] == "pico_chat":
            texto = f"{_n(x['msgs'])} mensagens no minuto" + (f", {_n(x['vezes_mediana'], 1)} vezes o normal da live" if x["vezes_mediana"] else "")
            pal = [p for p in (x.get("palavras") or [])[:3]]
            texto += (", com " + ", ".join(f"“{p}”" for p in pal) + " entre as palavras." if pal else ".")
        else:
            # o recorde de audiencia entra sempre; o do chat junto, se for no mesmo minuto
            texto = f"Recorde de audiência da live: {_n(x['espectadores'])} pessoas assistindo"
            if x["chat_junto"] is not None:
                texto += f", no mesmo minuto do recorde do chat ({_n(x['chat_junto'])} mensagens)"
            texto += "."
        momentos.append({"t": x["t"], "hora": _hora(ini, x["t"]), "tempo": _tempo(x["t"]), "tipo": x["tipo"],
                         "texto": texto, "link": _link(video_id, x["t"], ini_trecho)})

    sem_leitura = sum(1 for x in (s["esp"] if s else []) if x is None)
    ressalvas = []
    if f["trecho"]:
        ressalvas.append(f"{f.get('trecho_n') or ''}ª parte do link ({_hora(ini, 0)} às {_hora(ini, dur or 0)})".strip())
    ressalvas.append(f"{_n(v.get('acompanhada'), 0)}% da live acompanhada" if v.get("acompanhada") is not None else "Sem medida de quanto foi acompanhado")
    if s:
        ressalvas.append(f"{sem_leitura} {'minuto' if sem_leitura == 1 else 'minutos'} sem leitura de audiência")
    if f["parcial"]:
        ressalvas.append("Acompanhada em parte: os totais podem estar abaixo do real")

    return {
        "cab": {"video_id": video_id, "nome": _rotulo(f), "titulo": f["titulo"], "canal": f["canal"], "canal_id": f["canal_id"],
                "categoria": f["categoria"], "data": t0.astimezone(fama.BRT).strftime("%d/%m/%Y") if t0 else None,
                "inicio": _hora(ini, 0), "fim": _hora(ini, dur) if dur else None, "duracao_s": dur,
                "trecho": f["trecho"], "parcial": f["parcial"], "url": _link(video_id, 0, ini_trecho)},
        "kpis": {"pico": v.get("pico"), **({"recebeu_da_parte_anterior": v["recebeu"], "ficaram_pct": v["ficaram"],
                                            "ficaram_depois_de_min": f["ficaram_min"]} if v.get("recebeu") else {}), "media": v.get("media"), "mensagens": v.get("mensagens"), "pessoas": v.get("pessoas"),
                 "mpm": v.get("mpm"), "acompanhada": v.get("acompanhada"), "views_24h": v.get("views_24h"),
                 "uma_vez_pct": (pes.get("uma_vez") or {}).get("pct") if pes.get("disponivel") else None,
                 "sem_leitura_min": sem_leitura if s else None},
        "serie": {"t": s["t"], "esp": s["esp"], "mpm": s["mpm"]} if s else None,
        "inicio_iso": ini,
        # as marcas dos graficos: as mesmas quedas e reacoes que contam na pagina e no Acervo
        "quedas_t": [x["t"] for x in lista if x["tipo"] == "queda_audiencia"
                     and secoes.queda_conta(x, rec["valor"] if rec else None, dur)],
        "picos_t": sorted(x["t"] for x in secoes.reacoes(lista)),
        "chat": {"disponivel": conv.get("disponivel", False), "tom": conv.get("tom"),
                 "perguntas_pct": (conv.get("perguntas") or {}).get("pct"),
                 "palavras": [p["p"] for p in (conv.get("palavras") or [])[:8]],
                 "mediana_mpm": mom["mediana_mpm"],
                 "recorde": {"valor": mom["recordes"]["chat"]["valor"], "hora": _hora(ini, mom["recordes"]["chat"]["t"])}
                 if mom["recordes"]["chat"] else None},
        "publico": {"faixas": pes.get("faixas") or [], "uma_vez": pes.get("uma_vez"), "top10pct": pes.get("top10pct"),
                    "novos_membros": apo.get("novos_membros"), "apoio_brl": apo.get("total_brl"),
                    "superchats": apo.get("superchats"),
                    "voltaram_em_3_dias": {"pessoas": pes["voltaram"]["n"], "pct": pes["voltaram"]["pct"],
                                           "periodo_completo": pes["voltaram"]["completo"]}
                    if pes.get("voltaram") else None},
        "momentos": momentos,
        "ressalvas": ressalvas,
        "mudou": _mudou(video_id, fs),
    }


def _mudou(video_id, fs):
    """
    Quando a live mudou, do ponto de vista desta parte (07/12/2026): as
    partes do link lado a lado e a troca de cada lado dela, com a audiencia
    dos 5 min antes e depois. Os mesmos numeros da secao da pagina
    (pilares._mudou); None se o link teve uma transmissao so.
    """
    m = pilares._mudou(video_id, fs)
    if not m or m["link_inteiro"]:
        return None
    ini = m["inicio"]
    atual = next(p for p in m["partes"] if p["atual"])
    # o nome que a pessoa deu fica como ela escreveu; o titulo do YouTube vira o nome curto das telas
    nome = [p["titulo"] if p["nomeada"] else _rotulo({"titulo": p["titulo"], "id": p["id"]}) for p in m["partes"]]
    partes = [{"n": p["n"], "nome": nome[i], "atual": p["atual"], "inicio": _hora(p["inicio"], 0),
               "fim": _hora(p["fim"], 0) if p["fim"] else None, "duracao_s": p["duracao_s"], "pico": p["pico"],
               **({"recebeu_da_parte_anterior": p["recebeu"]} if p["recebeu"] else {}),
               "media": p["media"], "mpm": p["mpm"], "pessoas": p["pessoas"], "coletada": p["coletada"]}
              for i, p in enumerate(m["partes"])]
    # so as trocas que tocam esta parte: a que a abriu e a que a fechou
    trocas = [{"hora": _hora(ini, c["t"]), "de": nome[i], "para": nome[i + 1], "antes": c["antes"], "depois": c["depois"],
               "depois_pct": round(c["depois"] / c["antes"] * 100) if c["antes"] and c["depois"] is not None else None,
               "lado": "comecou" if i + 2 == atual["n"] else "terminou"}
              for i, c in enumerate(m["cortes"]) if atual["n"] in (i + 1, i + 2)]
    return {"parte": atual["n"], "partes": partes, "trocas": trocas}


# ---------------------------------------------------------------- textos (Fama)

REGRAS_GERAIS = """Regras:
- Português do Brasil, linguagem simples, frases curtas.
- Use só números que estão no JSON. Pode arredondar (720.135 vira "720 mil"), mas nunca invente nem estime, e não faça contas: a diferença de cada número para a mediana do grupo já vem pronta em "diferenca_da_mediana" (use para medir o tamanho dela: "bem menor", "um pouco acima").
- Chame os números como a Lively mostra na tela: "pico de espectadores", "média de espectadores", "pessoas que escreveram no chat", "mensagens por minuto", "visualizações em 24 h". Não use a palavra "participação" nem calcule quantos dos espectadores escreveram (a Lively não mostra essa conta no relatório).
- Horários no relógio de Brasília, como no campo "hora" (ex.: 21h32).
- Diga "acompanhada", nunca "coletada" nem "ouvida".
- Se "kpis" tiver "recebeu_da_parte_anterior", esta parte começou com o público do que passava antes no mesmo link e a audiência não passou disso: ela não tem pico. Diga "recebeu 489 mil pessoas da parte anterior", nunca "pico" nem que ela atraiu esse público. "ficaram_pct" é quanto dessa audiência ainda assistia depois de "ficaram_depois_de_min" minutos: é por aí que se julga a audiência dela, e não pelo tamanho. Não chame a audiência dela de forte, grande nem acima das outras.
- Fale só do que existe no JSON: não diga que falta um dado nem o que a Lively não mediu."""

# o topo do relatorio (08/12/2026): conclusoes para levar a uma diretoria, sem repetir os numeros dos cartoes
REGRAS_TOPO = """- "manchete" e "conclusoes" são o topo do relatório, levado a uma reunião de diretoria para decidir rápido. Escreva como um analista que entrega o veredito: o julgamento primeiro, o porquê em poucas palavras, sem rodeio e sem adjetivo vazio.
- Logo abaixo do topo a tela mostra, em cartões, o pico de espectadores, a média de espectadores, as mensagens por minuto, as pessoas que escreveram no chat e as visualizações em 24 h, cada um com a diferença para a mediana e a posição no grupo. Não repita esses números nem essas diferenças no topo: diga o que eles significam.
- "manchete": uma frase de até 20 palavras com a conclusão principal, sem números. Se o JSON tiver "comparacao", comece com as palavras de "veredito_da_lively" (ex.: "Abaixo do grupo:") e diga em palavras o principal motivo (ex.: "Abaixo do grupo: audiência bem menor que a dos outros jogos da LaLiga, mas chat animado nos gols."). Chame o grupo como "grupo" o descreve (os jogos do canal, os jogos de uma competição, os de um time), sem dizer "parecidos" quando ele não diz. Sem "comparacao", diga o fato mais importante da live.
- "conclusoes": de 3 a 5, a mais importante primeiro (3 ou 4 fortes valem mais que 5 com uma fraca), no máximo uma por "tema". Cada uma com até 14 palavras, um julgamento e não uma medida, começando pelo julgamento em uma ou duas palavras e dois-pontos (ex.: "Fraca:", "Engajado:", "Positivo:"), sem repetir o selo ("Abaixo do grupo", "Acima do grupo"), que já está na tela. Cada conclusão traz algo novo: "Chat" fala do chat como um todo (o ritmo e o que o move) e um momento específico fica só em "Momento", sem repetir o horário. Pode citar um horário, palavras do chat ou um número que não está nos cartões quando ele é a própria conclusão (ex.: "a maioria escreveu uma vez só").
- Os temas: "Audiência" (o tamanho e como ela se comportou ao longo da live), "Chat" (quanto o chat se mexeu), "Clima" (o tom das mensagens, de "chat.tom"), "Público" (quem escreveu: uma vez só, os mais ativos, quem voltou a escrever em outra live do canal nos 3 dias seguintes), "Momento" (o momento mais marcante e o assunto do chat nele), "Apoio" (membros novos e Super Chats, só se houver), "Mudança" (só se o JSON tiver "mudanca"). "Público" e "Apoio" quase nunca entram no topo (a seção Público já fala deles): só quando são o fato mais marcante da live depois da audiência e do chat; na dúvida, deixe de fora. Nunca use no topo que a maioria escreveu uma vez só, nem a mesma ideia com outras palavras ("de passagem", "raso", "seis em cada dez", "mais da metade"): vale para quase toda live grande. Com "comparacao", "Audiência" e "Chat" entram sempre e concordam com "leitura_por_tema". "Público", "Apoio" e "Mudança" têm sempre "tom" "neutro" (a Lively não tem com o que comparar).
- "tom" de cada conclusão: "bom" ou "ruim" só com base clara. Contra o grupo, a de "leitura_por_tema". Na própria live, o normal dela (ex.: o chat reagiu muito acima do normal num momento; a audiência caiu forte no fim) ou o "tom" do chat (muito mais mensagens positivas que negativas é bom; muitas negativas é ruim). Sem base clara, "neutro". Não chame nada de alto, baixo, pouco ou muito sem uma dessas bases.
- Não invente causas: só diga o motivo de uma reação quando a amostra do chat ou o "contexto" de um momento mostrar. Não dê recomendações nem fale da próxima live.
- Só cite ressalvas no topo se a live foi acompanhada em parte ("parcial" verdadeiro) ou menos de 90% dela foi acompanhada."""

SISTEMA = """Você é a Fama, a assistente da Lively. Escreva os textos do relatório de UMA live a partir dos números em JSON que a Lively calculou.

""" + REGRAS_GERAIS + "\n" + REGRAS_TOPO + """
- Cada item de "momentos" traz "amostra_do_chat": o que foi escrito naquela janela, sem quem escreveu (a mesma mensagem repetida vem uma vez, com "vezes"). Em "contextos", escreva para cada momento, com o mesmo "t", uma frase de até 15 palavras com o assunto do chat ali (ex.: "Torcida reagindo à eliminação nos pênaltis."). Resuma com as suas palavras: não copie mensagens, não repita ofensas e não fale de quem escreveu. Se a amostra não deixar o assunto claro, escreva "O chat não deixa claro o motivo."
- Fora dos contextos, não invente o motivo de uma reação.
- "audiencia", "chat" e "publico" acompanham o gráfico de cada seção, abaixo do topo, no mesmo espírito dele: dizem o que os números significam, não o que eles são. Cada uma tem:
  - "leitura": a conclusão da seção em até 6 palavras, sem número (ex.: "Chegou tarde e ficou até o fim", "Movido a lance", "Conversa puxada por poucos");
  - "texto": até 50 palavras, em 2 ou 3 frases curtas: o padrão que o gráfico mostra, o que o explica (só com base nos momentos e nos assuntos do chat) e o que isso significa para o canal, com as suas palavras e a partir desta live (ex.: "quem chegou ficou até o fim"; "o interesse se concentra nos lances decisivos").
- Nas seções, o gráfico e os cartões já mostram os números: use um número só quando ele prova a conclusão (ex.: o horário de um pico, "quase metade das mensagens"). Fale desta live, porque a comparação com o grupo já está no topo; pode comparar partes da live entre si e com o normal dela. Não repita as conclusões do topo com as mesmas palavras: aprofunde.
  - "audiencia": quando o público chegou, se a audiência se manteve ou caiu, onde caiu e o que a sustentou.
  - "chat": o que fez o chat acelerar e do que ele falou, o clima e as perguntas.
  - "publico": quem sustenta a conversa (os mais ativos, quem escreveu uma vez só, quem voltou a escrever em outra live do canal nos 3 dias seguintes) e o apoio pago, se houver.
- "mudanca": se o JSON tiver "mudanca", esta live é uma parte de um link em que o canal mudou o que transmitia (ex.: o jogo virou pós-jogo, com quem já estava assistindo). Escreva um parágrafo de até 70 palavras, começando pela conclusão em poucas palavras e dois-pontos, do ponto de vista desta parte ("parte" diz qual é ela): quando e para o quê a transmissão mudou, quanto da audiência seguiu depois da troca ("depois_pct" é a média dos 5 min depois sobre a dos 5 min antes) e como os números desta parte ficam ao lado dos da outra. Chame cada parte pelo "nome". Não diga que as pessoas saíram ou ficaram: a Lively mede quantas assistiam, não quem. Sem "mudanca" no JSON, devolva ""."""

TEMAS = ["Audiência", "Chat", "Clima", "Público", "Momento", "Apoio", "Mudança"]
TONS = ["bom", "ruim", "neutro"]
# sem base para dizer bom ou ruim (nenhum grupo para comparar): sempre neutros
TEMAS_NEUTROS = ("Público", "Apoio", "Mudança")

_TOPO = {
    "manchete": {"type": "string"},
    "conclusoes": {"type": "array", "items": {
        "type": "object", "properties": {"tema": {"type": "string", "enum": TEMAS}, "tom": {"type": "string", "enum": TONS},
                                         "texto": {"type": "string"}},
        "required": ["tema", "tom", "texto"], "additionalProperties": False}},
}

# o texto da Fama em cada secao com grafico (08/12/2026): a conclusao e o que ela significa
_SECAO = {"type": "object", "properties": {"leitura": {"type": "string"}, "texto": {"type": "string"}},
          "required": ["leitura", "texto"], "additionalProperties": False}

SCHEMA = {
    "type": "object",
    "properties": {
        **_TOPO,
        "audiencia": _SECAO,
        "chat": _SECAO,
        "publico": _SECAO,
        "contextos": {"type": "array", "items": {
            "type": "object", "properties": {"t": {"type": "integer"}, "contexto": {"type": "string"}},
            "required": ["t", "contexto"], "additionalProperties": False}},
        "mudanca": {"type": "string"},
    },
    "required": ["manchete", "conclusoes", "audiencia", "chat", "publico", "contextos", "mudanca"],
    "additionalProperties": False,
}


def _topo(textos, comp=None):
    """
    A manchete e as conclusoes da Fama: no maximo 5, uma por tema. Contra o
    grupo, o tom da audiencia e do chat sai da conta, nao da Fama.
    """
    tons = {tema: v[0] for tema, v in _leitura_por_tema(comp).items()} | dict.fromkeys(TEMAS_NEUTROS, "neutro")
    # a parte que recebeu o publico da anterior, sem outra igual no grupo: nao ha com o que julgar
    if comp and any(m["chave"] == "ficaram" for m in comp["metricas"]):
        tons.setdefault("Audiência", "neutro")
    vistos, conclusoes = set(), []
    for c in textos.get("conclusoes") or []:
        tema, texto = c.get("tema"), (c.get("texto") or "").strip()
        # menos de 3 palavras nao e conclusao (a Fama ja devolveu um "x")
        if tema not in TEMAS or tema in vistos or len(texto.split()) < 3:
            continue
        vistos.add(tema)
        conclusoes.append({"tema": tema, "tom": tons.get(tema) or (c.get("tom") if c.get("tom") in TONS else "neutro"),
                           "texto": texto})
    return {"manchete": (textos.get("manchete") or "").strip(), "conclusoes": conclusoes[:5]}


def _secao_limpa(v):
    """O texto de uma secao como a Fama devolveu: leitura e texto, sem espaco sobrando."""
    return {c: ((v or {}).get(c) or "").strip() for c in ("leitura", "texto")}


def _amostras(video_id, ts):
    """
    O que foi escrito na janela de cada momento, sem autor (decisao de
    04/12/2026), so para a Fama ler: a amostra nao fica guardada no
    relatorio, que pode virar link publico. Fica so a frase dela.
    """
    with closing(db.conectar(multithread=True)) as con:
        if trechos.preparar(con, video_id) is None:
            return {}
        return {t: secoes.amostra_momento(con, video_id, t, n=40)["amostra"] for t in ts}


def _entrada(d, amostras=None, comparacao=None):
    """O que a Fama le: os numeros sem as series inteiras (a audiencia vai em pontos de 10 min)."""
    s = d["serie"]
    pontos = []
    if s:
        for i in range(0, len(s["t"]), 10):
            bloco = [x for x in s["esp"][i:i + 10] if x is not None]
            if bloco:
                pontos.append({"hora": _hora(d["inicio_iso"], s["t"][i]), "espectadores_media": round(sum(bloco) / len(bloco))})
    momentos = [m | {"amostra_do_chat": (amostras or {}).get(m["t"], [])} for m in d["momentos"]]
    return json.dumps({k: d[k] for k in ("cab", "kpis", "chat", "publico", "ressalvas")}
                      | {"momentos": momentos, "audiencia_a_cada_10_min": pontos}
                      | ({"comparacao": comparacao} if comparacao else {})
                      | ({"mudanca": d["mudou"]} if d.get("mudou") else {}), ensure_ascii=False, default=str)


def gerar(con, e: Escopo, video_id):
    """Gera a proxima versao do relatorio da live para esta conta, ja com a comparacao."""
    fama.checar(con, e, "relatorio")
    d = dados(e, video_id)
    fs = _visiveis(e)
    comp, leitura = _comparacao_padrao(fs, next(x for x in fs if x["id"] == video_id))
    amostras = _amostras(video_id, [m["t"] for m in d["momentos"]])
    textos, msg = fama.chamar_json(SISTEMA, _entrada(d, amostras, leitura), SCHEMA)
    erro = None if textos else "a Fama recusou ou devolveu um formato inválido"
    fama.registrar(con, e.usuario, "relatorio", *fama.uso_da_mensagem(msg), erro=erro, video_id=video_id)
    if not textos:
        raise FamaErro(422, "A Fama não conseguiu escrever este relatório. Tente de novo; nenhum crédito foi gasto.")
    textos.update(_topo(textos, comp))
    # o assunto de cada momento vai para o proprio momento; a amostra lida fica de fora
    contextos = {c["t"]: c["contexto"].strip() for c in textos.pop("contextos", []) if (c.get("contexto") or "").strip()}
    for m in d["momentos"]:
        if amostras.get(m["t"]) and contextos.get(m["t"]):
            m["contexto"] = contextos[m["t"]]
    if any(m.get("contexto") for m in d["momentos"]):
        d["ressalvas"].append("Assunto dos momentos resumido pela Fama de uma amostra do chat, sem autores")
    for k in ("audiencia", "chat", "publico"):
        textos[k] = _secao_limpa(textos.get(k))
    textos["mudanca"] = (textos.get("mudanca") or "").strip() if d.get("mudou") else ""
    versao = (con.execute("SELECT COALESCE(MAX(versao), 0) FROM fama_relatorio WHERE usuario = ? AND video_id = ?",
                          (e.usuario, video_id)).fetchone()[0]) + 1
    conteudo = d | {"textos": textos}
    rid = con.execute("""INSERT INTO fama_relatorio (usuario, video_id, versao, criado_em, modelo, conteudo, comparacao)
                         VALUES (?,?,?,?,?,?,?)""",
                      (e.usuario, video_id, versao, db.agora(), msg.model, json.dumps(conteudo, ensure_ascii=False, default=str),
                       json.dumps(comp, ensure_ascii=False, default=str) if comp else None)).lastrowid
    con.commit()
    return ler(con, e.usuario, rid)


# ---------------------------------------------------------------- leitura

def _linha(r):
    comp = json.loads(r["comparacao"]) if r["comparacao"] else None
    conteudo = json.loads(r["conteudo"])
    # o contexto do resultado saiu (09/12/2026): os relatorios de 08/12 o guardaram, a leitura tira
    if comp:
        comp.pop("contexto", None)
    textos = conteudo.get("textos") or {}
    textos.pop("contexto", None)
    if textos.get("conclusoes"):
        textos["conclusoes"] = [c for c in textos["conclusoes"] if c.get("tema") != "Contexto"]
    trocas = texto.renomear([conteudo.get("cab"), conteudo.get("mudou"), comp])
    if trocas:
        conteudo["textos"] = texto.trocar_no_texto(textos, trocas)
        conteudo["ressalvas"] = texto.trocar_no_texto(conteudo.get("ressalvas"), trocas)
    # o veredito sai da conta na leitura: vale tambem para os relatorios de antes dele
    return {"id": r["id"], "video_id": r["video_id"], "versao": r["versao"], "criado_em": r["criado_em"], "modelo": r["modelo"],
            **conteudo, "comparacao": comp, "veredito": veredito(comp)}


def ler(con, usuario, rid):
    r = con.execute("SELECT * FROM fama_relatorio WHERE id = ? AND usuario = ?", (rid, usuario)).fetchone()
    if not r:
        raise FamaErro(404, "Relatório não encontrado.")
    out = _linha(r)
    out["versoes"] = versoes(con, usuario, r["video_id"])
    return out


def ler_publico(con, rid):
    """Para o link publico: o relatorio sem dono nem versoes."""
    r = con.execute("SELECT * FROM fama_relatorio WHERE id = ?", (rid,)).fetchone()
    return _linha(r) if r else None


def versoes(con, usuario, video_id):
    # "mudou": a versao ja tem a secao "Quando a live mudou" (relatorios de antes de 07/12/2026 nao tem)
    return [{"id": r["id"], "versao": r["versao"], "criado_em": r["criado_em"], "mudou": bool(r["mudou"])} for r in con.execute(
        """SELECT id, versao, criado_em, json_extract(conteudo, '$.mudou') IS NOT NULL AS mudou
           FROM fama_relatorio WHERE usuario = ? AND video_id = ? ORDER BY versao DESC""",
        (usuario, video_id))]


def listar(con, usuario):
    """Uma linha por live: a versao mais recente e quantas existem."""
    rows = con.execute(
        """SELECT r.*, (SELECT COUNT(*) FROM fama_relatorio x WHERE x.usuario = r.usuario AND x.video_id = r.video_id) n
           FROM fama_relatorio r WHERE r.usuario = ?
             AND r.versao = (SELECT MAX(versao) FROM fama_relatorio x WHERE x.usuario = r.usuario AND x.video_id = r.video_id)
           ORDER BY r.criado_em DESC""", (usuario,)).fetchall()
    out = []
    for r in rows:
        c = json.loads(r["conteudo"])["cab"]
        texto.renomear(c)
        out.append({"id": r["id"], "video_id": r["video_id"], "nome": c["nome"], "canal": c["canal"], "data": c["data"],
                    "criado_em": r["criado_em"], "versoes": r["n"]})
    return out


# ---------------------------------------------------------------- comparacao (sob pedido)

# os nomes da pagina da live (07/12/2026): a Fama escreve com as mesmas palavras que a pessoa le na tela.
# "Espectadores que escreveram" (a antiga participacao) saiu: dificil de entender, fica so para a Fama responder
# a faixa de numeros do topo do relatorio mostra cada uma contra a mediana do grupo (08/12/2026)
METRICAS = [("pico", "Pico de espectadores"), ("media", "Média de espectadores"), ("mpm", "Mensagens por minuto"),
            ("pessoas", "Pessoas que escreveram no chat"), ("views_24h", "Visualizações em 24 h")]
# a parte que so recebeu o publico da anterior (trechos.heranca) nao se compara
# pelo tamanho da audiencia nem por quantos escreveram, que crescem com o que
# passava antes: compara-se quanto dela ficou e o ritmo do chat. O pos-jogo de Crystal Palace x Arsenal saia "Acima do grupo" com 65%
# da audiencia indo embora em 15 min (30/12/2026)
METRICAS_HERDEIRA = [("ficaram", "Quanto da audiência recebida ainda assistia 15 min depois (%)"),
                     ("mpm", "Mensagens por minuto")]
_COMPARAVEIS = {**dict(METRICAS), **dict(METRICAS_HERDEIRA)}


def _recebeu(f):
    return f["valores"].get("recebeu") is not None

# refazer a comparacao reescreve o topo do relatorio contra o grupo novo
SISTEMA_COMP = """Você é a Fama, a assistente da Lively. A pessoa trocou o grupo de comparação do relatório de UMA live: reescreva o topo do relatório ("manchete" e "conclusoes") com o grupo novo, que está em "comparacao" do JSON.

""" + REGRAS_GERAIS + "\n" + REGRAS_TOPO

SCHEMA_COMP = {"type": "object", "properties": _TOPO, "required": list(_TOPO), "additionalProperties": False}

# ate 5% para qualquer lado da mediana conta como "na mediana" (a mesma faixa da tela)
FAIXA_MEDIANA = 0.05


def _diferencas(comp):
    """Quanto cada numero da live ficou da mediana do grupo, em fracao (0.2 = 20% acima)."""
    eu = next((l for l in comp["linhas"] if l["eu"]), {})
    out = {}
    # relatorios antigos guardaram metricas que sairam (a participacao): ficam de fora
    for m in comp["metricas"]:
        if m["chave"] not in _COMPARAVEIS:
            continue
        v, med = eu.get(m["chave"]), comp["medianas"].get(m["chave"])
        if isinstance(v, (int, float)) and med:
            out[m["chave"]] = v / med - 1
    return out


def _diferenca_escrita(x):
    """A diferenca para a mediana como a tela mostra: "61% abaixo", "na mediana" ou "10 vezes a mediana" (de 2 vezes para cima)."""
    if 1 + x >= 2:
        vezes = round(1 + x) if 1 + x >= 10 else round(1 + x, 1)
        return f"{vezes:g}".replace(".", ",") + " vezes a mediana"
    if abs(x) < FAIXA_MEDIANA:
        return "na mediana"
    return f"{round(abs(x) * 100)}% {'acima' if x > 0 else 'abaixo'}"


# os numeros de cada tema das conclusoes que tem tom contra o grupo
TEMAS_DO_GRUPO = {"Audiência": ("pico", "media", "views_24h", "ficaram"), "Chat": ("mpm", "pessoas")}


def _leitura_por_tema(comp):
    """Audiencia e chat contra o grupo, pela maioria dos numeros de cada um: {tema: (tom, como a Fama le)}."""
    if not comp:
        return {}
    dif = _diferencas(comp)
    out = {}
    for tema, ks in TEMAS_DO_GRUPO.items():
        xs = [dif[k] for k in ks if k in dif]
        if not xs:
            continue
        acima = sum(1 for x in xs if x >= FAIXA_MEDIANA)
        abaixo = sum(1 for x in xs if x <= -FAIXA_MEDIANA)
        if acima > abaixo and acima >= len(xs) / 2:
            out[tema] = ("bom", "acima do grupo")
        elif abaixo > acima and abaixo >= len(xs) / 2:
            out[tema] = ("ruim", "abaixo do grupo")
        elif acima and abaixo:
            out[tema] = ("neutro", "misto")
        else:
            out[tema] = ("neutro", "na média do grupo")
    return out


def veredito(comp):
    """
    O selo do topo do relatorio, pela conta (a Fama so o repete): melhor ou
    pior do grupo quando fica em 1o ou em ultimo no pico e na media (grupo de
    3 ou mais); senao acima, abaixo, misto ou na media, pela maioria dos numeros.
    """
    if not comp:
        return None
    dif = _diferencas(comp)
    if not dif:
        return None
    tons = ["acima" if x >= FAIXA_MEDIANA else "abaixo" if x <= -FAIXA_MEDIANA else "na" for x in dif.values()]
    acima, abaixo = tons.count("acima"), tons.count("abaixo")
    pos = comp.get("posicoes") or {}
    aud = [pos[k] for k in ("pico", "media", "ficaram") if k in pos]
    if aud and comp["n"] >= 2 and all(p[0] == 1 for p in aud):
        tom, rotulo = "acima", "Melhor do grupo"
    elif aud and comp["n"] >= 2 and all(p[0] == p[1] for p in aud):
        tom, rotulo = "abaixo", "Pior do grupo"
    elif acima > len(tons) / 2:
        tom, rotulo = "acima", "Acima do grupo"
    elif abaixo > len(tons) / 2:
        tom, rotulo = "abaixo", "Abaixo do grupo"
    elif acima and abaixo:
        tom, rotulo = "misto", "Resultado misto"
    else:
        tom, rotulo = "na", "Na média do grupo"
    return {"tom": tom, "rotulo": rotulo, "acima": acima, "abaixo": abaixo, "na": tons.count("na")}


# quantas outras lives a competicao (ou os times) precisa ter para virar o grupo
MIN_PARECIDAS = 3
# trechos do titulo que sao fase, rodada ou narracao, nao a competicao
_FASE = re.compile(r"\bRODADA\b|\bFINAL\b|SEMIFINAL|QUARTAS|OITAVAS|^DIA \d|ÚLTIMO DIA|NARRAÇÃO|NOCHE DE COPA|SOM AMBIENTE|^COM IMAGENS")
# "FINAL DO MUNDIAL DE CLUBES": a fase vem colada no nome da competicao
_FINAL_DE = re.compile(r"^(?:SEMI)?FINAL D[OAE] ")
_SEM_NOME = re.compile(r"\bFIFA\b|\bMASCULIN[AO]\b|\b\d{2}/\d{2}\b|\b(?:19|20)\d{2}\b")


def _competicao(titulo):
    """A competicao do titulo da CazeTV e parecidos ("AO VIVO: A X B | LIGUE 1 26/27 | 7ª RODADA" -> "LIGUE 1")."""
    for parte in (titulo or "").upper().split("|")[1:]:
        parte = _FINAL_DE.sub("", parte.strip())
        if not parte or " X " in f" {parte} " or _FASE.search(parte):
            continue
        nome = re.sub(r"\s+", " ", _SEM_NOME.sub(" ", parte)).strip(" -–")
        if nome:
            return nome
    return None


def _bonita(nome):
    """"COPA DO MUNDO FEMININA SUB-17" -> "Copa do Mundo Feminina Sub-17"."""
    return texto.titulo_bonito(nome)


def _times(f):
    """Os times do nucleo "A X B", sem "FC"."""
    return {re.sub(r"^FC |\bFC$", "", t.strip()).strip() for t in (f["nucleo"] or "").upper().split(" X ") if t.strip()}


# como o relatorio chama as lives do mesmo tipo (api/tipos.py) quando nao e jogo
_PARECIDAS = {"esporte": "outros esportes do canal {}, acompanhados inteiros", "programa": "programas do canal {}, acompanhados inteiros",
              "reprise": "reprises e compactos do canal {}, acompanhados inteiros",
              "som_ambiente": "lives com som ambiente do canal {}, acompanhadas inteiras"}


def _grupo(fs, f, modo, ids=None):
    """As lives do grupo de comparacao e como o relatorio o descreve."""
    if modo == "parecidas":
        grupo = [x for x in fs if x["id"] != f["id"] and x["canal_id"] == f["canal_id"] and x["tipo"] == f["tipo"]
                 and x["categoria"] == f["categoria"] and not x["parcial"] and not x["curta"]]
        # canal de um tipo so (o de quem joga ao vivo, por exemplo): sao as lives dele, sem nome de tipo
        um_tipo = len({x["tipo"] for x in fs if x["canal_id"] == f["canal_id"]}) == 1
        rotulo = f"lives do canal {f['canal']}, acompanhadas inteiras" if um_tipo or f["tipo"] == "jogo" \
            else _PARECIDAS[f["tipo"]].format(f["canal"])
        # quem comecou com o publico de outra parte contra quem tambem comecou, e quem
        # comecou do zero contra quem comecou do zero: a media tipica de um programa da
        # CazeTV e 16 mil num caso e 5,5 mil no outro (30/12/2026)
        mesmos = [x for x in grupo if _recebeu(x) == _recebeu(f)]
        if f["tipo"] != "jogo" and MIN_PARECIDAS <= len(mesmos) < len(grupo):
            grupo = mesmos
            canal = f"canal {f['canal']}"
            rotulo = rotulo.replace(canal, canal + (" que começaram com o público da parte anterior" if _recebeu(f) else " com público próprio"), 1)
        if f["tipo"] == "jogo":
            comp, times = _competicao(f["titulo"]), _times(f)
            mesma = [x for x in grupo if comp and _competicao(x["titulo"]) == comp]
            com_time = [x for x in grupo if _times(x) & times]
            if len(mesma) >= MIN_PARECIDAS:
                grupo, rotulo = mesma, f"jogos da {_bonita(comp)} no canal {f['canal']}, acompanhados inteiros"
            elif len(com_time) >= MIN_PARECIDAS:
                grupo, rotulo = com_time, f"jogos de {' ou '.join(sorted(_bonita(t) for t in times))} no canal {f['canal']}, acompanhados inteiros"
            else:
                rotulo = f"jogos do canal {f['canal']}, acompanhados inteiros"
    elif modo == "canal":
        grupo = [x for x in fs if x["id"] != f["id"] and x["canal_id"] == f["canal_id"] and not x["curta"]]
        rotulo = f"todas as lives do canal {f['canal']}"
    elif modo == "escolhidas":
        pedidos = [i for i in dict.fromkeys(ids or []) if i != f["id"]][:MAX_ESCOLHIDAS]
        por = {x["id"]: x for x in fs}
        grupo = [por[i] for i in pedidos if i in por]
        rotulo = "lives escolhidas"
    else:
        raise FamaErro(422, "Modo de comparação desconhecido.")
    return grupo, rotulo


def _comparacao(f, grupo, rotulo, modo):
    """
    Medianas e posicoes da live no grupo, calculadas pela Lively, e o que a
    Fama le delas (cada metrica com nome e unidade, ja arredondada). Sem o
    texto: ele vem do relatorio ou da comparacao refeita.
    """
    metricas = METRICAS_HERDEIRA if _recebeu(f) else METRICAS
    medianas, posicoes = {}, {}
    for k, _ in metricas:
        vals = [x["valores"].get(k) for x in grupo if x["valores"].get(k) is not None]
        medianas[k] = statistics.median(vals) if vals else None
        meu = f["valores"].get(k)
        posicoes[k] = (1 + sum(1 for x in vals if x > meu), len(vals) + 1) if meu is not None and vals else None
    recentes = sorted(grupo, key=lambda x: x["inicio"] or "", reverse=True)[:8]
    linhas = [{"id": x["id"], "nome": _rotulo(x), "canal": x["canal"], "data": (_data(x["inicio"]) or "")[:5], "eu": x is f,
               **{k: x["valores"].get(k) for k, _ in metricas}} for x in [f, *recentes]]
    rot = dict(metricas)
    def arred(k, x):
        return None if x is None else round(x, 1) if k == "mpm" else round(x)
    def legivel(l):
        return {"nome": l["nome"], "data": l["data"], **{rot[k]: arred(k, l[k]) for k, _ in metricas}}
    leitura = {"live": legivel(linhas[0]), "grupo": rotulo, "lives_no_grupo": len(grupo),
               "medianas_do_grupo": {rot[k]: arred(k, v) for k, v in medianas.items()},
               "posicao_da_live": {rot[k]: f"{p[0]}º de {p[1]}" for k, p in posicoes.items() if p},
               "algumas_lives_do_grupo": [legivel(l) for l in linhas[1:]]}
    nomes = [{"nome": _rotulo(x), "data": (_data(x["inicio"]) or "")[:5]} for x in sorted(grupo, key=lambda x: x["inicio"] or "", reverse=True)]
    comp = {"modo": modo, "grupo": rotulo, "n": len(grupo), "linhas": linhas, "nomes": nomes, "medianas": medianas,
            "posicoes": {k: list(p) for k, p in posicoes.items() if p}, "metricas": [{"chave": k, "rotulo": r} for k, r in metricas],
            "texto": "", "ids_comparar": [f["id"], *[x["id"] for x in recentes[:3]]], "criado_em": db.agora()}
    # a Fama repete o veredito e usa as diferencas prontas: nao faz conta
    v = veredito(comp)
    leitura["veredito_da_lively"] = v["rotulo"] if v else None
    leitura["diferenca_da_mediana"] = {rot[k]: _diferenca_escrita(x) for k, x in _diferencas(comp).items()}
    leitura["leitura_por_tema"] = {tema: v[1] for tema, v in _leitura_por_tema(comp).items()}
    return comp, leitura


def _comparacao_padrao(fs, f):
    """A do relatorio: as lives parecidas do canal; sem elas, todas do canal; sem nenhuma, nada."""
    for modo in ("parecidas", "canal"):
        grupo, rotulo = _grupo(fs, f, modo)
        if grupo:
            return _comparacao(f, grupo, rotulo, modo)
    return None, None


def comparar(con, e: Escopo, rid, modo, ids=None):
    """Refaz a comparacao do relatorio com outro grupo."""
    rel = ler(con, e.usuario, rid)
    fs = _visiveis(e)
    f = next((x for x in fs if x["id"] == rel["video_id"]), None)
    if not f:
        raise FamaErro(404, "A live deste relatório não está mais no acervo.")
    grupo, rotulo = _grupo(fs, f, modo, ids)
    if not grupo:
        raise FamaErro(422, "Não há outras lives para comparar nesse grupo.")
    fama.checar(con, e, "comparacao")
    comp, leitura = _comparacao(f, grupo, rotulo, modo)
    # a Fama le o relatorio gravado (os momentos ja com o assunto) e o grupo novo
    conteudo = json.loads(con.execute("SELECT conteudo FROM fama_relatorio WHERE id = ?", (rid,)).fetchone()[0])
    texto, msg = fama.chamar_json(SISTEMA_COMP, _entrada(conteudo, None, leitura), SCHEMA_COMP, max_tokens=1500)
    erro = None if texto else "a Fama recusou ou devolveu um formato inválido"
    fama.registrar(con, e.usuario, "comparacao", *fama.uso_da_mensagem(msg), erro=erro, video_id=rel["video_id"])
    if not texto:
        raise FamaErro(422, "A Fama não conseguiu escrever a comparação. Tente de novo; nenhum crédito foi gasto.")
    # o topo novo substitui o de antes, inclusive o "resumo" dos relatorios antigos e o contexto do resultado, que saiu
    for k in ("resumo", "fortes", "fracos", "contexto"):
        conteudo["textos"].pop(k, None)
    conteudo["textos"].update(_topo(texto, comp))
    con.execute("UPDATE fama_relatorio SET comparacao = ?, conteudo = ? WHERE id = ? AND usuario = ?",
                (json.dumps(comp, ensure_ascii=False, default=str), json.dumps(conteudo, ensure_ascii=False, default=str),
                 rid, e.usuario))
    con.commit()
    return ler(con, e.usuario, rid)
