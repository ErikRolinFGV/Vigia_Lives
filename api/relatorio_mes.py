"""
Relatorio do mes (09/12/2026, ponto 2 do Erik): um por conta, com todos os
canais que ela ve, sobre o mes que fechou. Chega sozinho: a thread da API
(api/main.py) confere de hora em hora e gera o que falta a partir do dia 1o;
se a API estava parada no dia 1o, sai quando ela volta. Ninguem escolhe canal
nem mes; os meses anteriores ficam na lista.

    python -m api.relatorio_mes previa erik 2026-10          # os numeros, sem a Fama
    python -m api.relatorio_mes gerar erik 2026-10 [--refazer]
    python -m api.relatorio_mes pendentes                     # o que a thread faz

Decisoes do Erik (09/12/2026):
  - so no plano Empresarial (a Fama escreve o topo); o admin gera para testar;
    nao gasta creditos; fica no app (o e-mail vem com o dominio, na Magalu);
  - entre meses, so medianas por live: o total de um mes incompleto engana;
  - (30/12/2026) as medianas sao do tipo principal do canal (o jogo, na
    CazeTV) e a tabela "Por tipo de live" traz os outros: jogo, reprise e som
    ambiente juntos nao descreviam nenhum deles. A live acompanhada em parte
    entra no ranking e nas competicoes com "pelo menos" (os seis maiores jogos
    de dezembro ficavam de fora), mas nao na mediana do canal;
  - canal com menos de MIN_LIVES lives inteiras no mes aparece com as lives e
    os numeros, sem comparacao com o mes anterior e sem conclusao da Fama.
    FRAQUEZA conhecida: um canal de 4 lives por mes nunca recebe conclusao;
  - o canal que a conta passou a acompanhar no meio do mes leva "desde dd/mm";
  - por competicao so descreve (MIN_COMPETICAO jogos inteiros), nao explica.
    Horario e dia ficam de fora: andam junto com a competicao e um jogo
    invertia a conclusao (o "contexto do resultado" saiu em 09/12/2026).
Os numeros sao da Lively; a Fama escreve a manchete, as conclusoes e o assunto
dos maiores momentos, lendo a amostra do chat sem autores (04/12/2026).
"""
import argparse
import json
import sys
import statistics
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timezone

from collector import db, yt

from . import acessos, fama, pilares, texto, tipos
from . import relatorios as R
from . import trechos
from .escopo import Escopo
from .fama import BRT, FamaErro, _hora, _rotulo

# lives inteiras no mes para a Lively tirar conclusao sobre o canal (e no mes anterior, para comparar)
MIN_LIVES = tipos.MIN_TIPICA
# jogos de uma competicao no mes para ela ganhar uma linha
MIN_COMPETICAO = R.MIN_PARECIDAS
# os maiores momentos do mes, um por live
N_MOMENTOS = 5
METRICAS = R.METRICAS
FAIXA = R.FAIXA_MEDIANA
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
         "novembro", "dezembro"]


# ---------------------------------------------------------------- meses

def _mes(iso):
    t = yt.parse_ts(iso) if iso else None
    return t.astimezone(BRT).strftime("%Y-%m") if t else None


def anterior(mes):
    a, m = map(int, mes.split("-"))
    return f"{a - 1}-12" if m == 1 else f"{a}-{m - 1:02d}"


def mes_fechado(agora=None):
    """O mes que acabou de fechar, no relogio de Brasilia."""
    agora = (agora or datetime.now(timezone.utc)).astimezone(BRT)
    return anterior(agora.strftime("%Y-%m"))


def nome_mes(mes, ano=True):
    a, m = map(int, mes.split("-"))
    return f"{MESES[m - 1]} de {a}" if ano else MESES[m - 1]


def _ddmm(iso):
    t = yt.parse_ts(iso) if iso else None
    return t.astimezone(BRT).strftime("%d/%m") if t else ""


# ---------------------------------------------------------------- numeros (codigo)

def _medianas(fs):
    out = {}
    for k, _ in METRICAS:
        vals = [f["valores"].get(k) for f in fs if f["valores"].get(k) is not None]
        out[k] = statistics.median(vals) if vals else None
    return out


def _tom(x):
    return "acima" if x >= FAIXA else "abaixo" if x <= -FAIXA else "na"


def _selo(dif, mes_ant):
    """O canal contra o mes anterior, pela maioria das medianas (a mesma faixa de 5% da tela)."""
    if not dif:
        return None
    tons = [_tom(x) for x in dif.values()]
    acima, abaixo, nome = tons.count("acima"), tons.count("abaixo"), nome_mes(mes_ant, ano=False)
    if acima > len(tons) / 2:
        return {"tom": "acima", "rotulo": f"Acima de {nome}"}
    if abaixo > len(tons) / 2:
        return {"tom": "abaixo", "rotulo": f"Abaixo de {nome}"}
    if acima and abaixo:
        return {"tom": "misto", "rotulo": "Resultado misto"}
    return {"tom": "na", "rotulo": f"Como em {nome}"}


def _por_tema(dif, mes_ant):
    """Audiencia e chat contra o mes anterior, pela maioria dos numeros de cada um: {tema: (tom, como a Fama le)}."""
    nome, out = nome_mes(mes_ant, ano=False), {}
    for tema, ks in R.TEMAS_DO_GRUPO.items():
        tons = [_tom(dif[k]) for k in ks if k in dif]
        if not tons:
            continue
        acima, abaixo = tons.count("acima"), tons.count("abaixo")
        if acima > abaixo and acima >= len(tons) / 2:
            out[tema] = ("bom", f"acima de {nome}")
        elif abaixo > acima and abaixo >= len(tons) / 2:
            out[tema] = ("ruim", f"abaixo de {nome}")
        elif acima and abaixo:
            out[tema] = ("neutro", "misto")
        else:
            out[tema] = ("neutro", f"como em {nome}")
    return out


def _diferenca_escrita(x, mes_ant):
    """Como a tela mostra a diferenca para o mes anterior: "61% abaixo", "igual" ou "2,1 vezes a de outubro"."""
    if 1 + x >= 2:
        vezes = round(1 + x) if 1 + x >= 10 else round(1 + x, 1)
        return f"{vezes:g}".replace(".", ",") + f" vezes a de {nome_mes(mes_ant, ano=False)}"
    if abs(x) < FAIXA:
        return "igual"
    return f"{round(abs(x) * 100)}% {'acima' if x > 0 else 'abaixo'}"


def _desde(con, usuario, canal_id):
    """Quando a conta passou a acompanhar o canal: o recorte dela; sem recorte, quando a Lively comecou."""
    r = con.execute("SELECT desde FROM recorte WHERE usuario = ? AND canal_id = ?", (usuario, canal_id)).fetchone()
    if not r:
        r = con.execute("SELECT acompanhado_desde FROM canal WHERE canal_id = ?", (canal_id,)).fetchone()
    return r[0] if r and r[0] else None


def _pela_audiencia(f):
    """Do maior pico para o menor; a parte que so recebeu publico da anterior nao tem pico e vai para o fim."""
    v = f["valores"]
    return (v.get("pico") is None, -(v.get("pico") or 0), -(v.get("recebeu") or 0))


def _competicoes(fs):
    """
    As competicoes com MIN_COMPETICAO jogos no mes, pela mediana de pico. So
    descreve. O jogo acompanhado em parte conta: o pico dele e "pelo menos" o
    lido, entao a mediana tambem ("pelo_menos"); sem ele, o Mundial de Clubes,
    com os tres jogos maiores de dezembro, nao aparecia (30/12/2026).
    """
    grupos = defaultdict(list)
    for f in fs:
        c = R._competicao(f["titulo"]) if f["tipo"] == "jogo" else None
        if c:
            grupos[c].append(f)
    out = []
    for c, xs in grupos.items():
        if len(xs) < MIN_COMPETICAO:
            continue
        med = _medianas(xs)
        out.append({"nome": R._bonita(c), "n": len(xs), "pico": med["pico"], "mpm": med["mpm"], "pessoas": med["pessoas"],
                    "pelo_menos": any(x["parcial"] for x in xs),
                    "lives": [_rotulo(x) for x in sorted(xs, key=_pela_audiencia)]})
    return sorted(out, key=lambda x: -(x["pico"] or 0))


def _momentos_e_palavras(con, fs):
    """
    O maior pico de chat de cada live (o mesmo da pagina dela) e os
    N_MOMENTOS maiores do mes, um por live; as palavras do chat somadas.
    """
    cands, palavras = [], Counter()
    for f in fs:
        try:
            p = pilares.calcular(con, f["id"])
        except Exception:  # noqa: BLE001 - uma live que nao abre nao derruba o mes inteiro
            continue
        picos = [m for m in p["momentos"]["lista"] if m["tipo"] == "pico_chat" and m.get("msgs")]
        if picos:
            m = max(picos, key=lambda x: x["msgs"])
            cands.append({"video_id": f["id"], "live": _rotulo(f), "data": _ddmm(f["inicio"]), "t": m["t"],
                          "hora": _hora(p["inicio"], m["t"]), "msgs": m["msgs"], "vezes": m.get("vezes"),
                          "palavras": (m.get("palavras") or [])[:4], "link": m["link"]})
        for w in (p.get("conversa") or {}).get("palavras") or []:
            palavras[w["p"]] += w["n"]
    momentos = sorted(cands, key=lambda x: -x["msgs"])[:N_MOMENTOS]
    return momentos, [{"p": p, "n": n} for p, n in palavras.most_common(12)]


def _linha(f, rels):
    return {"id": f["id"], "nome": _rotulo(f), "data": _ddmm(f["inicio"]),
            **{k: f["valores"].get(k) for k, _ in METRICAS}, "relatorio_id": rels.get(f["id"]),
            "tipo": f["tipo"], "parcial": f["parcial"], "acompanhada": f["valores"].get("acompanhada"),
            "recebeu": f["valores"].get("recebeu"), "ficaram": f["valores"].get("ficaram"), "ficaram_min": f["ficaram_min"]}


def dados(e: Escopo, mes):
    """Tudo o que o relatorio do mes mostra, calculado pela Lively. Sem texto da Fama."""
    fs = [f for f in R._visiveis(e) if not f["curta"]]
    ant = anterior(mes)
    do_mes = [f for f in fs if _mes(f["inicio"]) == mes]
    por_canal = defaultdict(list)
    for f in do_mes:
        por_canal[f["canal_id"]].append(f)
    canais = []
    with closing(db.conectar(multithread=True)) as con:
        rels = {r[0]: r[1] for r in con.execute(
            "SELECT video_id, MAX(id) FROM fama_relatorio WHERE usuario = ? GROUP BY video_id", (e.usuario,))}
        for cid, xs in sorted(por_canal.items(), key=lambda kv: -len(kv[1])):
            # parcial: o pico e os totais medem so a janela acompanhada; entra no ranking, nao nas medianas
            inteiras = sorted((f for f in xs if not f["parcial"]), key=_pela_audiencia)
            # as medianas sao do tipo que representa o canal; sem um, de todas as lives dele
            principal = tipos.principal(inteiras)
            base = [f for f in inteiras if principal is None or f["tipo"] == principal]
            do_ant = [f for f in fs if f["canal_id"] == cid and not f["parcial"] and _mes(f["inicio"]) == ant
                      and (principal is None or f["tipo"] == principal)]
            med = _medianas(base)
            conclusivo = len(base) >= MIN_LIVES
            comparavel = conclusivo and len(do_ant) >= MIN_LIVES
            med_ant = _medianas(do_ant) if comparavel else None
            dif = {k: med[k] / med_ant[k] - 1 for k, _ in METRICAS
                   if comparavel and med[k] is not None and med_ant[k]}
            desde = _desde(con, e.usuario, cid)
            momentos, palavras = _momentos_e_palavras(con, xs)
            canais.append({
                "canal_id": cid, "canal": xs[0]["canal"],
                # so quando a conta comecou a acompanhar dentro do mes
                "desde": _ddmm(desde) if desde and _mes(desde) == mes else None,
                "n": len(xs), "n_inteiras": len(inteiras), "n_tipica": len(base),
                "tipo": principal, "tipica": tipos.NOMES[principal][2] if principal else "live típica",
                "horas": round(sum(f["valores"].get("duracao") or 0 for f in xs) / 3600, 1),
                "medianas": med, "conclusivo": conclusivo, "comparavel": comparavel,
                "anterior": {"n": len(do_ant), "medianas": med_ant} if comparavel else None,
                "dif": dif, "selo": _selo(dif, ant) if comparavel else None,
                "lives": [_linha(f, rels) for f in sorted(xs, key=_pela_audiencia)],
                # so nos relatorios de antes de 30/12/2026: agora elas estao em "lives"
                "parciais": [],
                "por_tipo": tipos.por_tipo(inteiras, [k for k, _ in METRICAS]) if principal else [],
                "competicoes": _competicoes(xs),
                "momentos": momentos,
                "palavras": palavras,
            })
    return {"mes": mes, "rotulo": nome_mes(mes), "anterior": ant, "anterior_rotulo": nome_mes(ant, ano=False),
            "n_lives": len(do_mes), "canais": canais}


# ---------------------------------------------------------------- textos (Fama)

TEMAS = ["Audiência", "Chat", "Destaque", "Competição", "Momento", "Canais"]

# duas chamadas (09/12/2026): com as amostras do chat junto, a Fama devolvia o topo vazio.
# Primeiro o assunto de cada momento; depois o topo, que ja le os assuntos.
SISTEMA_ASSUNTOS = """Você é a Fama, a assistente da Lively. Para cada item de "momentos" (os maiores picos de mensagens do mês, um por live), escreva o assunto do chat naquele minuto.

Regras:
- Português do Brasil, linguagem simples.
- "assuntos": para cada momento, com o mesmo "id", uma frase de até 15 palavras com o assunto do chat ali, a partir da "amostra_do_chat" (ex.: "Torcida reagindo à eliminação nos pênaltis.").
- A amostra é o que foi escrito naquela janela, sem quem escreveu (a mesma mensagem repetida vem uma vez, com "vezes"). Resuma com as suas palavras: não copie mensagens, não repita ofensas e não fale de quem escreveu.
- A amostra é de um minuto no meio da live, e muita mensagem é torcida pelo que ainda vai acontecer. Só diga que um time venceu, se classificou ou foi eliminado quando muitas mensagens reagem a isso como fato consumado; senão, diga o que a torcida fazia (ex.: "Torcida confiante do Palmeiras e provocações dos rivais."), sem falar do resultado.
- Se a amostra não deixar o assunto claro, escreva "O chat não deixa claro o motivo."."""

SCHEMA_ASSUNTOS = {
    "type": "object",
    "properties": {"assuntos": {"type": "array", "items": {
        "type": "object", "properties": {"id": {"type": "integer"}, "assunto": {"type": "string"}},
        "required": ["id", "assunto"], "additionalProperties": False}}},
    "required": ["assuntos"],
    "additionalProperties": False,
}

SISTEMA = """Você é a Fama, a assistente da Lively. Escreva o topo do relatório do MÊS de uma conta a partir dos números em JSON que a Lively calculou: as lives que a conta acompanhou no mês, canal por canal.

Regras:
- Português do Brasil, linguagem simples, frases curtas. O topo é levado a uma reunião de diretoria: o julgamento primeiro, sem rodeio e sem adjetivo vazio.
- Use só números do JSON (pode arredondar: 720.135 vira "720 mil"), nunca invente nem faça contas: a diferença de cada mediana para o mês anterior já vem pronta em "diferenca_para_o_mes_anterior".
- Os números do mês são medianas por live, só das lives do tipo que está em "tipica" (ex.: "jogo típico"): chame como está lá ("o jogo típico do mês") ou de "mediana", nunca de total. "por_tipo" traz a mediana dos outros tipos: não compare um tipo com outro como se fosse resultado bom ou ruim.
- Uma live com "acompanhada_em_parte" teve pelo menos o pico mostrado: escreva "pelo menos 2,96 milhões". O mesmo vale para a competição com "pelo_menos". Não diga por que ela foi acompanhada em parte.
- Uma live com "recebeu_da_parte_anterior" começou com o público do que passava antes no mesmo link e não tem pico: diga "recebeu 489 mil pessoas da parte anterior", nunca que ela atraiu esse público.
- Chame os números como a Lively mostra: "pico de espectadores", "média de espectadores", "pessoas que escreveram no chat", "mensagens por minuto", "visualizações em 24 h".
- Diga "acompanhada", nunca "coletada" nem "ouvida".
- Fale só dos canais que estão em "canais" e só do que existe no JSON: não diga que falta um dado nem o que a Lively não mediu.
- Não dê recomendações nem fale do próximo mês. Não explique por que um número subiu ou caiu: a Lively mostra o que aconteceu, não a causa. Pode dizer que uma competição teve a maior mediana, nunca que ela causou o resultado. Não fale de horário nem de dia da semana.
- Logo abaixo do topo a tela mostra, em cartões, as medianas do mês e, quando há mês anterior, a diferença para ele. Não repita esses números no topo: diga o que eles significam. Pode citar um número que não está nos cartões quando ele é a própria conclusão (ex.: o pico da maior live do mês).
- Bom ou ruim só contra o mês anterior. Sem "mes_anterior", não chame a audiência nem o chat de fraco, modesto, pequeno, forte ou alto: descreva o padrão do mês (ex.: "a audiência se concentra em poucos jogos grandes"; "o chat acelera nos clássicos").
- "manchete": até 20 palavras, sem números, com a conclusão principal do mês. Se houver um canal só e ele tiver "selo_da_lively", comece com as palavras dele (ex.: "Acima de outubro:"). Com mais de um canal, a conclusão da conta inteira.
- "conclusoes": de 3 a 5, a mais importante primeiro (3 fortes valem mais que 5 com uma fraca), no máximo uma por tema e canal. Cada uma com até 14 palavras, começando pelo julgamento em uma ou duas palavras e dois-pontos (ex.: "Concentrada:", "Explosivo:"), sem repetir a manchete. Os temas:
  - "Audiência" e "Chat": o mês contra o anterior, concordando com "leitura_por_tema"; sem "mes_anterior", o padrão do mês, sem dizer se é bom ou ruim;
  - "Destaque": a live que mais se destacou, de "maiores_lives";
  - "Competição": só se houver pelo menos duas em "competicoes": qual teve a maior mediana;
  - "Momento": o maior momento do mês e o "assunto" do chat nele;
  - "Canais": só com mais de um canal em "canais", como eles ficaram lado a lado.
  Em "canal", o nome do canal de que a conclusão fala, exatamente como em "canais", ou "" quando ela fala da conta inteira."""

SCHEMA = {
    "type": "object",
    "properties": {
        "manchete": {"type": "string"},
        "conclusoes": {"type": "array", "items": {
            "type": "object", "properties": {"tema": {"type": "string", "enum": TEMAS}, "canal": {"type": "string"},
                                             "texto": {"type": "string"}},
            "required": ["tema", "canal", "texto"], "additionalProperties": False}},
    },
    "required": ["manchete", "conclusoes"],
    "additionalProperties": False,
}


def _arred(k, x):
    return None if x is None else round(x, 1) if k == "mpm" else round(x)


def _entrada_assuntos(momentos, amostras):
    return json.dumps({"momentos": [{"id": i, "live": m["live"], "hora": m["hora"], "amostra_do_chat": amostras[i]}
                                    for i, m in enumerate(momentos) if amostras.get(i)]}, ensure_ascii=False)


def _entrada(d, momentos):
    """O que a Fama le para o topo: so os canais com lives para concluir, os numeros ja com nome e os momentos."""
    rot = dict(METRICAS)
    canais = []
    for c in d["canais"]:
        if not c["conclusivo"]:
            continue

        def legivel(l):
            return {"live": l["nome"], "tipo": tipos.NOMES[l["tipo"]][0].lower(), "data": l["data"],
                    **{rot[k]: _arred(k, l[k]) for k, _ in METRICAS if l[k] is not None},
                    **({"acompanhada_em_parte": True} if l["parcial"] else {}),
                    **({"recebeu_da_parte_anterior": l["recebeu"]} if l["recebeu"] else {})}

        # as menores do tipo da mediana: um som ambiente nao e "a pior live" do mes dos jogos
        do_tipo = [l for l in c["lives"] if not l["parcial"] and l["pico"] is not None and l["tipo"] == (c["tipo"] or l["tipo"])]
        x = {"canal": c["canal"], "tipica": c["tipica"], "lives_na_mediana": c["n_tipica"],
             "medianas_do_mes": {rot[k]: _arred(k, v) for k, v in c["medianas"].items()},
             "maiores_lives": [legivel(l) for l in c["lives"][:3]],
             "menores_lives": [legivel(l) for l in do_tipo[3:][-3:]],
             "por_tipo": [{"tipo": t["nome"], "lives": t["n"], **{rot[k]: _arred(k, v) for k, v in t["medianas"].items() if v is not None}}
                          for t in c["por_tipo"]],
             "competicoes": [{"competicao": k["nome"], "jogos": k["n"], "pico_de_espectadores_mediano": _arred("pico", k["pico"]),
                              "mensagens_por_minuto_medianas": _arred("mpm", k["mpm"]),
                              **({"pelo_menos": True} if k["pelo_menos"] else {})} for k in c["competicoes"]],
             "palavras_mais_escritas_no_chat": [w["p"] for w in c["palavras"]],
             "maiores_momentos": [{"live": m["live"], "data": m["data"], "hora": m["hora"], "mensagens_no_minuto": m["msgs"],
                                   "vezes_o_normal_da_live": m["vezes"], "assunto": m.get("assunto") or ""}
                                  for m in momentos if m["canal"] == c["canal"]]}
        if c["desde"]:
            x["acompanhado_desde"] = c["desde"]
        if c["comparavel"]:
            x["mes_anterior"] = {
                "lives_na_mediana": c["anterior"]["n"],
                "medianas": {rot[k]: _arred(k, v) for k, v in c["anterior"]["medianas"].items()},
                "diferenca_para_o_mes_anterior": {rot[k]: _diferenca_escrita(v, d["anterior"]) for k, v in c["dif"].items()},
                "leitura_por_tema": {t: v[1] for t, v in _por_tema(c["dif"], d["anterior"]).items()},
            }
            x["selo_da_lively"] = c["selo"]["rotulo"]
        canais.append(x)
    return json.dumps({"mes": nome_mes(d["mes"]), "mes_anterior": nome_mes(d["anterior"]), "canais": canais},
                      ensure_ascii=False, default=str)


def _topo(resp, d):
    """
    A manchete e as conclusoes da Fama, no maximo 5, uma por tema e canal. O
    tom e da conta: audiencia e chat contra o mes anterior; o resto, neutro.
    """
    canais = {c["canal"]: c for c in d["canais"] if c["conclusivo"]}
    if not canais:
        return {"manchete": "", "conclusoes": []}
    vistos, out = set(), []
    for c in resp.get("conclusoes") or []:
        tema, texto = c.get("tema"), (c.get("texto") or "").strip()
        canal = c.get("canal") if c.get("canal") in canais else ""
        if tema not in TEMAS or (tema, canal) in vistos or len(texto.split()) < 3:
            continue
        alvo = canais.get(canal) or (next(iter(canais.values())) if len(canais) == 1 else None)
        if tema == "Canais" and len(canais) < 2:
            continue
        # "a maior mediana" de uma competicao so faz sentido contra outra
        if tema == "Competição" and not (alvo and len(alvo["competicoes"]) >= 2):
            continue
        vistos.add((tema, canal))
        tons = _por_tema(alvo["dif"], d["anterior"]) if alvo and alvo["comparavel"] else {}
        # o nome do canal so importa quando o topo pode falar de mais de um
        out.append({"tema": tema, "tom": tons.get(tema, ("neutro",))[0], "texto": texto,
                    "canal": canal if len(canais) > 1 else ""})
    return {"manchete": (resp.get("manchete") or "").strip(), "conclusoes": out[:5]}


# ---------------------------------------------------------------- gerar, ler

def _ressalvas(d):
    """Como os numeros foram contados, no pe do relatorio."""
    lives = [l for c in d["canais"] for l in c["lives"]]
    por_tipo = any(c["tipo"] for c in d["canais"])
    out = ["Medianas das lives de cada tipo acompanhadas inteiras no mês" if por_tipo else "Medianas das lives acompanhadas inteiras no mês"]
    if any(l["parcial"] for l in lives):
        out.append("“Pelo menos”: a live foi acompanhada em parte, e o número é o maior lido nesse tempo")
    if any(l["recebeu"] for l in lives):
        out.append("“Recebeu”: a parte começou com o público do que passava antes no mesmo link e não passou disso")
    if any(trechos.SEP in l["id"] for l in lives):
        out.append("As visualizações são do vídeo e aparecem uma vez, na parte de maior audiência")
    return out


def gerar(con, e: Escopo, mes, refazer=False):
    """O relatorio do mes da conta; None se ela nao acompanhou nenhuma live no mes."""
    if not refazer and con.execute("SELECT 1 FROM fama_relatorio_mes WHERE usuario = ? AND mes = ?",
                                   (e.usuario, mes)).fetchone():
        return ler(con, e.usuario, mes)
    d = dados(e, mes)
    if not d["canais"]:
        return None
    # os momentos sao os mesmos objetos dos canais: o assunto vai direto para eles
    momentos = [m for c in d["canais"] for m in c["momentos"]]
    for c in d["canais"]:
        for m in c["momentos"]:
            m["canal"] = c["canal"]
    amostras = {i: R._amostras(m["video_id"], [m["t"]]).get(m["t"], []) for i, m in enumerate(momentos)}
    modelo, assuntos = None, {}
    if any(amostras.values()):
        resp, msg = fama.chamar_json(SISTEMA_ASSUNTOS, _entrada_assuntos(momentos, amostras), SCHEMA_ASSUNTOS, max_tokens=1500)
        fama.registrar(con, e.usuario, "relatorio_mes", *fama.uso_da_mensagem(msg),
                       erro=None if resp else "a Fama recusou ou devolveu um formato inválido")
        modelo = msg.model
        assuntos = {a["id"]: a["assunto"].strip() for a in (resp or {}).get("assuntos") or []
                    if (a.get("assunto") or "").strip() and amostras.get(a["id"])}
        for i, m in enumerate(momentos):
            if assuntos.get(i):
                m["assunto"] = assuntos[i]
    textos = {"manchete": "", "conclusoes": []}
    # o topo so quando um canal tem lives para concluir; a Fama as vezes o devolve vazio: mais uma tentativa
    if any(c["conclusivo"] for c in d["canais"]):
        entrada = _entrada(d, momentos)
        for _ in range(2):
            resp, msg = fama.chamar_json(SISTEMA, entrada, SCHEMA, max_tokens=1500)
            fama.registrar(con, e.usuario, "relatorio_mes", *fama.uso_da_mensagem(msg),
                           erro=None if resp else "a Fama recusou ou devolveu um formato inválido")
            modelo = msg.model
            textos = _topo(resp or {}, d)
            if textos["manchete"] and len(textos["conclusoes"]) >= 3:
                break
    # sem o texto da Fama o relatorio sai so com os numeros (nao tenta de novo a cada hora)
    ressalvas = _ressalvas(d)
    if assuntos:
        ressalvas.append("Assunto dos momentos resumido pela Fama de uma amostra do chat, sem autores")
    conteudo = d | {"textos": textos, "ressalvas": ressalvas}
    con.execute("""INSERT INTO fama_relatorio_mes (usuario, mes, criado_em, modelo, conteudo) VALUES (?,?,?,?,?)
                   ON CONFLICT (usuario, mes) DO UPDATE SET criado_em = excluded.criado_em, modelo = excluded.modelo,
                       conteudo = excluded.conteudo, visto_em = NULL""",
                (e.usuario, mes, db.agora(), modelo, json.dumps(conteudo, ensure_ascii=False, default=str)))
    con.commit()
    return ler(con, e.usuario, mes)


def ler(con, usuario, mes):
    r = con.execute("SELECT * FROM fama_relatorio_mes WHERE usuario = ? AND mes = ?", (usuario, mes)).fetchone()
    if not r:
        return None
    c = json.loads(r["conteudo"])
    trocas = texto.renomear(c.get("canais"))
    if trocas:
        c["textos"] = texto.trocar_no_texto(c.get("textos"), trocas)
        c["ressalvas"] = texto.trocar_no_texto(c.get("ressalvas"), trocas)
    return {"id": r["id"], "criado_em": r["criado_em"], "modelo": r["modelo"], "visto": bool(r["visto_em"]), **c}


def marcar_visto(con, usuario, mes):
    con.execute("UPDATE fama_relatorio_mes SET visto_em = ? WHERE usuario = ? AND mes = ? AND visto_em IS NULL",
                (db.agora(), usuario, mes))
    con.commit()


def listar(con, usuario):
    """Um relatorio por mes, do mais recente; "visto" diz se a conta ja abriu (o aviso do Inicio)."""
    out = []
    for r in con.execute("SELECT * FROM fama_relatorio_mes WHERE usuario = ? ORDER BY mes DESC", (usuario,)):
        c = json.loads(r["conteudo"])
        out.append({"mes": r["mes"], "rotulo": c["rotulo"], "criado_em": r["criado_em"], "visto": bool(r["visto_em"]),
                    "canais": [x["canal"] for x in c["canais"]], "lives": c["n_lives"]})
    return out


def pendentes(agora=None):
    """
    Gera o relatorio do mes que fechou para cada conta Empresarial ativa que
    ainda nao tem (a thread da API chama de hora em hora). Conta sem live
    acompanhada no mes fica sem relatorio. Devolve quantos gerou.
    """
    mes, feitos = mes_fechado(agora), 0
    with closing(db.conectar(multithread=True)) as con:
        contas = [dict(r) for r in con.execute("SELECT * FROM acesso WHERE papel = 'usuario' AND plano = 'empresarial'")]
        for c in contas:
            if acessos.situacao(c) != "ativo" or con.execute(
                    "SELECT 1 FROM fama_relatorio_mes WHERE usuario = ? AND mes = ?", (c["usuario"], mes)).fetchone():
                continue
            if gerar(con, Escopo(con, c), mes):
                feitos += 1
    return feitos


# ---------------------------------------------------------------- linha de comando

def _escopo(con, usuario):
    c = acessos.conta(con, usuario)
    if not c:
        raise SystemExit(f"conta {usuario} não existe")
    return Escopo(con, c)


def main():
    p = argparse.ArgumentParser(description="Relatório do mês da Fama")
    sub = p.add_subparsers(dest="cmd", required=True)
    for nome in ("previa", "gerar"):
        s = sub.add_parser(nome)
        s.add_argument("usuario")
        s.add_argument("mes", help="AAAA-MM")
        if nome == "gerar":
            s.add_argument("--refazer", action="store_true", help="escreve de novo o que já existe")
    sub.add_parser("pendentes")
    a = p.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if a.cmd == "pendentes":
        print(f"{pendentes()} relatório(s) gerado(s)")
        return
    with closing(db.conectar(multithread=True)) as con:
        e = _escopo(con, a.usuario)
        if a.cmd == "previa":
            d = dados(e, a.mes)
            for c in d["canais"]:
                print(f"{c['canal']}: {c['n']} lives, {c['n_inteiras']} inteiras, conclusivo={c['conclusivo']}, "
                      f"comparavel={c['comparavel']}, desde={c['desde']}, competicoes={[k['nome'] for k in c['competicoes']]}")
            if not d["canais"]:
                print("nenhuma live acompanhada no mês")
            return
        try:
            r = gerar(con, e, a.mes, refazer=a.refazer)
        except FamaErro as x:
            raise SystemExit(x.msg)
        print("nenhuma live acompanhada no mês" if not r else f"ok: {r['rotulo']}, {len(r['canais'])} canal(is)")


if __name__ == "__main__":
    main()
