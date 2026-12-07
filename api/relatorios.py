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

Custa creditos da Fama: relatorio 5 (com a comparacao), refazer a comparacao 2 (api/fama.py).
"""
import json
import statistics
from contextlib import closing

from collector import db, yt

from . import fama, ficha, pilares, secoes, trechos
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

    # momentos para assistir: a mesma escolha da pagina da live (api/pilares.py)
    lista = mom["lista"]
    momentos = []
    for x in pilares.selecionar_momentos(lista, mom["recordes"]):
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
        "kpis": {"pico": v.get("pico"), "media": v.get("media"), "mensagens": v.get("mensagens"), "pessoas": v.get("pessoas"),
                 "mpm": v.get("mpm"), "acompanhada": v.get("acompanhada"),
                 "uma_vez_pct": (pes.get("uma_vez") or {}).get("pct") if pes.get("disponivel") else None,
                 "sem_leitura_min": sem_leitura if s else None},
        "serie": {"t": s["t"], "esp": s["esp"], "mpm": s["mpm"]} if s else None,
        "inicio_iso": ini,
        "quedas_t": [x["t"] for x in lista if x["tipo"] == "queda_audiencia"],
        "picos_t": [x["t"] for x in lista if x["tipo"] == "pico_chat"],
        "chat": {"disponivel": conv.get("disponivel", False), "tom": conv.get("tom"),
                 "perguntas_pct": (conv.get("perguntas") or {}).get("pct"),
                 "palavras": [p["p"] for p in (conv.get("palavras") or [])[:8]],
                 "mediana_mpm": mom["mediana_mpm"],
                 "recorde": {"valor": mom["recordes"]["chat"]["valor"], "hora": _hora(ini, mom["recordes"]["chat"]["t"])}
                 if mom["recordes"]["chat"] else None},
        "publico": {"faixas": pes.get("faixas") or [], "uma_vez": pes.get("uma_vez"), "top10pct": pes.get("top10pct"),
                    "novos_membros": apo.get("novos_membros"), "apoio_brl": apo.get("total_brl"),
                    "superchats": apo.get("superchats"),
                    "voltaram_na_seguinte": {"pessoas": pes["voltaram"]["n"], "pct": pes["voltaram"]["pct"]}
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
               "media": p["media"], "mpm": p["mpm"], "pessoas": p["pessoas"], "coletada": p["coletada"]}
              for i, p in enumerate(m["partes"])]
    # so as trocas que tocam esta parte: a que a abriu e a que a fechou
    trocas = [{"hora": _hora(ini, c["t"]), "de": nome[i], "para": nome[i + 1], "antes": c["antes"], "depois": c["depois"],
               "depois_pct": round(c["depois"] / c["antes"] * 100) if c["antes"] and c["depois"] is not None else None,
               "lado": "comecou" if i + 2 == atual["n"] else "terminou"}
              for i, c in enumerate(m["cortes"]) if atual["n"] in (i + 1, i + 2)]
    return {"parte": atual["n"], "partes": partes, "trocas": trocas}


# ---------------------------------------------------------------- textos (Fama)

SISTEMA = """Você é a Fama, a assistente da Lively. Escreva os textos do relatório de UMA live a partir dos números em JSON que a Lively calculou.

Regras:
- Português do Brasil, linguagem simples, frases curtas.
- Use só números que estão no JSON. Pode arredondar (720.135 vira "720 mil"), mas nunca invente nem estime.
- Chame os números como a Lively mostra na tela: "pico de espectadores", "média de espectadores", "pessoas que escreveram no chat", "mensagens por minuto". Não use a palavra "participação" nem calcule quantos dos espectadores escreveram (a Lively não mostra essa conta no relatório).
- Em "resumo", "audiencia", "chat" e "publico", fale só desta live: não compare com outras lives nem com a média do canal.
- "comparacao": um parágrafo de até 70 palavras comparando esta live com o grupo em "comparacao" do JSON. Diga primeiro se ela foi melhor, pior ou parecida, e em quê. Use só as medianas e posições do JSON e diga qual é o grupo e quantas lives ele tem. Se o JSON não tiver "comparacao", devolva "".
- Horários no relógio de Brasília, como no campo "hora" (ex.: 21h32).
- Cada item de "momentos" traz "amostra_do_chat": o que foi escrito naquela janela, sem quem escreveu (a mesma mensagem repetida vem uma vez, com "vezes"). Em "contextos", escreva para cada momento, com o mesmo "t", uma frase de até 15 palavras com o assunto do chat ali (ex.: "Torcida reagindo à eliminação nos pênaltis."). Resuma com as suas palavras: não copie mensagens, não repita ofensas e não fale de quem escreveu. Se a amostra não deixar o assunto claro, escreva "O chat não deixa claro o motivo."
- Fora dos contextos, não invente o motivo de uma reação.
- Só cite ressalvas no resumo se a live foi acompanhada em parte ("parcial" verdadeiro) ou menos de 90% dela foi acompanhada. Diga "acompanhada", nunca "coletada" nem "ouvida".
- "resumo": exatamente 3 itens, cada um com até 25 palavras, o mais importante primeiro.
- "audiencia", "chat", "publico": um parágrafo de até 60 palavras cada, sobre o que os números daquela seção mostram.
- "mudanca": se o JSON tiver "mudanca", esta live é uma parte de um link em que o canal mudou o que transmitia (ex.: o jogo virou pós-jogo, com quem já estava assistindo). Escreva um parágrafo de até 70 palavras, do ponto de vista desta parte ("parte" diz qual é ela): quando e para o quê a transmissão mudou, quanto da audiência seguiu depois da troca ("depois_pct" é a média dos 5 min depois sobre a dos 5 min antes) e como os números desta parte ficam ao lado dos da outra. Chame cada parte pelo "nome". Não diga que as pessoas saíram ou ficaram: a Lively mede quantas assistiam, não quem. Sem "mudanca" no JSON, devolva ""."""

SCHEMA = {
    "type": "object",
    "properties": {
        "resumo": {"type": "array", "items": {"type": "string"}},
        "audiencia": {"type": "string"},
        "chat": {"type": "string"},
        "publico": {"type": "string"},
        "contextos": {"type": "array", "items": {
            "type": "object", "properties": {"t": {"type": "integer"}, "contexto": {"type": "string"}},
            "required": ["t", "contexto"], "additionalProperties": False}},
        "comparacao": {"type": "string"},
        "mudanca": {"type": "string"},
    },
    "required": ["resumo", "audiencia", "chat", "publico", "contextos", "comparacao", "mudanca"],
    "additionalProperties": False,
}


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
    fama.registrar(con, e.usuario, "relatorio", *fama.uso_da_mensagem(msg), erro=erro)
    if not textos:
        raise FamaErro(422, "A Fama não conseguiu escrever este relatório. Tente de novo; nenhum crédito foi gasto.")
    textos["resumo"] = [t for t in textos.get("resumo", []) if t][:3]
    # o assunto de cada momento vai para o proprio momento; a amostra lida fica de fora
    contextos = {c["t"]: c["contexto"].strip() for c in textos.pop("contextos", []) if (c.get("contexto") or "").strip()}
    for m in d["momentos"]:
        if amostras.get(m["t"]) and contextos.get(m["t"]):
            m["contexto"] = contextos[m["t"]]
    if any(m.get("contexto") for m in d["momentos"]):
        d["ressalvas"].append("Assunto dos momentos resumido pela Fama de uma amostra do chat, sem autores")
    textos["mudanca"] = (textos.get("mudanca") or "").strip() if d.get("mudou") else ""
    texto_comp = (textos.pop("comparacao", "") or "").strip()
    if comp:
        comp["texto"] = texto_comp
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
    return {"id": r["id"], "video_id": r["video_id"], "versao": r["versao"], "criado_em": r["criado_em"], "modelo": r["modelo"],
            **json.loads(r["conteudo"]), "comparacao": json.loads(r["comparacao"]) if r["comparacao"] else None}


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
        out.append({"id": r["id"], "video_id": r["video_id"], "nome": c["nome"], "canal": c["canal"], "data": c["data"],
                    "criado_em": r["criado_em"], "versoes": r["n"]})
    return out


# ---------------------------------------------------------------- comparacao (sob pedido)

def _tipo(f):
    """jogo (confronto ao vivo) ou outro (compacto, reprise, programa): o que torna duas lives parecidas."""
    t = (f["titulo"] or "").upper().strip()
    ao_vivo = t.startswith(("AO VIVO", "JOGO COMPLETO"))
    return "jogo" if ao_vivo and " X " in f" {(f['nucleo'] or '').upper()} " else "outro"


# os nomes da pagina da live (07/12/2026): a Fama escreve com as mesmas palavras que a pessoa le na tela.
# "Espectadores que escreveram" (a antiga participacao) saiu: dificil de entender, fica so para a Fama responder
METRICAS = [("pico", "Pico de espectadores"), ("media", "Média de espectadores"), ("mpm", "Mensagens por minuto"),
            ("views_24h", "Visualizações em 24 h")]

SISTEMA_COMP = """Você é a Fama, a assistente da Lively. Escreva um parágrafo de até 70 palavras comparando a live do relatório com o grupo de lives em JSON.
- Português do Brasil, simples. Diga primeiro se ela foi melhor, pior ou parecida, e em quê.
- Use só os números do JSON (medianas, posições e valores). Arredonde números grandes ("159 mil"). Não invente nem estime.
- Chame cada número pelo nome do JSON ("pico de espectadores", "média de espectadores"...). Não use a palavra "participação" nem calcule quantos espectadores escreveram.
- Diga qual foi o grupo comparado e quantas lives ele tem."""

SCHEMA_COMP = {"type": "object", "properties": {"texto": {"type": "string"}}, "required": ["texto"], "additionalProperties": False}


def _grupo(fs, f, modo, ids=None):
    """As lives do grupo de comparacao e como o relatorio o descreve."""
    if modo == "parecidas":
        grupo = [x for x in fs if x["id"] != f["id"] and x["canal_id"] == f["canal_id"] and _tipo(x) == _tipo(f)
                 and x["categoria"] == f["categoria"] and not x["parcial"] and not x["curta"]]
        rotulo = f"{'jogos' if _tipo(f) == 'jogo' else 'lives'} parecidos do canal {f['canal']}, acompanhadas inteiras"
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
    medianas, posicoes = {}, {}
    for k, _ in METRICAS:
        vals = [x["valores"].get(k) for x in grupo if x["valores"].get(k) is not None]
        medianas[k] = statistics.median(vals) if vals else None
        meu = f["valores"].get(k)
        posicoes[k] = (1 + sum(1 for x in vals if x > meu), len(vals) + 1) if meu is not None and vals else None
    recentes = sorted(grupo, key=lambda x: x["inicio"] or "", reverse=True)[:8]
    linhas = [{"id": x["id"], "nome": _rotulo(x), "canal": x["canal"], "data": (_data(x["inicio"]) or "")[:5], "eu": x is f,
               **{k: x["valores"].get(k) for k, _ in METRICAS}} for x in [f, *recentes]]
    rot = dict(METRICAS)
    def arred(k, x):
        return None if x is None else round(x, 1) if k == "mpm" else round(x)
    def legivel(l):
        return {"nome": l["nome"], "data": l["data"], **{rot[k]: arred(k, l[k]) for k, _ in METRICAS}}
    leitura = {"live": legivel(linhas[0]), "grupo": rotulo, "lives_no_grupo": len(grupo),
               "medianas_do_grupo": {rot[k]: arred(k, v) for k, v in medianas.items()},
               "posicao_da_live": {rot[k]: f"{p[0]}º de {p[1]}" for k, p in posicoes.items() if p},
               "algumas_lives_do_grupo": [legivel(l) for l in linhas[1:]]}
    comp = {"modo": modo, "grupo": rotulo, "n": len(grupo), "linhas": linhas, "medianas": medianas,
            "posicoes": {k: list(p) for k, p in posicoes.items() if p}, "metricas": [{"chave": k, "rotulo": r} for k, r in METRICAS],
            "texto": "", "ids_comparar": [f["id"], *[x["id"] for x in recentes[:3]]], "criado_em": db.agora()}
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
    texto, msg = fama.chamar_json(SISTEMA_COMP, json.dumps(leitura, ensure_ascii=False, default=str), SCHEMA_COMP, max_tokens=1500)
    erro = None if texto else "a Fama recusou ou devolveu um formato inválido"
    fama.registrar(con, e.usuario, "comparacao", *fama.uso_da_mensagem(msg), erro=erro)
    if not texto:
        raise FamaErro(422, "A Fama não conseguiu escrever a comparação. Tente de novo; nenhum crédito foi gasto.")
    comp["texto"] = texto["texto"]
    con.execute("UPDATE fama_relatorio SET comparacao = ? WHERE id = ? AND usuario = ?",
                (json.dumps(comp, ensure_ascii=False, default=str), rid, e.usuario))
    con.commit()
    return ler(con, e.usuario, rid)
