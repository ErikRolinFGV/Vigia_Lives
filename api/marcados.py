"""
Momentos marcados pela propria conta (20/12/2026).

A pessoa marca, ao vivo ou depois, um momento que a Lively nao detecta
sozinha ("Entrada do anuncio", "Intervalo", "Entrevista do tecnico"), com
nome, descricao e, se quiser, o fim. Depois pode perguntar a Fama sobre ele.

  - O tempo e gravado em segundos desde o inicio do VIDEO, nao da parte: se
    o link for dividido de novo (api/trechos.py), o momento fica onde estava.
    Nas telas e na Fama ele chega em segundos desde o inicio da live aberta
    (a parte, num link dividido), como tudo o mais.
  - E da conta: so ela ve. O link publico nao mostra, e a Fama so le os da
    conta que pergunta.
  - Marcado ao vivo, pode ficar "aberto" (ainda acontecendo) ate a pessoa
    dizer que acabou. Se a live acabar antes, o fim e o fim da live.
"""
from datetime import datetime, timezone

from collector import yt

from . import trechos

NOME_MAX = 60
DESCRICAO_MAX = 500
POR_LIVE = 100
# tolerancia no fim da live: a ultima leitura chega um pouco depois do fim
FOLGA_S = 120


class Invalido(ValueError):
    """Pedido que nao da para gravar; a mensagem vai para a tela."""


def agora_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def janela(con, tid):
    """
    A live aberta dentro do video: (video, linha da live, onde comeca no
    video, onde acaba no video ou None). Le sempre as tabelas de verdade
    (main.*): a conexao pode estar com as visoes de um trecho.
    """
    v, n = trechos.separar(tid)
    l = con.execute("SELECT * FROM main.live WHERE video_id = ?", (v,)).fetchone()
    if not l:
        return None
    ini, fim = 0, None
    if n is not None:
        t = next((t for t in trechos.trechos(con, l) if t["n"] == n), None)
        if not t:
            return None
        ini, fim = t["ini"], t["fim"]
    return v, l, ini, fim


def no_ar(l):
    """A Lively ainda acompanha esta live (coleta aberta)."""
    return bool(l["coleta_inicio"]) and not l["coleta_fim"]


def duracao_video(l):
    """Segundos do video: a duracao gravada, ou ate agora se ainda esta no ar."""
    if l["duracao_segundos"]:
        return int(l["duracao_segundos"])
    a = yt.parse_ts(l["inicio_real"]) if l["inicio_real"] else None
    if not a:
        return None
    b = yt.parse_ts(l["fim_real"]) if l["fim_real"] else datetime.now(timezone.utc)
    return max(0, int((b - a).total_seconds()))


def agora_no_video(l):
    a = yt.parse_ts(l["inicio_real"]) if l["inicio_real"] else None
    return max(0, int((datetime.now(timezone.utc) - a).total_seconds())) if a else None


def item(r, ini_parte, tid, l):
    """Uma linha da tabela como as telas a usam: tempo contado do inicio da live aberta."""
    aberto = bool(r["aberto"]) and no_ar(l)
    fim = r["fim_s"]
    if r["aberto"] and not aberto:
        # ficou aberto e a live acabou: vai ate o fim da live (ou vira um
        # instante, se foi marcado no ultimo minuto)
        fim = duracao_video(l)
        if fim is not None and fim - r["ini_s"] < 30:
            fim = None
    return {
        "id": r["id"], "ini": r["ini_s"] - ini_parte,
        "fim": None if fim is None else fim - ini_parte,
        "aberto": aberto, "nome": r["nome"], "descricao": r["descricao"],
        "link": trechos.link_youtube(tid, r["ini_s"] - ini_parte, ini_parte),
        "criado_em": r["criado_em"],
    }


def listar(con, usuario, tid):
    """Os momentos da conta na live aberta, na ordem do tempo. None se a live nao existe."""
    j = janela(con, tid)
    if not j:
        return None
    v, l, ini, fim = j
    rows = con.execute(
        """SELECT * FROM main.momento_marcado WHERE usuario = ? AND video_id = ? AND ini_s >= ?
           AND (? IS NULL OR ini_s < ?) ORDER BY ini_s, id""",
        (usuario, v, ini, fim, fim)).fetchall()
    return [item(r, ini, tid, l) for r in rows]


def _texto(nome, descricao):
    nome = " ".join((nome or "").split())
    if not nome:
        raise Invalido("Dê um nome ao momento.")
    if len(nome) > NOME_MAX:
        raise Invalido(f"Nome com até {NOME_MAX} letras.")
    descricao = (descricao or "").strip() or None
    if descricao and len(descricao) > DESCRICAO_MAX:
        raise Invalido(f"Descrição com até {DESCRICAO_MAX} letras.")
    return nome, descricao


def _limites(l, ini_parte, fim_parte):
    """Onde um momento pode cair, em segundos do video: (de, ate)."""
    dur = duracao_video(l)
    ate = fim_parte if fim_parte is not None else dur
    return ini_parte, (None if ate is None else ate + FOLGA_S)


def _tempos(l, ini_parte, fim_parte, ini, fim):
    """ini/fim chegam contados do inicio da live aberta; saem em segundos do video."""
    de, ate = _limites(l, ini_parte, fim_parte)
    a = ini_parte + int(ini)
    b = None if fim is None else ini_parte + int(fim)
    if a < de or (ate is not None and a > ate):
        raise Invalido("O momento precisa cair dentro da live.")
    if b is not None:
        if b <= a:
            raise Invalido("O fim precisa vir depois do começo.")
        if ate is not None and b > ate:
            raise Invalido("O fim passa do fim da live.")
    return a, b


def criar(con, usuario, tid, nome, descricao=None, ini=None, fim=None, agora=False, ha=0, aberto=False):
    """
    Grava um momento. `agora` (ao vivo): comeca no instante do pedido, ou `ha`
    segundos antes; `aberto` deixa o fim para o "Acabou" da pessoa.
    """
    j = janela(con, tid)
    if not j:
        raise LookupError("transmissão não encontrada")
    v, l, ini_parte, fim_parte = j
    if not l["inicio_real"]:
        raise Invalido("Esta live ainda não começou.")
    nome, descricao = _texto(nome, descricao)
    if agora:
        if not no_ar(l):
            raise Invalido("Esta live já acabou: escolha a hora do momento.")
        ini = agora_no_video(l) - ini_parte - max(0, int(ha or 0))
        ini = max(0, ini)
    elif ini is None:
        raise Invalido("Escolha a hora do momento.")
    if aberto and not no_ar(l):
        aberto = False
    a, b = _tempos(l, ini_parte, fim_parte, ini, None if aberto else fim)
    n = con.execute("SELECT COUNT(*) FROM main.momento_marcado WHERE usuario = ? AND video_id = ?", (usuario, v)).fetchone()[0]
    if n >= POR_LIVE:
        raise Invalido(f"Cada live guarda até {POR_LIVE} momentos marcados.")
    t = agora_iso()
    cur = con.execute(
        """INSERT INTO main.momento_marcado (usuario, video_id, ini_s, fim_s, aberto, nome, descricao, criado_em, atualizado_em)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        (usuario, v, a, b, int(bool(aberto)), nome, descricao, t, t))
    con.commit()
    r = con.execute("SELECT * FROM main.momento_marcado WHERE id = ?", (cur.lastrowid,)).fetchone()
    return item(r, ini_parte, tid, l)


def _meu(con, usuario, v, mid):
    r = con.execute("SELECT * FROM main.momento_marcado WHERE id = ? AND usuario = ? AND video_id = ?", (mid, usuario, v)).fetchone()
    if not r:
        raise LookupError("momento não encontrado")
    return r


def mudar(con, usuario, tid, mid, campos):
    """
    Muda o que veio em `campos` (nome, descricao, ini, fim; fim None tira o
    fim) ou fecha o momento aberto ("acabou_agora").
    """
    j = janela(con, tid)
    if not j:
        raise LookupError("transmissão não encontrada")
    v, l, ini_parte, fim_parte = j
    r = _meu(con, usuario, v, mid)
    nome, descricao = _texto(campos.get("nome", r["nome"]), campos.get("descricao", r["descricao"]))
    ini = campos.get("ini", r["ini_s"] - ini_parte)
    aberto = bool(r["aberto"])
    if campos.get("acabou_agora"):
        fim = agora_no_video(l) - ini_parte if no_ar(l) else duracao_video(l) - ini_parte
        # marcado e fechado no mesmo minuto: vira um instante
        fim = fim if fim - ini >= 30 else None
        aberto = False
    elif "fim" in campos:
        fim = campos["fim"]
        aberto = False
    else:
        fim = None if r["fim_s"] is None else r["fim_s"] - ini_parte
    a, b = _tempos(l, ini_parte, fim_parte, ini, None if aberto else fim)
    con.execute(
        """UPDATE main.momento_marcado SET ini_s = ?, fim_s = ?, aberto = ?, nome = ?, descricao = ?, atualizado_em = ?
           WHERE id = ?""", (a, b, int(aberto), nome, descricao, agora_iso(), mid))
    con.commit()
    return item(_meu(con, usuario, v, mid), ini_parte, tid, l)


def apagar(con, usuario, tid, mid):
    j = janela(con, tid)
    if not j:
        raise LookupError("transmissão não encontrada")
    _meu(con, usuario, j[0], mid)
    con.execute("DELETE FROM main.momento_marcado WHERE id = ?", (mid,))
    con.commit()


# ---------------------------------------------------------------- numeros para a Fama

def _media(vs):
    vs = [v for v in vs if v is not None]
    return round(sum(vs) / len(vs), 1) if vs else None


def numeros(serie, ini, fim, ao_redor=600):
    """
    Os numeros da janela de um momento e dos 10 minutos antes e depois, da
    serie minuto a minuto: so agregados, nada de interpretacao (a Fama le).
    """
    if not serie or not serie["t"]:
        return None
    t, esp, mpm = serie["t"], serie["esp"], serie["mpm"]
    b = fim if fim is not None else ini + 60
    dentro = [i for i, x in enumerate(t) if ini - 59 <= x < b]
    antes = [i for i, x in enumerate(t) if ini - ao_redor <= x < ini - 59]
    depois = [i for i, x in enumerate(t) if b <= x < b + ao_redor]
    if not dentro:
        return {"sem_leitura": True}
    e_dentro = [esp[i] for i in dentro if esp[i] is not None]
    todas = sorted(mpm)
    mediana = todas[len(todas) // 2] if todas else None
    m_dentro = _media([mpm[i] for i in dentro])
    return {
        "espectadores_no_comeco": next((esp[i] for i in dentro if esp[i] is not None), None),
        "espectadores_no_fim": next((esp[i] for i in reversed(dentro) if esp[i] is not None), None),
        "espectadores_min": min(e_dentro) if e_dentro else None,
        "espectadores_max": max(e_dentro) if e_dentro else None,
        "espectadores_media_10_min_antes": _media([esp[i] for i in antes]),
        "espectadores_media_10_min_depois": _media([esp[i] for i in depois]) if depois else None,
        "msgs_por_min_no_momento": m_dentro,
        "msgs_por_min_10_min_antes": _media([mpm[i] for i in antes]),
        "msgs_por_min_10_min_depois": _media([mpm[i] for i in depois]) if depois else None,
        "mediana_msgs_por_min_da_live": mediana,
    }
