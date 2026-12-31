"""
As secoes da aba "Dados da coleta". Cada funcao recebe a conexao, o video
e a versao ('interna' ou 'publica') e devolve um dict pronto para a tela.

Regras que valem para todas:
  - campo sem dado volta None (a tela mostra "—" ou "nao consta"), nunca
    estimativa;
  - texto de chat e identificador de autor (handle) so na versao interna;
  - tempos em segundos desde o inicio da live, como a serie.
"""
import json
import math
import re
import statistics
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from collector import yt

from . import texto as T
from . import trechos
from .cambio import para_brl
from .transmissoes import coleta_aberta, lembrar, momentos_no_ar, serie as serie_live

JANELA5 = 300

TIPOS_MODERACAO = ("messageDeletedEvent", "messageRetractedEvent", "userBannedEvent")
# eventos de sistema: nao sao mensagem de ninguem
TIPOS_SISTEMA = ("chatEndedEvent", "sponsorOnlyModeStartedEvent", "sponsorOnlyModeEndedEvent", "tombstone")
# o que tem texto escrito por uma pessoa e entra na analise de conversa
TIPOS_TEXTO = ("textMessageEvent", "superChatEvent", "superStickerEvent", "memberMilestoneChatEvent")
TIPOS_APOIO = ("superChatEvent", "superStickerEvent")

CATEGORIAS = {"1": "Filmes e animação", "2": "Automóveis", "10": "Música", "15": "Animais", "17": "Esportes",
              "19": "Viagens e eventos", "20": "Jogos", "22": "Pessoas e blogs", "23": "Comédia",
              "24": "Entretenimento", "25": "Notícias e política", "26": "Estilo", "27": "Educação",
              "28": "Ciência e tecnologia", "29": "Ativismo"}
IDIOMAS_AUDIO = {"pt": "português", "pt-BR": "português (BR)", "pt-PT": "português (PT)", "en": "inglês",
                 "es": "espanhol", "es-419": "espanhol (América Latina)"}


# ---------------------------------------------------------------- base

def _live(con, video_id):
    return con.execute("SELECT * FROM live WHERE video_id=?", (video_id,)).fetchone()


def _chat(con, video_id, tipos=None):
    """Mensagens durante a transmissao (offset >= 0), sem eventos de moderacao e sistema."""
    return lembrar(con, video_id, ("chat", tuple(tipos) if tipos else None), lambda: _ler_chat(con, video_id, tipos))


def _ler_chat(con, video_id, tipos):
    fora = TIPOS_MODERACAO + TIPOS_SISTEMA
    sql = f"""SELECT msg_id, offset_segundos o, autor_pid, tipo, texto, moeda, valor_micros, bruto, publicado_em
              FROM mensagem WHERE video_id=? AND offset_segundos >= 0
              AND tipo NOT IN ({",".join("?" * len(fora))})"""
    args = [video_id, *fora]
    if tipos:
        sql += f" AND tipo IN ({','.join('?' * len(tipos))})"
        args += list(tipos)
    return con.execute(sql + " ORDER BY offset_segundos", args).fetchall()


def _bruto(r):
    try:
        return json.loads(r["bruto"]) if r["bruto"] else {}
    except (TypeError, ValueError):
        return {}


def _handles(con, pids):
    """pid -> nome de exibicao (so versao interna). Anonimizado vira None."""
    pids = [p for p in set(pids) if p]
    if not pids:
        return {}
    rows = con.execute(
        f"SELECT autor_pid, nome_exibicao FROM autor_identidade WHERE autor_pid IN ({','.join('?' * len(pids))})", pids)
    return {r["autor_pid"]: r["nome_exibicao"] for r in rows}


def _rotulo_autor(handles, pid):
    h = handles.get(pid)
    if h:
        return h if h.startswith("@") else h
    return "pseudônimo " + (pid or "?")[:6]


def _janelas5(inicio, fim):
    """Inicios das janelas de 5 min que cobrem [inicio, fim]."""
    a = (inicio // JANELA5) * JANELA5
    return list(range(a, fim + 1, JANELA5)) or [a]


def _idx5(janelas, t):
    return min(len(janelas) - 1, max(0, (t - janelas[0]) // JANELA5))


def _faixa_tempo(s):
    """Inicio e fim (s) da serie, ou None."""
    if not s:
        return None
    return s["t"][0], s["t"][-1] + 59


# ---------------------------------------------------------------- momentos

def _palavras_caracteristicas(rows, ini, fim, total_global, n_global, n=4):
    """
    Palavras que aparecem na janela acima do esperado pela taxa da live
    inteira. Contagem pura daria sempre "brasil" e "vamos".
    """
    janela = [r for r in rows if ini <= r["o"] < fim and r["texto"]]
    cont = Counter()
    formas = {}
    for r in janela:
        for p in T.palavras(r["texto"]):
            k = T.sem_acento(p)
            cont[k] += 1
            formas.setdefault(k, Counter())[p] += 1
    if not janela or not n_global:
        return []
    frac = len(janela) / n_global
    score = {k: c - total_global.get(k, 0) * frac for k, c in cont.items() if c >= 2}
    melhores = sorted(score, key=score.get, reverse=True)[:n]
    return [formas[k].most_common(1)[0][0] for k in melhores if score[k] > 0]


RE_MENCAO = re.compile(r"@[\w.\-]+")
RE_LINK = re.compile(r"(?:https?://|www\.)\S+", re.I)


def amostra_momento(con, video_id, t, n=60, antes=60, depois=120):
    """
    O que foi escrito na janela de um momento (a mesma das palavras
    caracteristicas), para a Fama dizer o contexto de um pico ou de uma
    queda. Decisao do Erik (04/12/2026): a IA le O QUE foi dito, nunca QUEM
    disse. Por isso:
      - so o texto: nada de autor, pseudonimo ou papel;
      - @mencoes e links saem (podem apontar pessoas);
      - mensagem repetida vira uma linha com a contagem: o que o chat
        inteiro grita pesa mais que uma frase solta.
    Metade da amostra sao as mais repetidas; a outra metade, frases com
    conteudo espalhadas pela janela. Devolve na ordem do tempo.
    """
    rows = con.execute(
        f"""SELECT offset_segundos o, texto FROM mensagem
            WHERE video_id = ? AND offset_segundos >= ? AND offset_segundos < ? AND texto IS NOT NULL
              AND tipo IN ({",".join("?" * len(TIPOS_TEXTO))})
            ORDER BY offset_segundos""",
        (video_id, max(0, t - antes), t + depois, *TIPOS_TEXTO)).fetchall()
    vezes, forma, quando = Counter(), {}, {}
    for r in rows:
        txt = " ".join(RE_LINK.sub("[link]", RE_MENCAO.sub("@…", r["texto"])).split())[:200]
        k = T.sem_acento(txt.lower())
        if not re.search(r"\w", k.replace("link", "")):
            continue  # so mencao, link ou pontuacao
        vezes[k] += 1
        forma.setdefault(k, txt)
        quando.setdefault(k, r["o"])
    repetidas = [k for k, c in vezes.most_common(n // 2) if c >= 2]
    resto = [k for k in sorted(quando, key=quando.get)
             if k not in repetidas and len(re.findall(r"\w", k)) >= 12]
    passo = max(1, len(resto) / max(1, n - len(repetidas)))
    soltas = [resto[int(i * passo)] for i in range(min(len(resto), n - len(repetidas)))]
    escolhidas = sorted(set(repetidas) | set(soltas), key=quando.get)
    return {"mensagens": len(rows),
            "amostra": [{"texto": forma[k], "vezes": vezes[k]} for k in escolhidas]}


# ---------------------------------------------------------------- regra dos momentos
# Uma regra so para toda tela contar igual (26/12/2026): a pagina e o relatorio
# da live (pilares.selecionar_momentos), o Acervo e o Comparar (ficha), a tela
# da live no ar (routers/lives) e a Fama. Antes o Acervo contava cada minuto
# marcado: um gol virava 2 ou 3 "picos" (802 minutos para 407 reacoes).

# pico de reacao conta a partir de 1,5 vez o normal da live
MIN_VEZES = 1.5
# dois picos a menos de 10 min sao a mesma reacao (uma sequencia de penaltis): fica o maior
JUNTOS = 600
# queda que nao e momento (25/12/2026). Nos 2 primeiros minutos da live ou da
# parte, e a troca de uma parte para outra (a secao "Quando a live mudou" ja
# mostra). Com menos de 1/5 do pico assistindo, e o comeco da live, com a
# audiencia ainda subindo: "queda de 17%, 395 assistindo" num pico de 5.849
# virava momento para assistir. Das 59 quedas escolhidas nas 150 lives
# acompanhadas da CazeTV, 10 eram assim: 5 de cada tipo
QUEDA_DEPOIS_S = 120
QUEDA_MIN_DO_PICO = 0.2
# nem nos 2 ultimos minutos da live ou da parte (26/12/2026): e a transmissao
# encerrando ou a troca de parte, 19 das 54 quedas mostradas nas 158 lives
QUEDA_ANTES_DO_FIM_S = 120
# a queda (30/12/2026): perder QUEDA_LIMIAR em ate QUEDA_JANELA leituras (uma
# por minuto), contra a mais alta delas. So contra o minuto anterior, ficava de
# fora a saida que o numero do YouTube mostra em 2 ou 3 leituras: o intervalo
# do Ipswich x Chelsea caiu 20% em 3 min (8,7% e 9,5% por minuto) e nao virou
# momento. Nas 200 paginas, 33 tinham queda; com a janela, 62
QUEDA_LIMIAR = 0.15
QUEDA_JANELA = 3
# a parte que ja comeca so caindo e o publico do jogo da parte de antes indo
# embora (3 quedas assim, todas em 0:02 ou 0:03): como o recorde herdado
# (pilares.selecionar_momentos), nao e momento dela
QUEDA_HERDADA = 0.05
# a queda que vai ate o fim e encerramento, como os 2 ultimos minutos (pedido
# do Erik, 30/12/2026): depois dela a audiencia nunca volta a subir QUEDA_VOLTA
# acima do menor valor ate ali. E a saida no fim do jogo, com o pos-jogo
# esvaziando: 28 das 81 quedas das coletas fechadas, 21 delas nos 10 min
# finais. So com a coleta fechada (no ar, a audiencia ainda pode voltar)
QUEDA_VOLTA = 0.02


def mediana_mpm(s):
    """O minuto normal da live: a mediana das mensagens por minuto (a de cima, com numero par)."""
    return sorted(s["mpm"])[len(s["mpm"]) // 2] if s and s["mpm"] else None


def no_minuto(s, t):
    """O indice do minuto da serie em que `t` cai, ou None."""
    return next((k for k, x in enumerate(s["t"]) if x <= t < x + 60), None) if s else None


def com_vezes(lista, s):
    """Os momentos com as mensagens do minuto e quantas vezes isso e o normal da live."""
    mediana = mediana_mpm(s)
    out = []
    for m in lista:
        i = no_minuto(s, m["t"])
        msgs = s["mpm"][i] if i is not None else None
        out.append(m | {"msgs": msgs, "vezes_mediana": round(msgs / mediana, 1) if msgs is not None and mediana else None})
    return out


def reacoes(lista):
    """
    Os picos de reacao: dos minutos que a deteccao marcou (pico_chat, com
    vezes_mediana), os de pelo menos MIN_VEZES o normal, a JUNTOS um do outro.
    Do mais forte ao mais fraco; um gol que marca 3 minutos seguidos vira um so.
    """
    out = []
    for x in sorted((x for x in lista if x["tipo"] == "pico_chat"), key=lambda x: -(x["vezes_mediana"] or 0)):
        if (x["vezes_mediana"] or 0) >= MIN_VEZES and all(abs(x["t"] - p["t"]) >= JUNTOS for p in out):
            out.append(x)
    return out


def queda_conta(x, pico=None, fim=None):
    """
    A queda de audiencia vira momento? Nao nos 2 primeiros nem nos 2 ultimos
    minutos da live ou da parte (`fim`: a duracao, quando a coleta fechou),
    nem com menos de 1/5 do pico (`pico`) assistindo.
    """
    if x["t"] < QUEDA_DEPOIS_S or (fim and x["t"] >= fim - QUEDA_ANTES_DO_FIM_S):
        return False
    esp = x.get("espectadores")
    return not pico or esp is None or esp >= QUEDA_MIN_DO_PICO * pico


def quedas(s, fim=None):
    """
    As quedas de audiencia da serie da pagina: [{t, magnitude, espectadores}].
    Os minutos seguidos que passam do limiar sao uma queda so, do ponto mais
    alto antes dela ao mais baixo dentro dela: `t` e o minuto em que comecou a
    cair, `espectadores` quantos ficaram. A referencia so depois dos 2
    primeiros minutos; com `fim` (a coleta fechada), os 2 ultimos ficam fora
    da conta, para o encerramento nao inflar a queda de antes, e a queda que
    vai ate o fim (QUEDA_VOLTA) e encerramento, nao queda. Se e momento,
    queda_conta diz depois. A queda gravada na tabela momento (a do coletor,
    minuto contra minuto) nao e lida.
    """
    if not s or not s["esp"]:
        return []
    t, e = s["t"], s["esp"]
    # o fim e o da live ou o da ultima leitura, o que vier antes (a coleta
    # que perdeu a audiencia no meio nao marca queda no fim das leituras)
    ate = min(fim, t[-1] + 60) - QUEDA_ANTES_DO_FIM_S if fim else None
    # a saida herdada: com a primeira leitura no comeco da pagina, os minutos
    # do comeco em que a audiencia so caiu (e ja caiu QUEDA_HERDADA)
    herdada_ate = -1
    k0 = next((k for k, x in enumerate(e) if x), None)
    if k0 is not None and t[k0] <= QUEDA_DEPOIS_S:
        ult = k0
        for k in range(k0 + 1, len(e)):
            if e[k]:
                if e[k] > e[ult]:
                    break
                ult = k
        if e[ult] <= e[k0] * (1 - QUEDA_HERDADA):
            herdada_ate = ult
    out, atual, ult = [], None, None
    for i in range(1, len(t)):
        if not e[i] or (ate is not None and t[i] >= ate):
            continue
        antes = [(e[j], -j) for j in range(max(0, i - QUEDA_JANELA), i) if e[j] and t[j] >= QUEDA_DEPOIS_S]
        if not antes:
            continue
        ref, j = max(antes)
        j = -j
        if e[i] >= ref * (1 - QUEDA_LIMIAR):
            continue
        if atual and i - ult <= 2:
            # a mesma queda, seguindo
            if e[i] < atual["espectadores"]:
                atual["espectadores"] = e[i]
                atual["magnitude"] = (atual["_ref"] - e[i]) / atual["_ref"]
            ult = i
            continue
        if j <= herdada_ate:
            continue
        atual = {"t": t[j + 1], "magnitude": (ref - e[i]) / ref, "espectadores": e[i], "_ref": ref, "_i": j + 1}
        out.append(atual)
        ult = i

    def ate_o_fim(k):
        menor = None
        for x in e[k:]:
            if x:
                menor = x if menor is None else min(menor, x)
                if x > menor * (1 + QUEDA_VOLTA):
                    return False
        return True
    if fim:
        out = [x for x in out if not ate_o_fim(x["_i"])]
    return [{"t": x["t"], "magnitude": x["magnitude"], "espectadores": x["espectadores"]} for x in out]


def momentos(con, video_id, versao):
    s = serie_live(con, video_id)
    rows = _chat(con, video_id)
    linhas = con.execute(
        "SELECT offset_segundos t, tipo, magnitude FROM momento WHERE video_id=? AND offset_segundos >= 0 ORDER BY offset_segundos",
        (video_id,)).fetchall()
    # coleta aberta (o jogo ja virou a parte 1 e o link segue no ar): a tabela
    # so enche quando a coleta fecha; a conta e feita agora
    if not linhas and coleta_aberta(con, video_id):
        linhas = momentos_no_ar(con, video_id)
    apoio = _chat(con, video_id, TIPOS_APOIO)

    recordes = {"audiencia": None, "chat": None, "apoio": None}
    mediana = None
    if s:
        validos = [(v, i) for i, v in enumerate(s["esp"]) if v is not None]
        if validos:
            v, i = max(validos)
            recordes["audiencia"] = {"valor": v, "t": s["t"][i]}
        i = max(range(len(s["mpm"])), key=lambda k: s["mpm"][k])
        recordes["chat"] = {"valor": s["mpm"][i], "t": s["t"][i]}
        mediana = mediana_mpm(s)
    if apoio:
        por_janela = defaultdict(float)
        for r in apoio:
            brl = para_brl(con, r["valor_micros"], r["moeda"], r["publicado_em"])
            if brl:
                por_janela[(r["o"] // JANELA5) * JANELA5] += brl
        if por_janela:
            ini = max(por_janela, key=por_janela.get)
            recordes["apoio"] = {"valor_brl": round(por_janela[ini], 2), "t": ini, "t_fim": ini + JANELA5}

    total_global = Counter(T.sem_acento(p) for r in rows if r["texto"] for p in T.palavras(r["texto"]))
    # as quedas pela regra de cima, sobre a serie da pagina; as da tabela nao
    l = con.execute("SELECT coleta_fim, duracao_segundos FROM live WHERE video_id=?", (video_id,)).fetchone()
    fim = l["duracao_segundos"] if l and l["coleta_fim"] else None
    marcas = [dict(x) for x in linhas if x["tipo"] != "queda_audiencia"]
    marcas += [{"t": q["t"], "tipo": "queda_audiencia", "magnitude": q["magnitude"], "ficaram": q["espectadores"]}
               for q in quedas(s, fim)]
    marcas.sort(key=lambda x: x["t"])

    lista = []
    for m in com_vezes(marcas, s):
        i = no_minuto(s, m["t"])
        esp = m.get("ficaram")
        if esp is None and s and i is not None:
            for d in range(6):
                for k in (i - d, i + d):
                    if 0 <= k < len(s["esp"]) and s["esp"][k] is not None:
                        esp = s["esp"][k]
                        break
                if esp is not None:
                    break
        lista.append({
            "t": m["t"], "tipo": m["tipo"], "magnitude": m["magnitude"],
            "msgs": m["msgs"], "vezes_mediana": m["vezes_mediana"],
            "espectadores": esp,
            "superchats": sum(1 for r in apoio if m["t"] - 60 <= r["o"] < m["t"] + 120),
            "palavras": _palavras_caracteristicas(rows, m["t"] - 60, m["t"] + 120, total_global, len(rows))
            if versao == "interna" else [],
        })
    return {"recordes": recordes, "mediana_mpm": mediana, "lista": lista}


# ---------------------------------------------------------------- conversa

def conversa(con, video_id, versao):
    rows = [r for r in _chat(con, video_id, TIPOS_TEXTO) if r["texto"]]
    s = serie_live(con, video_id)
    if not rows:
        return {"disponivel": False}
    faixa = _faixa_tempo(s) or (rows[0]["o"], rows[-1]["o"])
    jan = _janelas5(*faixa)
    sent = [Counter() for _ in jan]
    tons = Counter()
    idiomas = Counter()
    perguntas = Counter()
    exemplo = {}
    marcas = Counter()
    primeira_marca = {}
    n_perg = 0
    for r in rows:
        t = r["texto"]
        tm = T.tom(t)
        tons[tm] += 1
        sent[_idx5(jan, r["o"])][tm] += 1
        idiomas[T.idioma(t)] += 1
        q = T.pergunta(t)
        if q:
            n_perg += 1
            perguntas[q] += 1
            exemplo.setdefault(q, T.limpar(t).split("?")[0].strip() + "?")
        for m in T.marcas(t):
            marcas[m] += 1
            primeira_marca.setdefault(m, r["o"])

    total = len(rows)
    det = sum(v for k, v in idiomas.items() if k)
    serie_tom = []
    for ini, c in zip(jan, sent):
        n = sum(c.values())
        serie_tom.append({"t": ini, "n": n,
                          "pos": round(100 * c["positivo"] / n, 1) if n else None,
                          "neu": round(100 * c["neutro"] / n, 1) if n else None,
                          "neg": round(100 * c["negativo"] / n, 1) if n else None})
    out = {
        "disponivel": True,
        "metodo": T.MODELO,
        "mensagens": total,
        "tom": {k: round(100 * tons[k] / total, 1) for k in ("positivo", "neutro", "negativo")},
        "serie_tom": serie_tom,
        "perguntas": {"n": n_perg, "pct": round(100 * n_perg / total, 1)},
        "idiomas": [{"idioma": k, "pct": round(100 * v / det, 1)} for k, v in idiomas.most_common() if k] if det else [],
        "idioma_indeterminado": idiomas[None],
        "marcas": [{"marca": m, "n": v, "primeira_t": primeira_marca[m]} for m, v in marcas.most_common()],
    }
    if versao == "interna":
        out["palavras"] = [{"p": p, "n": v} for p, v in T.contar_palavras(T.palavras(r["texto"]) for r in rows)]
        out["emojis"] = [{"e": e, "n": v} for e, v in Counter(e for r in rows for e in T.emojis(r["texto"])).most_common(8)]
        out["perguntas_top"] = [{"q": exemplo[q], "n": v} for q, v in perguntas.most_common(5) if v >= 2]
    return out


# ---------------------------------------------------------------- moderacao

def moderacao(con, video_id, versao):
    eventos = con.execute(
        f"""SELECT offset_segundos o, autor_pid, tipo, bruto FROM mensagem
            WHERE video_id=? AND offset_segundos >= 0 AND tipo IN ({",".join("?" * len(TIPOS_MODERACAO))})""",
        (video_id, *TIPOS_MODERACAO)).fetchall()
    total_chat = len(_chat(con, video_id))
    s = serie_live(con, video_id)
    jan = _janelas5(*(_faixa_tempo(s) or (0, 0)))
    serie5 = [0] * len(jan)
    apagadas = suspensoes = banimentos = 0
    duracoes = []
    por_mod = defaultdict(lambda: {"apagou": 0, "suspendeu": 0, "baniu": 0})
    for e in eventos:
        serie5[_idx5(jan, e["o"])] += 1
        b = _bruto(e)
        if e["tipo"] == "userBannedEvent":
            det = b.get("userBannedDetails") or {}
            if det.get("banType") == "temporary":
                suspensoes += 1
                por_mod[e["autor_pid"]]["suspendeu"] += 1
                if det.get("banDurationSeconds"):
                    duracoes.append(int(det["banDurationSeconds"]))
            else:
                banimentos += 1
                por_mod[e["autor_pid"]]["baniu"] += 1
        else:
            apagadas += 1
            por_mod[e["autor_pid"]]["apagou"] += 1
    out = {
        "eventos": len(eventos),
        "apagadas": apagadas, "pct_apagadas": round(100 * apagadas / total_chat, 1) if total_chat else None,
        "suspensoes": suspensoes, "suspensao_media_s": round(statistics.mean(duracoes)) if duracoes else None,
        "banimentos": banimentos,
        "moderadores": len(por_mod),
        "serie5": [{"t": t, "n": v} for t, v in zip(jan, serie5)],
    }
    if eventos:
        i = max(range(len(serie5)), key=lambda k: serie5[k] + (serie5[k + 1] if k + 1 < len(serie5) else 0))
        out["pico"] = {"t": jan[i], "t_fim": jan[i] + 2 * JANELA5,
                       "n": serie5[i] + (serie5[i + 1] if i + 1 < len(serie5) else 0)}
    if versao == "interna":
        hs = _handles(con, por_mod.keys())
        out["quem"] = sorted(({"autor": _rotulo_autor(hs, pid), **v} for pid, v in por_mod.items()),
                             key=lambda x: -(x["apagou"] + x["suspendeu"] + x["baniu"]))
    return out


# ---------------------------------------------------------------- pessoas

def pessoas(con, video_id, versao):
    rows = _chat(con, video_id)
    if not rows:
        return {"disponivel": False}
    por = Counter(r["autor_pid"] for r in rows)
    total, n = len(rows), len(por)
    # o papel de cada pessoa e do link: a pagina de uma parte ("V~2") lia com o
    # id da parte e nao achava ninguem, e dava 0 membros (30/12/2026)
    papeis = {r["autor_pid"]: r for r in con.execute(
        "SELECT * FROM autor_papel_live WHERE video_id=?", (trechos.separar(video_id)[0],))}

    def tipo(pid):
        p = papeis.get(pid)
        if not p:
            return "demais"
        if p["is_dono"]:
            return "dono"
        if p["is_moderador"]:
            return "moderadores"
        if p["is_membro"]:
            return "membros"
        if p["is_verificado"]:
            return "verificados"
        return "demais"

    comp = defaultdict(lambda: {"pessoas": 0, "msgs": 0})
    for pid, c in por.items():
        comp[tipo(pid)]["pessoas"] += 1
        comp[tipo(pid)]["msgs"] += c
    ordem = ["membros", "moderadores", "dono", "verificados", "demais"]

    faixas = [("1 mensagem", 1, 1), ("2 a 5", 2, 5), ("6 a 20", 6, 20), ("21 ou mais", 21, 10 ** 9)]
    contagens = sorted(por.values(), reverse=True)
    k10 = max(1, math.ceil(0.1 * n))

    # Quem ja tinha escrito antes e quem voltou depois, em outras lives do canal
    # com chat coletado, fora o proprio link (num trecho "V~1" o video V
    # inteiro fica de fora). Pelo indice de autor: 0,1 s, contra 2,7 s lendo o
    # chat das 99 lives anteriores da CazeTV (30/12/2026).
    l = _live(con, video_id)
    link = trechos.separar(video_id)[0]
    fora = TIPOS_MODERACAO + TIPOS_SISTEMA
    autores = json.dumps(list(por))

    def escreveram_em(onde, args):
        return con.execute(f"""SELECT COUNT(DISTINCT m.autor_pid) FROM main.mensagem m INDEXED BY idx_msg_autor
                JOIN main.live x ON x.video_id = m.video_id
                WHERE m.autor_pid IN (SELECT value FROM json_each(?)) AND {onde} AND m.offset_segundos >= 0
                AND m.tipo NOT IN ({",".join("?" * len(fora))})""", (autores, *args, *fora)).fetchone()[0]

    antes = None
    if con.execute("""SELECT 1 FROM main.live x WHERE canal_id=? AND coleta_inicio IS NOT NULL AND inicio_real < ?
                      AND video_id != ? AND EXISTS (SELECT 1 FROM main.mensagem WHERE video_id = x.video_id) LIMIT 1""",
                   (l["canal_id"], l["inicio_real"] or "", link)).fetchone():
        ja = escreveram_em("x.canal_id = ? AND x.coleta_inicio IS NOT NULL AND x.inicio_real < ? AND x.video_id != ?",
                           (l["canal_id"], l["inicio_real"] or "", link))
        antes = {"n": ja, "pct": round(100 * ja / n, 1)}

    # Quem voltou: as lives do periodo de volta (lives_depois). Ate 30/12/2026 era
    # so a live seguinte: depois do Crystal Palace x Arsenal ela foi um programa
    # de tenis com 32 mensagens, e a conta dava 0 de 4.763 (79 nos 3 dias).
    depois, completo = lives_depois(con, video_id)
    voltaram = None
    if depois and con.execute("SELECT 1 FROM main.mensagem WHERE video_id IN (SELECT value FROM json_each(?)) LIMIT 1",
                              (json.dumps(depois),)).fetchone():
        v = escreveram_em("x.video_id IN (SELECT value FROM json_each(?))", (json.dumps(depois),))
        voltaram = {"n": v, "pct": round(100 * v / n, 1), "dias": VOLTA_DIAS, "lives": len(depois), "completo": completo}

    out = {
        "disponivel": True,
        "pessoas": n, "mensagens": total,
        "msgs_por_pessoa": round(total / n, 2),
        "mediana_msgs": statistics.median(por.values()),
        "uma_vez": {"n": sum(1 for c in por.values() if c == 1)},
        "voltaram": voltaram,
        "antes": antes,
        "composicao": [{"tipo": t, **comp[t]} for t in ordem if comp[t]["pessoas"]],
        "faixas": [{"faixa": f, "n": sum(1 for c in por.values() if a <= c <= b)} for f, a, b in faixas],
        "top10pct": {"pessoas": k10, "pct_msgs": round(100 * sum(contagens[:k10]) / total, 1)},
    }
    out["uma_vez"]["pct"] = round(100 * out["uma_vez"]["n"] / n, 1)
    if versao == "interna":
        top = por.most_common(8)
        hs = _handles(con, [p for p, _ in top])
        out["top"] = [{"autor": _rotulo_autor(hs, pid), "msgs": c,
                       "selo": {"membros": "membro", "moderadores": "moderador", "dono": "dono"}.get(tipo(pid))}
                      for pid, c in top]
    return out


# ---------------------------------------------------------------- apoio

RE_PRESENTE = re.compile(r"\b(?:gifted|presenteou)\s+(\d+)", re.I)


def apoio(con, video_id, versao):
    rows = _chat(con, video_id)
    s = serie_live(con, video_id)
    jan = _janelas5(*(_faixa_tempo(s) or (0, 0)))
    pagos = [r for r in rows if r["tipo"] in TIPOS_APOIO and r["valor_micros"]]
    serie5 = [0.0] * len(jan)
    por_pessoa = defaultdict(lambda: {"brl": 0.0, "qtd": 0, "msg": None})
    moedas = defaultdict(lambda: {"n": 0, "brl": 0.0})
    sem_cambio = 0
    valores = []
    for r in pagos:
        brl = para_brl(con, r["valor_micros"], r["moeda"], r["publicado_em"])
        moedas[r["moeda"] or "?"]["n"] += 1
        if brl is None:
            sem_cambio += 1
            continue
        moedas[r["moeda"] or "?"]["brl"] += brl
        valores.append(brl)
        serie5[_idx5(jan, r["o"])] += brl
        p = por_pessoa[r["autor_pid"]]
        p["brl"] += brl
        p["qtd"] += 1
        if r["tipo"] == "superChatEvent" and r["texto"]:
            p["msg"] = r["texto"]

    novos = [r for r in rows if r["tipo"] == "newSponsorEvent"]
    niveis = Counter(((_bruto(r).get("newSponsorDetails") or {}).get("memberLevelName")) for r in novos)
    presentes = defaultdict(int)
    for r in rows:
        if r["tipo"] == "membershipGiftingEvent":
            det = _bruto(r).get("membershipGiftingDetails") or {}
            n = det.get("giftMembershipsCount")
            if n is None:
                m = RE_PRESENTE.search(r["texto"] or "")
                n = int(m.group(1)) if m else 1
            presentes[r["autor_pid"]] += int(n)
    marcos = [r for r in rows if r["tipo"] == "memberMilestoneChatEvent"]
    meses = [((_bruto(r).get("memberMilestoneChatDetails") or {}).get("memberMonth")) for r in marcos]
    meses = [int(m) for m in meses if m]

    faixas = [("até R$ 9", 0, 10), ("R$ 10 a 19", 10, 20), ("R$ 20 a 49", 20, 50), ("R$ 50 a 99", 50, 100), ("R$ 100 ou mais", 100, 1e12)]
    out = {
        "total_brl": round(sum(valores), 2),
        "superchats": sum(1 for r in pagos if r["tipo"] == "superChatEvent"),
        "superstickers": sum(1 for r in pagos if r["tipo"] == "superStickerEvent"),
        "pessoas_pagantes": len(por_pessoa),
        "sem_cambio": sem_cambio,
        "novos_membros": len(novos),
        "niveis": [{"nivel": k, "n": v} for k, v in niveis.most_common()] ,
        "presentes": {"assinaturas": sum(presentes.values()), "pessoas": len(presentes)},
        "marcos": {"n": len(marcos), "max_meses": max(meses) if meses else None},
        "serie5": [{"t": t, "brl": round(v, 2)} for t, v in zip(jan, serie5)],
        "faixas": [{"faixa": f, "n": sum(1 for v in valores if a <= v < b)} for f, a, b in faixas],
        "moedas": [{"moeda": k, **v} for k, v in sorted(moedas.items(), key=lambda kv: -kv[1]["n"])],
    }
    if versao == "interna":
        top = sorted(por_pessoa.items(), key=lambda kv: -kv[1]["brl"])[:5]
        hs = _handles(con, [p for p, _ in top] + list(presentes))
        out["apoiadores"] = [{"autor": _rotulo_autor(hs, pid), "brl": round(v["brl"], 2), "qtd": v["qtd"], "msg": v["msg"]} for pid, v in top]
        out["presenteadores"] = [{"autor": _rotulo_autor(hs, pid), "n": v} for pid, v in sorted(presentes.items(), key=lambda kv: -kv[1])]
    return out


# ---------------------------------------------------------------- comunidade

def comunidade(con, video_id, versao):
    enquetes = []
    vistas = set()
    for e in con.execute("SELECT * FROM enquete WHERE video_id=? ORDER BY offset_segundos", (video_id,)):
        vistas.add(e["enquete_id"])
        try:
            opcoes = json.loads(e["opcoes"] or "[]")
        except ValueError:
            opcoes = []
        status = e["status"]
        if not status:  # gravada antes de o status ser lido do lugar certo
            try:
                status = json.loads(e["bruto"] or "{}").get("status")
            except ValueError:
                status = None
        # a mesma enquete pode chegar com dois ids no mesmo instante (a CazeTV
        # republica): fica a leitura com mais votos
        ant = enquetes[-1] if enquetes else None
        if ant and ant["pergunta"] == e["pergunta"] and abs((e["offset_segundos"] or 0) - (ant["t"] or 0)) <= 120:
            if (e["total_votos"] or 0) > (ant["total"] or 0):
                ant.update({"opcoes": opcoes, "total": e["total_votos"], "status": status})
            continue
        enquetes.append({"t": e["offset_segundos"], "pergunta": e["pergunta"], "status": status,
                         "opcoes": opcoes, "total": e["total_votos"], "detalhe": True})
    # pollEvent gravado antes do coletor ler pollDetails: a enquete aconteceu,
    # mas pergunta e votos nao foram guardados
    for m in con.execute("SELECT msg_id, offset_segundos FROM mensagem WHERE video_id=? AND tipo='pollEvent'", (video_id,)):
        if m["msg_id"] not in vistas:
            enquetes.append({"t": m["offset_segundos"], "pergunta": None, "opcoes": [], "total": None, "detalhe": False})
    return {"enquetes": sorted(enquetes, key=lambda e: e["t"] or 0)}


# ---------------------------------------------------------------- video e canal

def _ficha(b):
    snip, cd, td, st = b.get("snippet") or {}, b.get("contentDetails") or {}, b.get("topicDetails") or {}, b.get("status") or {}
    topicos = [u.rsplit("/", 1)[-1].replace("_", " ") for u in td.get("topicCategories") or []]
    sim_nao = lambda v: None if v is None else ("sim" if v else "não")
    lang = snip.get("defaultAudioLanguage")
    return [
        {"k": "Categoria", "v": CATEGORIAS.get(snip.get("categoryId"), snip.get("categoryId"))},
        {"k": "Idioma do áudio", "v": IDIOMAS_AUDIO.get(lang, lang)},
        {"k": "Qualidade", "v": {"hd": "HD", "sd": "SD"}.get(cd.get("definition"))},
        {"k": "Legendas", "v": {"true": "sim", "false": "não"}.get(cd.get("caption"))},
        {"k": "Tags", "v": str(len(snip["tags"])) if snip.get("tags") is not None else "0"},
        {"k": "Tópicos do YouTube", "v": ", ".join(topicos) or None},
        {"k": "Feito para crianças", "v": sim_nao(st.get("madeForKids"))},
        {"k": "Incorporável em sites", "v": sim_nao(st.get("embeddable"))},
    ]


def video(con, video_id, versao):
    l = _live(con, video_id)
    snaps = con.execute("SELECT * FROM video_snapshot WHERE video_id=? ORDER BY coletado_em", (video_id,)).fetchall()
    com_bruto = [x for x in snaps if x["bruto"]]
    ultimo = _bruto(com_bruto[-1]) if com_bruto else {}
    publicado = (ultimo.get("snippet") or {}).get("publishedAt")
    ag, ini, fim = yt.parse_ts(l["agendada_para"]), yt.parse_ts(l["inicio_real"]), yt.parse_ts(l["fim_real"])
    pub = yt.parse_ts(publicado)

    # curtidas: o contador publico lido junto com os espectadores
    s = serie_live(con, video_id)
    likes = None
    if s and ini:
        rows = con.execute("SELECT offset_segundos o, likes FROM snapshot_audiencia WHERE video_id=? AND likes IS NOT NULL ORDER BY o",
                           (video_id,)).fetchall()
        if rows:
            por = {}
            for r in rows:
                por[r["o"] // 60 * 60] = r["likes"]
            likes, ult = [], None
            for t in s["t"]:
                ult = por.get(t, None)
                likes.append(ult)

    # mudancas de titulo e thumbnail entre leituras consecutivas
    mudancas = []
    durante = [x for x in snaps if x["fase"] == "durante"]
    for a, b in zip(durante, durante[1:]):
        for campo, nome in (("titulo", "título"), ("thumb_url", "thumbnail")):
            if a[campo] and b[campo] and a[campo] != b[campo]:
                tb = yt.parse_ts(b["coletado_em"])
                mudancas.append({"t": int((tb - ini).total_seconds()) if ini and tb else None, "quando": b["coletado_em"],
                                 "tipo": nome, "de": a[campo] if campo == "titulo" else "imagem anterior",
                                 "para": b[campo] if campo == "titulo" else "imagem nova", "depois_da_live": False})
    # titulo de hoje diferente do que estava no ar: mudou depois da live
    if snaps and l["titulo"] and snaps[-1]["titulo"] and snaps[-1]["titulo"] != l["titulo"] and not durante:
        mudancas.append({"t": None, "quando": None, "tipo": "título", "de": l["titulo"], "para": snaps[-1]["titulo"], "depois_da_live": True})

    canal = {r["fase"]: r for r in con.execute(
        "SELECT * FROM canal_snapshot WHERE canal_id=? AND (video_id=? OR video_id IS NULL) ORDER BY coletado_em",
        (l["canal_id"], video_id))}
    return {
        "horarios": {
            "publicado": publicado, "agendada": l["agendada_para"], "inicio": l["inicio_real"], "fim": l["fim_real"],
            "duracao_s": l["duracao_segundos"],
            "atraso_s": int((ini - ag).total_seconds()) if ini and ag else None,
            # publishedAt de uma live vira a data do video gravado depois do
            # fim; so conta como antecedencia se for antes do horario marcado
            "antecedencia_s": int((ag - pub).total_seconds()) if ag and pub and pub < ag else None,
        },
        "likes": likes, "t": s["t"] if s else None,
        "likes_hoje": snaps[-1]["likes"] if snaps else None,
        "mudancas": mudancas,
        "mudancas_monitoradas": bool(durante),
        "video_inteiro": "~" in video_id,
        "inscritos": {
            "antes": canal["antes"]["inscritos"] if "antes" in canal else None,
            "depois": canal["depois"]["inscritos"] if "depois" in canal else None,
            "hoje": canal["avulsa"]["inscritos"] if "avulsa" in canal else None,
            "hoje_em": canal["avulsa"]["coletado_em"] if "avulsa" in canal else None,
        },
        "ficha": _ficha(ultimo) if com_bruto else None,
    }


# ---------------------------------------------------------------- depois da live

def depois(con, video_id, versao):
    l = _live(con, video_id)
    snaps = con.execute("SELECT * FROM video_snapshot WHERE video_id=? ORDER BY coletado_em", (video_id,)).fetchall()
    pos = {x["rotulo"]: x for x in snaps if x["fase"] == "pos"}
    fim_coleta = con.execute(
        "SELECT views, comentarios, coletado_em FROM estatistica_final WHERE video_id=? ORDER BY coletado_em DESC LIMIT 1",
        (video_id,)).fetchone()
    pontos = [{"rotulo": "ao fim", "views": None, "coletado_em": None}]
    if l["fim_real"] and fim_coleta and l["coleta_fim"] and fim_coleta["coletado_em"] >= l["fim_real"]:
        pontos[0] = {"rotulo": "ao fim", "views": fim_coleta["views"], "coletado_em": fim_coleta["coletado_em"]}
    fim = yt.parse_ts(l["fim_real"]) if l["fim_real"] else None
    for rot in ("+1 h", "+6 h", "+24 h", "+2 d", "+3 d", "+5 d", "+7 d"):
        x = pos.get(rot)
        # quanto depois do fim a leitura foi feita de verdade: com o servico
        # parado na hora marcada, ela sai atrasada, e a tela diz isso
        lido = yt.parse_ts(x["coletado_em"]) if x else None
        pontos.append({"rotulo": rot, "views": x["views"] if x else None, "coletado_em": x["coletado_em"] if x else None,
                       "depois_s": int((lido - fim).total_seconds()) if lido and fim else None})
    hoje = next((x for x in reversed(snaps) if x["fase"] == "avulsa"), None)
    ultimo = snaps[-1] if snaps else None
    out = {
        "pontos": pontos,
        "fim_coleta": {"views": fim_coleta["views"], "coletado_em": fim_coleta["coletado_em"]} if fim_coleta else None,
        "hoje": {"views": hoje["views"], "likes": hoje["likes"], "comentarios": hoje["comentarios"], "coletado_em": hoje["coletado_em"]} if hoje else None,
        "comentarios": ultimo["comentarios"] if ultimo else None,
        "acompanhado": bool(pos),
        # trecho de um video que carregou mais de uma transmissao: estes
        # numeros sao do video inteiro (o YouTube nao separa views por trecho)
        "video_inteiro": "~" in video_id,
    }
    # os comentarios mais curtidos sairam da tela e da coleta em 04/12/2026
    return out


# ---------------------------------------------------------------- comparacao

def comparacao(con, video_id, versao, n_anteriores=5):
    l = _live(con, video_id)
    pubs = {r["video_id"]: r for r in con.execute("SELECT * FROM video_publico WHERE canal_id=?", (l["canal_id"],))}
    ini = l["inicio_real"] or ""
    anteriores = sorted((r for r in pubs.values() if (r["inicio"] or "") < ini and r["video_id"] != video_id),
                        key=lambda r: r["inicio"], reverse=True)[:n_anteriores]
    coleta = {r["video_id"]: r for r in con.execute("SELECT video_id, coleta_inicio, status, detectada_em, fim_real FROM live WHERE canal_id=?", (l["canal_id"],))}

    def linha(r, esta=False):
        a, b, ag = yt.parse_ts(r["inicio"]), yt.parse_ts(r["fim"]), yt.parse_ts(r["agendada_para"])
        c = coleta.get(r["video_id"])
        if c and c["coleta_inicio"]:
            st = "coletada"
        elif c and c["detectada_em"] and c["fim_real"] and c["detectada_em"] <= c["fim_real"]:
            st = "perdida"
        else:
            st = "não acompanhada"
        return {"id": r["video_id"], "inicio": r["inicio"], "titulo": r["titulo"], "views": r["views"], "likes": r["likes"],
                "comentarios": r["comentarios"], "duracao_s": int((b - a).total_seconds()) if a and b else None,
                "atraso_s": int((a - ag).total_seconds()) if a and ag else None, "coleta": st, "esta": esta}

    esta = pubs.get(video_id)
    if not esta:
        snap = con.execute("SELECT * FROM video_snapshot WHERE video_id=? ORDER BY coletado_em DESC LIMIT 1", (video_id,)).fetchone()
        esta = {"video_id": video_id, "inicio": l["inicio_real"], "fim": l["fim_real"], "agendada_para": l["agendada_para"],
                "titulo": l["titulo"], "views": snap["views"] if snap else None, "likes": snap["likes"] if snap else None,
                "comentarios": snap["comentarios"] if snap else None}
    lives = [linha(r) for r in reversed(anteriores)] + [linha(esta, True)]

    conc = None
    rows = con.execute("SELECT * FROM concorrencia WHERE video_id=? ORDER BY coletado_em", (video_id,)).fetchall()
    if rows:
        # a leitura mais proxima do pico desta transmissao
        pico = con.execute("SELECT offset_segundos FROM snapshot_audiencia WHERE video_id=? ORDER BY espectadores DESC LIMIT 1",
                           (video_id,)).fetchone()
        alvo = pico["offset_segundos"] if pico else 0
        quando = min({r["coletado_em"]: r["offset_segundos"] for r in rows}.items(), key=lambda kv: abs((kv[1] or 0) - alvo))[0]
        lista = sorted((r for r in rows if r["coletado_em"] == quando), key=lambda r: -r["espectadores"])
        tot = sum(r["espectadores"] for r in lista)
        conc = {"quando": quando, "total": tot,
                "lista": [{"canal": r["rival_canal"], "titulo": r["titulo"], "espectadores": r["espectadores"],
                           "esta": r["rival_video_id"] == video_id} for r in lista[:6]]}
    pub_hoje = max((r["coletado_em"] for r in pubs.values()), default=None)
    return {"lives": lives, "contadores_em": pub_hoje, "concorrencia": conc}


SECOES = {
    "momentos": momentos, "conversa": conversa, "moderacao": moderacao, "pessoas": pessoas,
    "apoio": apoio, "comunidade": comunidade, "video": video, "depois": depois, "comparacao": comparacao,
}


# ---------------------------------------------------------------- prontas

# Secoes pesadas de coleta encerrada, guardadas prontas: com o dado parado, cada
# abertura refazia a conta (Palmeiras x Toluca, 65 mil mensagens: 1,3 s em
# Conversa, 0,5 s em Momentos). 22/12/2026. Fora daqui de proposito: Apoio (o
# cambio do dia pode faltar numa leitura e chegar na seguinte), Video (le o canal,
# que muda depois), Comparacao (depende das outras lives) e as que ja sao rapidas.
GUARDAR = ("momentos", "conversa", "moderacao", "pessoas")
# o coletor grava o fim da coleta antes dos inscritos, da estatistica final e dos
# autores (collector.encerrar): so guarda a secao depois disto
ASSENTAR = timedelta(minutes=10)
_prontas: dict[tuple[str, str, str], tuple[tuple, dict]] = {}
# ultima anonimizacao de autor (db.expurgar_identidades): nome vencido nao pode
# voltar de uma secao guardada. Lida no maximo uma vez por minuto (~60 ms).
_anon = {"lido": -1e9, "valor": None}


def _anonimizacao(con):
    if time.monotonic() - _anon["lido"] > 60:
        _anon["valor"] = con.execute("SELECT MAX(anonimizado_em) FROM main.autor_identidade").fetchone()[0]
        _anon["lido"] = time.monotonic()
    return _anon["valor"]


def _assentada(con, video_id):
    l = con.execute("SELECT coleta_fim FROM main.live WHERE video_id=?", (video_id.split("~")[0],)).fetchone()
    fim = yt.parse_ts(l["coleta_fim"]) if l and l["coleta_fim"] else None
    return fim is not None and datetime.now(timezone.utc) - fim >= ASSENTAR


VOLTA_DIAS = 3


def lives_depois(con, video_id):
    """
    De onde Pessoas tira "quem voltou": as lives do canal com coleta que
    comecaram depois desta e ate VOLTA_DIAS do fim dela (num trecho, o link
    inteiro). (ids, completo): `completo` quando o periodo ja passou e as
    lives dele fecharam (uma que comecou dentro dele ainda soma enquanto
    estiver no ar). Live ainda no ar: ([], False).
    """
    v = trechos.separar(video_id)[0]
    l = con.execute("SELECT canal_id, inicio_real, fim_real, coleta_fim FROM main.live WHERE video_id=?", (v,)).fetchone()
    fim = yt.parse_ts(l["fim_real"] or l["coleta_fim"]) if l and l["inicio_real"] else None
    if fim is None:
        return [], False
    ate = fim + timedelta(days=VOLTA_DIAS)
    ids = [r[0] for r in con.execute(
        """SELECT video_id FROM main.live WHERE canal_id=? AND coleta_inicio IS NOT NULL
           AND inicio_real > ? AND inicio_real < ? AND video_id != ? ORDER BY inicio_real""",
        (l["canal_id"], l["inicio_real"], ate.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), v))]
    return ids, datetime.now(timezone.utc) >= ate and all(_assentada(con, x) for x in ids)


def ler(con, video_id, nome, versao):
    """
    A secao `nome`, como SECOES[nome] devolve, guardada para coleta encerrada
    enquanto nada que ela le mudar (a assinatura da ficha: fim, leituras de
    depois, divisao, momentos, enquetes; mais a anonimizacao e, em Pessoas, as
    lives do periodo de volta, de onde sai "quem voltou").
    """
    f = SECOES[nome]
    if nome not in GUARDAR or not _assentada(con, video_id):
        return f(con, video_id, versao)
    from . import ficha  # ficha importa este modulo
    extra = None
    if nome == "pessoas":
        depois, completo = lives_depois(con, video_id)
        if any(not _assentada(con, x) for x in depois):
            return f(con, video_id, versao)
        extra = (tuple(depois), completo)
    ass = (ficha._assinatura(con, video_id), _anonimizacao(con), extra)
    chave = (video_id, nome, versao)
    hit = _prontas.get(chave)
    if hit and hit[0] == ass:
        return hit[1]
    out = f(con, video_id, versao)
    if len(_prontas) > 600:
        _prontas.clear()
    _prontas[chave] = (ass, out)
    return out
