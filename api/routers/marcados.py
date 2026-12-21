"""Momentos que a propria conta marca numa live (api/marcados.py)."""
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from .. import marcados
from ..deps import conexao, escopo
from ..escopo import Escopo

router = APIRouter(tags=["marcados"])


class Novo(BaseModel):
    nome: str
    descricao: str | None = None
    # segundos desde o inicio da live aberta (da parte, num link dividido)
    ini: int | None = None
    fim: int | None = None
    # ao vivo: comeca agora (relogio do servidor), ou `ha` segundos antes
    agora: bool = False
    ha: int = 0
    # ao vivo: ainda esta acontecendo; o fim vem do "Acabou"
    aberto: bool = False


class Mudanca(BaseModel):
    nome: str | None = None
    descricao: str | None = None
    ini: int | None = None
    fim: int | None = None          # null tira o fim (vira um instante)
    acabou_agora: bool = False


def _erro(e):
    if isinstance(e, marcados.Invalido):
        raise HTTPException(422, str(e))
    raise HTTPException(404, str(e))


@router.get("/lives/{video_id}/marcados")
def listar(video_id: str, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    lista = marcados.listar(con, e.usuario, video_id)
    if lista is None:
        raise HTTPException(404, "transmissão não encontrada")
    return {"marcados": lista}


@router.post("/lives/{video_id}/marcados", status_code=201)
def criar(video_id: str, corpo: Novo, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    try:
        return marcados.criar(con, e.usuario, video_id, corpo.nome, corpo.descricao, corpo.ini, corpo.fim,
                              agora=corpo.agora, ha=corpo.ha, aberto=corpo.aberto)
    except (marcados.Invalido, LookupError) as x:
        _erro(x)


@router.patch("/lives/{video_id}/marcados/{mid}")
def mudar(video_id: str, mid: int, corpo: Mudanca, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    # so o que veio no pedido muda: "fim": null tira o fim, sem "fim" fica como esta
    campos = {k: getattr(corpo, k) for k in corpo.model_fields_set}
    try:
        return marcados.mudar(con, e.usuario, video_id, mid, campos)
    except (marcados.Invalido, LookupError) as x:
        _erro(x)


@router.delete("/lives/{video_id}/marcados/{mid}", status_code=204)
def apagar(video_id: str, mid: int, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    try:
        marcados.apagar(con, e.usuario, video_id, mid)
    except LookupError as x:
        _erro(x)
    return Response(status_code=204)
