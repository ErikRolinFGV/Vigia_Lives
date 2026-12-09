"""
Relatorios da Fama: os de uma live (gerar, listar, ler, comparar e publicar;
api/relatorios.py) e os do mes, que chegam sozinhos (api/relatorio_mes.py).
"""
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, Field

from .. import fama
from .. import relatorio_mes as RM
from .. import relatorios as R
from ..deps import conexao, escopo
from ..escopo import Escopo
from ..fama import FamaErro
from .relatorio import _pub_dict, _publicacao, publicar as publicar_live

router = APIRouter(tags=["relatorios"])


def _ou_http(f, *a):
    try:
        return f(*a)
    except FamaErro as x:
        raise HTTPException(x.status, x.msg)


class Comparar(BaseModel):
    modo: str = Field(pattern="^(parecidas|canal|escolhidas)$")
    ids: list[str] = Field(default_factory=list, max_length=R.MAX_ESCOLHIDAS)


@router.get("/relatorios")
def listar(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return {"relatorios": R.listar(con, e.usuario)}


def _so_empresarial(e: Escopo):
    if not fama.pode(e):
        raise HTTPException(403, "O relatório do mês faz parte do plano Empresarial.")


@router.get("/relatorios-mes")
def listar_mes(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """Os relatorios do mes da conta, do mais recente; "visto" falso vira o aviso do Inicio."""
    _so_empresarial(e)
    return {"relatorios": RM.listar(con, e.usuario)}


@router.get("/relatorios-mes/{mes}")
def ler_mes(mes: str = Path(pattern=r"^\d{4}-\d{2}$"), con: sqlite3.Connection = Depends(conexao),
            e: Escopo = Depends(escopo)):
    _so_empresarial(e)
    r = RM.ler(con, e.usuario, mes)
    if not r:
        raise HTTPException(404, "Relatório não encontrado.")
    RM.marcar_visto(con, e.usuario, mes)
    return r


@router.get("/relatorios/{rid}")
def ler(rid: int, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return _ou_http(R.ler, con, e.usuario, rid)


@router.get("/lives/{video_id}/relatorios")
def da_live(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """As versoes do relatorio desta live (para o botao da pagina da live)."""
    return {"versoes": R.versoes(con, e.usuario, video_id)}


@router.post("/lives/{video_id}/relatorios", status_code=201)
def gerar(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return _ou_http(R.gerar, con, e, video_id)


@router.post("/relatorios/{rid}/comparacao")
def comparar(rid: int, corpo: Comparar, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    return _ou_http(R.comparar, con, e, rid, corpo.modo, corpo.ids)


@router.post("/relatorios/{rid}/publicar")
def publicar(rid: int, req: Request, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O link publico da live passa a mostrar este relatorio (cria o link se ainda nao existe)."""
    rel = _ou_http(R.ler, con, e.usuario, rid)
    publicar_live(con, rel["video_id"], req.state.conta)
    con.execute("UPDATE publicacao SET relatorio_id = ? WHERE video_id = ? AND revogado_em IS NULL", (rid, rel["video_id"]))
    con.commit()
    return _pub_dict(_publicacao(con, rel["video_id"]))
