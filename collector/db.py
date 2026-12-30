"""
Camada de banco. SQLite na PoC, migravel para Postgres.
Toda escrita e idempotente: rodar o coletor duas vezes na mesma live
nao duplica mensagem nenhuma, porque msg_id vem da API.
"""
import hashlib
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

try:  # instalado como pacote
    from . import config
except ImportError:  # rodando o arquivo direto
    import config


def agora():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Conexao(sqlite3.Connection):
    """
    A conexao de sempre, com `memo`: leituras repetidas da mesma live dentro
    de uma requisicao da API (a pagina da live le o chat e a serie em cada
    secao). Guarda uma live por vez; morre com a conexao. Ver
    api/transmissoes.py, lembrar.
    """

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.memo = {}


# bancos ja migrados neste processo. A migracao rodava em toda conexao: a API
# abre duas por requisicao, e o UPDATE de `acesso` pedia a trava de escrita,
# disputada com os coletores gravando o chat (11/12/2026).
_migrados: set[str] = set()
_trava_migrar = threading.Lock()


def conectar(multithread=False):
    """
    multithread=True e para a API: o FastAPI pode abrir a conexao numa
    thread e usar em outra. Cada request continua com a sua conexao.
    A migracao roda na primeira conexao de cada processo.
    """
    # arquivo de tamanho zero conta como inexistente: e o que sobra
    # quando uma execucao anterior morreu antes de aplicar o schema
    primeira_vez = (not config.CAMINHO_DB.exists()
                    or config.CAMINHO_DB.stat().st_size == 0)
    config.CAMINHO_DB.parent.mkdir(parents=True, exist_ok=True)
    # 60 s: um coletor no meio da live espera o banco em vez de cair
    con = sqlite3.connect(config.CAMINHO_DB, check_same_thread=not multithread,
                          timeout=60, factory=Conexao)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    if primeira_vez:
        con.executescript(config.CAMINHO_SCHEMA.read_text(encoding="utf-8"))
        con.commit()
        print(f"[db] banco criado em {config.CAMINHO_DB}")
    chave = str(config.CAMINHO_DB)
    if primeira_vez or chave not in _migrados:
        with _trava_migrar:
            migrar(con)
            _migrados.add(chave)
    return con


def _colunas(con, tabela):
    return {r[1] for r in con.execute(f"PRAGMA table_info({tabela})")}


def _add_coluna(con, tabela, coluna, tipo):
    if coluna not in _colunas(con, tabela):
        con.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo}")


def _nomes_antigos(con):
    """
    Banco de antes do nome Lively (07/12/2026): troca os nomes uma vez so.
    A API e o servico podem subir juntos: a troca acontece com o banco
    travado para escrita, e quem chega depois ja encontra os nomes novos.
    """
    def tabela(nome):
        return con.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (nome,)).fetchone()

    def antigos():
        return "vigiado" in _colunas(con, "canal") or tabela("vigia_batimento")

    if not antigos():
        return
    con.commit()
    con.execute("BEGIN IMMEDIATE")
    try:
        if not antigos():
            return
        colunas = _colunas(con, "canal")
        for velho, novo in (("vigiado", "acompanhado"), ("vigiado_desde", "acompanhado_desde")):
            if velho in colunas:
                con.execute(f"ALTER TABLE canal RENAME COLUMN {velho} TO {novo}")
        if tabela("vigia_batimento"):
            con.execute("ALTER TABLE vigia_batimento RENAME TO servico_batimento")
        if tabela("evento"):
            con.execute("""UPDATE evento SET
                    origem = CASE origem WHEN 'vigia' THEN 'servico' ELSE origem END,
                    detalhe = replace(replace(detalhe, 'vigilancia', 'acompanhamento'), 'vigia.py', 'servico.py')
                WHERE origem = 'vigia' OR detalhe LIKE '%vigi%'""")
    except BaseException:
        con.rollback()
        raise
    finally:
        if con.in_transaction:
            con.commit()


def migrar(con):
    """
    Migracao leve e idempotente, para bancos criados antes de uma coluna
    ou tabela existir. Roda em toda conexao, e idempotente e so preenche
    colunas novas na primeira vez que elas aparecem.
    """
    _nomes_antigos(con)
    con.execute("""CREATE TABLE IF NOT EXISTS enquete (
        enquete_id TEXT PRIMARY KEY, video_id TEXT NOT NULL,
        offset_segundos INTEGER, pergunta TEXT, status TEXT, opcoes TEXT,
        total_votos INTEGER, bruto TEXT, coletado_em TEXT NOT NULL,
        atualizado_em TEXT)""")
    con.execute("""CREATE INDEX IF NOT EXISTS idx_enquete_live
                   ON enquete(video_id, offset_segundos)""")
    # guarda o snippet original de eventos que nao sao texto simples.
    # E a apolice contra o proximo campo que a API tiver e o codigo ignorar.
    _add_coluna(con, "mensagem", "bruto", "TEXT")

    # v2: canal acompanhado. Acompanhar e uma assinatura sobre o canal; parar de
    # acompanhar preenche removido_em e nao apaga coleta nenhuma.
    novo_acompanhado = "acompanhado" not in _colunas(con, "canal")
    _add_coluna(con, "canal", "acompanhado", "INTEGER NOT NULL DEFAULT 0")
    _add_coluna(con, "canal", "acompanhado_desde", "TEXT")
    _add_coluna(con, "canal", "removido_em", "TEXT")
    _add_coluna(con, "canal", "foto_url", "TEXT")      # snippet.thumbnails
    _add_coluna(con, "canal", "foto_local", "TEXT")    # upload do usuario
    if novo_acompanhado:
        # canais que ja tem coleta estavam sob acompanhamento desde a primeira
        con.execute(
            """UPDATE canal SET acompanhado = 1, acompanhado_desde = (
                   SELECT MIN(COALESCE(l.coleta_inicio, l.criado_em)) FROM live l
                   WHERE l.canal_id = canal.canal_id)
               WHERE EXISTS (SELECT 1 FROM live l WHERE l.canal_id = canal.canal_id)""")
    _add_coluna(con, "canal", "agenda_lida_em", "TEXT")
    _add_coluna(con, "canal", "uploads_lidos_em", "TEXT")
    # a interface pede para encerrar; o coletor confere a cada volta do loop
    _add_coluna(con, "live", "parar_pedido_em", "TEXT")
    # Escolha do que coletar. canal.modo_coleta: 'todas' (toda live do canal
    # vira coleta) ou 'escolhidas' (so as marcadas). live.coletar: 1 coletar,
    # 0 nao coletar, NULL segue o modo do canal.
    _add_coluna(con, "canal", "modo_coleta", "TEXT NOT NULL DEFAULT 'todas'")
    _add_coluna(con, "live", "coletar", "INTEGER")
    # processo do coletor em andamento (o servico confere antes de subir outro)
    _add_coluna(con, "live", "coletor_pid", "INTEGER")
    # live colada pelo link, de canal que nao e acompanhado: o servico acompanha
    # so ela, e o canal fica fora da lista de canais (nao ocupa slot)
    _add_coluna(con, "live", "avulsa", "INTEGER NOT NULL DEFAULT 0")
    # cortes de um video que carregou mais de uma transmissao (api/trechos.py).
    # Sem linha: detectado pela troca de titulo. cortes '[]': sem divisao.
    con.execute("""CREATE TABLE IF NOT EXISTS divisao (
        video_id TEXT PRIMARY KEY, cortes TEXT NOT NULL, atualizado_em TEXT NOT NULL)""")
    # nome que a pessoa deu a cada parte ("Pos-jogo"), pelo segundo em que a
    # parte comeca: {"0": "Jogo", "18256": "Pos-jogo"} (07/12/2026)
    _add_coluna(con, "divisao", "nomes", "TEXT")
    # coleta descartada pelo analista (muito parcial, reprise...): some das
    # listas, comparacoes e totais, e volta com "restaurar". O dado bruto
    # fica. id e o de uma live ou de um trecho ("V~2"); o do video vale para
    # todos os trechos.
    con.execute("""CREATE TABLE IF NOT EXISTS descarte (
        id TEXT PRIMARY KEY, motivo TEXT NOT NULL, em TEXT NOT NULL)""")
    # live marcada que o videos.list parou de devolver, e o que a pagina do
    # video diz dela: 'privada', 'indisponivel', 'fora_do_ar', 'no_ar' ou
    # 'sem_resposta'. Quando o YouTube volta a devolver a live, marca
    # voltou_em e a linha fica: live que foi ao ar privada nao tinha chat
    # publico, e nao e perdida (api/transmissoes.py, estado "privada").
    con.execute("""CREATE TABLE IF NOT EXISTS sumida (
        video_id TEXT PRIMARY KEY, motivo TEXT NOT NULL,
        desde TEXT NOT NULL, visto_em TEXT NOT NULL)""")
    _add_coluna(con, "sumida", "voltou_em", "TEXT")

    # batimento do servico: uma linha so, atualizada a cada ciclo. E o que a
    # interface consulta antes de dizer "coleta de pe".
    con.execute("""CREATE TABLE IF NOT EXISTS servico_batimento (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        iniciado_em TEXT NOT NULL, ultimo_ciclo TEXT NOT NULL, pid INTEGER)""")
    # a interface pede para desligar; o servico confere a cada poucos segundos
    # e, ao sair, marca encerrado_em (a interface nao espera os 5 min)
    _add_coluna(con, "servico_batimento", "parar_pedido_em", "TEXT")
    _add_coluna(con, "servico_batimento", "encerrado_em", "TEXT")

    # v2: dados publicos do video e do canal, lidos durante e depois da live.
    # fase: 'durante' (polling do coletor), 'pos' (jobs depois do fim, com
    # rotulo '+1 h'...'+7 d') ou 'avulsa' (leitura fora de agenda, como a
    # que completa uma coleta antiga).
    con.executescript("""
    CREATE TABLE IF NOT EXISTS video_snapshot (
        video_id TEXT NOT NULL, coletado_em TEXT NOT NULL, fase TEXT NOT NULL,
        rotulo TEXT, titulo TEXT, thumb_url TEXT,
        views INTEGER, likes INTEGER, comentarios INTEGER,
        bruto TEXT,
        PRIMARY KEY (video_id, coletado_em, fase));
    CREATE TABLE IF NOT EXISTS canal_snapshot (
        canal_id TEXT NOT NULL, coletado_em TEXT NOT NULL,
        video_id TEXT, fase TEXT, inscritos INTEGER, videos INTEGER,
        PRIMARY KEY (canal_id, coletado_em));
    CREATE TABLE IF NOT EXISTS pos_live_job (
        video_id TEXT NOT NULL, tipo TEXT NOT NULL, rotulo TEXT NOT NULL,
        executar_em TEXT NOT NULL, feito_em TEXT, erro TEXT,
        PRIMARY KEY (video_id, tipo, rotulo));
    -- lives do canal lidas da playlist de uploads, acompanhadas ou nao
    CREATE TABLE IF NOT EXISTS video_publico (
        video_id TEXT PRIMARY KEY, canal_id TEXT NOT NULL, titulo TEXT,
        publicado_em TEXT, agendada_para TEXT, inicio TEXT, fim TEXT,
        views INTEGER, likes INTEGER, comentarios INTEGER, coletado_em TEXT NOT NULL);
    -- outras lives no ar no mesmo horario (search.list eventType=live)
    CREATE TABLE IF NOT EXISTS concorrencia (
        video_id TEXT NOT NULL, coletado_em TEXT NOT NULL, offset_segundos INTEGER,
        rival_video_id TEXT NOT NULL, rival_canal TEXT, titulo TEXT, espectadores INTEGER,
        PRIMARY KEY (video_id, coletado_em, rival_video_id));
    CREATE TABLE IF NOT EXISTS cambio (
        data TEXT NOT NULL, moeda TEXT NOT NULL, brl REAL NOT NULL,
        PRIMARY KEY (data, moeda));
    CREATE TABLE IF NOT EXISTS publicacao (
        slug TEXT PRIMARY KEY, canal_slug TEXT NOT NULL, video_id TEXT NOT NULL,
        emitido_em TEXT NOT NULL, revogado_em TEXT);
    CREATE TABLE IF NOT EXISTS dossie (
        video_id TEXT PRIMARY KEY, gerado_em TEXT NOT NULL, modelo TEXT NOT NULL,
        conteudo TEXT NOT NULL);
    """)
    # contas da interface (api/acessos.py): admin faz tudo; usuario (fixo) e
    # visitante (expira) usam um espaco proprio (api/escopo.py).
    # Senha so como hash PBKDF2. expira_em nulo: sem prazo.
    con.execute("""CREATE TABLE IF NOT EXISTS acesso (
        usuario TEXT PRIMARY KEY, senha_hash TEXT NOT NULL, papel TEXT NOT NULL,
        criado_em TEXT NOT NULL, expira_em TEXT, revogado_em TEXT)""")
    # entrar com o Google (api/google.py): o e-mail liga a conta; o sub do
    # Google fica gravado no primeiro login e passa a valer no lugar dele
    _add_coluna(con, "acesso", "email", "TEXT")
    _add_coluna(con, "acesso", "google_sub", "TEXT")
    # plano da conta fixa (papel usuario): gratuito, pesquisador ou empresarial
    _add_coluna(con, "acesso", "plano", "TEXT")
    # quando a conta viu (ou fechou) o tutorial do app: nulo = abre sozinho na proxima entrada
    _add_coluna(con, "acesso", "tutorial_visto_em", "TEXT")
    # perfil da conta (08/12/2026; antes vivia no navegador): nome e foto que a
    # pessoa escolheu (foto em data URL pequena) e os que vieram do Google no
    # ultimo login. O nome assina os links publicos.
    _add_coluna(con, "acesso", "nome", "TEXT")
    _add_coluna(con, "acesso", "foto", "TEXT")
    _add_coluna(con, "acesso", "google_nome", "TEXT")
    _add_coluna(con, "acesso", "google_foto", "TEXT")
    con.execute("UPDATE acesso SET plano = 'gratuito' WHERE papel = 'usuario' AND plano IS NULL")
    con.execute("CREATE UNIQUE INDEX IF NOT EXISTS acesso_email ON acesso(email) WHERE email IS NOT NULL")
    con.execute("CREATE UNIQUE INDEX IF NOT EXISTS acesso_google ON acesso(google_sub) WHERE google_sub IS NOT NULL")
    # espaco de cada conta (api/escopo.py): canal.dono e quem adicionou o
    # canal (nulo = o admin, como tudo o que veio antes das contas); o admin
    # compartilha canais com um visitante; live colada pelo link fica com
    # quem colou
    _add_coluna(con, "canal", "dono", "TEXT")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS canal_compartilhado (
        usuario TEXT NOT NULL, canal_id TEXT NOT NULL, em TEXT NOT NULL,
        PRIMARY KEY (usuario, canal_id));
    CREATE TABLE IF NOT EXISTS live_acesso (
        usuario TEXT NOT NULL, video_id TEXT NOT NULL, em TEXT NOT NULL,
        PRIMARY KEY (usuario, video_id));
    -- recorte (08/12/2026): a conta ve o canal normalmente, mas das lives que
    -- ja tinham acabado em `desde` so as escolhidas em recorte_live (live
    -- inteira ou parte, "V~2"). Feito para a conta de demonstracao.
    CREATE TABLE IF NOT EXISTS recorte (
        usuario TEXT NOT NULL, canal_id TEXT NOT NULL, desde TEXT NOT NULL,
        PRIMARY KEY (usuario, canal_id));
    CREATE TABLE IF NOT EXISTS recorte_live (
        usuario TEXT NOT NULL, canal_id TEXT NOT NULL, video_id TEXT NOT NULL,
        PRIMARY KEY (usuario, video_id));
    """)
    # avisos e erros do servico, dos coletores e da API (collector/registro.py):
    # o que o admin le na pagina Registro quando a Lively roda numa VM
    con.executescript("""
    CREATE TABLE IF NOT EXISTS evento (
        id INTEGER PRIMARY KEY, em TEXT NOT NULL, ultimo_em TEXT NOT NULL,
        nivel TEXT NOT NULL, origem TEXT NOT NULL, video_id TEXT,
        mensagem TEXT NOT NULL, detalhe TEXT, repeticoes INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS evento_ultimo ON evento (ultimo_em);
    """)
    # Fama, a assistente de IA (api/fama.py): conversas somem em 30 dias
    # (politica do YouTube); fama_uso guarda so contagem de tokens e custo
    con.executescript("""
    CREATE TABLE IF NOT EXISTS fama_conversa (
        id INTEGER PRIMARY KEY, usuario TEXT NOT NULL,
        criada_em TEXT NOT NULL, atualizada_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fama_mensagem (
        id INTEGER PRIMARY KEY, conversa_id INTEGER NOT NULL REFERENCES fama_conversa(id) ON DELETE CASCADE,
        papel TEXT NOT NULL, texto TEXT NOT NULL, lives TEXT, fontes TEXT, em TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS fama_mensagem_conversa ON fama_mensagem (conversa_id);
    CREATE TABLE IF NOT EXISTS fama_uso (
        id INTEGER PRIMARY KEY, usuario TEXT NOT NULL, conversa_id INTEGER, em TEXT NOT NULL,
        modelo TEXT, chamadas INTEGER, entrada INTEGER, saida INTEGER,
        cache_lido INTEGER, cache_escrito INTEGER, custo_usd REAL, erro TEXT);
    CREATE INDEX IF NOT EXISTS fama_uso_em ON fama_uso (em);
    CREATE TABLE IF NOT EXISTS fama_relatorio (
        id INTEGER PRIMARY KEY, usuario TEXT NOT NULL, video_id TEXT NOT NULL, versao INTEGER NOT NULL,
        criado_em TEXT NOT NULL, modelo TEXT, conteudo TEXT NOT NULL, comparacao TEXT);
    CREATE INDEX IF NOT EXISTS fama_relatorio_live ON fama_relatorio (usuario, video_id);
    CREATE TABLE IF NOT EXISTS fama_relatorio_mes (
        id INTEGER PRIMARY KEY, usuario TEXT NOT NULL, mes TEXT NOT NULL,
        criado_em TEXT NOT NULL, modelo TEXT, conteudo TEXT NOT NULL, visto_em TEXT,
        UNIQUE (usuario, mes));
    """)
    # creditos: pergunta 1, relatorio 5, comparacao 2 (api/fama.py CREDITOS)
    _add_coluna(con, "fama_uso", "creditos", "INTEGER")
    _add_coluna(con, "fama_uso", "tipo", "TEXT")
    # a live do relatorio ou da comparacao, para o extrato de creditos (08/12/2026).
    # Nos relatorios de antes, a live vem do relatorio gravado no mesmo instante.
    novo_uso_video = "video_id" not in _colunas(con, "fama_uso")
    _add_coluna(con, "fama_uso", "video_id", "TEXT")
    if novo_uso_video:
        con.execute("""UPDATE fama_uso SET video_id = (
                           SELECT r.video_id FROM fama_relatorio r WHERE r.usuario = fama_uso.usuario
                           AND julianday(r.criado_em) - julianday(fama_uso.em) BETWEEN 0 AND 10 / 86400.0
                           ORDER BY r.criado_em LIMIT 1)
                       WHERE tipo = 'relatorio' AND erro IS NULL""")
    # link publico que mostra um relatorio da Fama (nulo = so os numeros)
    _add_coluna(con, "publicacao", "relatorio_id", "INTEGER")
    # quem publicou o relatorio aparece no rodape do link publico
    _add_coluna(con, "publicacao", "autor_nome", "TEXT")
    _add_coluna(con, "publicacao", "instituicao", "TEXT")
    _add_coluna(con, "publicacao", "orcid", "TEXT")

    # detectada_em: quando a plataforma soube da transmissao pela primeira
    # vez. E o que separa PERDIDA (sabiamos e ninguem coletou) de uma live
    # antiga que so apareceu depois de acabar (nao acompanhada).
    if "detectada_em" not in _colunas(con, "live"):
        _add_coluna(con, "live", "detectada_em", "TEXT")
        con.execute("UPDATE live SET detectada_em = COALESCE(coleta_inicio, criado_em)")
    # as chamadas de uma live: cobertura, custo e assinatura da ficha leem por
    # video_id, e sem o indice cada leitura varria o log inteiro (42 mil linhas
    # em 11/12/2026; a lista da CazeTV fazia isso 140 vezes por abertura)
    con.execute("CREATE INDEX IF NOT EXISTS idx_coleta_video ON coleta_log(video_id, chamado_em)")
    # momentos que a propria conta marca numa live (api/marcados.py, 20/12/2026):
    # nome, descricao e, se quiser, o fim. Segundos desde o inicio do VIDEO, nao
    # da parte: dividir o link de novo nao move o momento. So a conta ve.
    con.executescript("""
    CREATE TABLE IF NOT EXISTS momento_marcado (
        id INTEGER PRIMARY KEY, usuario TEXT NOT NULL, video_id TEXT NOT NULL,
        ini_s INTEGER NOT NULL, fim_s INTEGER, aberto INTEGER NOT NULL DEFAULT 0,
        nome TEXT NOT NULL, descricao TEXT, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS momento_marcado_live ON momento_marcado (usuario, video_id, ini_s);
    """)
    # a pagina pronta de uma live encerrada (api/pilares.py, 23/12/2026): volta
    # sem recalcular depois que a API reinicia (2,1 s na live de 65 mil
    # mensagens). JSON comprimido, so agregados (numeros, palavras e emojis mais
    # usados), nenhum autor. A assinatura conta as mensagens: apagar o chat de
    # uma live invalida a pagina dela, que e refeita sem ele (a regra dos 30
    # dias, quando existir, pode tambem apagar as linhas das lives que limpar).
    con.execute("""CREATE TABLE IF NOT EXISTS pagina_pronta (
        video_id TEXT NOT NULL, publica INTEGER NOT NULL, assinatura TEXT NOT NULL,
        dados BLOB NOT NULL, feita_em TEXT NOT NULL, PRIMARY KEY (video_id, publica))""")
    # conectar o canal (api/conexao.py, 29/12/2026): a autorizacao do dono para
    # ler o YouTube Analytics. `acesso` e o refresh token criptografado com a
    # CONEXAO_CHAVE do .env; estado 'ativa' ou 'vencida' (pedir de novo)
    con.execute("""CREATE TABLE IF NOT EXISTS conexao_canal (
        canal_id TEXT PRIMARY KEY, usuario TEXT NOT NULL, acesso TEXT NOT NULL,
        estado TEXT NOT NULL, conectado_em TEXT NOT NULL, conferido_em TEXT NOT NULL)""")
    # sobras apagadas em 23/12/2026: os comentarios do video gravado (sairam
    # em 04/12) e as duas tabelas vazias do YouTube Analytics, que nunca foram
    # usadas
    for t in ("comentario_top", "analytics_retencao", "analytics_dimensao"):
        con.execute(f"DROP TABLE IF EXISTS {t}")
    con.commit()


def pid(canal_autor_id: str) -> str:
    """Pseudonimo estavel do autor. Fronteira de dado pessoal do sistema."""
    return hashlib.sha256(
        (canal_autor_id + config.PID_SALT).encode("utf-8")
    ).hexdigest()


# ---------------------------------------------------------------- canal e live

def upsert_canal(con, canal_id, nome, handle=None, inscritos=None):
    con.execute(
        """INSERT INTO canal (canal_id, nome, handle, inscritos, atualizado_em)
           VALUES (?,?,?,?,?)
           ON CONFLICT(canal_id) DO UPDATE SET
             nome=excluded.nome,
             handle=COALESCE(excluded.handle, canal.handle),
             inscritos=COALESCE(excluded.inscritos, canal.inscritos),
             atualizado_em=excluded.atualizado_em""",
        (canal_id, nome, handle, inscritos, agora()),
    )


def upsert_live(con, video_id, canal_id, **campos):
    con.execute(
        "INSERT OR IGNORE INTO live (video_id, canal_id, criado_em) VALUES (?,?,?)",
        (video_id, canal_id, agora()),
    )
    if campos:
        campos = {k: v for k, v in campos.items() if v is not None}
        if campos:
            sets = ", ".join(f"{k}=?" for k in campos)
            con.execute(
                f"UPDATE live SET {sets} WHERE video_id=?",
                (*campos.values(), video_id),
            )


def get_live(con, video_id):
    return con.execute("SELECT * FROM live WHERE video_id=?", (video_id,)).fetchone()


# ---------------------------------------------------------------- autores

def registrar_autor(con, canal_autor_id, nome_exibicao, url_foto, video_id, papeis):
    autor_pid = pid(canal_autor_id)
    ts = agora()
    expurgo = (
        datetime.now(timezone.utc) + timedelta(days=config.RETENCAO_IDENTIDADE_DIAS)
    ).isoformat(timespec="seconds")

    con.execute(
        """INSERT INTO autor_identidade
             (autor_pid, canal_autor_id, nome_exibicao, url_foto, coletado_em, expurgar_em)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(autor_pid) DO UPDATE SET nome_exibicao=excluded.nome_exibicao""",
        (autor_pid, canal_autor_id, nome_exibicao, url_foto, ts, expurgo),
    )
    con.execute(
        """INSERT INTO autor (autor_pid, primeira_msg_em, ultima_msg_em)
           VALUES (?,?,?)
           ON CONFLICT(autor_pid) DO UPDATE SET ultima_msg_em=excluded.ultima_msg_em""",
        (autor_pid, ts, ts),
    )
    con.execute(
        """INSERT INTO autor_papel_live
             (autor_pid, video_id, is_dono, is_moderador, is_membro,
              membro_desde_meses, is_verificado)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(autor_pid, video_id) DO UPDATE SET
             is_moderador=MAX(autor_papel_live.is_moderador, excluded.is_moderador),
             is_membro=MAX(autor_papel_live.is_membro, excluded.is_membro),
             membro_desde_meses=COALESCE(excluded.membro_desde_meses,
                                         autor_papel_live.membro_desde_meses)""",
        (
            autor_pid, video_id,
            int(papeis.get("dono", False)),
            int(papeis.get("moderador", False)),
            int(papeis.get("membro", False)),
            papeis.get("membro_meses"),
            int(papeis.get("verificado", False)),
        ),
    )
    return autor_pid


def registrar_identidade(con, canal_autor_id, nome_exibicao):
    """
    Pseudonimo de quem aparece fora do chat (autor de comentario do video).
    Mesma fronteira de dado pessoal do chat: o nome fica so em
    autor_identidade, com o mesmo expurgo programado.
    """
    autor_pid = pid(canal_autor_id)
    expurgo = (
        datetime.now(timezone.utc) + timedelta(days=config.RETENCAO_IDENTIDADE_DIAS)
    ).isoformat(timespec="seconds")
    con.execute(
        """INSERT INTO autor_identidade
             (autor_pid, canal_autor_id, nome_exibicao, url_foto, coletado_em, expurgar_em)
           VALUES (?,?,?,NULL,?,?)
           ON CONFLICT(autor_pid) DO UPDATE SET nome_exibicao=excluded.nome_exibicao""",
        (autor_pid, canal_autor_id, nome_exibicao, agora(), expurgo),
    )
    return autor_pid


# ---------------------------------------------------------------- mensagens

def inserir_mensagem(con, m):
    cur = con.execute(
        """INSERT OR IGNORE INTO mensagem
             (msg_id, video_id, autor_pid, publicado_em, offset_segundos,
              tipo, texto, moeda, valor_micros, tier, coletado_em, bruto)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            m["msg_id"], m["video_id"], m["autor_pid"], m["publicado_em"],
            m["offset_segundos"], m["tipo"], m["texto"], m["moeda"],
            m["valor_micros"], m["tier"], agora(), m.get("bruto"),
        ),
    )
    return cur.rowcount == 1


def consolidar_autores(con, video_id):
    """Recalcula contadores agregados de autor a partir do dado bruto."""
    con.execute(
        """UPDATE autor SET
             msgs_totais = (SELECT COUNT(*) FROM mensagem m
                            WHERE m.autor_pid = autor.autor_pid),
             doacoes_micros = (SELECT COALESCE(SUM(valor_micros),0) FROM mensagem m
                               WHERE m.autor_pid = autor.autor_pid),
             lives_participadas = (SELECT COUNT(DISTINCT video_id) FROM mensagem m
                                   WHERE m.autor_pid = autor.autor_pid)
           WHERE autor_pid IN (SELECT DISTINCT autor_pid FROM mensagem
                               WHERE video_id = ?)""",
        (video_id,),
    )
    # Perfil e classificacao de comportamento, nunca de pessoa.
    con.execute(
        """UPDATE autor SET perfil = CASE
             WHEN doacoes_micros > 0 THEN 'doador'
             WHEN lives_participadas >= 5 THEN 'fiel'
             WHEN lives_participadas >= 2 THEN 'recorrente'
             ELSE 'novo' END
           WHERE autor_pid IN (SELECT DISTINCT autor_pid FROM mensagem
                               WHERE video_id = ?)""",
        (video_id,),
    )


# ---------------------------------------------------------------- audiencia

def inserir_snapshot(con, video_id, offset_seg, espectadores, views, likes):
    con.execute(
        """INSERT OR IGNORE INTO snapshot_audiencia
             (video_id, coletado_em, offset_segundos, espectadores,
              views_acumuladas, likes)
           VALUES (?,?,?,?,?,?)""",
        (video_id, agora(), offset_seg, espectadores, views, likes),
    )


# ---------------------------------------------------------------- expurgo LGPD

def expurgar_identidades(con):
    """
    Apaga dado pessoal vencido. O pseudonimo e toda a analise sobrevivem.
    Este metodo e a prova pratica do argumento de privacidade da proposta.
    """
    cur = con.execute(
        """UPDATE autor_identidade
             SET canal_autor_id = 'ANON:' || autor_pid,
                 nome_exibicao = NULL,
                 url_foto = NULL,
                 anonimizado_em = ?
           WHERE expurgar_em <= ? AND anonimizado_em IS NULL""",
        (agora(), agora()),
    )
    con.commit()
    return cur.rowcount


def registrar_enquete(con, msg_id, video_id, offset_seg, poll_details):
    """
    Grava ou atualiza uma enquete do chat. O pollEvent pode reaparecer com
    a contagem atualizada enquanto a votacao esta aberta, entao o insert e
    idempotente e a ultima leitura vence.
    """
    import json
    meta = (poll_details or {}).get("metadata") or {}
    opcoes = []
    total = 0
    for o in meta.get("options", []) or []:
        votos = o.get("tally")
        votos = int(votos) if votos is not None else None
        opcoes.append({"texto": o.get("optionText"), "votos": votos})
        total += votos or 0
    con.execute(
        """INSERT INTO enquete (enquete_id, video_id, offset_segundos, pergunta,
                                status, opcoes, total_votos, bruto, coletado_em)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(enquete_id) DO UPDATE SET
             pergunta=COALESCE(excluded.pergunta, enquete.pergunta),
             status=COALESCE(excluded.status, enquete.status),
             opcoes=COALESCE(excluded.opcoes, enquete.opcoes),
             total_votos=MAX(COALESCE(excluded.total_votos,0),
                             COALESCE(enquete.total_votos,0)),
             bruto=excluded.bruto,
             atualizado_em=excluded.coletado_em""",
        # status ('active'/'closed') vem fora de metadata no pollDetails
        (msg_id, video_id, offset_seg, meta.get("questionText"),
         (poll_details or {}).get("status") or meta.get("status"), json.dumps(opcoes, ensure_ascii=False),
         total or None, json.dumps(poll_details, ensure_ascii=False), agora()),
    )
