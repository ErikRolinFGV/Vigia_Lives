"""
Configuracao do coletor. Le variaveis de um arquivo .env na raiz do projeto
sem depender de biblioteca externa.
"""
import os
import secrets
from pathlib import Path

def _descobrir_raiz() -> Path:
    """
    Raiz do projeto: onde ficam .env, db/schema.sql, data/ e reports/.
    Ordem de resolucao:
      1. variavel de ambiente LIVES_HOME, se definida
      2. diretorio atual, se ele parecer a raiz do projeto
      3. pasta acima deste arquivo (caso de execucao direta ou pip install -e)
    O passo 2 e o que faz os comandos instalados (lives-coletar e cia)
    funcionarem a partir da pasta do projeto.
    """
    env = os.environ.get("LIVES_HOME")
    if env:
        return Path(env).resolve()
    cwd = Path.cwd()
    for cand in (cwd, *cwd.parents):
        if (cand / "db" / "schema.sql").exists():
            return cand
    return Path(__file__).resolve().parent.parent


RAIZ = _descobrir_raiz()
CAMINHO_ENV = RAIZ / ".env"


def _carregar_env():
    if not CAMINHO_ENV.exists():
        return
    for linha in CAMINHO_ENV.read_text(encoding="utf-8").splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        chave, valor = linha.split("=", 1)
        os.environ.setdefault(chave.strip(), valor.strip().strip('"').strip("'"))


_carregar_env()


def _garantir_salt():
    """
    O salt define o pseudonimo autor_pid. Se ele mudar, todo autor vira
    uma pessoa nova e o historico se perde. Por isso e gerado uma unica
    vez e gravado no .env.
    """
    salt = os.environ.get("PID_SALT")
    if salt:
        return salt
    # banco com autores e .env sem salt: e o .env que nao veio junto (copia
    # para o servidor, .env recriado). Um salt novo separaria todo autor do
    # proprio historico sem aviso; melhor parar e pedir o salt de volta.
    db = Path(os.environ.get("DB_PATH", RAIZ / "data" / "lives.db"))
    if db.exists() and db.stat().st_size > 0:
        import sqlite3
        try:
            c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
            tem_autor = c.execute("SELECT 1 FROM autor LIMIT 1").fetchone() is not None
            c.close()
        except sqlite3.Error:
            tem_autor = False
        if tem_autor:
            raise SystemExit(
                f"PID_SALT ausente do {CAMINHO_ENV}, mas o banco {db} ja tem autores. "
                "Copie o PID_SALT do .env original: um salt novo separaria cada autor do proprio historico.")
    salt = secrets.token_hex(32)
    with open(CAMINHO_ENV, "a", encoding="utf-8") as f:
        f.write(f"\nPID_SALT={salt}\n")
    os.environ["PID_SALT"] = salt
    print("[config] PID_SALT gerado e gravado no .env. NAO apague esse valor.")
    return salt


API_KEY = os.environ.get("YT_API_KEY", "")
PID_SALT = _garantir_salt()

CAMINHO_DB = Path(os.environ.get("DB_PATH", RAIZ / "data" / "lives.db"))
CAMINHO_SCHEMA = RAIZ / "db" / "schema.sql"
DIR_RELATORIOS = RAIZ / "reports"

# Copia diaria do banco, feita pelo servico (collector/backup.py): quantas
# ficam em data/backups e o comando que leva cada uma para fora da maquina,
# se houver (deploy/README.md, "Copias do banco").
BACKUPS_MANTER = int(os.environ.get("LIVELY_BACKUPS_MANTER") or 7)
BACKUP_ENVIAR = os.environ.get("LIVELY_BACKUP_ENVIAR", "").strip()

# Endereco do monitor de fora (healthchecks.io): o servico manda um sinal a
# cada ciclo, e o monitor avisa por e-mail quando o sinal some
# (deploy/README.md, "Aviso de fora").
SINAL_URL = os.environ.get("LIVELY_SINAL_URL", "").strip()

# Janela adaptativa de coleta do chat, em segundos.
# 20 s e o padrao fechado na arquitetura v0.1: cerca de 2.700 unidades
# numa live de 3 h, ou 27% da cota diaria gratuita.
JANELA_MIN = 5
JANELA_PADRAO = 20
JANELA_MAX = 60
SATURACAO = 1800          # itens numa pagina que indicam janela larga demais
# pagina com menos itens que isto (contando a janela maior) tem folga: a janela
# cresce ate JANELA_MAX. Antes so crescia com pagina vazia, e o chat movimentado
# ficava preso em 20 s trazendo ~4 mensagens de 2.000 (22/12: ~1.100 un./dia)
PAGINA_FOLGADA = 900
MAX_RESULTS = 2000

# Polling de concurrentViewers. videos.list custa 1 unidade. O servico le as
# coletas abertas num lote so (servico.ler_audiencias); o coletor so le sozinho
# se o lote nao trouxe a live ha mais de AUDIENCIA_ORFA segundos
INTERVALO_AUDIENCIA = 60
AUDIENCIA_ORFA = 150

# Retencao de dado pessoal em autor_identidade, em dias.
RETENCAO_IDENTIDADE_DIAS = 90

# Quanto tempo insistir quando a internet cai, em segundos. Chamada que
# falha por rede nao consome cota, entao esperar e barato: 20 minutos de
# paciencia salva uma coleta de 3 h de um roteador que reiniciou.
PACIENCIA_REDE = 1200

CUSTO = {
    "videos.list": 1,
    "channels.list": 1,
    "liveChatMessages.list": 5,
    "search.list": 100,
    "commentThreads.list": 1,
    "playlistItems.list": 1,
}

# Todas as partes publicas do video numa chamada so: o custo do videos.list
# e por chamada, nao por parte. Ficha, horarios e contadores saem juntos.
PARTES_VIDEO = "snippet,liveStreamingDetails,statistics,contentDetails,topicDetails,status"

# Concorrencia: outras lives no ar durante a coleta. Cada busca custa 100
# unidades (search.list), o equivalente a 20 leituras de chat: a cada 15 min
# ela gastou mais que o proprio chat (18/10: 3.500 de 7.765 unidades no dia).
# Agora: a primeira aos 10 min no ar, depois de hora em hora, no maximo 3 por
# live. Desde 04/12/2026 vem DESLIGADA: era 15% de toda a cota gasta e saiu
# da tela na simplificacao dos pilares. CONCORRENCIA=1 no .env liga de novo.
CONCORRENCIA_LIGADA = os.environ.get("CONCORRENCIA", "0") == "1"
PRIMEIRA_CONCORRENCIA = 10 * 60
INTERVALO_CONCORRENCIA = 60 * 60
CONCORRENCIA_MAX = 3
CUSTO_CONCORRENCIA = 101  # search.list + videos.list dos rivais
