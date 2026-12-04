"""
Relatorios da Fama: o relatorio de uma live, sob pedido (01/12/2026).

Numeros, graficos, momentos e ressalvas saem do codigo, com a mesma conta
da pagina da live. A Fama escreve so os textos (resumo e um paragrafo por
secao), num JSON de formato fixo: todo relatorio tem as mesmas secoes e
nenhum numero de grafico vem do modelo.

A comparacao nao entra por padrao: no fim do relatorio a pessoa pede
("lives parecidas", "todas do canal" ou as que escolher) e ela fica
guardada junto. E um resumo com a leitura da Fama; o detalhe lado a lado
continua na pagina Comparar.

Custa creditos da Fama: relatorio 5, comparacao 2 (api/fama.py).
"""
import json
import statistics
from contextlib import closing

from collector import db, yt

from . import fama, ficha, secoes, trechos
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

    # momentos para assistir: as maiores quedas e os maiores picos de reacao, na ordem do tempo
    lista = mom["lista"]
    quedas = []
    for x in sorted([x for x in lista if x["tipo"] == "queda_audiencia"], key=lambda x: -x["magnitude"]):
        # quedas a menos de 10 min sao a mesma queda: fica a maior
        if len(quedas) < 2 and all(abs(x["t"] - q["t"]) >= 600 for q in quedas):
            quedas.append(x)
    # pico de reacao por volume em relacao ao normal: o desvio (magnitude) exagera no
    # comeco da live, quando a media movel ainda e baixa
    picos = []
    for x in sorted([x for x in lista if x["tipo"] == "pico_chat"], key=lambda x: -(x["vezes_mediana"] or 0)):
        # picos a menos de 10 min sao o mesmo momento (uma sequencia de penaltis): fica o maior;
        # e so conta o que passa de 1,5 vez o normal
        if len(picos) < 3 and (x["vezes_mediana"] or 0) >= 1.5 and all(abs(x["t"] - p["t"]) >= 600 for p in picos):
            picos.append(x)
    momentos = []
    for x in sorted(quedas + picos, key=lambda x: x["t"]):
        if x["tipo"] == "queda_audiencia":
            texto = f"A audiência cai {_n(x['magnitude'] * 100)}%" + (f", para {_n(x['espectadores'])} pessoas assistindo." if x["espectadores"] else ".")
        else:
            texto = f"{_n(x['msgs'])} mensagens no minuto" + (f", {_n(x['vezes_mediana'], 1)} vezes o normal da live" if x["vezes_mediana"] else "")
            pal = [p for p in (x.get("palavras") or [])[:3]]
            texto += (", com " + ", ".join(f"“{p}”" for p in pal) + " entre as palavras." if pal else ".")
        momentos.append({"t": x["t"], "hora": _hora(ini, x["t"]), "tempo": _tempo(x["t"]), "tipo": x["tipo"],
                         "texto": texto, "link": _link(video_id, x["t"], ini_trecho)})
    # o recorde de audiencia entra sempre; o do chat junto, se for no mesmo minuto
    rec, rec_chat = mom["recordes"]["audiencia"], mom["recordes"]["chat"]
    if rec:
        texto = f"Recorde de audiência da live: {_n(rec['valor'])} pessoas assistindo"
        if rec_chat and abs(rec_chat["t"] - rec["t"]) <= 60:
            texto += f", no mesmo minuto do recorde do chat ({_n(rec_chat['valor'])} mensagens)"
        momentos = [m for m in momentos if not (m["tipo"] == "pico_chat" and abs(m["t"] - rec["t"]) <= 60)]
        momentos.append({"t": rec["t"], "hora": _hora(ini, rec["t"]), "tempo": _tempo(rec["t"]), "tipo": "recorde",
                         "texto": texto + ".", "link": _link(video_id, rec["t"], ini_trecho)})
        momentos.sort(key=lambda m: m["t"])

    sem_leitura = sum(1 for x in (s["esp"] if s else []) if x is None)
    ressalvas = []
    if f["trecho"]:
        ressalvas.append(f"{f.get('trecho_n') or ''}º trecho do link ({_hora(ini, 0)} às {_hora(ini, dur or 0)})".strip())
    ressalvas.append(f"{_n(v.get('acompanhada'), 0)}% da transmissão acompanhada" if v.get("acompanhada") is not None else "Cobertura não medida")
    if s:
        ressalvas.append(f"{sem_leitura} {'minuto' if sem_leitura == 1 else 'minutos'} sem leitura de audiência")
    if f["parcial"]:
        ressalvas.append("Coleta parcial: os totais podem estar abaixo do real")

    return {
        "cab": {"video_id": video_id, "nome": _rotulo(f), "titulo": f["titulo"], "canal": f["canal"], "canal_id": f["canal_id"],
                "categoria": f["categoria"], "data": t0.astimezone(fama.BRT).strftime("%d/%m/%Y") if t0 else None,
                "inicio": _hora(ini, 0), "fim": _hora(ini, dur) if dur else None, "duracao_s": dur,
                "trecho": f["trecho"], "parcial": f["parcial"], "url": _link(video_id, 0, ini_trecho)},
        "kpis": {"pico": v.get("pico"), "media": v.get("media"), "mensagens": v.get("mensagens"), "pessoas": v.get("pessoas"),
                 "participacao": v.get("participacao"), "mpm": v.get("mpm"), "acompanhada": v.get("acompanhada"),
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
    }


# ---------------------------------------------------------------- textos (Fama)

SISTEMA = """Você é a Fama, a assistente da Lively. Escreva os textos do relatório de UMA live a partir dos números em JSON que a Lively calculou.

Regras:
- Português do Brasil, linguagem simples, frases curtas.
- Use só números que estão no JSON. Pode arredondar (720.135 vira "720 mil"), mas nunca invente nem estime.
- Fale só desta live. Não compare com outras lives nem com a média do canal: a comparação é pedida à parte.
- Horários no relógio de Brasília, como no campo "hora" (ex.: 21h32).
- Cada item de "momentos" traz "amostra_do_chat": o que foi escrito naquela janela, sem quem escreveu (a mesma mensagem repetida vem uma vez, com "vezes"). Em "contextos", escreva para cada momento, com o mesmo "t", uma frase de até 15 palavras com o assunto do chat ali (ex.: "Torcida reagindo à eliminação nos pênaltis."). Resuma com as suas palavras: não copie mensagens, não repita ofensas e não fale de quem escreveu. Se a amostra não deixar o assunto claro, escreva "O chat não deixa claro o motivo."
- Fora dos contextos, não invente o motivo de uma reação.
- Só cite ressalvas no resumo se a coleta for parcial ("parcial" verdadeiro) ou acompanhada abaixo de 90%.
- "resumo": exatamente 3 itens, cada um com até 25 palavras, o mais importante primeiro.
- "audiencia", "chat", "publico": um parágrafo de até 60 palavras cada, sobre o que os números daquela seção mostram."""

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
    },
    "required": ["resumo", "audiencia", "chat", "publico", "contextos"],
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


def _entrada(d, amostras=None):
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
                      | {"momentos": momentos, "audiencia_a_cada_10_min": pontos}, ensure_ascii=False, default=str)


def gerar(con, e: Escopo, video_id):
    """Gera a proxima versao do relatorio da live para esta conta."""
    fama.checar(con, e, "relatorio")
    d = dados(e, video_id)
    amostras = _amostras(video_id, [m["t"] for m in d["momentos"]])
    textos, msg = fama.chamar_json(SISTEMA, _entrada(d, amostras), SCHEMA)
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
    versao = (con.execute("SELECT COALESCE(MAX(versao), 0) FROM fama_relatorio WHERE usuario = ? AND video_id = ?",
                          (e.usuario, video_id)).fetchone()[0]) + 1
    conteudo = d | {"textos": textos}
    rid = con.execute("""INSERT INTO fama_relatorio (usuario, video_id, versao, criado_em, modelo, conteudo)
                         VALUES (?,?,?,?,?,?)""",
                      (e.usuario, video_id, versao, db.agora(), msg.model, json.dumps(conteudo, ensure_ascii=False, default=str))).lastrowid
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
    return [{"id": r["id"], "versao": r["versao"], "criado_em": r["criado_em"]} for r in con.execute(
        "SELECT id, versao, criado_em FROM fama_relatorio WHERE usuario = ? AND video_id = ? ORDER BY versao DESC",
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


METRICAS = [("pico", "Pico"), ("media", "Média"), ("participacao", "Participação (%)"), ("mpm", "Mensagens por minuto")]

SISTEMA_COMP = """Você é a Fama, a assistente da Lively. Escreva um parágrafo de até 70 palavras comparando a live do relatório com o grupo de lives em JSON.
- Português do Brasil, simples. Diga primeiro se ela foi melhor, pior ou parecida, e em quê.
- Use só os números do JSON (medianas, posições e valores), com a unidade do nome da métrica (ex.: "2,59%"). Arredonde números grandes ("159 mil"). Não invente nem estime.
- Diga qual foi o grupo comparado e quantas lives ele tem."""

SCHEMA_COMP = {"type": "object", "properties": {"texto": {"type": "string"}}, "required": ["texto"], "additionalProperties": False}


def comparar(con, e: Escopo, rid, modo, ids=None):
    rel = ler(con, e.usuario, rid)
    fs = _visiveis(e)
    f = next((x for x in fs if x["id"] == rel["video_id"]), None)
    if not f:
        raise FamaErro(404, "A live deste relatório não está mais no acervo.")
    if modo == "parecidas":
        grupo = [x for x in fs if x["id"] != f["id"] and x["canal_id"] == f["canal_id"] and _tipo(x) == _tipo(f)
                 and x["categoria"] == f["categoria"] and not x["parcial"] and not x["curta"]]
        rotulo = f"{'jogos' if _tipo(f) == 'jogo' else 'lives'} parecidos do canal {f['canal']}, com coleta completa"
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
    if not grupo:
        raise FamaErro(422, "Não há outras lives para comparar nesse grupo.")
    fama.checar(con, e, "comparacao")

    medianas, posicoes = {}, {}
    for k, _ in METRICAS:
        vals = [x["valores"].get(k) for x in grupo if x["valores"].get(k) is not None]
        medianas[k] = statistics.median(vals) if vals else None
        meu = f["valores"].get(k)
        posicoes[k] = (1 + sum(1 for x in vals if x > meu), len(vals) + 1) if meu is not None else None
    recentes = sorted(grupo, key=lambda x: x["inicio"] or "", reverse=True)[:8]
    linhas = [{"id": x["id"], "nome": _rotulo(x), "canal": x["canal"], "data": (_data(x["inicio"]) or "")[:5], "eu": x is f,
               **{k: x["valores"].get(k) for k, _ in METRICAS}} for x in [f, *recentes]]
    # o que a Fama le vai com o nome e a unidade de cada metrica, ja arredondado
    rot = dict(METRICAS)
    def arred(k, x):
        return None if x is None else round(x, 2) if k == "participacao" else round(x, 1) if k == "mpm" else round(x)
    def legivel(l):
        return {"nome": l["nome"], "data": l["data"], **{rot[k]: arred(k, l[k]) for k, _ in METRICAS}}
    entrada = json.dumps({"live": legivel(linhas[0]), "grupo": rotulo, "lives_no_grupo": len(grupo),
                          "medianas_do_grupo": {rot[k]: arred(k, v) for k, v in medianas.items()},
                          "posicao_da_live": {rot[k]: f"{p[0]}º de {p[1]}" for k, p in posicoes.items() if p},
                          "algumas_lives_do_grupo": [legivel(l) for l in linhas[1:]]}, ensure_ascii=False, default=str)
    texto, msg = fama.chamar_json(SISTEMA_COMP, entrada, SCHEMA_COMP, max_tokens=1500)
    erro = None if texto else "a Fama recusou ou devolveu um formato inválido"
    fama.registrar(con, e.usuario, "comparacao", *fama.uso_da_mensagem(msg), erro=erro)
    if not texto:
        raise FamaErro(422, "A Fama não conseguiu escrever a comparação. Tente de novo; nenhum crédito foi gasto.")
    comp = {"modo": modo, "grupo": rotulo, "n": len(grupo), "linhas": linhas, "medianas": medianas,
            "posicoes": {k: list(p) for k, p in posicoes.items() if p}, "metricas": [{"chave": k, "rotulo": r} for k, r in METRICAS],
            "texto": texto["texto"], "ids_comparar": [f["id"], *[x["id"] for x in recentes[:3]]], "criado_em": db.agora()}
    con.execute("UPDATE fama_relatorio SET comparacao = ? WHERE id = ? AND usuario = ?",
                (json.dumps(comp, ensure_ascii=False, default=str), rid, e.usuario))
    con.commit()
    return ler(con, e.usuario, rid)
