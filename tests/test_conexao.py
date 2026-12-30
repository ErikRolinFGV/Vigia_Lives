"""
Conectar o canal, com um Google simulado e um banco temporario: nada sai da
maquina nem toca no .env e no banco de verdade.

    python -m unittest tests.test_conexao
"""
import os
import shutil
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import patch

CASA = Path(tempfile.mkdtemp(prefix="lively-teste-"))
# antes de importar o app: config le o ambiente ao ser importado, e o que ja
# esta nele vale mais que o .env
os.environ.update(DB_PATH=str(CASA / "lives.db"), PID_SALT="teste", SESSAO_SEGREDO="teste",
                  GOOGLE_CLIENT_ID="cliente", GOOGLE_CLIENT_SECRET="segredo", YT_API_KEY="", URL_PUBLICA="http://testserver")

from collector import config, db  # noqa: E402

# a chave das conexoes e gerada no .env: aqui, num .env de mentira
config.CAMINHO_ENV = CASA / ".env"
os.environ.pop("CONEXAO_CHAVE", None)

from fastapi.testclient import TestClient  # noqa: E402

from api import acessos, conexao as cx  # noqa: E402
from api.main import app  # noqa: E402

assert config.CAMINHO_DB.parent == CASA

MEU, OUTRO, DA_CASA = "UCmeu", "UCoutro", "UCcasa"
VELHO = "2020-01-01T00:00:00+00:00"


class Google:
    """Responde no lugar do Google. Cada teste muda o que precisa."""
    def __init__(self):
        self.canais, self.escopos, self.renova = [MEU], " ".join(cx.ESCOPOS), (200, {"access_token": "a2"})
        self.relatorios, self.pedidos, self.fora = (200, {}), [], False

    def __call__(self, url, form=None, token=None):
        self.pedidos.append((url.split("?")[0], form))
        if self.fora:
            raise cx.ErroGoogle("sem resposta")
        if url == cx.REVOGAR:
            return 200, {}
        if url.startswith(cx.CANAIS):
            return 200, {"items": [{"id": c} for c in self.canais]}
        if url.startswith(cx.RELATORIOS):
            return self.relatorios
        if form["grant_type"] == "refresh_token":
            return self.renova
        return 200, {"access_token": "a1", "refresh_token": "renova-secreto", "scope": self.escopos}

    def revogou(self):
        return any(u == cx.REVOGAR for u, _ in self.pedidos)


class Conexao(unittest.TestCase):
    def setUp(self):
        self.g = Google()
        self._http, cx._http = cx._http, self.g
        self.con = db.conectar()
        self.addCleanup(self.con.close)
        for t in ("conexao_canal", "canal_compartilhado", "canal", "acesso", "evento", "coleta_log"):
            self.con.execute(f"DELETE FROM {t}")
        for u, papel, plano in (("ana", "usuario", "empresarial"), ("bia", "usuario", "pesquisador"), ("chefe", "admin", None)):
            acessos.criar(self.con, u, papel, "senha-de-teste", plano=plano)
        for c, dono in ((MEU, "ana"), (OUTRO, "ana"), ("UCbia", "bia"), (DA_CASA, None)):
            db.upsert_canal(self.con, c, c)
            self.con.execute("UPDATE canal SET acompanhado = 1, acompanhado_desde = ?, agenda_lida_em = ?, dono = ? WHERE canal_id = ?",
                             (db.agora(), db.agora(), dono, c))
        acessos.compartilhar(self.con, "ana", DA_CASA)
        self.con.commit()

    def tearDown(self):
        cx._http = self._http

    def entrar(self, usuario="ana"):
        t = TestClient(app, follow_redirects=False)
        t.cookies.set(acessos.COOKIE, acessos.emitir(acessos.conta(self.con, usuario))[0])
        return t

    def ir(self, t, canal=MEU):
        r = t.post(f"/api/canais/{canal}/conexao")
        self.assertEqual(r.status_code, 200, r.text)
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(r.json()["url"]).query))

    def conectar(self, t, canal=MEU):
        q = self.ir(t, canal)
        return t.get("/api/auth/youtube/retorno", params={"code": "c", "state": q["state"]}).headers["location"]

    def linha(self, canal=MEU):
        return self.con.execute("SELECT * FROM conexao_canal WHERE canal_id = ?", (canal,)).fetchone()

    def visao(self, t, canal=MEU):
        return t.get(f"/api/canais/{canal}").json()["conexao"]

    # ---- o caminho certo
    def test_conecta_e_guarda_cifrado(self):
        t = self.entrar()
        self.assertEqual(self.visao(t)["estado"], "nenhuma")
        q = self.ir(t)
        self.assertEqual(q["redirect_uri"], "http://testserver/api/auth/youtube/retorno")
        self.assertEqual((q["access_type"], q["scope"]), ("offline", " ".join(cx.ESCOPOS)))
        self.assertEqual(self.conectar(t), f"/yt/canais/{MEU}?conexao=ok")
        self.assertEqual(self.visao(t)["estado"], "ativa")
        self.assertNotIn("renova-secreto", self.linha()["acesso"])
        self.assertIn("CONEXAO_CHAVE=", (CASA / ".env").read_text())
        self.assertEqual(cx.token(self.con, MEU), "a2")
        self.assertEqual(self.g.pedidos[-1][1]["refresh_token"], "renova-secreto")
        self.assertEqual(self.con.execute("SELECT SUM(custo_unidades) FROM coleta_log").fetchone()[0], 1)

    def test_a_lista_de_canais_traz_a_conexao(self):
        t = self.entrar()
        self.conectar(t)
        v = {c["id"]: c["conexao"] for c in t.get("/api/canais").json()["canais"]}
        self.assertEqual((v[MEU]["estado"], v[OUTRO]["estado"], v[DA_CASA]), ("ativa", "nenhuma", None))

    # ---- o que a tela do Google pode trazer de errado
    def test_conta_de_outro_canal(self):
        self.g.canais = [OUTRO]
        self.assertTrue(self.conectar(self.entrar()).endswith("?conexao=outro_canal"))
        self.assertIsNone(self.linha())
        self.assertFalse(self.g.revogou())

    def test_conta_sem_canal(self):
        self.g.canais = []
        self.assertTrue(self.conectar(self.entrar()).endswith("?conexao=sem_canal"))

    def test_permissao_desmarcada(self):
        self.g.escopos = cx.ESCOPOS[0]
        self.assertTrue(self.conectar(self.entrar()).endswith("?conexao=sem_permissao"))
        self.assertIsNone(self.linha())

    def test_pessoa_cancela(self):
        t = self.entrar()
        q = self.ir(t)
        r = t.get("/api/auth/youtube/retorno", params={"error": "access_denied", "state": q["state"]})
        self.assertEqual(r.headers["location"], f"/yt/canais/{MEU}")

    def test_google_fora_do_ar(self):
        t = self.entrar()
        q = self.ir(t)
        self.g.fora = True
        r = t.get("/api/auth/youtube/retorno", params={"code": "c", "state": q["state"]})
        self.assertTrue(r.headers["location"].endswith("?conexao=falhou"))

    def test_analytics_desligado_conecta_e_avisa_o_admin(self):
        self.g.relatorios = (403, {"error": {"errors": [{"reason": "accessNotConfigured"}]}})
        self.assertTrue(self.conectar(self.entrar()).endswith("?conexao=ok"))
        self.assertIn("accessNotConfigured", self.con.execute("SELECT mensagem FROM evento").fetchone()[0])

    # ---- quem pode
    def test_quem_nao_pode(self):
        self.assertEqual(self.entrar("bia").post("/api/canais/UCbia/conexao").status_code, 403)
        self.assertIsNone(self.visao(self.entrar("bia"), "UCbia"))
        self.assertEqual(self.entrar("bia").post(f"/api/canais/{MEU}/conexao").status_code, 404)
        ana = self.entrar()
        self.assertEqual(ana.post(f"/api/canais/{DA_CASA}/conexao").status_code, 403)
        self.assertEqual(ana.delete(f"/api/canais/{DA_CASA}/conexao").status_code, 403)
        self.assertEqual(TestClient(app).post(f"/api/canais/{MEU}/conexao").status_code, 401)

    def test_conta_comum_busca_canal_para_adicionar(self):
        achado = {"canal_id": "UCnovo", "nome": "Novo", "handle": "@novo", "foto": None}
        with patch("collector.yt.canal_publico", return_value=achado), patch("collector.yt.buscar_canais", return_value=[]):
            t = self.entrar()
            self.assertEqual(t.get("/api/canais/previa?entrada=@novo").json()["id"], "UCnovo")
            self.assertEqual(t.get("/api/canais/sugestoes?q=novo").json(), {"itens": []})

    def test_volta_forjada_ou_de_outra_conta(self):
        t = self.entrar()
        q = self.ir(t)
        ruim = "/yt/canais?conexao=falhou"
        volta = "/api/auth/youtube/retorno"
        self.assertEqual(t.get(volta, params={"code": "c", "state": "x"}).headers["location"], ruim)
        t = self.entrar()
        q = self.ir(t)
        t.cookies.set(acessos.COOKIE, acessos.emitir(acessos.conta(self.con, "chefe"))[0])
        self.assertEqual(t.get(volta, params={"code": "c", "state": q["state"]}).headers["location"], ruim)
        self.assertEqual(TestClient(app, follow_redirects=False).get(volta).headers["location"], "/login")
        self.assertIsNone(self.linha())

    def test_cookie_alterado_ou_velho(self):
        _, c = cx.iniciar("ana", MEU, "http://x", "k")
        self.assertEqual(cx.ler_cookie(c, "k")["c"], MEU)
        for ruim in (c[:-1] + ("0" if c[-1] != "0" else "1"), "a" + c, "", None, "x.é", "x"):
            self.assertIsNone(cx.ler_cookie(ruim, "k"))
        agora, time.time = time.time, lambda: agora() + cx.google.VALIDADE + 5
        try:
            self.assertIsNone(cx.ler_cookie(c, "k"))
        finally:
            time.time = agora

    # ---- a vida da conexao
    def test_vence_e_reconecta(self):
        t = self.entrar()
        self.conectar(t)
        self.con.execute("UPDATE conexao_canal SET conferido_em = ?", (VELHO,))
        self.con.commit()
        self.g.renova = (400, {"error": "invalid_grant"})
        cx.conferir_todas(self.con)
        self.assertEqual(self.visao(t)["estado"], "vencida")
        with self.assertRaises(cx.Vencida):
            cx.token(self.con, MEU)
        self.conectar(t)
        self.assertEqual(self.visao(t)["estado"], "ativa")

    def test_falha_passageira_nao_vence(self):
        self.conectar(self.entrar())
        self.con.execute("UPDATE conexao_canal SET conferido_em = ?", (VELHO,))
        self.con.commit()
        self.g.fora = True
        cx.conferir_todas(self.con)
        self.g.fora, self.g.renova = False, (503, {})
        cx.conferir_todas(self.con)
        self.assertEqual((self.linha()["estado"], self.linha()["conferido_em"]), ("ativa", VELHO))

    def test_chave_trocada_pede_de_novo(self):
        self.conectar(self.entrar())
        antes = os.environ["CONEXAO_CHAVE"]
        os.environ["CONEXAO_CHAVE"] = cx.Fernet.generate_key().decode()
        self.addCleanup(os.environ.__setitem__, "CONEXAO_CHAVE", antes)
        with self.assertRaises(cx.Vencida):
            cx.token(self.con, MEU)
        self.assertEqual(self.linha()["estado"], "vencida")

    def test_desconectar(self):
        t = self.entrar()
        self.conectar(t)
        self.g.fora = True  # mesmo sem o Google, o acesso sai daqui
        self.assertEqual(t.delete(f"/api/canais/{MEU}/conexao").status_code, 204)
        self.assertIsNone(self.linha())
        self.assertTrue(self.g.revogou())
        self.assertEqual(t.delete(f"/api/canais/{MEU}/conexao").status_code, 204)

    def test_desconectar_um_nao_derruba_o_outro(self):
        t = self.entrar()
        self.conectar(t)
        self.g.canais = [OUTRO]
        self.conectar(t, OUTRO)
        t.delete(f"/api/canais/{MEU}/conexao")
        self.assertFalse(self.g.revogou())
        self.assertEqual(self.linha(OUTRO)["estado"], "ativa")

    def test_parar_de_acompanhar_desconecta(self):
        t = self.entrar()
        self.conectar(t)
        self.assertEqual(t.delete(f"/api/canais/{MEU}").status_code, 204)
        self.assertIsNone(self.linha())

    def test_passar_o_canal_desconecta(self):
        self.g.canais = [DA_CASA]
        self.conectar(self.entrar("chefe"), DA_CASA)
        self.assertIsNotNone(self.linha(DA_CASA))
        acessos.passar(self.con, "ana", DA_CASA)
        self.assertIsNone(self.linha(DA_CASA))

    def test_conta_que_perde_o_plano(self):
        self.conectar(self.entrar())
        acessos.mudar_plano(self.con, "ana", "gratuito")
        cx.conferir_todas(self.con)
        self.assertIsNone(self.linha())


def tearDownModule():
    shutil.rmtree(CASA, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
