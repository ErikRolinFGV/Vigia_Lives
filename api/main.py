"""
API da Lively.

    lives-api                 # http://127.0.0.1:8000, docs em /api/docs
    lives-api --porta 8080
    lives-api --host 0.0.0.0  # aceita conexao de outras maquinas

No servidor, a API fica em 127.0.0.1 atras do nginx (deploy/README.md);
LIVELY_HOST e LIVELY_PORTA no .env valem como padrao.

Toda rota /api pede login (api/acessos.py), menos o proprio login e o link
publico de relatorio (/api/r/...). O que cada conta ve e muda esta em
api/escopo.py: o visitante tem um espaco proprio e o que o admin compartilhar.

Em desenvolvimento o front roda no Vite (web/, porta 5173) com proxy para
/api. Se web/dist existir, esta API tambem serve o front construido.
"""
import argparse
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from collector import config, db, processo, registro

from . import acessos, escopo
from .routers import acesso, canais, comparar, conexao, fama, lives, marcados, operacao, relatorio, relatorios

app = FastAPI(title="Lively", docs_url="/api/docs", openapi_url="/api/openapi.json")
log = registro.Registro("api")
# respostas grandes (a agenda, a lista de lives do canal) vao comprimidas: na
# VM, pela internet, sao 10 vezes menos bytes
app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=6)


@app.exception_handler(Exception)
async def erro_inesperado(req: Request, exc: Exception):
    # so o que nao foi previsto (HTTPException segue o caminho normal):
    # vai para a pagina Registro com o traceback
    log.erro(f"{req.method} {req.url.path} falhou", exc)
    return JSONResponse({"detail": "Erro inesperado no servidor. Ficou registrado para o administrador."}, status_code=500)

# sem login: entrar/sair e o link publico de relatorio (so agregados)
ABERTAS = ("/api/auth/", "/api/r/")


def _autenticar(token, metodo, caminho, query):
    """(conta, escopo, negado). Roda numa thread: o SQLite bloqueia, e no laço do servidor seguraria todas as requisicoes."""
    con = db.conectar(multithread=True)
    try:
        c = acessos.valida(con, token)
        if not c:
            return None, None, None
        e = escopo.Escopo(con, c)
        return c, e, escopo.autorizar(con, c, metodo, caminho, query, e)
    finally:
        con.close()


@app.middleware("http")
async def exige_login(req: Request, seguir):
    p = req.url.path
    if not p.startswith("/api/") or p.startswith(ABERTAS):
        return await seguir(req)
    c, e, negado = await run_in_threadpool(_autenticar, req.cookies.get(acessos.COOKIE), req.method, p, req.query_params)
    if not c:
        return JSONResponse({"detail": "Entre com sua conta."}, status_code=401)
    if negado:
        return JSONResponse({"detail": negado[1]}, status_code=negado[0])
    req.state.conta = c
    # o que a conta ve, ja montado: as rotas usam o mesmo (api/deps.py)
    req.state.escopo = e
    return await seguir(req)


app.include_router(acesso.router, prefix="/api")
app.include_router(operacao.router, prefix="/api")
app.include_router(canais.router, prefix="/api")
app.include_router(conexao.router, prefix="/api")
app.include_router(lives.router, prefix="/api")
app.include_router(relatorio.router, prefix="/api")
app.include_router(comparar.router, prefix="/api")
app.include_router(marcados.router, prefix="/api")
app.include_router(fama.router, prefix="/api")
app.include_router(relatorios.router, prefix="/api")

DIST = Path(config.RAIZ) / "web" / "dist"


class _Assets(StaticFiles):
    """Os arquivos do build tem o hash no nome: o navegador guarda e nao pergunta de novo."""

    async def get_response(self, path, scope):
        r = await super().get_response(path, scope)
        if r.status_code == 200:
            r.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return r


if DIST.exists():
    app.mount("/assets", _Assets(directory=DIST / "assets"), name="assets")

    @app.get("/{caminho:path}", include_in_schema=False)
    def spa(caminho: str):
        # rotas do front (/yt/canais/...) caem no index.html; o router do
        # React resolve o resto
        alvo = (DIST / caminho).resolve()
        # so arquivos de dentro do web/dist: "/../../.env" nao sai da pasta
        if caminho and alvo.is_file() and alvo.is_relative_to(DIST.resolve()):
            return FileResponse(alvo)
        # o index.html aponta para os arquivos do build da vez: sempre o atual
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})


def _aquecer():
    """
    Calcula as fichas de todas as lives assim que a API sobe, em segundo
    plano. Sem isso, a primeira abertura do Acervo (ou do Comparar) depois
    de reiniciar esperava o calculo inteiro: 4,6 s com 42 lives em 01/12.
    Depois, as paginas das 20 lives mais recentes (api/pilares.py): o tom e
    as palavras percorrem o chat inteiro, ate 5 s numa live grande. E as
    secoes guardadas delas (api/secoes.py, GUARDAR), ate 1,3 s cada. Por
    fim, a pagina de cada live encerrada que ainda nao esta no banco
    (pilares.guardar_todas): na primeira vez, e depois de editar o codigo
    da pagina, leva alguns minutos, devagar, para nao atrapalhar as telas.
    """
    from . import ficha, pilares, secoes, trechos
    try:
        con = db.conectar(multithread=True)
        try:
            fs = ficha.todas(con)
            recentes = [f["id"] for f in sorted(fs, key=lambda x: x["inicio"] or "", reverse=True)[:20]]
            for v in recentes:
                pilares.calcular(con, v)
            for v in recentes:
                trechos.preparar(con, v)
                for nome in secoes.GUARDAR:
                    secoes.ler(con, v, nome, "interna")
            n = pilares.guardar_todas(con)
            if n:
                log(f"{n} páginas de live guardadas no banco")
        finally:
            con.close()
    except Exception:  # noqa: BLE001 - aquecer e so otimizacao: a rota calcula se faltar
        log.erro("nao consegui aquecer as fichas ao subir")


def _relatorios_do_mes():
    """
    O relatorio do mes chega sozinho (api/relatorio_mes.py): de hora em hora,
    gera o do mes que fechou para as contas Empresarial que ainda nao tem. Se
    a API estava parada no dia 1o, sai quando ela volta.
    """
    import time
    from . import relatorio_mes
    while True:
        try:
            relatorio_mes.pendentes()
        except Exception:  # noqa: BLE001 - tenta de novo na proxima hora; o erro fica no Registro
            log.erro("o relatorio do mes falhou, tento de novo na proxima hora")
        time.sleep(3600)


def _conexoes():
    """De hora em hora, confere os canais conectados que passaram um dia sem conferencia (api/conexao.py)."""
    import time
    from . import conexao as cx
    while True:
        try:
            con = db.conectar(multithread=True)
            try:
                cx.conferir_todas(con)
            finally:
                con.close()
        except Exception as e:  # noqa: BLE001 - tenta de novo na proxima hora
            log.erro("a conferencia dos canais conectados falhou, tento de novo na proxima hora", e)
        time.sleep(3600)


def main():
    import threading
    import uvicorn
    p = argparse.ArgumentParser(description="API da Lively")
    p.add_argument("--host", default=os.environ.get("LIVELY_HOST", "127.0.0.1"))
    p.add_argument("--porta", type=int, default=int(os.environ.get("LIVELY_PORTA", "8000")))
    p.add_argument("--reload", action="store_true", help="recarrega ao editar o codigo")
    a = p.parse_args()
    processo.sem_economia()  # ligada pela tarefa do Windows, rodava 5x mais devagar
    threading.Thread(target=_aquecer, name="aquecer-fichas", daemon=True).start()
    threading.Thread(target=_relatorios_do_mes, name="relatorio-do-mes", daemon=True).start()
    threading.Thread(target=_conexoes, name="canais-conectados", daemon=True).start()
    uvicorn.run("api.main:app", host=a.host, port=a.porta, reload=a.reload)


if __name__ == "__main__":
    main()
