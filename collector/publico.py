"""
Dados publicos do video e do canal: o que a API entrega so com a chave,
sem OAuth, e que nao some quando a live acaba (ao contrario do chat).

  - video_snapshot: titulo, thumbnail e contadores, durante a live (para
    detectar mudancas) e depois dela (+1 h ... +7 d)
  - canal_snapshot: inscritos antes e depois
  - comentario_top: comentarios mais relevantes do video gravado (parou
    em 04/12/2026: gastava 6% da cota e mostrava texto de pessoas; a tabela
    fica com o que ja foi lido)
  - video_publico: lives anteriores do canal, para comparacao
  - concorrencia: outras lives no ar no mesmo horario

Custo: videos.list, channels.list, commentThreads.list e playlistItems.list
custam 1 unidade; search.list custa 100.
"""
import json
from datetime import datetime, timedelta, timezone

try:  # instalado como pacote
    from . import config, db, yt
except ImportError:  # rodando o arquivo direto
    import config
    import db
    import yt

# Leituras depois do fim da live. O rotulo e o que a tela mostra.
POS_LIVE = [("+1 h", timedelta(hours=1)), ("+6 h", timedelta(hours=6)),
            ("+24 h", timedelta(hours=24)), ("+2 d", timedelta(days=2)),
            ("+3 d", timedelta(days=3)), ("+5 d", timedelta(days=5)),
            ("+7 d", timedelta(days=7))]
# Comentarios mais curtidos (commentThreads.list): cortados em 04/12/2026,
# junto com a tela que os mostrava (decisao dos pilares com o Erik)
COMENTARIOS_EM = ()
# folga para agendar uma leitura que acabou de passar da hora
ATRASO_MAX = timedelta(minutes=30)


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _thumb(snippet):
    th = (snippet or {}).get("thumbnails") or {}
    for k in ("maxres", "standard", "high", "medium", "default"):
        if th.get(k, {}).get("url"):
            return th[k]["url"]
    return None


def registrar_video(con, item, fase, rotulo=None):
    """Grava uma leitura do video. `item` e um elemento de videos.list."""
    snip = item.get("snippet", {})
    stats = item.get("statistics", {})
    bruto = json.dumps({k: item.get(k) for k in ("snippet", "contentDetails", "topicDetails", "status", "liveStreamingDetails")},
                       ensure_ascii=False)[:20000]
    if fase == "durante":
        # leitura de minuto a minuto: o JSON inteiro so quando titulo ou
        # thumbnail mudam (ou na primeira); o resto sao os contadores
        ant = con.execute("""SELECT titulo, thumb_url FROM video_snapshot WHERE video_id=? AND fase='durante'
                             ORDER BY coletado_em DESC LIMIT 1""", (item["id"],)).fetchone()
        if ant and ant["titulo"] == snip.get("title") and ant["thumb_url"] == _thumb(snip):
            bruto = None
    con.execute(
        """INSERT OR REPLACE INTO video_snapshot
             (video_id, coletado_em, fase, rotulo, titulo, thumb_url, views, likes, comentarios, bruto)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (item["id"], db.agora(), fase, rotulo, snip.get("title"), _thumb(snip),
         _int(stats.get("viewCount")), _int(stats.get("likeCount")), _int(stats.get("commentCount")), bruto),
    )
    con.commit()


def gravar_leitura_live(con, item, registrar=False):
    """
    Grava no banco o estado da live lido num item do videos.list (partes de
    config.PARTES_VIDEO) e devolve o resumo. E o mesmo caminho para a leitura
    do coletor (uma live) e para a do servico (as coletas abertas num lote).
    Com registrar=True a leitura vira um video_snapshot, que e de onde saem as
    mudancas de titulo e thumbnail durante a live.
    """
    video_id = item["id"]
    if registrar:
        registrar_video(con, item, "durante")
    snip = item.get("snippet", {})
    lsd = item.get("liveStreamingDetails", {})
    stats = item.get("statistics", {})

    canal_id = snip.get("channelId")
    db.upsert_canal(con, canal_id, snip.get("channelTitle"))

    inicio = lsd.get("actualStartTime")
    fim = lsd.get("actualEndTime")
    status = "encerrada" if fim else ("ao_vivo" if inicio else "agendada")

    duracao = None
    if inicio and fim:
        duracao = int((yt.parse_ts(fim) - yt.parse_ts(inicio)).total_seconds())

    # O titulo da transmissao e o que ela tinha quando a coleta comecou. Se o
    # canal renomeia no meio (a CazeTV reaproveitou o link de um jogo para
    # outro) ou depois ("JOGO COMPLETO: ..."), a troca fica no historico do
    # video (video_snapshot) e vira trecho/mudanca, nao some com o original.
    ja = con.execute("SELECT titulo, coleta_inicio FROM live WHERE video_id=?", (video_id,)).fetchone()
    manter = ja is not None and ja["coleta_inicio"] and ja["titulo"]
    db.upsert_live(
        con, video_id, canal_id,
        titulo=None if manter else snip.get("title"),
        live_chat_id=lsd.get("activeLiveChatId"),
        agendada_para=lsd.get("scheduledStartTime"),
        inicio_real=inicio,
        fim_real=fim,
        duracao_segundos=duracao,
        status=status,
    )
    con.commit()
    return {
        "video_id": video_id,
        "canal_id": canal_id,
        "titulo": snip.get("title"),
        "live_chat_id": lsd.get("activeLiveChatId"),
        "inicio_real": inicio,
        "fim_real": fim,
        "status": status,
        "espectadores": int(lsd["concurrentViewers"])
        if lsd.get("concurrentViewers") else None,
        "views": int(stats["viewCount"]) if stats.get("viewCount") else None,
        "likes": int(stats["likeCount"]) if stats.get("likeCount") else None,
        "categoria": snip.get("categoryId"),
        "idioma": (snip.get("defaultAudioLanguage") or "pt")[:2],
    }


def gravar_audiencia(con, info):
    """Um ponto da curva de audiencia, a partir do resumo de gravar_leitura_live."""
    inicio = yt.parse_ts(info["inicio_real"]) if info.get("inicio_real") else None
    off = int((datetime.now(timezone.utc) - inicio).total_seconds()) if inicio else None
    db.inserir_snapshot(con, info["video_id"], off, info["espectadores"], info["views"], info["likes"])
    con.commit()


def audiencia_recente(con, video_id, segundos):
    """A curva desta live ganhou um ponto nos ultimos `segundos`?"""
    desde = (datetime.now(timezone.utc) - timedelta(seconds=segundos)).isoformat(timespec="seconds")
    return con.execute("SELECT 1 FROM snapshot_audiencia WHERE video_id=? AND coletado_em >= ? LIMIT 1",
                       (video_id, desde)).fetchone() is not None


def ler_video(con, video_id, fase, rotulo=None):
    item = yt.video(con, video_id, part=config.PARTES_VIDEO)
    if item:
        registrar_video(con, item, fase, rotulo)
    return item


def registrar_canal(con, canal_id, video_id, fase):
    """Inscritos e total de videos do canal agora. 1 unidade."""
    item = yt.canal(con, canal_id)
    if not item:
        return None
    st = item.get("statistics", {})
    inscritos = None if st.get("hiddenSubscriberCount") else _int(st.get("subscriberCount"))
    con.execute(
        """INSERT OR REPLACE INTO canal_snapshot (canal_id, coletado_em, video_id, fase, inscritos, videos)
           VALUES (?,?,?,?,?,?)""",
        (canal_id, db.agora(), video_id, fase, inscritos, _int(st.get("videoCount"))))
    con.commit()
    return inscritos


def registrar_comentarios(con, video_id, n=20):
    """Comentarios mais relevantes. Autor vira pseudonimo; nome so em autor_identidade."""
    itens = yt.comentarios(con, video_id, n)
    for it in itens:
        top = it.get("snippet", {}).get("topLevelComment", {})
        s = top.get("snippet", {})
        canal_autor = (s.get("authorChannelId") or {}).get("value")
        autor_pid = db.registrar_identidade(con, canal_autor, s.get("authorDisplayName")) if canal_autor else None
        con.execute(
            """INSERT OR REPLACE INTO comentario_top
                 (comentario_id, video_id, autor_pid, texto, likes, respostas, publicado_em, coletado_em)
               VALUES (?,?,?,?,?,?,?,?)""",
            (top.get("id") or it.get("id"), video_id, autor_pid, s.get("textOriginal") or s.get("textDisplay"),
             _int(s.get("likeCount")), _int(it.get("snippet", {}).get("totalReplyCount")),
             s.get("publishedAt"), db.agora()))
    con.commit()
    return len(itens)


def registrar_uploads(con, canal_id, ate=None, max_paginas=1):
    """
    Lives do canal (acompanhadas ou nao), com contadores publicos de hoje. Com
    `ate`, volta na playlist ate essa data (canal que publica muito precisa
    de varias paginas para chegar a um mes atras).
    """
    ids = yt.uploads(con, canal_id, ate=ate, max_paginas=max_paginas)
    gravadas = 0
    for item in yt.videos(con, ids):
        lsd = item.get("liveStreamingDetails")
        if not lsd or not lsd.get("actualStartTime"):
            continue   # so transmissoes que de fato aconteceram
        snip, stats = item.get("snippet", {}), item.get("statistics", {})
        con.execute(
            """INSERT OR REPLACE INTO video_publico
                 (video_id, canal_id, titulo, publicado_em, agendada_para, inicio, fim,
                  views, likes, comentarios, coletado_em)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (item["id"], canal_id, snip.get("title"), snip.get("publishedAt"),
             lsd.get("scheduledStartTime"), lsd.get("actualStartTime"), lsd.get("actualEndTime"),
             _int(stats.get("viewCount")), _int(stats.get("likeCount")), _int(stats.get("commentCount")),
             db.agora()))
        gravadas += 1
    con.commit()
    return gravadas


def registrar_concorrencia(con, video_id, offset_segundos, categoria=None, idioma="pt"):
    """
    Outras lives no ar agora na mesma categoria e idioma, com espectadores.
    101 unidades (search.list + videos.list). Inclui a propria live, para a
    fatia ser calculada sobre a mesma leitura.
    """
    ids = yt.lives_no_ar(con, categoria=categoria, idioma=idioma, video_id=video_id)
    if video_id not in ids:
        ids.append(video_id)
    agora = db.agora()
    for item in yt.videos(con, ids, part="snippet,liveStreamingDetails"):
        lsd = item.get("liveStreamingDetails") or {}
        esp = _int(lsd.get("concurrentViewers"))
        if esp is None:
            continue
        snip = item.get("snippet", {})
        if item["id"] != video_id and not _mesmo_idioma(snip, idioma):
            continue
        con.execute(
            """INSERT OR REPLACE INTO concorrencia
                 (video_id, coletado_em, offset_segundos, rival_video_id, rival_canal, titulo, espectadores)
               VALUES (?,?,?,?,?,?,?)""",
            (video_id, agora, offset_segundos, item["id"], snip.get("channelTitle"), snip.get("title"), esp))
    con.commit()


def _mesmo_idioma(snip, idioma):
    """
    relevanceLanguage do search.list e so preferencia: vem live em hindi numa
    busca em portugues. Vale o idioma que o canal declara no video; sem
    declaracao, o titulo precisa ser em escrita latina.
    """
    declarado = (snip.get("defaultAudioLanguage") or snip.get("defaultLanguage") or "").lower()
    if declarado:
        return declarado.startswith(idioma)
    titulo = snip.get("title") or ""
    letras = [c for c in titulo if c.isalpha()]
    return bool(letras) and sum(1 for c in letras if ord(c) < 0x250) / len(letras) > 0.9


# ---------------------------------------------------------------- depois da live

def agendar_pos_live(con, video_id, fim_iso):
    """
    Marca as leituras de views e comentarios depois do fim da live. Leitura
    cuja hora ja passou fica de fora: feita agora, um "+1 h" seria a leitura
    de dias depois. Devolve quantas agendou.
    """
    fim = yt.parse_ts(fim_iso)
    if not fim:
        return 0
    piso = datetime.now(timezone.utc) - ATRASO_MAX
    n = 0
    for rotulo, delta in POS_LIVE:
        if fim + delta < piso:
            continue
        quando = (fim + delta).isoformat(timespec="seconds")
        con.execute("INSERT OR IGNORE INTO pos_live_job (video_id, tipo, rotulo, executar_em) VALUES (?,?,?,?)",
                    (video_id, "video", rotulo, quando))
        if rotulo in COMENTARIOS_EM:
            con.execute("INSERT OR IGNORE INTO pos_live_job (video_id, tipo, rotulo, executar_em) VALUES (?,?,?,?)",
                        (video_id, "comentarios", rotulo, quando))
        n += 1
    con.commit()
    return n


def agendar_faltantes(con):
    """
    Coleta que fechou com a live ainda no ar (a cota acabou no meio, 20/12)
    nao sabia o fim e nao agendou as leituras de depois. Quando o fim
    aparece no banco, agenda o que ainda esta no horario. Coleta parada pela
    interface segue como antes: sem leituras de depois.
    """
    desde = (datetime.now(timezone.utc) - POS_LIVE[-1][1] - ATRASO_MAX).isoformat(timespec="seconds")
    faltam = con.execute(
        """SELECT l.video_id, l.fim_real FROM live l
           WHERE l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NOT NULL
             AND l.fim_real IS NOT NULL AND l.fim_real >= ?
             AND l.parar_pedido_em IS NULL
             AND NOT EXISTS (SELECT 1 FROM pos_live_job j WHERE j.video_id = l.video_id)""",
        (desde,)).fetchall()
    return sum(agendar_pos_live(con, l["video_id"], l["fim_real"]) for l in faltam)


def rodar_jobs(con, limite=20):
    """Executa os jobs vencidos. Erro fica gravado e o job e tentado de novo."""
    pendentes = con.execute(
        """SELECT * FROM pos_live_job WHERE feito_em IS NULL AND executar_em <= ?
           ORDER BY executar_em LIMIT ?""", (db.agora(), limite)).fetchall()
    for j in pendentes:
        try:
            if j["tipo"] == "video":
                ler_video(con, j["video_id"], "pos", j["rotulo"])
            # "comentarios": job marcado antes do corte de 04/12/2026; so fecha, sem ler
            con.execute("UPDATE pos_live_job SET feito_em=?, erro=NULL WHERE video_id=? AND tipo=? AND rotulo=?",
                        (db.agora(), j["video_id"], j["tipo"], j["rotulo"]))
        except yt.ErroCota:
            raise
        except Exception as e:
            con.execute("UPDATE pos_live_job SET erro=? WHERE video_id=? AND tipo=? AND rotulo=?",
                        (str(e)[:300], j["video_id"], j["tipo"], j["rotulo"]))
        con.commit()
    return len(pendentes)


def completar_coleta_antiga(con, video_id):
    """
    Para uma live coletada antes destes dados existirem: le hoje o que ainda
    e publico (ficha do video, contadores, comentarios, lives anteriores,
    inscritos; os comentarios sairam em 04/12/2026). O que so existia durante a live (mudancas de titulo,
    concorrencia, views +1 h) continua sem dado, e a tela diz isso.
    """
    l = con.execute("SELECT canal_id, inicio_real FROM live WHERE video_id=?", (video_id,)).fetchone()
    if not l:
        return
    ler_video(con, video_id, "avulsa", "hoje")
    # volta uma semana antes da live: o bastante para algumas anteriores
    ate = None
    if l["inicio_real"]:
        ate = (yt.parse_ts(l["inicio_real"]) - timedelta(days=7)).isoformat()
    registrar_uploads(con, l["canal_id"], ate=ate, max_paginas=40)
    registrar_canal(con, l["canal_id"], video_id, "avulsa")
