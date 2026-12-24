"""
Canal acompanhado: resolver, passar a acompanhar e ler a agenda.

Custo de cota:
  - resolver @handle: zero (pagina publica do canal)
  - channels.list: 1 unidade (nome, @handle, foto, inscritos)
  - agenda: zero para ler a aba /streams, 1 unidade para confirmar ate 50
    videos de uma vez com videos.list

E o mesmo codigo que o servico (processo permanente) usa a cada ciclo e que
a API chama quando alguem cola um @handle.
"""
import re
from datetime import datetime, timedelta, timezone

try:  # instalado como pacote
    from . import db, gemeas, yt
except ImportError:  # rodando o arquivo direto
    import db
    import gemeas
    import yt

# o que a pagina do video diz quando a live saiu do ar de vez (yt.estado_pela_pagina)
SAIU = ("fora_do_ar", "privada", "indisponivel")
# live dada como encerrada por ter sumido segue no lote da agenda (sem custo
# a mais) por este tempo: se o canal reabrir o video, o status volta
SUMIDA_VOLTA = timedelta(hours=24)
# agendada que passou do horario ha mais que isto sai do lote da agenda: o
# canal apagou a transmissao e o YouTube nao a devolve mais (23/12: 8 da
# CazeTV, a mais antiga de outubro, pedidas a cada leitura e passando o lote
# de 50 ids). Se ela so mudou de dia, a aba /streams ainda a traz.
AGENDADA_ESQUECE = timedelta(days=2)


def _foto(snippet):
    th = (snippet or {}).get("thumbnails") or {}
    for k in ("high", "medium", "default"):
        if th.get(k, {}).get("url"):
            return th[k]["url"]
    return None


def completar_canal(con, canal_id):
    """channels.list: nome, @handle, foto e inscritos. 1 unidade."""
    item = yt.canal(con, canal_id)
    if not item:
        return None
    snip = item.get("snippet", {})
    stats = item.get("statistics", {})
    inscritos = None
    if not stats.get("hiddenSubscriberCount") and stats.get("subscriberCount"):
        inscritos = int(stats["subscriberCount"])
    db.upsert_canal(con, canal_id, snip.get("title") or canal_id,
                    handle=snip.get("customUrl"), inscritos=inscritos)
    foto = _foto(snip)
    if foto:
        con.execute("UPDATE canal SET foto_url=? WHERE canal_id=?", (foto, canal_id))
    con.commit()
    return item


def acompanhar(con, entrada):
    """
    Passa a acompanhar um canal a partir de @handle, UC... ou url. Devolve o
    canal_id. Acompanhar de novo um canal que ja foi removido reativa a
    assinatura; a data de inicio do acompanhamento passa a ser agora, porque
    nada e retroativo.
    """
    canal_id = yt.resolver_canal_id(entrada)
    completar_canal(con, canal_id)
    agora = db.agora()
    con.execute(
        """UPDATE canal SET
             acompanhado_desde = CASE WHEN acompanhado = 1 AND removido_em IS NULL
                                  THEN acompanhado_desde ELSE ? END,
             acompanhado = 1, removido_em = NULL
           WHERE canal_id = ?""",
        (agora, canal_id))
    con.commit()
    return canal_id


def parar(con, canal_id):
    """Libera o slot. Coletas, relatorios e links publicados continuam."""
    con.execute("UPDATE canal SET acompanhado = 0, removido_em = ? WHERE canal_id = ?",
                (db.agora(), canal_id))
    con.commit()


def _status(lsd):
    if lsd.get("actualEndTime"):
        return "encerrada"
    if lsd.get("actualStartTime"):
        return "ao_vivo"
    return "agendada"


def _conferir_sumidas(con, pedidos, itens, avisar=None):
    """
    Lives marcadas para coletar, ja na hora e sem coleta rodando, que o
    videos.list em lote nao devolveu. Le cada uma sozinha (1 unidade); se
    ainda nao vem, pergunta a pagina publica do video (sem cota). No ar pela
    pagina: vira ao_vivo e o servico sobe o coletor, que tenta o videos.list
    de novo a cada ciclo ate o YouTube voltar a devolver a live.

    Sumiu de vez (privada ou indisponivel) e o conteudo abriu em outro link
    do canal no mesmo horario (gemeas.pelo_horario): o servico passa a coletar
    o outro link. Em 23/10 a ginastica foi ao ar assim e ficou sem coleta.

    Devolve os itens recuperados pela leitura individual.
    """
    voltaram = {i["id"] for i in itens}
    if voltaram:
        con.execute(f"UPDATE sumida SET voltou_em=? WHERE voltou_em IS NULL AND video_id IN ({','.join('?' * len(voltaram))})",
                    (db.agora(), *voltaram))
        con.commit()
    faltam = [v for v in pedidos if v not in voltaram]
    if not faltam:
        return []
    agora = db.agora()
    # agendada que nunca subiu (apagada) para de ser conferida depois de 3 h
    piso = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat(timespec="seconds")
    marcadas = con.execute(
        f"""SELECT l.video_id, l.canal_id, l.titulo, l.status, l.agendada_para FROM live l JOIN canal c ON c.canal_id = l.canal_id
            WHERE l.video_id IN ({",".join("?" * len(faltam))})
              AND l.status IN ('agendada','ao_vivo') AND l.parar_pedido_em IS NULL
              AND (l.status = 'ao_vivo' OR l.agendada_para BETWEEN ? AND ?)
              AND NOT (l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NULL)
              AND (l.coletar = 1 OR (l.coletar IS NULL AND c.modo_coleta = 'todas'))""",
        (*faltam, piso, agora)).fetchall()
    achados = []
    for l in marcadas:
        item = yt.video(con, l["video_id"])
        if item:
            con.execute("UPDATE sumida SET voltou_em=? WHERE video_id=? AND voltou_em IS NULL", (agora, l["video_id"]))
            con.commit()
            achados.append(item)
            continue
        estado = yt.estado_pela_pagina(l["video_id"])
        if estado == "no_ar" and l["status"] != "ao_vivo":
            con.execute("UPDATE live SET status='ao_vivo', inicio_real=COALESCE(inicio_real, ?) WHERE video_id=?",
                        (agora, l["video_id"]))
        # a interface mostra o motivo no lugar de "vai coletar"
        con.execute("""INSERT INTO sumida (video_id, motivo, desde, visto_em) VALUES (?, ?, ?, ?)
                       ON CONFLICT(video_id) DO UPDATE SET motivo=excluded.motivo, visto_em=excluded.visto_em,
                         desde=CASE WHEN sumida.voltou_em IS NULL THEN sumida.desde ELSE excluded.desde END,
                         voltou_em=NULL""",
                    (l["video_id"], estado or "sem_resposta", agora, agora))
        con.commit()
        if avisar:
            texto = {"no_ar": "no ar pela página do vídeo", "fora_do_ar": "fora do ar pela página do vídeo",
                     "privada": "a página do vídeo está privada", "indisponivel": "o vídeo está indisponível",
                     None: "a página do vídeo não respondeu"}[estado]
            avisar(f"ATENÇÃO: o YouTube não devolveu a live marcada {l['video_id']} ({l['titulo']}): {texto}")
        if estado in ("privada", "indisponivel"):
            _seguir_gemea(con, l, avisar)
        # sumiu de vez com a live "no ar" no banco: vira encerrada, como as
        # soltas. Antes ficava ao_vivo e o servico subia, a cada ciclo, um
        # coletor que nao achava o video (21/12: a entrevista da CazeTV que
        # ficou privada gastou ~70 un./h a toa). Se voltar, a agenda a rele
        # (SUMIDA_VOLTA) e gravar_live devolve o status.
        if estado in SAIU and l["status"] == "ao_vivo":
            con.execute("UPDATE live SET status='encerrada' WHERE video_id=? AND status='ao_vivo'", (l["video_id"],))
            con.commit()
            if avisar:
                avisar(f"live marcada {l['video_id']} ({l['titulo']}) dada como encerrada: {texto}")
    _encerrar_soltas(con, [v for v in faltam if v not in {l["video_id"] for l in marcadas}], agora)
    return achados


def _encerrar_soltas(con, faltam, agora):
    """
    Live no ar que ninguem marcou e o videos.list deixou de devolver
    (apagada, privada ou encerrada sem o YouTube contar): antes ficava "no
    ar" para sempre na pagina Ao vivo (a CNN Madrugada de 24/11 seguia la
    em 01/12). Pergunta a pagina publica do video, sem cota, no maximo a
    cada 15 min por live; fora do ar, privada ou removida vira encerrada.
    """
    if not faltam:
        return
    recente = (datetime.now(timezone.utc) - timedelta(minutes=15)).isoformat(timespec="seconds")
    soltas = con.execute(
        f"""SELECT l.video_id FROM live l LEFT JOIN sumida s ON s.video_id = l.video_id
            WHERE l.video_id IN ({",".join("?" * len(faltam))}) AND l.status = 'ao_vivo'
              AND NOT (l.coleta_inicio IS NOT NULL AND l.coleta_fim IS NULL)
              AND (s.video_id IS NULL OR s.voltou_em IS NOT NULL OR s.visto_em < ?)""",
        (*faltam, recente)).fetchall()
    for l in soltas:
        estado = yt.estado_pela_pagina(l["video_id"])
        con.execute("""INSERT INTO sumida (video_id, motivo, desde, visto_em) VALUES (?, ?, ?, ?)
                       ON CONFLICT(video_id) DO UPDATE SET motivo=excluded.motivo, visto_em=excluded.visto_em,
                         desde=CASE WHEN sumida.voltou_em IS NULL THEN sumida.desde ELSE excluded.desde END,
                         voltou_em=NULL""",
                    (l["video_id"], estado or "sem_resposta", agora, agora))
        if estado in SAIU:
            con.execute("UPDATE live SET status = 'encerrada' WHERE video_id = ? AND status = 'ao_vivo'", (l["video_id"],))
        con.commit()


def _seguir_gemea(con, l, avisar=None):
    """O link marcado sumiu: marca para coletar o gemeo que esta no ar (sem desfazer quem o tirou da coleta)."""
    for g in gemeas.pelo_horario(con, l):
        if g["status"] != "ao_vivo" or g["coletar"] is not None:
            continue
        con.execute("UPDATE live SET coletar = 1 WHERE video_id = ? AND coletar IS NULL", (g["video_id"],))
        con.commit()
        if avisar:
            avisar(f"ATENÇÃO: o conteúdo da live marcada {l['video_id']} abriu em outro link, {g['video_id']} "
                   f"({g['titulo']}): a Lively passa a coletar esse link")


_faltas_antes: dict[str, frozenset] = {}


def _registrar_faltas(chave, pedidos, itens, avisar):
    """Avisa quando muda o conjunto de ids que o videos.list nao devolveu."""
    voltaram = {i["id"] for i in itens}
    faltas = frozenset(v for v in pedidos if v not in voltaram)
    if avisar and faltas != _faltas_antes.get(chave, frozenset()):
        avisar(f"{chave}: o YouTube devolveu {len(pedidos) - len(faltas)} de {len(pedidos)} ids"
               + (f"; faltaram {', '.join(sorted(faltas))}" if faltas else ""))
    _faltas_antes[chave] = faltas


def sincronizar_agenda(con, canal_id, paginas=4, avisar=None):
    """
    Le a aba /streams e grava cada transmissao em `live`. Tambem relê as
    lives do canal que o banco ainda acha que estao no ar ou agendadas,
    mesmo que ja tenham saido da aba: e assim que uma coleta interrompida
    descobre quando a transmissao realmente acabou.

    Devolve quantas transmissoes foram atualizadas.
    """
    return sincronizar_agendas(con, [canal_id], paginas, avisar)[canal_id]


def sincronizar_agendas(con, canais, paginas=4, avisar=None, falhou=None):
    """
    A agenda de varios canais com um videos.list so: o lote de 50 ids custa
    1 unidade, e cada canal pagava o seu a cada 5 min (22/12: ~430 un./dia a
    mais). `falhou(canal_id, erro)`, se vier, recebe o canal que deu erro e os
    outros seguem; sem ele, o erro sobe. Cota esgotada sempre sobe.

    Devolve {canal_id: transmissoes atualizadas} dos canais que deram certo.
    """
    def _cada(canais, f):
        out = {}
        for c in canais:
            try:
                out[c] = f(c)
            except yt.ErroCota:
                raise
            except Exception as e:
                if falhou is None:
                    raise
                falhou(c, e)
        return out

    pedidos = _cada(canais, lambda c: _ids_da_agenda(con, c, paginas))
    todos = list(dict.fromkeys(v for ids in pedidos.values() for v in ids))
    por_id = {i["id"]: i for i in yt.videos(con, todos)} if todos else {}
    return _cada(pedidos, lambda c: _gravar_agenda(
        con, c, pedidos[c], [por_id[v] for v in pedidos[c] if v in por_id], avisar))


def _ids_da_agenda(con, canal_id, paginas):
    """Os ids que a agenda do canal rele: os da aba /streams e os que o banco acha que nao acabaram."""
    c = con.execute("SELECT handle, foto_url FROM canal WHERE canal_id=?", (canal_id,)).fetchone()
    if c is None or not c["handle"] or not c["foto_url"]:
        completar_canal(con, canal_id)   # canais de antes da v2 nao tem @handle nem foto
    # Encerradas nao precisam ser relidas, e marcam onde a aba vira passado:
    # a leitura rola a aba ate elas. Antes eram so os 15 primeiros ids, e a
    # aba poe as agendadas mais distantes no topo: com 20+ marcadas, as de
    # hoje ficavam de fora. O lote de 50 ids custa 1 unidade do mesmo jeito.
    encerradas = {r[0] for r in con.execute(
        "SELECT video_id FROM live WHERE canal_id=? AND status='encerrada'", (canal_id,))}
    ids = [v for v in yt.ids_da_pagina(canal_id, "streams", paginas=paginas, parar_em=encerradas)
           if v not in encerradas]
    agora = datetime.now(timezone.utc)
    volta = (agora - SUMIDA_VOLTA).isoformat(timespec="seconds")
    esquecida = (agora - AGENDADA_ESQUECE).isoformat(timespec="seconds")
    pendentes = [r[0] for r in con.execute(
        f"""SELECT l.video_id FROM live l LEFT JOIN sumida s ON s.video_id = l.video_id
            WHERE l.canal_id=? AND (l.status = 'ao_vivo'
               OR (l.status = 'agendada' AND (l.agendada_para IS NULL OR l.agendada_para >= ?))
               OR (l.status = 'encerrada' AND s.voltou_em IS NULL AND s.visto_em >= ?
                   AND s.motivo IN ({",".join("?" * len(SAIU))})))""",
        (canal_id, esquecida, volta, *SAIU))]
    return list(dict.fromkeys(ids + pendentes))


def _gravar_agenda(con, canal_id, ids, itens, avisar=None):
    """Grava o que o videos.list devolveu dos ids da agenda do canal."""
    if not ids:
        _marcar_lida(con, canal_id)
        return 0

    agora = db.agora()
    n = 0
    _registrar_faltas(f"agenda {canal_id}", ids, itens, avisar)
    itens += _conferir_sumidas(con, ids, itens, avisar)
    for item in itens:
        if item.get("snippet", {}).get("channelId") == canal_id and gravar_live(con, item, agora):
            n += 1
    _marcar_lida(con, canal_id)
    return n


def gravar_live(con, item, agora=None):
    """
    Grava em `live` um item do videos.list. Devolve False (sem gravar) se
    o video nao e transmissao.
    """
    lsd = item.get("liveStreamingDetails")
    if not lsd:
        return False  # video comum, nao e transmissao
    snip = item.get("snippet", {})
    inicio, fim = lsd.get("actualStartTime"), lsd.get("actualEndTime")
    duracao = None
    if inicio and fim:
        duracao = int((yt.parse_ts(fim) - yt.parse_ts(inicio)).total_seconds())
    # O titulo de uma live coletada e o que ela tinha no ar. Canal que
    # renomeia depois ("JOGO COMPLETO: ...") nao reescreve o registro;
    # a mudanca vai para o historico do video, nao para cima do original.
    coletada = con.execute("SELECT 1 FROM live WHERE video_id=? AND coleta_inicio IS NOT NULL",
                           (item["id"],)).fetchone()
    db.upsert_live(
        con, item["id"], snip.get("channelId"),
        titulo=None if coletada else snip.get("title"),
        agendada_para=lsd.get("scheduledStartTime"),
        inicio_real=inicio, fim_real=fim, duracao_segundos=duracao,
        status=_status(lsd),
    )
    con.execute("UPDATE live SET detectada_em = COALESCE(detectada_em, ?) WHERE video_id = ?",
                (agora or db.agora(), item["id"]))
    return True


# ------------------------------------------------------- live pelo link

def id_do_link(texto):
    """
    videoId de um link de live: watch?v=, youtu.be/, /live/, /shorts/,
    /embed/ ou o id puro. None se nao achar.
    """
    t = (texto or "").strip()
    if re.fullmatch(r"[\w-]{11}", t):
        return t
    m = re.search(r"(?:[?&]v=|youtu\.be/|/live/|/shorts/|/embed/)([\w-]{11})", t)
    return m.group(1) if m else None


def coletar_avulsa(con, item):
    """
    Marca para coleta uma live colada pelo link. Canal acompanhado: so escolhe a
    live, como na agenda. Canal que nao e acompanhado: entra no banco sem
    acompanhamento (fora da lista de canais, sem slot) e a live fica avulsa:
    o servico acompanha so ela ate subir e coleta como qualquer outra.
    Devolve True se a live ficou avulsa.
    """
    canal_id = item["snippet"]["channelId"]
    c = con.execute("SELECT acompanhado, removido_em, foto_url FROM canal WHERE canal_id=?", (canal_id,)).fetchone()
    acompanhado = bool(c and c["acompanhado"] and not c["removido_em"])
    if c is None or not c["foto_url"]:
        completar_canal(con, canal_id)  # nome, foto e inscritos: 1 unidade
    gravar_live(con, item)
    con.execute("UPDATE live SET coletar = 1, parar_pedido_em = NULL, avulsa = MAX(avulsa, ?) WHERE video_id = ?",
                (0 if acompanhado else 1, item["id"]))
    con.commit()
    return not acompanhado


def acompanhar_avulsas(con, avisar=None):
    """
    Rele as lives avulsas que ainda nao acabaram (agendada ou no ar), todas
    num lote so (1 unidade). E o que a leitura da agenda faz pelas lives de
    canal acompanhado: descobrir que a live subiu, mudou de horario ou acabou.
    """
    ids = [r[0] for r in con.execute(
        "SELECT video_id FROM live WHERE avulsa = 1 AND status IN ('agendada','ao_vivo')")]
    if not ids:
        return 0
    itens = yt.videos(con, ids)
    _registrar_faltas("lives pelo link", ids, itens, avisar)
    itens += _conferir_sumidas(con, ids, itens, avisar)
    n = 0
    for item in itens:
        if gravar_live(con, item):
            n += 1
    con.commit()
    return n


def _marcar_lida(con, canal_id):
    con.execute("UPDATE canal SET agenda_lida_em=? WHERE canal_id=?", (db.agora(), canal_id))
    con.commit()
