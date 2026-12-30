"""Conectar e desconectar o canal (api/conexao.py). A volta do Google fica em /api/auth: chega sem passar pela trava."""
import hmac
import sqlite3
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from collector import registro

from .. import acessos, conexao as cx
from ..deps import conexao, escopo
from ..escopo import Escopo
from .acesso import _base, _https

router = APIRouter(tags=["conexao"])
log = registro.Registro("api")


def _canal(con, canal_id):
    return con.execute("SELECT * FROM canal WHERE canal_id = ?", (canal_id,)).fetchone()


@router.post("/canais/{canal_id}/conexao")
def ir(canal_id: str, req: Request, resp: Response,
       con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O endereco do Google para onde a tela leva a pessoa."""
    c = _canal(con, canal_id)
    if not c:
        raise HTTPException(404, "canal não encontrado")
    if not cx.pode(e):
        raise HTTPException(403, "Conectar o canal faz parte do plano Empresarial.")
    if not cx.pode_no_canal(e, c):
        raise HTTPException(409, "Este canal não pode ser conectado agora.")
    url, cookie = cx.iniciar(e.usuario, canal_id, cx.retorno(_base(req)), acessos._segredo())
    resp.set_cookie(cx.COOKIE, cookie, max_age=cx.google.VALIDADE, httponly=True, samesite="lax",
                    secure=_https(req), path=cx.CAMINHO_COOKIE)
    return {"url": url}


@router.delete("/canais/{canal_id}/conexao", status_code=204)
def desfazer(canal_id: str, con: sqlite3.Connection = Depends(conexao)):
    cx.desconectar(con, canal_id)


@router.get("/auth/youtube/retorno")
def volta(req: Request, code: str | None = None, state: str | None = None, error: str | None = None,
          con: sqlite3.Connection = Depends(conexao)):
    def voltar(destino):
        r = RedirectResponse(destino, status_code=303)
        r.delete_cookie(cx.COOKIE, path=cx.CAMINHO_COOKIE)
        return r

    conta = acessos.valida(con, req.cookies.get(acessos.COOKIE))
    if not conta:
        return voltar("/login")
    p = cx.ler_cookie(req.cookies.get(cx.COOKIE), acessos._segredo())
    # a volta tem de ser deste pedido e da mesma conta da Lively que pediu
    if not p or not state or not hmac.compare_digest(state.encode(), p["s"].encode()) or p["u"] != conta["usuario"]:
        return voltar("/yt/canais?conexao=falhou")
    pagina = "/yt/canais/" + quote(p["c"], safe="")
    if error == "access_denied":  # fechou ou negou a tela do Google
        return voltar(pagina)
    c = _canal(con, p["c"])
    if error or not code or not c or not cx.pode_no_canal(Escopo(con, conta), c):
        return voltar(pagina + "?conexao=falhou")
    try:
        cx.concluir(con, conta["usuario"], p["c"], code, p["v"], cx.retorno(_base(req)))
    except cx.Recusada as e:
        return voltar(f"{pagina}?conexao={e.codigo}")
    except cx.ErroGoogle as e:
        log.aviso(f"a conexão do canal {p['c']} falhou: {e}")
        return voltar(pagina + "?conexao=falhou")
    return voltar(pagina + "?conexao=ok")
