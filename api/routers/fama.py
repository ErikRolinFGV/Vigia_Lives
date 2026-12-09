"""Fama, a assistente de IA da Lively: estado, pergunta e conversa (api/fama.py)."""
import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import fama
from ..deps import conexao, escopo
from ..escopo import Escopo

router = APIRouter(tags=["fama"])


class Pergunta(BaseModel):
    pergunta: str = Field(min_length=1, max_length=2000)
    lives: list[str] = Field(default_factory=list, max_length=fama.MAX_LIVES)
    conversa: int | None = None


@router.get("/fama/estado")
def estado(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O que o botão da Fama mostra: o painel, o aviso de plano ou que ela está desligada."""
    if not fama.pode(e):
        return {"liberada": False, "motivo": "plano", "texto": "A Fama faz parte do plano Empresarial."}
    if fama.desligada():
        return {"liberada": False, "motivo": "desligada", "texto": fama.desligada()}
    return {"liberada": True, "motivo": None, "texto": None, "max_lives": fama.MAX_LIVES,
            "limite_mes": None if e.admin else fama.LIMITE_MES, "usadas_mes": fama.usadas_no_mes(con, e.usuario)}


@router.get("/fama/creditos")
def creditos(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    """O saldo do mes, quanto custa cada coisa e no que foi gasto."""
    if not fama.pode(e):
        raise HTTPException(403, "A Fama faz parte do plano Empresarial.")
    return fama.uso(con, e) | {"extrato": fama.extrato(con, e.usuario)}


@router.post("/fama/perguntar")
def perguntar(corpo: Pergunta, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    try:
        return fama.perguntar(con, e, corpo.pergunta.strip(), corpo.lives, corpo.conversa)
    except fama.FamaErro as x:
        raise HTTPException(x.status, x.msg)


@router.get("/fama/conversas")
def listar(con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    fama.limpar(con)
    return {"conversas": fama.conversas(con, e.usuario), "guarda_dias": fama.GUARDA_DIAS}


@router.delete("/fama/conversas/{conversa_id}", status_code=204)
def apagar(conversa_id: int, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    if not fama.apagar(con, e.usuario, conversa_id):
        raise HTTPException(404, "Conversa não encontrada.")


@router.get("/fama/conversas/{conversa_id}")
def conversa(conversa_id: int, con: sqlite3.Connection = Depends(conexao), e: Escopo = Depends(escopo)):
    c = con.execute("SELECT * FROM fama_conversa WHERE id = ? AND usuario = ?", (conversa_id, e.usuario)).fetchone()
    if not c:
        raise HTTPException(404, "Conversa não encontrada.")
    rows = con.execute("SELECT papel, texto, lives, fontes, em FROM fama_mensagem WHERE conversa_id = ? ORDER BY id",
                       (conversa_id,)).fetchall()
    return {"id": c["id"], "mensagens": [{
        "papel": r["papel"], "texto": r["texto"], "em": r["em"],
        "lives": json.loads(r["lives"]) if r["lives"] else None,
        "fontes": json.loads(r["fontes"]) if r["fontes"] else None,
    } for r in rows]}
