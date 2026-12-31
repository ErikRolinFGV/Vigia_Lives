"""
O tipo de cada live, lido do titulo (30/12/2026): jogo, outro esporte,
programa, reprise ou som ambiente. Uma "live tipica" que mistura tudo nao
descreve nenhuma: na CazeTV dava 18,9 mil de pico, e um jogo narrado tem mais
de 100 mil. As medianas (pagina do canal, relatorio do mes), o grupo de
"parecidas" do relatorio e o filtro do Acervo usam estes tipos.

E regra de titulo, sem modelo: barata, igual em toda tela e facil de conferir.
A ordem importa: o som ambiente e a reprise de um jogo tambem dizem "A X B".
"""
import re
import statistics

from .texto import sem_acento

# um tipo precisa disto de lives inteiras para ter mediana (relatorio_mes.MIN_LIVES e canais.TIPICA_MIN usam este)
MIN_TIPICA = 5

# tipo -> (uma, varias, "num jogo tipico"), na ordem em que as telas mostram
NOMES = {
    "jogo": ("Jogo", "Jogos", "jogo típico"),
    "esporte": ("Outro esporte", "Outros esportes", "live típica de outros esportes"),
    "programa": ("Programa", "Programas e outras", "programa típico"),
    "reprise": ("Reprise", "Reprises e compactos", "reprise típica"),
    "som_ambiente": ("Som ambiente", "Som ambiente", "live típica com som ambiente"),
}

_REPRISE = re.compile(r"\bREPRISES?\b|\bCOMPACTO\b|\bREVEJA\b|\bVEJA COMO FOI\b|\bJOGO COMPLETO\b|\bMELHORES MOMENTOS\b")
# "BARCELONA 3 X 3 REAL MADRID 2006/07": o placar no titulo e de jogo que ja acabou
_PLACAR = re.compile(r"\b\d{1,2} X \d{1,2}\b")
_AO_VIVO = re.compile(r"\bAO VIVO\b|\bLIVE\b")
# o que vem antes e depois do jogo, mesmo com o confronto no titulo
_EM_VOLTA = re.compile(r"\bESQUENTA\b|\bPRE[- ]JOGO\b|\bPOS[- ]JOGO\b|\bTREINO\b|\bCOLETIVA\b|\bSORTEIO\b|\bPREMIACAO\b")
_ESPORTE = re.compile(
    r"\b(?:ESQUI|SNOWBOARD|JUDO|WTT|TENIS|ATP|WTA|GINASTICA|HANDEBOL|VOLEI|VOLEIBOL|BASQUETE|NBA|NBB|NFL|MLB|NHL|"
    r"SURFE?|WSL|SKATE|ATLETISMO|NATACAO|MMA|UFC|BOXE|FORMULA 1|F1|STOCK CAR|MOTOGP|CICLISMO|RUGBY|BADMINTON|HIPISMO|"
    r"CANOAGEM|TRIATLO|PATINACAO|HOQUEI|BEISEBOL|TAEKWONDO|KARATE|ESGRIMA|POLO AQUATICO)\b")
# o confronto e o proprio nome da live, nao uma frase com exclamacao ("PSG X MAMELODI NA GRANDE FINAL!")
_CONFRONTO = re.compile(r"^[^!?]{2,40} X [^!?]{2,40}$")


def tipo(titulo):
    """O tipo da live pelo titulo do YouTube (ou pelo nome que a pessoa deu a uma parte)."""
    t = re.sub(r"\s+", " ", sem_acento(titulo or "").upper().replace("×", "X")).strip()
    if "SOM AMBIENTE" in t:
        return "som_ambiente"
    if _REPRISE.search(t) or _PLACAR.search(t):
        return "reprise"
    if _EM_VOLTA.search(t):
        return "programa"
    if _AO_VIVO.search(t) and _ESPORTE.search(t):
        return "esporte"
    nome = re.sub(r"^\W*AO VIVO\W*", "", t.split("|")[0]).strip()
    return "jogo" if _CONFRONTO.match(nome) else "programa"


def medianas(fs, chaves):
    """
    A mediana de cada numero das fichas `fs`; None quando menos de dois tercos
    delas tem o numero. O pos-jogo e o compacto emendados no link nao tem pico nem
    visualizacoes proprios (trechos.heranca, ficha.DO_VIDEO): sem isto a
    reprise tipica tinha pico menor que a media.
    """
    out = {}
    for k in chaves:
        vals = [f["valores"][k] for f in fs if f["valores"].get(k) is not None]
        out[k] = statistics.median(vals) if vals and 3 * len(vals) >= 2 * len(fs) else None
    return out


def por_tipo(fs, chaves):
    """
    A live tipica de cada tipo com MIN_TIPICA lives ou mais, na ordem de NOMES.
    `fs`: so lives acompanhadas inteiras (parcial mede so a janela).
    """
    grupos = {t: [f for f in fs if f["tipo"] == t] for t in NOMES}
    return [{"tipo": t, "nome": NOMES[t][1], "n": len(xs), "medianas": medianas(xs, chaves)}
            for t, xs in grupos.items() if len(xs) >= MIN_TIPICA]


def principal(fs):
    """
    O tipo que representa o canal: jogo quando ha MIN_TIPICA deles, senao o mais
    frequente. None = um tipo so (ou nenhum com lives bastantes): fica a live
    tipica do canal, sem falar de tipo.
    """
    n = {t: sum(1 for f in fs if f["tipo"] == t) for t in NOMES}
    if sum(1 for x in n.values() if x) < 2:
        return None
    if n["jogo"] >= MIN_TIPICA:
        return "jogo"
    maior = max(n, key=n.get)
    return maior if n[maior] >= MIN_TIPICA else None
