"""
Cliente da YouTube Data API v3 usando apenas a biblioteca padrao.
Nao depende de google-api-python-client de proposito: menos superficie de
instalacao e o custo de cada chamada fica explicito no codigo.

Toda chamada e registrada em coleta_log. Esse log e o instrumento que
responde a pergunta em aberto da arquitetura v0.1: quanto a coleta
realmente consome contra o previsto.
"""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

try:  # instalado como pacote
    from . import config, db
except ImportError:  # rodando o arquivo direto
    import config
    import db

BASE = "https://www.googleapis.com/youtube/v3/"
UA = "lives-ytb-collector/0.1"

# O caminho na URL quase sempre e o nome do recurso, mas o chat ao vivo e
# excecao: o metodo se chama liveChatMessages.list e o endpoint e
# liveChat/messages. Derivar o caminho do nome do metodo devolve 404 com
# corpo vazio, que parece erro de live encerrada e nao e.
CAMINHO = {
    "liveChatMessages": "liveChat/messages",
    "liveChatBans": "liveChat/bans",
    "liveChatModerators": "liveChat/moderators",
}


class ErroCota(Exception):
    pass


class ErroRede(Exception):
    """
    Falha de conectividade, nao resposta da API. Separada de proposito:
    queda de internet e transitoria e a coleta deve esperar a volta, nao
    desistir. Confundir as duas faz o coletor abandonar o chat de uma live
    inteira por causa de 6 segundos de wi-fi ruim.
    """
    pass


class ErroAPI(Exception):
    pass


def _iso(s):
    if not s:
        return None
    return s.replace("Z", "+00:00")


def parse_ts(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(_iso(s))
    except ValueError:
        return None


COTA_ESGOTADA = {"quotaExceeded", "dailyLimitExceeded"}


def _razoes(corpo):
    """Os `reason` do erro da API ({"error": {"errors": [{"reason": ...}]}})."""
    try:
        return {e.get("reason") for e in json.loads(corpo)["error"].get("errors", [])}
    except Exception:
        return {"quotaExceeded"} if "quotaExceeded" in corpo else set()


def chamar(con, metodo, params, video_id=None, tentativas=3,
           paciencia_seg=None):
    """
    metodo: 'videos.list', 'liveChatMessages.list', ...
    Devolve o JSON decodificado. Registra custo, status e itens em coleta_log.

    video_id pode ser uma lista (lote de lives): uma linha por live, com o
    custo na primeira. A cobertura de cada coleta e o custo por live saem
    dessas linhas, entao o lote nao pode sumir com elas.

    Erro de API: tenta `tentativas` vezes e levanta ErroAPI.
    Erro de rede: insiste com espera crescente por ate `paciencia_seg`
    (padrao config.PACIENCIA_REDE) e levanta ErroRede. Chamada que falha
    por rede NAO consome cota, entao insistir e barato.
    """
    if paciencia_seg is None:
        paciencia_seg = getattr(config, "PACIENCIA_REDE", 600)
    recurso = metodo.split(".")[0]
    custo = config.CUSTO.get(metodo, 1)
    url = BASE + CAMINHO.get(recurso, recurso) + "?" + urllib.parse.urlencode(
        {**params, "key": config.API_KEY}
    )
    req = urllib.request.Request(url, headers={"User-Agent": UA})

    espera = 2
    gasto_em_rede = 0.0
    tentativa_api = 0
    ultimo_erro_rede = None
    while True:
        status, erro, itens, dados, foi_rede, razoes = None, None, None, None, False, set()
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                status = resp.status
                dados = json.loads(resp.read().decode("utf-8"))
                itens = len(dados.get("items", []))
        except urllib.error.HTTPError as e:
            status = e.code
            corpo = e.read().decode("utf-8", "replace")
            erro = corpo[:500] or f"HTTP {status} sem corpo na resposta"
            razoes = _razoes(corpo)
            # so cota de verdade para a coleta. "Sent too soon" (403 de ritmo)
            # tambem cita "quota" no texto e derrubava o coletor (21/10, ao
            # voltar de uma queda de internet): agora conta o motivo, nao o texto
            if status == 403 and razoes & COTA_ESGOTADA:
                _log(con, video_id, metodo, custo, status, itens,
                     params.get("pageToken"), erro)
                con.commit()
                raise ErroCota(corpo[:300])
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            # sem DNS, sem rota, conexao recusada, timeout: e rede
            foi_rede = True
            erro = f"rede: {type(e).__name__}: {e}"[:500]
            ultimo_erro_rede = erro
        except Exception as e:
            erro = f"{type(e).__name__}: {e}"[:500]

        # chamada que nao chegou ao servidor nao consome cota: registrar
        # custo 0 mantem o quota.py fiel numa live com internet instavel
        _log(con, video_id, metodo, 0 if foi_rede else custo, status, itens,
             params.get("pageToken"), erro, dados)
        con.commit()

        if dados is not None:
            return dados

        if foi_rede:
            if gasto_em_rede >= paciencia_seg:
                raise ErroRede(
                    f"{metodo}: sem conexao ha {int(gasto_em_rede)}s "
                    f"({ultimo_erro_rede})")
            pausa = min(espera, 30)
            time.sleep(pausa)
            gasto_em_rede += pausa
            espera = min(espera * 2, 30)
            continue

        tentativa_api += 1
        if tentativa_api >= tentativas:
            raise ErroAPI(f"{metodo} falhou apos {tentativas} tentativas: {erro}")
        # pedido cedo demais: o chat ainda nao renovou, espera mais um pouco
        ritmo = status == 403 and "rateLimitExceeded" in razoes
        time.sleep(max(2 ** tentativa_api, 8 if ritmo else 0))


def _log(con, video_id, metodo, custo, status, itens, page_token, erro, dados=None):
    if isinstance(video_id, (list, tuple)):
        # lote: cada live ganha a sua linha (itens = se ela voltou), o custo vai na primeira
        voltaram = {i.get("id") for i in dados.get("items", [])} if dados is not None else None
        agora = db.agora()
        linhas = [(v, metodo, agora, custo if k == 0 else 0, status,
                   itens if voltaram is None else int(v in voltaram), page_token, erro)
                  for k, v in enumerate(video_id)]
    else:
        linhas = [(video_id, metodo, db.agora(), custo, status, itens, page_token, erro)]
    con.executemany(
        """INSERT INTO coleta_log
             (video_id, metodo, chamado_em, custo_unidades, http_status,
              itens_recebidos, page_token, erro)
           VALUES (?,?,?,?,?,?,?,?)""",
        linhas,
    )
    # commit ja: sem isso o INSERT deixava a transacao aberta durante as
    # proximas chamadas de rede, e o banco ficava travado para os outros
    # processos. Em 22/10 as leituras de depois da live do servico seguraram o
    # banco e o coletor do Espanha x Australia caiu com "database is locked".
    con.commit()


# ---------------------------------------------------------------- endpoints

def video(con, video_id, part="snippet,liveStreamingDetails,statistics"):
    """1 unidade. Traz status da live, chat id, inicio real e estatisticas."""
    d = chamar(con, "videos.list", {"part": part, "id": video_id}, video_id=video_id)
    itens = d.get("items", [])
    return itens[0] if itens else None


def videos(con, ids, part="snippet,liveStreamingDetails,statistics", por_video=False):
    """
    1 unidade para ate 50 ids: o custo do videos.list e por chamada, nao
    por video. Ler a agenda de um canal em lote custa o mesmo que ler uma
    live so. por_video=True registra uma linha de coleta_log por id (o
    custo na do primeiro): e o que a audiencia das coletas abertas usa.
    """
    saida = []
    for i in range(0, len(ids), 50):
        lote = list(ids[i:i + 50])
        d = chamar(con, "videos.list", {"part": part, "id": ",".join(lote)},
                   video_id=lote if por_video else None)
        saida += d.get("items", [])
    return saida


def canal(con, canal_id):
    d = chamar(
        con, "channels.list",
        {"part": "snippet,statistics", "id": canal_id},
    )
    itens = d.get("items", [])
    return itens[0] if itens else None


def comentarios(con, video_id, n=20):
    """
    Comentarios mais relevantes do video gravado (o YouTube ordena por
    curtidas e respostas). 1 unidade. Devolve [] se os comentarios estao
    desativados.
    """
    try:
        d = chamar(con, "commentThreads.list",
                   {"part": "snippet", "videoId": video_id, "order": "relevance",
                    "maxResults": min(n, 100), "textFormat": "plainText"},
                   video_id=video_id)
    except ErroAPI as e:
        if "commentsDisabled" in str(e) or "disabled comments" in str(e):
            return []
        raise
    return d.get("items", [])


def uploads(con, canal_id, ate=None, max_paginas=1):
    """
    Videos da playlist de uploads do canal (UC... -> UU...), do mais novo
    para o mais antigo. 1 unidade por pagina de 50. Com `ate` (ISO), pagina
    ate passar dessa data ou chegar a `max_paginas`.
    """
    playlist = "UU" + canal_id[2:]
    ids, token = [], None
    for _ in range(max_paginas):
        params = {"part": "contentDetails", "playlistId": playlist, "maxResults": 50}
        if token:
            params["pageToken"] = token
        d = chamar(con, "playlistItems.list", params)
        mais_antigo = None
        for i in d.get("items", []):
            cd = i.get("contentDetails") or {}
            if cd.get("videoId"):
                ids.append(cd["videoId"])
                mais_antigo = cd.get("videoPublishedAt") or mais_antigo
        token = d.get("nextPageToken")
        if not token or not ate or (mais_antigo and mais_antigo < ate):
            break
    return ids


def lives_no_ar(con, categoria=None, idioma="pt", regiao="BR", n=10, video_id=None):
    """
    Outras transmissoes no ar agora, na mesma categoria e idioma.
    search.list: 100 unidades. Devolve ids; o numero de espectadores sai de
    um videos.list em seguida.
    """
    params = {"part": "id", "type": "video", "eventType": "live", "order": "viewCount",
              "regionCode": regiao, "relevanceLanguage": idioma, "maxResults": n}
    if categoria:
        params["videoCategoryId"] = categoria
    d = chamar(con, "search.list", params, video_id=video_id)
    return [i["id"]["videoId"] for i in d.get("items", []) if i.get("id", {}).get("videoId")]


def pagina_chat(con, live_chat_id, page_token=None, video_id=None):
    """
    5 unidades por chamada. E o gargalo de cota do sistema inteiro.
    O nextPageToken devolve tudo desde a ultima chamada, entao espacar
    o polling troca latencia por cota, nao completude por cota.
    """
    params = {
        "part": "snippet,authorDetails",
        "liveChatId": live_chat_id,
        "maxResults": config.MAX_RESULTS,
    }
    if page_token:
        params["pageToken"] = page_token
    return chamar(con, "liveChatMessages.list", params, video_id=video_id)


def feed_rss(canal_id):
    """
    Feed publico do canal. Custo zero de cota, ao contrario de search.list,
    que desde junho de 2026 tem bucket proprio de cerca de 100 chamadas/dia.
    Devolve lista de (video_id, titulo, publicado_em).
    """
    url = f"https://www.youtube.com/feeds/videos.xml?channel_id={canal_id}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        xml = resp.read().decode("utf-8", "replace")

    import re
    saida = []
    for entry in re.findall(r"<entry>(.*?)</entry>", xml, re.S):
        vid = re.search(r"<yt:videoId>(.*?)</yt:videoId>", entry)
        tit = re.search(r"<title>(.*?)</title>", entry, re.S)
        pub = re.search(r"<published>(.*?)</published>", entry)
        if vid:
            saida.append((
                vid.group(1),
                tit.group(1).strip() if tit else None,
                pub.group(1) if pub else None,
            ))
    return saida


def estado_pela_pagina(video_id):
    """
    O que a pagina publica do video diz dele, sem cota: 'no_ar' ou
    'fora_do_ar' ("isLiveNow"), 'privada' (a pagina pede login) ou
    'indisponivel' (removido). None se nao deu para ler a pagina. E a
    segunda opiniao quando o videos.list deixa de devolver uma live marcada:
    em 20/10 o "Logo apos" da CazeTV sumiu da resposta enquanto esteve no
    ar; em 21/10 o link reservado do Palmeiras x Fluminense virou privado e
    o jogo abriu em outro link.
    """
    req = urllib.request.Request(f"https://www.youtube.com/watch?v={video_id}", headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            html = resp.read().decode("utf-8", "replace")
    except Exception:
        return None
    if '"isLiveNow":true' in html:
        return "no_ar"
    if '"isLiveNow":false' in html:
        return "fora_do_ar"
    m = re.search(r'"playabilityStatus":\{"status":"([A-Z_]+)"', html)
    if m and m.group(1) == "LOGIN_REQUIRED":
        return "privada"
    if m and m.group(1) in ("ERROR", "UNPLAYABLE"):
        return "indisponivel"
    return None


def no_ar_pela_pagina(video_id):
    """True/False pela pagina do video ("isLiveNow"); None se ela nao diz."""
    e = estado_pela_pagina(video_id)
    return {"no_ar": True, "fora_do_ar": False}.get(e)


def ids_da_pagina(canal, aba="streams", paginas=1, parar_em=frozenset()):
    """
    Le a pagina publica do canal e extrai os videoIds na ordem em que
    aparecem. Custo zero de cota. A aba /streams e o unico lugar onde
    lives AGENDADAS aparecem de forma confiavel: o feed RSS so lista o
    que ja foi publicado, entao uma live marcada para semana que vem
    pode simplesmente nao estar la.

    A pagina carrega 30 videos; o resto vem rolando a tela. Com paginas > 1
    segue rolando (mesma chamada que o navegador faz, tambem sem cota) ate
    achar um id de `parar_em` (live ja encerrada: dali para baixo e
    passado) ou esgotar as paginas. Importa porque a aba lista as agendadas
    da mais distante para a mais proxima: canal que marca muitas lives com
    antecedencia empurra as de hoje para fora da primeira pagina.
    """
    import re
    v = canal.strip()
    if v.startswith("UC") and len(v) == 24:
        url = f"https://www.youtube.com/channel/{v}/{aba}"
    else:
        if "youtube.com" in v:
            m = re.search(r"@([\w.-]+)", v)
            v = "@" + m.group(1) if m else v
        if not v.startswith("@"):
            v = "@" + v
        url = f"https://www.youtube.com/{v}/{aba}"

    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        html = resp.read().decode("utf-8", "replace")

    vistos, saida = set(), []

    def juntar(texto):
        novos = []
        for m in re.finditer(r'"videoId":"([\w-]{11})"', texto):
            if m.group(1) not in vistos:
                vistos.add(m.group(1))
                novos.append(m.group(1))
        saida.extend(novos)
        return novos

    novos = juntar(html)
    versao = re.search(r'"INNERTUBE_CLIENT_VERSION":"([^"]+)"', html)
    # o token da grade fica no continuationItemRenderer do fim da lista;
    # os outros continuationCommand da pagina sao dos filtros (Recentes...)
    tok = re.search(r'"continuationItemRenderer":\{"trigger":"CONTINUATION_TRIGGER_ON_ITEM_SHOWN",'
                    r'"continuationEndpoint":\{.{0,400}?"token":"([^"]+)"', html)
    tok = tok.group(1) if tok else None
    for _ in range(paginas - 1):
        if not tok or not versao or any(v in parar_em for v in novos):
            break
        corpo = json.dumps({"context": {"client": {"clientName": "WEB", "clientVersion": versao.group(1)}},
                            "continuation": tok}).encode()
        req = urllib.request.Request("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", data=corpo,
                                     headers={"User-Agent": UA, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                d = resp.read().decode("utf-8", "replace")
        except Exception:
            break  # a primeira pagina ja vale; o resto fica para a proxima leitura
        novos = juntar(d)
        prox = re.findall(r'"token":"([^"]+)"', d)
        tok = prox[-1] if prox and novos else None
    return saida


def _caminho_canal(handle_ou_id):
    """UC..., @handle ou url -> ("id", UC...) ou ("pagina", "@handle" | "channel/UC...")."""
    import re
    v = handle_ou_id.strip()
    if re.fullmatch(r"UC[\w-]{22}", v):
        return "id", v
    if "youtube.com" in v:
        m = re.search(r"channel/(UC[\w-]{22})", v)
        if m:
            return "id", m.group(1)
        m = re.search(r"@([\w.-]+)", v)
        if m:
            v = "@" + m.group(1)
    if not v.startswith("@"):
        v = "@" + v
    return "pagina", v


def _pagina_canal(caminho):
    req = urllib.request.Request(f"https://www.youtube.com/{caminho}",
                                 headers={"User-Agent": UA, "Accept-Language": "pt-BR,pt;q=0.9"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", "replace")


def _id_do_dono(html):
    import re
    # O id e o do DONO da pagina: o link canonico, depois o externalId dos
    # metadados. Nunca o primeiro "channelId" do HTML: em canais com
    # canal-irmao ele e o do canal em destaque (@CellbitLives devolvia
    # @cellbits, @LOUDCoringa devolvia o canal de cortes; 23/11/2026).
    m = (re.search(r'<link rel="canonical" href="https://www\.youtube\.com/channel/(UC[\w-]{22})"', html)
         or re.search(r'"externalId":"(UC[\w-]{22})"', html)
         or re.search(r'<meta itemprop="identifier" content="(UC[\w-]{22})"', html))
    return m.group(1) if m else None


def resolver_canal_id(handle_ou_id):
    """
    Aceita UC..., @handle ou url. Para @handle usa a pagina publica do canal
    em vez de search.list, que custaria 100 unidades.
    """
    tipo, v = _caminho_canal(handle_ou_id)
    if tipo == "id":
        return v
    cid = _id_do_dono(_pagina_canal(v))
    if not cid:
        raise ErroAPI(f"nao consegui resolver o canal a partir de {handle_ou_id}")
    return cid


def canal_publico(handle_ou_id):
    """
    Nome, @handle e foto do canal pela pagina publica (zero cota), para a
    tela de confirmacao. Tudo vem dos metadados do DONO da pagina (og:*,
    channelMetadataRenderer): o resto do HTML traz canais em destaque.
    Os inscritos nao saem daqui (o primeiro numero da pagina pode ser do
    canal-irmao): vem da busca, em buscar_canais.
    """
    import html as h
    import re
    tipo, v = _caminho_canal(handle_ou_id)
    pagina = _pagina_canal(f"channel/{v}" if tipo == "id" else v)
    cid = _id_do_dono(pagina)
    if not cid:
        raise ErroAPI(f"nao consegui resolver o canal a partir de {handle_ou_id}")
    nome = re.search(r'<meta property="og:title" content="([^"]*)"', pagina)
    foto = re.search(r'<meta property="og:image" content="([^"]*)"', pagina)
    vaidade = re.search(r'"vanityChannelUrl":"https?://www\.youtube\.com/(@[^"]+)"', pagina)
    return {"canal_id": cid, "nome": h.unescape(nome.group(1)) if nome else None,
            "handle": vaidade.group(1) if vaidade else None,
            # a og:image vem com 900 px; a tela usa no maximo 64
            "foto": re.sub(r"=s\d+-", "=s176-", h.unescape(foto.group(1))) if foto else None}


# versao do cliente web mandada ao youtubei; se o YouTube recusar, a busca
# so volta vazia (colar o @ ou o link continua funcionando)
CLIENTE_WEB = "2.20251120.01.00"


def buscar_canais(texto, n=8):
    """
    Canais do YouTube para um texto, pela busca publica filtrada em canais
    (zero cota; search.list custaria 100 unidades por busca). Cada item:
    canal_id, nome, handle, foto, inscritos (texto do YouTube) e verificado.
    """
    corpo = json.dumps({"context": {"client": {"clientName": "WEB", "clientVersion": CLIENTE_WEB, "hl": "pt", "gl": "BR"}},
                        "query": texto, "params": "EgIQAg%3D%3D"}).encode()
    req = urllib.request.Request("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", data=corpo,
                                 headers={"User-Agent": UA, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        dados = json.loads(resp.read().decode("utf-8", "replace"))

    achados = []

    def andar(x):
        if isinstance(x, dict):
            if "channelRenderer" in x:
                achados.append(x["channelRenderer"])
                return
            for v in x.values():
                andar(v)
        elif isinstance(x, list):
            for v in x:
                andar(v)

    andar(dados)
    saida = []
    for c in achados:
        cid = c.get("channelId")
        if not cid:
            continue
        txt = lambda k: ((c.get(k) or {}).get("simpleText") or "").replace("\xa0", " ").strip()
        url = (((c.get("navigationEndpoint") or {}).get("browseEndpoint") or {}).get("canonicalBaseUrl") or "")
        handle = url[1:] if url.startswith("/@") else next((t for t in (txt("subscriberCountText"),) if t.startswith("@")), None)
        inscritos = next((t for t in (txt("videoCountText"), txt("subscriberCountText")) if "inscrit" in t), None)
        fotos = (c.get("thumbnail") or {}).get("thumbnails") or []
        foto = fotos[-1].get("url") if fotos else None
        if foto and foto.startswith("//"):
            foto = "https:" + foto
        selos = [((b.get("metadataBadgeRenderer") or {}).get("style") or "") for b in (c.get("ownerBadges") or [])]
        saida.append({"canal_id": cid, "nome": txt("title") or handle or cid, "handle": handle, "foto": foto,
                      "inscritos": inscritos, "verificado": any("VERIFIED" in x for x in selos)})
        if len(saida) >= n:
            break
    return saida
