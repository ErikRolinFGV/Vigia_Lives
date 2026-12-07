"""
O Guia da Lively em texto corrido, para a Fama.

O texto mora num arquivo so, web/src/lib/guia.json, que a pagina Guia do app
tambem le (07/12/2026): assim a Fama e a tela nunca explicam a mesma coisa de
dois jeitos. Mude o texto la, nao aqui.

O Guia de cada conta mostra so o que vale para o plano dela ("planos" e "se" no
arquivo). A Fama so existe no plano Empresarial, entao le o Guia desse plano.
"""
import json
import os
import re
from functools import lru_cache

from api.escopo import CANAIS_POR_PLANO
from collector import config

ARQUIVO = config.RAIZ / "web" / "src" / "lib" / "guia.json"

# os selos das situacoes, como aparecem nas telas
SELO = {
    "marcada": "MARCADA", "nao_marcada": "NÃO MARCADA", "ouvindo": "ACOMPANHANDO", "no_ar_sem_ouvir": "NO AR, SEM ACOMPANHAR",
    "ouvida": "ACOMPANHADA", "parcial": "ACOMPANHADA EM PARTE", "perdida": "PERDIDA", "privada": "PRIVADA",
    "fora_do_link": "FORA DO LINK", "descartada": "DESCARTADA",
}


PLANO = "empresarial"
# o mesmo limite de api/fama.py (LIMITE_MES), lido do mesmo lugar
VALORES = {"plano": "Empresarial", "canais": f"{CANAIS_POR_PLANO[PLANO]} canais",
           "creditos": os.environ.get("FAMA_LIMITE_MES", "300"), "expira": ""}


def _vale(x):
    return PLANO in x.get("planos", [PLANO])


def _preencher(t):
    return re.sub(r"\{(\w+)\}", lambda m: VALORES.get(m.group(1), m.group(0)), t)


@lru_cache(maxsize=1)
def secoes():
    """As secoes do Guia do plano Empresarial, com os valores dele."""
    saida = []
    for s in json.loads(ARQUIVO.read_text(encoding="utf-8"))["secoes"]:
        if not _vale(s):
            continue
        blocos = []
        for b in filter(_vale, s["blocos"]):
            if b["tipo"] == "texto":
                blocos.append({**b, "texto": _preencher(b["texto"])})
            else:
                blocos.append({**b, "itens": [{**i, "texto": _preencher(i["texto"])} for i in b["itens"] if _vale(i)]})
        saida.append({**s, "blocos": blocos})
    return saida


def texto():
    """O Guia inteiro em texto, seção por seção, como a pessoa lê na página Guia."""
    partes = []
    for s in secoes():
        linhas = [s["titulo"]]
        for b in s["blocos"]:
            if b["tipo"] == "texto":
                linhas.append(b["texto"])
            elif b["tipo"] == "passos":
                linhas.append(" → ".join(f'{i["titulo"]} ({i["texto"].rstrip(".")})' for i in b["itens"]))
            elif b["tipo"] == "numeros":
                linhas += [f'- {i["valor"]} {i["texto"]}' for i in b["itens"]]
            elif b["tipo"] == "cartoes":
                linhas += [f'- {i["titulo"]}: {i["texto"]}' for i in b["itens"]]
            elif b["tipo"] == "termos":
                linhas += [f'- {i["termo"]}' + (f' (selo {SELO[i["selo"]]})' if i.get("selo") else "") + f': {i["texto"]}'
                           for i in b["itens"]]
        partes.append("\n".join(linhas))
    return "\n\n".join(partes)
