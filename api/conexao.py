"""
Conectar o canal: o dono autoriza a Lively a ler os dados do canal dele.

Nao e o "Entrar com o Google" (api/google.py), que so diz quem e a pessoa.
Aqui a conta Google dona do canal da duas permissoes, as duas so de leitura:

    youtube.readonly        para saber qual canal ela escolheu
    yt-analytics.readonly   os relatorios do YouTube Analytics do canal

O caminho:

  1. iniciar      a tela pede (POST /api/canais/ID/conexao) e recebe o endereco
                  do Google; um cookie assinado amarra a volta a este pedido, a
                  esta conta da Lively e a este canal
  2. concluir     o Google volta em /api/auth/youtube/retorno; a Lively troca o
                  codigo pelo acesso e pergunta ao YouTube de que canal ele e.
                  Se nao for o canal pedido, nada e guardado
  3. token        quem for ler dados pede um acesso novo (vale ~1 h) por aqui
  4. conferir     uma vez por dia (api/main.py): acesso que o dono tirou, ou que
                  o Google deixou vencer, vira "vencida" e a tela pede de novo

Quem pode: o admin e o plano Empresarial, em canal que a propria conta adicionou
(api/escopo.py, gerencia). Uma conexao por canal; ela cai quando o canal deixa
de ser acompanhado, muda de conta, ou a conta perde o direito.

O acesso guardado (refresh token) vai criptografado (Fernet) com a
CONEXAO_CHAVE do .env, gerada na primeira conexao: as copias do banco, que saem
da maquina, nao abrem o canal de ninguem. Perder a chave so obriga a conectar de
novo.

No Google Cloud, no projeto do GOOGLE_CLIENT_ID: ativar a YouTube Data API v3 e a
YouTube Analytics API e cadastrar o URI de redirecionamento URL_PUBLICA mais
/api/auth/youtube/retorno (em desenvolvimento,
http://localhost:8000/api/auth/youtube/retorno). Com o app em "Teste", so os
usuarios de teste conectam, e cada conexao vence em 7 dias.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from collector import config, db, registro, yt

from . import acessos, google
from .escopo import Escopo

try:
    from cryptography.fernet import Fernet, InvalidToken
except ImportError:  # instalacao antiga, sem o pacote: a API sobe e o botao nao aparece
    Fernet = None

    class InvalidToken(Exception):
        pass

ESCOPOS = ("https://www.googleapis.com/auth/youtube.readonly",
           "https://www.googleapis.com/auth/yt-analytics.readonly")
REVOGAR = "https://oauth2.googleapis.com/revoke"
CANAIS = "https://www.googleapis.com/youtube/v3/channels"
RELATORIOS = "https://youtubeanalytics.googleapis.com/v2/reports"
COOKIE = "lively_youtube"
CAMINHO_COOKIE = "/api/auth/youtube"
CONFERIR_CADA = timedelta(hours=24)

log = registro.Registro("api")


class Recusada(Exception):
    """A conexao nao foi feita. `codigo` e o que a tela traduz (web/src/components/ConectarCanal.tsx)."""
    def __init__(self, codigo, motivo=""):
        super().__init__(motivo or codigo)
        self.codigo = codigo


class Vencida(Exception):
    """O acesso guardado nao vale mais: so o dono, conectando de novo."""


class ErroGoogle(Exception):
    """O Google nao respondeu, ou respondeu algo que pode passar. Nao derruba a conexao."""


def configurado():
    return google.configurado() and Fernet is not None


def pode(e: Escopo):
    return e.admin or e.plano == "empresarial"


def pode_no_canal(e: Escopo, c):
    """`c`: a linha de `canal`."""
    return (configurado() and pode(e) and e.gerencia(c["canal_id"])
            and bool(c["acompanhado"]) and not c["removido_em"])


def visao(con, c, e: Escopo):
    """O que a tela sabe da conexao; None esconde tudo (plano, canal compartilhado, servidor sem Google)."""
    if not pode_no_canal(e, c):
        return None
    r = con.execute("SELECT estado, conectado_em FROM conexao_canal WHERE canal_id = ?", (c["canal_id"],)).fetchone()
    return {"estado": r["estado"], "desde": r["conectado_em"]} if r else {"estado": "nenhuma", "desde": None}


# ---------------------------------------------------------------- cifra

def _cifra():
    chave = os.environ.get("CONEXAO_CHAVE", "").strip()
    if not chave:
        chave = Fernet.generate_key().decode()
        with open(config.CAMINHO_ENV, "a", encoding="utf-8") as f:
            f.write(f"\nCONEXAO_CHAVE={chave}\n")
        os.environ["CONEXAO_CHAVE"] = chave
    return Fernet(chave.encode())


# ---------------------------------------------------------------- Google

def _http(url, form=None, token=None):
    """(status, json). ErroGoogle se nao houve resposta. Nunca poe o token na mensagem."""
    cab = {"Authorization": f"Bearer {token}"} if token else {}
    dados = urllib.parse.urlencode(form).encode() if form is not None else None
    req = urllib.request.Request(url, data=dados, headers=cab)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            status, corpo = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, corpo = e.code, e.read()
    except OSError as e:  # URLError e TimeoutError tambem sao OSError
        raise ErroGoogle(f"sem resposta do Google: {type(e).__name__}") from e
    try:
        lido = json.loads(corpo or b"{}")
    except ValueError:
        lido = {}
    return status, lido if isinstance(lido, dict) else {}


def _motivo(status, j):
    """'403 accessNotConfigured', para o Registro."""
    e = j.get("error")
    if isinstance(e, dict):
        razoes = [x.get("reason") for x in e.get("errors") or [] if x.get("reason")]
        return f"HTTP {status} {', '.join(razoes) or e.get('status') or ''}".strip()
    return f"HTTP {status} {e or ''}".strip()


def _canais_do(con, token):
    """Os ids dos canais da conta escolhida na tela do Google (1 unidade de cota)."""
    status, j = _http(CANAIS + "?" + urllib.parse.urlencode({"part": "id", "mine": "true"}), token=token)
    itens = j.get("items") or []
    yt._log(con, None, "channels.list", config.CUSTO["channels.list"], status, len(itens), None,
            None if status == 200 else _motivo(status, j))
    if status != 200:
        if "youtubeSignupRequired" in _motivo(status, j):
            return set()
        raise ErroGoogle(f"o YouTube nao disse de quem e o canal: {_motivo(status, j)}")
    return {i.get("id") for i in itens}


def _testar_relatorios(token, canal_id):
    """Uma leitura minima do Analytics: API desligada no Google Cloud aparece no Registro ja ao conectar."""
    hoje = datetime.now(timezone.utc).date()
    q = {"ids": "channel==MINE", "metrics": "views",
         "startDate": (hoje - timedelta(days=28)).isoformat(), "endDate": hoje.isoformat()}
    try:
        status, j = _http(RELATORIOS + "?" + urllib.parse.urlencode(q), token=token)
        if status != 200:
            log.aviso(f"canal {canal_id} conectado, mas o YouTube Analytics recusou a leitura: {_motivo(status, j)}")
    except ErroGoogle as e:
        log.aviso(f"canal {canal_id} conectado, mas o YouTube Analytics nao respondeu: {e}")


# ---------------------------------------------------------------- conectar

def retorno(base):
    return base.rstrip("/") + "/api/auth/youtube/retorno"


def iniciar(usuario, canal_id, url_retorno, chave):
    """(endereco do Google, valor do cookie)."""
    state, verificador = secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    q = {
        "client_id": google._cliente(),
        "redirect_uri": url_retorno,
        "response_type": "code",
        "scope": " ".join(ESCOPOS),
        "state": state,
        "code_challenge": google._b64(hashlib.sha256(verificador.encode()).digest()),
        "code_challenge_method": "S256",
        # offline + consent: sem os dois o Google nao manda o refresh token de novo ao reconectar
        "access_type": "offline",
        "prompt": "select_account consent",
    }
    carga = google._b64(json.dumps({"s": state, "v": verificador, "u": usuario, "c": canal_id,
                                    "f": int(time.time()) + google.VALIDADE}).encode())
    return google.AUTORIZAR + "?" + urllib.parse.urlencode(q), f"{carga}.{google._assinar('youtube.' + carga, chave)}"


def ler_cookie(valor, chave):
    """O pedido guardado na ida ({s, v, u, c}), se for desta API e recente; senao None."""
    try:
        carga, assinatura = (valor or "").split(".")
        if not hmac.compare_digest(google._assinar("youtube." + carga, chave).encode(), assinatura.encode()):
            return None
        p = json.loads(base64.urlsafe_b64decode(carga + "=" * (-len(carga) % 4)))
    except ValueError:
        return None
    return p if p["f"] >= time.time() else None


def concluir(con, usuario, canal_id, codigo, verificador, url_retorno):
    """Troca o codigo da volta pelo acesso, confere o canal e guarda. Recusada ou ErroGoogle se nao der."""
    status, j = _http(google.TOKEN, form={
        "code": codigo, "client_id": google._cliente(), "client_secret": google._segredo_cliente(),
        "redirect_uri": url_retorno, "grant_type": "authorization_code", "code_verifier": verificador})
    if status != 200:
        raise ErroGoogle(f"o Google recusou o codigo: {_motivo(status, j)}")
    # a tela do Google deixa desmarcar cada permissao
    dados = set((j.get("scope") or "").split())
    if not dados.issuperset(ESCOPOS):
        raise Recusada("sem_permissao")
    acesso, renovar = j.get("access_token"), j.get("refresh_token")
    if not acesso or not renovar:
        raise ErroGoogle("a resposta do Google veio sem o acesso")
    # recusado aqui, o acesso so e esquecido: revogar no Google derrubaria tambem
    # outro canal que a mesma conta Google ja tivesse conectado
    canais = _canais_do(con, acesso)
    if not canais:
        raise Recusada("sem_canal")
    if canal_id not in canais:
        raise Recusada("outro_canal")
    agora = db.agora()
    con.execute(
        """INSERT INTO conexao_canal (canal_id, usuario, acesso, estado, conectado_em, conferido_em)
           VALUES (?, ?, ?, 'ativa', ?, ?)
           ON CONFLICT(canal_id) DO UPDATE SET usuario = excluded.usuario, acesso = excluded.acesso,
             estado = 'ativa', conectado_em = excluded.conectado_em, conferido_em = excluded.conferido_em""",
        (canal_id, usuario, _cifra().encrypt(renovar.encode()).decode(), agora, agora))
    con.commit()
    _testar_relatorios(acesso, canal_id)


# ---------------------------------------------------------------- usar e conferir

def _venceu(con, canal_id, guardado):
    # so se o acesso ainda e o que foi testado: o dono pode ter reconectado no meio
    con.execute("UPDATE conexao_canal SET estado = 'vencida' WHERE canal_id = ? AND acesso = ?", (canal_id, guardado))
    con.commit()


def token(con, canal_id):
    """Um acesso novo para ler os dados do canal. Vencida se nao ha conexao valendo; ErroGoogle se for passageiro."""
    r = con.execute("SELECT acesso, estado FROM conexao_canal WHERE canal_id = ?", (canal_id,)).fetchone()
    if not r or r["estado"] != "ativa":
        raise Vencida(canal_id)
    try:
        renovar = _cifra().decrypt(r["acesso"].encode()).decode()
    except InvalidToken:  # a CONEXAO_CHAVE do .env mudou
        _venceu(con, canal_id, r["acesso"])
        raise Vencida(canal_id) from None
    status, j = _http(google.TOKEN, form={
        "client_id": google._cliente(), "client_secret": google._segredo_cliente(),
        "refresh_token": renovar, "grant_type": "refresh_token"})
    if status == 200 and j.get("access_token"):
        con.execute("UPDATE conexao_canal SET conferido_em = ? WHERE canal_id = ? AND acesso = ?",
                    (db.agora(), canal_id, r["acesso"]))
        con.commit()
        return j["access_token"]
    if j.get("error") == "invalid_grant":  # o dono tirou o acesso, ou ele passou do prazo
        _venceu(con, canal_id, r["acesso"])
        raise Vencida(canal_id)
    raise ErroGoogle(f"o Google nao renovou o acesso: {_motivo(status, j)}")


def desconectar(con, canal_id):
    """Apaga o acesso daqui e avisa o Google. Sem conexao, nao faz nada."""
    r = con.execute("SELECT usuario, acesso FROM conexao_canal WHERE canal_id = ?", (canal_id,)).fetchone()
    if not r:
        return
    con.execute("DELETE FROM conexao_canal WHERE canal_id = ?", (canal_id,))
    con.commit()
    # o Google revoga a conta Google inteira, nao um canal: com outro canal da
    # mesma pessoa ainda conectado, basta ter apagado o acesso deste
    if Fernet is None or con.execute("SELECT 1 FROM conexao_canal WHERE usuario = ? LIMIT 1", (r["usuario"],)).fetchone():
        return
    try:
        status, j = _http(REVOGAR, form={"token": _cifra().decrypt(r["acesso"].encode()).decode()})
        if status != 200 and j.get("error") != "invalid_token":  # invalid_token: o dono ja tinha tirado
            log.aviso(f"canal {canal_id} desconectado aqui, mas o Google nao confirmou: {_motivo(status, j)}")
    except InvalidToken:
        pass
    except ErroGoogle as e:
        log.aviso(f"canal {canal_id} desconectado aqui, mas o Google nao confirmou: {e}")


def _ainda_pode(con, usuario, canal_id):
    u = acessos.conta(con, usuario)
    if not u or acessos.situacao(u) != "ativo":
        return False
    e = Escopo(con, u)
    return pode(e) and e.gerencia(canal_id)


def conferir_todas(con):
    """As conexoes ativas sem conferencia ha um dia. A que falha por rede fica para a proxima hora."""
    corte = (datetime.now(timezone.utc) - CONFERIR_CADA).isoformat(timespec="seconds")
    for r in con.execute("SELECT canal_id, usuario, estado, conferido_em FROM conexao_canal").fetchall():
        if not _ainda_pode(con, r["usuario"], r["canal_id"]):
            desconectar(con, r["canal_id"])
            log.aviso(f"canal {r['canal_id']} desconectado: a conta {r['usuario']} nao pode mais conecta-lo")
            continue
        if r["estado"] != "ativa" or r["conferido_em"] > corte or not configurado():
            continue
        try:
            token(con, r["canal_id"])
        except Vencida:
            log.aviso(f"a conexao do canal {r['canal_id']} venceu: a conta {r['usuario']} precisa conectar de novo")
        except ErroGoogle as e:
            log.aviso(f"nao conferi a conexao do canal {r['canal_id']}: {e}")
