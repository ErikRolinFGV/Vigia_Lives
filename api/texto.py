"""
Analise do texto do chat. Roda inteira no backend, sem modelo e sem rede:
o texto das mensagens nunca sai daqui (nem para o dossie, nem para o link
publico).

E heuristica de proposito, e a tela diz isso: tom por lexico, idioma por
palavras funcionais, pergunta por ponto de interrogacao. Barato, auditavel
e reprocessavel. Uma camada com modelo pode entrar depois, gravando em
analise_mensagem com outro `modelo` ao lado desta.
"""
import re
import unicodedata
from collections import Counter
from functools import lru_cache

from collector.report import RE_SHORTCODE, STOPWORDS

MODELO = "lexico-v1"

# Bandeira = par de indicadores regionais; o resto, um pictograma com
# variacao, tom de pele e sequencias ZWJ opcionais.
RE_EMOJI = re.compile(
    "(?:[\U0001F1E6-\U0001F1FF]{2})"
    "|(?:[\U0001F300-\U0001FAFF☀-➿⭐⭕←-⇿]"
    "[️\U0001F3FB-\U0001F3FF]?"
    "(?:‍[\U0001F300-\U0001FAFF☀-➿][️\U0001F3FB-\U0001F3FF]?)*)"
)
RE_PALAVRA = re.compile(r"[^\W\d_]{3,}", re.UNICODE)
RE_RISO = re.compile(r"^(k{3,}|(ha){2,}h?|(ja){2,}j?|(rs){2,}|(he){2,}h?|lol+)$")
RE_CURTA = re.compile(r"\b\w{1,2}\b")


@lru_cache(maxsize=65536)
def sem_acento(t):
    # texto so ASCII nao tem acento: e quase todo o chat, e a pagina de uma live
    # de 65 mil mensagens chamava isto 861 mil vezes (11/12/2026). As palavras
    # se repetem ("gol", "vamos"): o cache responde o resto.
    if t.isascii():
        return t
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


def limpar(texto):
    """Texto sem shortcodes de emoji do YouTube."""
    return RE_SHORTCODE.sub(" ", texto or "")


def palavras(texto):
    """Palavras com significado: sem stopword, sem risada, sem emoji."""
    saida = []
    for p in RE_PALAVRA.findall(limpar(texto)):
        b = p.lower()
        if sem_acento(b) in STOPWORDS or RE_RISO.match(b):
            continue
        saida.append(b)
    return saida


def emojis(texto):
    """Emojis unicode e emojis do proprio YouTube (":hand-pink-waving:")."""
    t = texto or ""
    return RE_EMOJI.findall(t) + RE_SHORTCODE.findall(t)


# ---------------------------------------------------------------- idioma

FUNCIONAIS = {
    "pt": set("que nao não de do da dos das em um uma pra para com por isso esse essa você voce vc muito tá ta é eh ele ela foi vai tem mais mas meu minha agora aqui galera jogo kkk kkkk".split()),
    "es": set("que el los las del por para con una muy pero esto este esta está como más mas gracias hola jaja jajaja vamos partido hermano usted ustedes".split()),
    "en": set("the and you is are this that what for with was have not but lol game go good nice love omg wow they".split()),
}
NOMES_IDIOMA = {"pt": "Português", "es": "Espanhol", "en": "Inglês", "outros": "Outros"}


def idioma(texto):
    """
    'pt', 'es', 'en', 'outros' ou None (curta demais para dizer). Conta
    palavras funcionais de cada lingua; empate ou nenhuma = indeterminado.
    """
    t = limpar(texto)
    ps = [p.lower() for p in RE_PALAVRA.findall(t)] + [p.lower() for p in RE_CURTA.findall(t)]
    if len(ps) < 2:
        return None
    pontos = {k: sum(1 for p in ps if p in v) for k, v in FUNCIONAIS.items()}
    melhor = max(pontos, key=pontos.get)
    vals = sorted(pontos.values(), reverse=True)
    if vals[0] == 0:
        # "BRASIL BRASIL VAMOS" nao tem palavra funcional de lingua nenhuma:
        # e indeterminado, nao "outro idioma"
        return None
    if vals[0] == vals[1]:
        # "que" e "de" sao das duas linguas: no empate, o chat e brasileiro
        return "pt" if pontos["pt"] == vals[0] else None
    return melhor


# ---------------------------------------------------------------- tom

POSITIVAS = set(sem_acento(p) for p in """
gol gool goool gooool golaço golaco lindo linda lindas lindo maravilha maravilhosa maravilhoso
incrivel incrível top demais show perfeito perfeita parabens parabéns orgulho amo amei
boa bom otimo ótimo otima ótima excelente brabo braba craque monstra monstro genial
vamos vamo bora vai vaaai obrigado obrigada valeu feliz alegria emocionante sensacional
fenomenal espetacular sucesso campeao campeã campea vitoria vitória ganhamos massa
""".split())
NEGATIVAS = set(sem_acento(p) for p in """
horrivel horrível ridiculo ridícula ridiculo pessimo péssimo pessima péssima lixo vergonha
vergonhoso roubado roubo roubada ladrao ladrão absurdo absurda raiva odeio odio ódio chato
chata ruim fraco fraca fraquinho errado erro merda porcaria nojo nojento triste tristeza
perdemos derrota desastre palhaçada palhacada vexame cagada lamentavel lamentável injusto
injustiça injustica mentira mentiroso burro burra incompetente cai caiu travou travando
""".split())
EMOJI_POS = set("😍🥰😁😀😃😄😊🙌👏🔥❤💛💚💙💜🤩🥳🎉⚽🏆✨💪😎👍🙏🇧🇷")
EMOJI_NEG = set("😡🤬😠👎😤💩😒🙄😞😢😭🤮🤢")


def tom(texto):
    """'positivo', 'negativo' ou 'neutro', por contagem de lexico."""
    t = texto or ""
    ps = [sem_acento(p.lower()) for p in RE_PALAVRA.findall(limpar(t))]
    pos = sum(1 for p in ps if p in POSITIVAS)
    neg = sum(1 for p in ps if p in NEGATIVAS)
    if not t.isascii():  # emoji nunca e ASCII
        pos += sum(1 for c in t if c in EMOJI_POS)
        neg += sum(1 for c in t if c in EMOJI_NEG)
    if pos > neg:
        return "positivo"
    if neg > pos:
        return "negativo"
    return "neutro"


# ---------------------------------------------------------------- perguntas

def pergunta(texto):
    """Forma normalizada da pergunta, para agrupar repeticoes; None se nao e."""
    t = limpar(texto).strip()
    if "?" not in t:
        return None
    t = t.split("?")[0] + "?"
    n = sem_acento(t.lower())
    n = re.sub(r"[^\w\s?]", " ", n)
    n = re.sub(r"\s+", " ", n).strip()
    return n if len(n) >= 8 else None


# ---------------------------------------------------------------- marcas

# Marcas que costumam aparecer em transmissao esportiva e de noticia no
# Brasil. Lista editavel: citacao e contada por palavra inteira. Vivo e
# Claro ficam de fora de proposito: "ao vivo" e "claro" sao portugues comum
# e encheriam a contagem de falso positivo.
MARCAS = [
    "Nike", "Adidas", "Puma", "Umbro", "Guaraná Antarctica", "Brahma", "Skol", "Heineken",
    "Ambev", "Itaú", "Bradesco", "Santander", "Nubank", "Mercado Livre", "Mercado Pago",
    "Betano", "Bet365", "Superbet", "Sportingbet", "KTO", "Pixbet", "Estrela Bet", "Blaze",
    "Coca-Cola", "Pepsi", "McDonald's", "iFood", "Amazon",
    "Netflix", "Globo", "SporTV", "Sportv", "Shopee", "Magalu", "Casas Bahia", "Volkswagen",
]
_RE_MARCAS = [(m, re.compile(r"(?<!\w)" + re.escape(sem_acento(m.lower())) + r"(?!\w)")) for m in MARCAS]
# todas juntas: a mensagem sem marca nenhuma (quase todas) sai com uma busca so
_RE_ALGUMA = re.compile(r"(?<!\w)(?:" + "|".join(re.escape(sem_acento(m.lower())) for m in MARCAS) + r")(?!\w)")


def marcas(texto):
    t = sem_acento((texto or "").lower())
    if not _RE_ALGUMA.search(t):
        return []
    vistas = []
    for nome, rx in _RE_MARCAS:
        canonico = "SporTV" if nome.lower() == "sportv" else nome
        if rx.search(t) and canonico not in vistas:
            vistas.append(canonico)
    return vistas


def contar_palavras(listas, n=12):
    """
    Conta palavras juntando grafias com e sem acento ("canadá" e "canada")
    e mostra a forma mais usada.
    """
    total, formas = Counter(), {}
    for ps in listas:
        for p in ps:
            k = sem_acento(p)
            total[k] += 1
            formas.setdefault(k, Counter())[p] += 1
    return [(formas[k].most_common(1)[0][0], v) for k, v in total.most_common(n)]


# ---------------------------------------------------------------- titulo das lives
# O titulo do YouTube vem em caixa alta ("AO VIVO: BTS NO BRASIL | ..."). As
# telas, os relatorios e a Fama o escrevem do mesmo jeito: apelido() em
# web/src/lib/format.ts segue estas regras (mude os dois juntos). Antes, o
# relatorio usava str.title() ("Premiacao Do Paulistao", "Marcondes E Joao") e
# as telas perdiam siglas e marcas ("Bts", "Cazetv", "Laliga") (25/12/2026).
MINUSCULAS = set("""de da do das dos e em na no nas nos o a os as um uma com para pra pras por pela pelo pelas
    pelos ao aos à às sem é que vs di""".split())
SIGLAS = set("""FIFA UEFA CBF CNN PSG LDU VAR RB NBA NFL UFC EUA CPI STF TSE ONU OAB PIB PEC INSS IBGE PT PL ATP WTA
    TAFC GTA MMA ESPN WWE TV VOD NEC OFI CEO II III IV VII VIII""".split())
GRAFIA = {"cazétv": "CazéTV", "laliga": "LaLiga", "youtube": "YouTube", "tiktok": "TikTok"}
# sem vogal, mas nao sao siglas
ABREVIATURAS = {"dr", "sr", "sra", "jr", "vs", "km", "kg"}
_VOGAL = re.compile(r"[aeiouyáéíóúâêôãõàü]")
_PONTAS = re.compile(r"^(\W*)(.*?)(\W*)$", re.S)


def _sigla(low):
    """"BTS", "FC", "CR7"; "20h" e "Dr" nao."""
    return low.upper() in SIGLAS or (sum(c.isalpha() for c in low) >= 2 and low.isalnum() and not _VOGAL.search(low)
                                     and low not in ABREVIATURAS)


def _palavra(w, maiuscula, apos_sigla=False):
    pre, nucleo, pos = _PONTAS.match(w).groups()
    low = nucleo.lower()
    if low in GRAFIA:
        nucleo = GRAFIA[low]
    elif _sigla(low) or (low == "vi" and apos_sigla):  # "GTA VI", mas "Já Vi"
        nucleo = nucleo.upper()
    elif low in MINUSCULAS and not maiuscula and not pre:
        nucleo = low
    else:  # "Saint-Germain", "Athletico-PR"
        nucleo = "-".join(x.upper() if x and _sigla(x) else x[:1].upper() + x[1:] for x in low.split("-"))
    return pre + nucleo + pos


def titulo_bonito(s):
    """"COPA DO MUNDO DE ESQUI | X" -> "Copa do Mundo de Esqui | X", com siglas e marcas na grafia certa."""
    s = re.sub(r"\s+[xX]\s+", " × ", (s or "").strip())
    out, maiuscula = [], True
    for w in s.split():
        ant = _PONTAS.match(out[-1]).group(2) if out else ""
        out.append(w if w == "×" else _palavra(w, maiuscula, len(ant) >= 2 and ant.isupper()))
        # depois de fim de frase, do "×" ou de um travessao, a palavra seguinte abre com maiuscula
        maiuscula = w in ("×", "-", "–", "—", "·", "|") or w[-1:] in "!?:."
    return " ".join(out)


def renomear(obj, chaves=("nome", "live", "de", "para", "lives"), trocas=None):
    """
    Os nomes de live guardados nos relatorios de antes de 25/12/2026 sairam de
    str.title() ("Flamengo × Estudiantes De La Plata", "Psg"): a leitura os
    escreve como as telas, e a mesma troca vale no texto da Fama. So muda o
    texto que esta exatamente no jeito de str.title(), para nao mexer no nome
    que a pessoa deu a uma parte. Devolve {antigo: novo}.
    """
    trocas = {} if trocas is None else trocas
    def nome(v):
        if v == v.title().replace(" X ", " × "):
            novo = titulo_bonito(v)
            if novo != v:
                trocas[v] = novo
                return novo
        return v
    def anda(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k in chaves and isinstance(v, str):
                    o[k] = nome(v)
                elif k in chaves and isinstance(v, list) and all(isinstance(x, str) for x in v):
                    o[k] = [nome(x) for x in v]
                else:
                    anda(v)
        elif isinstance(o, list):
            for x in o:
                anda(x)
    anda(obj)
    return trocas


def trocar_no_texto(obj, trocas):
    """Aplica {antigo: novo} de renomear() em todo texto de obj (o mais longo primeiro)."""
    if not trocas:
        return obj
    ordem = sorted(trocas, key=len, reverse=True)
    def t(s):
        for a in ordem:
            s = s.replace(a, trocas[a])
        return s
    if isinstance(obj, str):
        return t(obj)
    if isinstance(obj, dict):
        return {k: trocar_no_texto(v, trocas) for k, v in obj.items()}
    if isinstance(obj, list):
        return [trocar_no_texto(x, trocas) for x in obj]
    return obj


# o que o prefixo tirado do titulo diz e o nome precisa guardar: o mesmo jogo passa
# com narracao, com som ambiente e, depois, completo (30/12/2026)
_PREFIXO = re.compile(r"^\s*(AO VIVO|JOGO COMPLETO)?\s*(\([^)]*\))?\s*:\s*", re.I)
_MARCAS = (("SOM AMBIENTE", "som ambiente"), ("JOGO COMPLETO", "jogo completo"))


def nome_live(titulo):
    """O nome curto da live, como nas telas (lib/format.ts apelido): o trecho antes do "|", sem "AO VIVO:"."""
    s = (titulo or "").split("|")[0]
    m = _PREFIXO.match(s)
    if not m:
        return titulo_bonito(s)
    marca = next((nome for chave, nome in _MARCAS if chave in m.group(0).upper()), None)
    return titulo_bonito(s[m.end():]) + (f" ({marca})" if marca else "")
