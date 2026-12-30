"""
O que cada conta enxerga e o que pode mudar.

O admin ve e faz tudo. As outras contas (usuario, que e fixa, e visitante,
que expira) tem um espaco proprio, mais o que o admin compartilhar com elas:

  canal visivel   o que ele adicionou (canal.dono = ele) ou que o admin
                  compartilhou (canal_compartilhado; python -m api.acessos
                  compartilhar)
  canal parcial   canal de que ele so colou lives pelo link: a pagina do
                  canal mostra so essas
  live visivel    de canal visivel, ou colada pelo link por ele (live_acesso)
  recorte         num canal com recorte, das lives que ja tinham acabado so
                  as escolhidas (python -m api.acessos recorte); as que vem
                  depois aparecem normalmente

O que se faz numa live (marcar para coleta, encerrar, descartar, publicar,
gerar dossie) vale em toda live visivel. Configuracao do canal (modo de
coleta, foto, conexao com o YouTube, parar de acompanhar) e marcar quando uma live mudou (dividir o
link em partes, que todo mundo que ve a live passa a ver) so em canal que
ele mesmo adicionou. Ligar e pausar a Lively, Registro do sistema e contas:
so o admin.

A trava das rotas com id no caminho fica aqui (autorizar, chamada pelo
middleware de api/main.py). As listas (canais, agenda, fichas, coletas em
andamento) filtram no proprio router, com Escopo.
"""
import re
from datetime import datetime, timedelta

# visitante pode ter ate tantos canais proprios acompanhados (a cota do YouTube e
# uma so para todo mundo; o limite geral do plano continua valendo). O usuario
# fixo fica so com o limite do plano.
SLOTS_VISITANTE = 3
# canais proprios por plano da conta fixa (api/acessos.py, PLANOS)
CANAIS_POR_PLANO = {"gratuito": 1, "pesquisador": 10, "empresarial": 4}
NOME_PLANO = {"gratuito": "Gratuito", "pesquisador": "Pesquisador", "empresarial": "Empresarial"}

SO_ADMIN = [("POST", re.compile(r"^/api/operacao/servico/")), ("GET", re.compile(r"^/api/operacao/eventos"))]
CANAL = re.compile(r"^/api/canais/([^/]+)(/[^/]+)?$")
# nao sao ids de canal: a busca de "Acompanhar canal", de qualquer conta. Sem isto
# so o admin conseguia procurar um canal (corrigido em 29/12/2026)
BUSCA = ("sugestoes", "previa")
LIVE = re.compile(r"^/api/lives/([^/]+)(/.*)?$")
GERENCIA = [("DELETE", None), ("PUT", "/modo"), ("PUT", "/foto"), ("POST", "/conexao"), ("DELETE", "/conexao")]
# na live: a divisao do link vale para todas as contas que a veem (07/12/2026)
GERENCIA_LIVE = [("PUT", "/divisao")]


def base(video_id):
    """'V~2' (trecho) -> 'V' (video)."""
    return (video_id or "").split("~")[0]


class Escopo:
    def __init__(self, con, conta):
        self.usuario = conta["usuario"]
        self.papel = conta["papel"]
        self.admin = self.papel == "admin"
        self.plano = conta.get("plano") if self.papel == "usuario" else None
        # None (admin): sem limite proprio, vale so o geral
        self.limite_proprio = (SLOTS_VISITANTE if self.papel == "visitante"
                               else CANAIS_POR_PLANO.get(self.plano or "gratuito") if self.papel == "usuario" else None)
        self.proprios, self.compartilhados, self.soltas, self.parciais = set(), set(), set(), set()
        # canal -> (lives que ja tinham acabado no recorte, as escolhidas delas)
        self.recorte = {}
        if self.admin:
            return
        u = self.usuario
        self.proprios = {r[0] for r in con.execute("SELECT canal_id FROM canal WHERE dono = ?", (u,))}
        self.compartilhados = {r[0] for r in con.execute("SELECT canal_id FROM canal_compartilhado WHERE usuario = ?", (u,))}
        rows = con.execute("""SELECT a.video_id, l.canal_id FROM live_acesso a JOIN live l ON l.video_id = a.video_id
                              WHERE a.usuario = ?""", (u,)).fetchall()
        self.soltas = {r[0] for r in rows}
        self.parciais = {r[1] for r in rows} - self.proprios - self.compartilhados
        for canal_id, desde in con.execute("SELECT canal_id, desde FROM recorte WHERE usuario = ?", (u,)).fetchall():
            # agendada que nao subiu ate 6 h depois do horario tambem e antiga
            limite_agendada = (datetime.fromisoformat(desde) - timedelta(hours=6)).isoformat(timespec="seconds")
            antigas = {r[0] for r in con.execute(
                """SELECT video_id FROM live WHERE canal_id = ? AND status != 'ao_vivo'
                   AND CASE WHEN status = 'agendada' THEN agendada_para < ?
                            ELSE COALESCE(fim_real, inicio_real, agendada_para, criado_em) < ? END""",
                (canal_id, limite_agendada, desde))}
            escolhidas = {r[0] for r in con.execute(
                "SELECT video_id FROM recorte_live WHERE usuario = ? AND canal_id = ?", (u, canal_id))}
            self.recorte[canal_id] = (antigas, escolhidas)

    def canal(self, canal_id):
        """Ve o canal inteiro."""
        return self.admin or canal_id in self.proprios or canal_id in self.compartilhados

    def canal_ou_parcial(self, canal_id):
        return self.canal(canal_id) or canal_id in self.parciais

    def live(self, video_id, canal_id):
        if canal_id in self.recorte and not self._no_recorte(video_id, canal_id):
            return False
        return self.canal(canal_id) or base(video_id) in self.soltas

    def _no_recorte(self, video_id, canal_id):
        antigas, escolhidas = self.recorte[canal_id]
        v = base(video_id)
        if v not in antigas:
            return True
        # a parte escolhida; o video inteiro, se ele ou alguma parte dele foi escolhido
        return video_id in escolhidas or v in escolhidas or (video_id == v and any(base(x) == v for x in escolhidas))

    def gerencia(self, canal_id):
        """Pode mudar a configuracao do canal."""
        return self.admin or canal_id in self.proprios

    def marcas(self, canal_id, dono):
        """O que a tela precisa saber do canal para mostrar ou esconder botoes."""
        return {"dono": dono, "pode_gerenciar": self.gerencia(canal_id),
                "compartilhado": not self.admin and canal_id in self.compartilhados}


def autorizar(con, conta, metodo, caminho, query, e=None):
    """None se pode; (status, mensagem) se nao. 404 quando a conta nem deve saber que existe."""
    e = e or Escopo(con, conta)
    if e.admin:
        return None
    if any(metodo == m and r.match(caminho) for m, r in SO_ADMIN):
        return 403, "Só o administrador faz isso."

    m = CANAL.match(caminho)
    if m and m.group(1) not in BUSCA:
        canal_id, sub = m.group(1), m.group(2)
        if metodo in ("GET", "HEAD"):
            return None if e.canal_ou_parcial(canal_id) else (404, "canal não encontrado")
        if (metodo, sub) in GERENCIA:
            if e.gerencia(canal_id):
                return None
            if e.canal(canal_id):
                return 403, "Esse canal foi compartilhado com você: só quem o adicionou muda a configuração dele."
            return 404, "canal não encontrado"
        return None if e.canal(canal_id) else (404, "canal não encontrado")

    m = LIVE.match(caminho)
    if m and m.group(1) != "link":  # /lives/link e /lives/link/ler: colar um link novo
        canal_id = _canal_da_live(con, m.group(1))
        if canal_id is None or not e.live(m.group(1), canal_id):
            return 404, "transmissão não encontrada"
        if (metodo, m.group(2)) in GERENCIA_LIVE and not e.gerencia(canal_id):
            return 403, "Só quem adicionou o canal marca ou ajusta quando a live mudou."
        return None

    if caminho == "/api/comparar":
        ids = [i for i in (query.get("ids") or "").split(",") if i]
        if not all(_ve_live(con, e, i) for i in ids):
            return 404, "Sem ficha (coleta não encerrada ou id errado)."
    return None


def _canal_da_live(con, video_id):
    r = con.execute("SELECT canal_id FROM live WHERE video_id = ?", (base(video_id),)).fetchone()
    return r[0] if r else None


def _ve_live(con, e, video_id):
    canal_id = _canal_da_live(con, video_id)
    return canal_id is not None and e.live(video_id, canal_id)
