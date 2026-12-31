"""
Fama: a assistente de IA da Lively (plano Empresarial e admin).

Roda dentro da API da Lively: o vai e volta entre a pergunta, as ferramentas
e a resposta e o tool runner do SDK da Anthropic, e as ferramentas leem o
banco com as permissoes da conta que perguntou.

Regras combinadas com o Erik (20/10, 01/12 e 04/12/2026):
  - Nenhuma ferramenta devolve quem escreveu (autor, pseudonimo, nome, @).
  - Numeros agregados, com uma excecao desde 04/12: para o "porque" de um
    momento, mensagens_do_momento traz uma amostra do TEXTO escrito naquela
    janela (secoes.amostra_momento), sem autor. A Fama resume o assunto e
    da o link do momento para a pessoa conferir.
  - Todo numero da resposta vem de uma ferramenta. As fontes mostradas na
    tela saem das chamadas feitas, nao do texto do modelo.
  - Conversas ficam no banco da Lively e somem em 30 dias (politica do
    YouTube); fama_uso guarda so tokens e custo.
"""
import json
import math
import os
from contextlib import closing
from datetime import datetime, timedelta, timezone

try:
    import anthropic
    from anthropic import beta_tool
    from anthropic.lib.tools import ToolError
except ImportError:  # extra [llm] nao instalado: a API sobe e a Fama fica desligada
    anthropic = None

from collector import db, yt

from . import ficha, guia, marcados, secoes, texto, tipos, trechos
from .escopo import Escopo, base
from .transmissoes import serie as serie_live

MODELO = os.environ.get("FAMA_MODELO", "claude-sonnet-5-5")
ESFORCO = os.environ.get("FAMA_ESFORCO", "medium")
TETO_DIA_USD = float(os.environ.get("FAMA_TETO_DIA_USD", "5"))
# creditos por conta por mes (o admin nao tem limite). Pergunta custa 1 e
# comparacao 2: no teste de 01/12 a pergunta media saiu US$ 0,015, e 300
# creditos ~ US$ 4,50/mes. O Erik preferiu "creditos" a "perguntas" (01/12):
# e a unidade que a pessoa ve. Gerar relatorio nao gasta credito desde
# 08/12/2026 (custa ~US$ 0,03): e a entrega principal; RELATORIOS_DIA segura o gasto.
LIMITE_MES = int(os.environ.get("FAMA_LIMITE_MES", "300"))
# o relatorio do mes chega sozinho e tambem nao gasta (api/relatorio_mes.py, 09/12/2026)
CREDITOS = {"pergunta": 1, "relatorio": 0, "comparacao": 2, "relatorio_mes": 0}
RELATORIOS_DIA = int(os.environ.get("FAMA_RELATORIOS_DIA", "20"))
MAX_LIVES = 4
MAX_VOLTAS = 10
GUARDA_DIAS = 30
BRT = timezone(timedelta(hours=-3))  # o Brasil nao tem horario de verao desde 2019

# US$ por milhao de tokens: entrada, saida, leitura de cache, escrita de cache (5 min)
PRECOS = {"claude-sonnet-5-5": (2.0, 10.0, 0.10, 2.50)}


def desligada():
    """Por que a Fama nao pode rodar nesta maquina (None = pode)."""
    if anthropic is None:
        return "A Fama está desligada: falta instalar o pacote anthropic (pip install -e \".[llm]\")."
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return "A Fama está desligada: falta a ANTHROPIC_API_KEY no .env."
    return None


def pode(e: Escopo):
    """A Fama faz parte do plano Empresarial; o admin usa para testar."""
    return e.admin or (e.papel == "usuario" and e.plano == "empresarial")


# ---------------------------------------------------------------- instrucoes

SISTEMA = """Você é a Fama, a assistente da Lively. A Lively acompanha lives do YouTube enquanto estão no ar: audiência minuto a minuto, o chat em números agregados e os momentos em que o chat reagiu ou a audiência caiu.

Quem pergunta usa a Lively para entender as próprias lives e quase nunca sabe estatística. Responda em português do Brasil, em linguagem simples:
- Dê a resposta na primeira frase. Depois, só os números que a sustentam. Detalhe só se pedirem.
- Seja curta: até 100 palavras, a menos que a pessoa peça mais. Uma resposta curta e certa vale mais que uma longa e completa. No máximo 3 parágrafos curtos ou uma lista de até 5 itens; nada de tabelas.
- Links de momentos: no máximo 2, os que mais ajudam.
- Horários: use o relógio de Brasília (o campo "hora" das ferramentas), por exemplo "às 21h32". Use o tempo de live ("aos 1:02") só quando ajudar.

Números:
- Todo número da resposta precisa ter vindo de uma ferramenta nesta conversa. Nunca estime nem complete um número que não veio.
- Se faltar dado, ou a live tiver sido acompanhada em parte (campo "parcial" verdadeiro ou "acompanhada" abaixo de 90%), diga isso.
- Use as palavras do app: a live é acompanhada (nunca "coletada" nem "ouvida"), acompanhada em parte, perdida, marcada ou não marcada; o canal é acompanhado; o limite diário do YouTube é a capacidade, em % do dia; um link dividido tem partes.
- Para dizer se algo foi melhor ou pior, compare com lives parecidas: mesmo canal e mesmo "tipo" (jogo com jogo, nunca jogo com programa, reprise ou som ambiente), de preferência jogos da mesma competição (o trecho do título depois do primeiro "|") ou com os mesmos times. Diga com quais lives comparou. As posições da ferramenta ficha ajudam.
- Uma parte com "recebeu" (na ficha, "Recebeu da parte anterior") começou com o público do que passava antes no mesmo link, e a audiência não passou disso: ela não tem pico. Diga "recebeu 489 mil pessoas da parte anterior", nunca "pico" nem que ela atraiu esse público. As visualizações são do vídeo inteiro e ficam só na parte de maior audiência dele.
- "Espectadores que escreveram" (pessoas que escreveram ÷ pico; a antiga "participação") não aparece em nenhuma tela da Lively. Só fale dele se perguntarem: diga como "1 a cada N" (N = pico ÷ pessoas que escreveram) e explique em uma frase.
- Uma hipótese só entra se os números a sustentarem (por exemplo, a audiência de um canal rival subindo enquanto a da live cai) e precisa ser chamada de hipótese.

Chat:
- Você nunca sabe quem escreveu, só o que foi escrito. As outras ferramentas trazem números do chat: quantidades, palavras e emojis mais frequentes, tom calculado por regras.
- Quando perguntarem o que disseram ou por que algo aconteceu num momento (um pico, uma queda ou um horário), use mensagens_do_momento e diga o assunto em uma frase, por exemplo "pelo chat, a torcida reagia à eliminação nos pênaltis".
- É uma amostra: apresente como o que o chat dizia, não como fato do jogo. Se ela não deixar o assunto claro, diga isso.
- Resuma com as suas palavras: não copie mensagens, não repita ofensas e não fale de quem escreveu.
- Junto do assunto, dê o link do momento para a pessoa assistir e conferir.

Momentos marcados:
- A pessoa pode marcar os próprios momentos numa live, com nome, descrição e, às vezes, o fim (por exemplo "Entrada do anúncio"). Quando a pergunta falar de um deles, use momentos_marcados: o nome e a descrição dizem o que a pessoa viu ali; os números dizem o que a audiência e o chat fizeram, comparados com os 10 minutos antes e depois. Para o assunto do chat no intervalo, use mensagens_do_momento com minuto e ate_minuto.
- A descrição é da pessoa: não a trate como dado medido pela Lively.

Escopo:
- Use as lives escolhidas pela pessoa. Se precisar de outra, procure com listar_lives; você só enxerga as lives desta conta.
- Para dúvidas sobre como usar a Lively ou o que um número significa, use a ferramenta ajuda.
- Fora disso (assuntos que não são as lives nem a Lively), diga em uma frase que só ajuda com isso."""

AJUDA_TELAS = """Onde fica cada coisa no app
- Menu lateral, nesta ordem: Início (com um número em vermelho: quantas lives a Lively está acompanhando agora), Canais, Agenda, Acervo, Comparar, Relatórios (só com a Fama), Guia e, para o admin, Sistema. No pé do menu, em todas as páginas, a capacidade de hoje em % com a barra (leva à Agenda; fica vermelha e avisa quando algum dia passa da capacidade), com a Fama os créditos da Fama do mês (abre a aba "Créditos" do painel da Fama) e o estado da Lively.
- Início: a página principal, com as lives da pessoa pela ordem do tempo. No topo, os atalhos "Acompanhar canal", "Acompanhar live pelo link", "Comparar lives" e "Perguntar à Fama" (só com a Fama). Depois, três listas: "No ar agora" (o que está sendo acompanhado, com o pico até agora e as mensagens, e o que está no ar sem ser acompanhado, com "Acompanhar agora"; atualiza sozinha), "Acabaram de acontecer" (as últimas lives acompanhadas, com "Abrir" e, com a Fama, "Gerar relatório" ou "Ver relatório") e "Próximas 24 h" (cada live com a chave "Acompanhar" e quanto deve usar da capacidade do dia). Numa conta que ainda não acompanhou nenhuma live, o Início mostra antes três primeiros passos: acompanhar um canal, marcar as lives e abrir a primeira live acompanhada. O antigo "Ao vivo" virou a lista "No ar agora".
- Canais: os canais acompanhados e quantos o plano permite ("5 de 10 canais do plano"). Em "+ Acompanhar canal", a pessoa digita o nome do canal e escolhe entre as sugestões do YouTube (ou cola o @ ou o link). Antes de acompanhar, a Lively mostra o canal encontrado, com o link para conferir no YouTube. Na página de um canal ficam o modo ("Todas as lives" ou "Só as que eu marcar"), a próxima live, "Numa live típica" (a mediana das lives acompanhadas inteiras, por tipo: Jogos, Outros esportes, Programas e outras, Reprises e compactos, Som ambiente), as maiores audiências e a lista das lives, com filtros por situação.
- Agenda: as próximas lives de todos os canais, agrupadas pelo dia da capacidade (das 5h às 5h), cada uma com a chave "Acompanhar" e quanto deve usar da capacidade do dia. No topo, a barra da capacidade de hoje e dos próximos dias: o que já foi usado, as lives marcadas da pessoa, as de outras contas (somadas, sem nome) e a leitura da agenda. "Acompanhar live pelo link" fica no Início e na Agenda.
- Acervo: todas as lives acompanhadas, com busca e filtros por canal e por tipo (Jogos, Outros esportes, Programas e outras, Reprises e compactos, Som ambiente; o tipo sai do título). Na coluna do pico, "recebeu" marca a parte que começou com o público do que passava antes no mesmo link e não passou disso. Dá para marcar até 4 e abrir o Comparar.
- Comparar (no menu; também abre pelo atalho do Início, pelo Acervo, pela página da live e pela do canal): de 2 a 4 lives lado a lado. No topo, quatro vagas, cada uma com a cor de uma live, que ficam presas ao rolar; "Escolher lives" abre a lista com busca e filtro por canal, e o × de uma vaga tira a live. Passar o mouse numa vaga acende aquela live em todos os números e gráficos. Com a lista aberta e 2 lives escolhidas, a pílula "Ver comparação", no pé da tela, leva aos resultados. Embaixo, os números de cada pilar com barras (o ponto colorido marca o maior; em cinza, o que fica fora da comparação): Audiência (pico, média, espectadores no fim, tempo até o pico), Conversa (escreveram no chat, mensagens, mensagens por minuto, mensagens por pessoa), Momentos (picos de reação, chat nos picos de reação e, quando houver, enquetes), Visualizações (em 24 h, em 7 dias e curtidas em 24 h), Apoio (só quando houver) e Quanto foi acompanhado (duração no ar, live acompanhada); uma linha sem número em nenhuma das lives não aparece, as curvas de espectadores e de mensagens por minuto (em "Valores" ou em "Forma", cada curva dividida pelo próprio máximo; passar o mouse mostra o mesmo minuto de todas) e os picos de reação no tempo. Com a Fama, "Perguntar à Fama" abre a Fama com as lives escolhidas.
- Guia: o texto de "Como a Lively funciona", acima, com um índice no topo que leva a cada seção; cada conta vê só o que vale para o plano dela. O "?" do topo abre o Guia, e "Refazer o tour" fica nele. O tour abre sozinho na primeira entrada de cada conta.
- Página de uma live: "o que aconteceu", só números e gráficos. No topo, uma faixa com 5 números: pico de espectadores, média de espectadores, escreveram no chat (pessoas diferentes que mandaram mensagem), mensagens por minuto e visualizações em 24 horas. Passar o mouse num número mostra o que ele quer dizer. "Espectadores que escreveram" (a antiga "participação") não aparece na página porque é difícil de entender: se perguntarem quantos espectadores escreveram, responda com a ficha, em "1 a cada N" (para cada N pessoas assistindo no pico, 1 escreveu no chat; N = pico ÷ pessoas que escreveram), e explique em uma frase. Ela não aparece em nenhuma tela: nem na página, nem no relatório, nem no Comparar. Depois, as seções, com um menu que acompanha a rolagem: Audiência (curva de espectadores com os momentos numerados; pico, média, ao fim, início e atraso, duração; na parte que começou com o público da anterior e não passou disso, "Recebeu da parte anterior" no lugar do pico e quanto dessa audiência ainda assistia 15 minutos depois), Conversa (mensagens por minuto; tom; palavras da live; perguntas; idiomas; recolhidos: moderação, emojis e marcas citadas), Momentos (picos de reação, quedas e recorde, cada um com as palavras que mais subiram no chat, o link para assistir e "Perguntar à Fama"; e "Marcar momento", para a pessoa guardar um momento dela com nome, descrição e, se quiser, até que horas, como "Entrada do anúncio": clica no gráfico na hora, ou arrasta para marcar o intervalo, ou digita a hora. Os marcados ficam em "Marcados por você", com "Assistir", "Perguntar à Fama", editar e apagar, e aparecem nos gráficos como bandeiras. Só a própria conta vê; o link público não mostra. Na tela de uma live sendo acompanhada, "Marcar momento" marca o agora, ou alguns minutos antes, e "Acabou" fecha o momento que ainda está acontecendo), Enquetes (quando houver: cada enquete do chat com a hora, a pergunta, os votos, todas as opções em % e "Assistir" no ponto do vídeo), Público (pessoas por quantidade de mensagens, quem escreveu uma vez, os 10% mais ativos, membros, apoio) e Depois da live (views ao fim, em +1 h, +6 h, 24 h e dias depois, curtidas, comentários e trocas de título ou thumbnail) e, por último, Quando a live mudou (quando o canal passou outra coisa no mesmo vídeo, como a CazéTV emendando um compacto ou o pós-jogo: a hora da troca, de qual transmissão para qual, quantos assistiam nos 5 min antes e nos 5 min depois, e cada parte com horário, duração, pico, média, mensagens por minuto e o link para a página dela; o botão "Ver no relatório" abre essa parte no relatório da Fama, ou "Gerar relatório" se ainda não há um com ela). A Lively divide sozinha quando o canal troca o título do link; quando não troca, ou quando a hora ficou errada, quem adicionou o canal (e o admin) marca em "Mais ▾ > Marcar quando a live mudou" ou no botão "Ajustar" da seção: clica no gráfico de audiência do link inteiro na hora da troca (ou digita a hora), pode marcar mais de uma troca e dar nome a cada parte (ex.: "Pós-jogo"), que vira o nome dela em toda a Lively. Nenhum dado é apagado: cada parte só lê o seu pedaço. "Voltar ao automático" desfaz a marcação. Quem só recebeu o canal compartilhado vê as partes, mas não muda. Nos gráficos, os momentos são círculos numerados e as enquetes, quadrados na base; clicar num deles leva ao item na seção. No fim da página, o botão "Comparar com outras lives" abre o Comparar com a live já marcada (falta escolher pelo menos mais uma). O selo ao lado do título ("78% acompanhada") diz quanto da live foi acompanhado.
- No topo da live: "Assistir no YouTube", "Compartilhar" (exporta os números em .csv ou .json, ou publica um link público, que só mostra números agregados), "Mais" ("Ver como foi ao vivo" repassa a live minuto a minuto; "Comparar com outras lives"; "Descartar live") e o relatório da Fama.
- Fora da página, só com a Fama: inscritos do canal antes e depois da live e as lives anteriores do canal. Interpretar e comparar também é com a Fama e o relatório.
- Um link do YouTube que transmitiu mais de um conteúdo (jogo e pós-jogo, por exemplo) vira partes, e cada parte tem a própria página e o próprio relatório; o relatório de cada parte tem a seção "Quando a live mudou", com as partes lado a lado e a troca. A página do link inteiro lista os relatórios das partes em "Relatórios ▾". "Ajustar quando a live mudou" muda a hora da troca e o nome das partes.
- Se a pessoa usar palavras antigas do app: "slot" é um lugar no plano (um canal), "cota" é a capacidade, "coletada" e "ouvida" são acompanhada, "parcial" e "ouvida em parte" são acompanhada em parte, "não escolhida" é não marcada e "trecho" é parte.

Relatórios
- O relatório é "o que significa", para entregar a quem não usa a Lively. Na página de uma live, "Gerar relatório" pede à Fama o relatório. No topo, o veredito contra os jogos mais parecidos do canal (os da mesma competição; sem 3 deles, os com um dos mesmos times; sem isso, todos os jogos do canal), com os nomes das lives do grupo em "Comparada com": um selo calculado pela Lively ("Melhor do grupo", "Acima do grupo", "Resultado misto", "Na média do grupo", "Abaixo do grupo" ou "Pior do grupo", pela maioria dos números e pela posição no pico e na média), a frase da Fama com a conclusão, de 3 a 5 conclusões por tema (audiência, chat, clima, público, momento, apoio, mudança), cada uma marcada como boa, ruim ou neutra (contra o grupo, a da audiência e a do chat seguem a conta da Lively), e os números principais, cada um com a diferença para a mediana do grupo (verde acima, vermelho abaixo; até 5% para qualquer lado conta como na mediana) e a posição. Depois vêm os momentos para assistir (cada um com o assunto do chat naquele minuto), audiência, chat e público (cada uma com o gráfico e, da Fama, a conclusão da seção e o que ela significa) e as ressalvas dos dados. Os números e gráficos são calculados pela Lively; a Fama escreve os textos. "Ver na live" leva de cada seção do relatório para o mesmo lugar na página da live.
- O relatório do mês chega sozinho no dia 1º, sobre o mês que fechou, com todos os canais da conta (no plano Empresarial; não gasta crédito; ninguém escolhe canal nem mês). O aviso aparece no Início até a pessoa abrir; os meses ficam em Relatórios, na lista "Do mês". Ele mostra: a frase da Fama e as conclusões do mês; a live típica de cada canal (a mediana das lives acompanhadas inteiras do tipo principal dele, o jogo quando há jogos: pico, média, mensagens por minuto, quem escreveu no chat e visualizações em 24 h); com mais de um canal, os canais lado a lado; as lives do mês da maior para a menor audiência (as 10 maiores, com "Mostrar todas"), com o link para o relatório de cada uma quando existe ("pelo menos" marca o número de uma live acompanhada em parte); por tipo de live, a mediana de cada tipo com pelo menos 5 lives; por competição, a mediana de cada competição com pelo menos 3 jogos no mês, com os nomes deles; os maiores momentos do mês (o maior pico de mensagens de cada live, os 5 maiores, com o assunto do chat) e do que o chat mais falou. Cada número é comparado com o mês anterior só quando os dois meses têm pelo menos 5 lives acompanhadas inteiras do canal, do mesmo tipo; com menos de 5 no mês, o canal aparece com as lives e os números, sem comparação e sem conclusão da Fama. Comparação entre meses usa só a live típica, nunca totais. O canal que a conta passou a acompanhar no meio do mês aparece com "acompanhado desde". "Baixar PDF" salva o relatório do mês.
- Os relatórios ficam na página "Relatórios", com as versões anteriores. Na comparação, "Comparar com outro grupo" refaz com todas as lives do canal ou com até 4 escolhidas.
- "Baixar PDF" salva o relatório; "Publicar link" cria um link público com ele, assinado com o nome da conta.

Créditos da Fama
- Cada pergunta à Fama gasta 1 crédito e cada "Comparar com outro grupo" 2; o botão mostra quanto gasta antes de clicar. Gerar relatório não gasta crédito. Os créditos do mês renovam no dia 1.
- O saldo fica no pé do menu lateral e embaixo do campo de perguntar. A aba "Créditos" do painel da Fama mostra o saldo, quanto custa cada coisa e no que os créditos do mês foram gastos.

Sua conta
- Na foto, no topo: o nome e a foto (vêm da conta Google no primeiro login e dá para trocar), o plano, os créditos da Fama e as preferências (aparência e fuso horário). O nome da conta assina os links públicos.

Planos
- O app não tem página de planos nem de preços: para mudar de plano, a pessoa fala com a equipe da Lively."""


def ajuda_texto():
    """O Guia do app (o mesmo texto da página Guia) e, depois, onde fica cada coisa."""
    return "Como a Lively funciona (o texto do Guia do app)\n\n" + guia.texto() + "\n\n" + AJUDA_TELAS


# ---------------------------------------------------------------- utilitarios

def _hora(inicio_iso, seg):
    """Relogio de Brasilia no instante `seg` segundos depois do inicio."""
    t = yt.parse_ts(inicio_iso) if inicio_iso else None
    return (t + timedelta(seconds=seg)).astimezone(BRT).strftime("%Hh%M") if t else None


def _tempo(seg):
    return f"{int(seg) // 3600}:{(int(seg) % 3600) // 60:02d}"


def _data(iso):
    t = yt.parse_ts(iso) if iso else None
    return t.astimezone(BRT).strftime("%d/%m/%Y %Hh%M") if t else None


def _json(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str)


def _rotulo(f):
    """Nome curto da live, como nas telas."""
    return texto.nome_live(f.get("titulo") or f.get("nucleo") or f["id"])


UNIDADE = {"pct": " (%)", "pct1": " (%)", "pct2": " (%)", "brl": " (R$)", "dur": " (segundos)", "x": " (vezes)"}


def _rotulos():
    """chave -> nome da metrica com a unidade, para o modelo nao perder o "%"."""
    return {m["chave"]: m["rotulo"] + UNIDADE.get(m["formato"], "") for m in ficha.definicoes()}


def custo_usd(modelo, entrada, saida, cache_lido, cache_escrito):
    pe, ps, pl, pw = PRECOS.get(modelo) or (2.0, 10.0, 0.20, 2.50)
    return (entrada * pe + saida * ps + cache_lido * pl + cache_escrito * pw) / 1e6


# ---------------------------------------------------------------- ferramentas

ROTULOS_FONTE = {
    "listar_lives": "Lista de lives", "ficha": "Ficha", "comparar": "Comparação",
    "audiencia": "Audiência minuto a minuto", "momentos": "Momentos", "concorrencia": "Concorrência",
    "chat_agregado": "Chat (números)", "pessoas_e_apoio": "Pessoas e apoio", "ajuda": "Ajuda da Lively",
    "mensagens_do_momento": "O que o chat dizia", "video_e_canal": "Vídeo e canal",
    "momentos_marcados": "Momentos marcados",
}


def ferramentas(e: Escopo):
    """As ferramentas da Fama para uma conta. Cada consulta abre a propria
    conexao: um trecho ("V~n") troca as visoes temporarias da conexao, e
    misturar trechos numa conexao so leria a janela errada."""

    def visiveis(con):
        return [f for f in ficha.todas(con) if e.live(f["id"], f["canal_id"])]

    def abrir(video_id):
        con = db.conectar(multithread=True)
        l = con.execute("SELECT canal_id FROM main.live WHERE video_id = ?", (base(video_id),)).fetchone()
        if not l or not e.live(video_id, l["canal_id"]):
            con.close()
            raise ToolError(f"Live {video_id} não existe ou não é desta conta.")
        if trechos.preparar(con, video_id) is None:
            con.close()
            raise ToolError(f"O trecho {video_id} não existe.")
        return con

    def inicio(con, video_id):
        r = con.execute("SELECT inicio_real FROM live WHERE video_id = ?", (video_id,)).fetchone()
        return r["inicio_real"] if r else None

    @beta_tool
    def listar_lives(canal: str | None = None, texto: str | None = None, desde: str | None = None,
                     ate: str | None = None, limite: int = 20) -> str:
        """Lista as lives coletadas que esta conta vê, da mais recente para a mais antiga.

        Args:
            canal: parte do nome do canal, por exemplo "CazéTV".
            texto: parte do título, por exemplo "Flamengo".
            desde: data inicial no formato AAAA-MM-DD.
            ate: data final no formato AAAA-MM-DD.
            limite: quantas lives devolver, no máximo 50.
        """
        with closing(db.conectar(multithread=True)) as con:
            fs = visiveis(con)
        if canal:
            fs = [f for f in fs if canal.lower() in (f["canal"] or "").lower()]
        if texto:
            fs = [f for f in fs if texto.lower() in (f["titulo"] or "").lower()]
        if desde:
            fs = [f for f in fs if (f["inicio"] or "") >= desde]
        if ate:
            fs = [f for f in fs if (f["inicio"] or "")[:10] <= ate]
        fs.sort(key=lambda f: f["inicio"] or "", reverse=True)
        return _json({"total": len(fs), "lives": [{
            "id": f["id"], "nome": _rotulo(f), "canal": f["canal"], "quando": _data(f["inicio"]),
            "categoria": f["categoria"], "tipo": tipos.NOMES[f["tipo"]][0].lower(), "parcial": f["parcial"], "trecho": f["trecho"],
            "pico": f["valores"].get("pico"), **({"recebeu": f["valores"]["recebeu"]} if f["valores"].get("recebeu") else {}), "mensagens": f["valores"].get("mensagens"),
        } for f in fs[:max(1, min(limite, 50))]]})

    @beta_tool(name="ficha")
    def ficha_live(video_id: str) -> str:
        """As 19 métricas de uma live e a posição dela entre as lives do mesmo canal e da mesma categoria.

        Args:
            video_id: id da live (um trecho tem o formato "VIDEO~n").
        """
        with closing(db.conectar(multithread=True)) as con:
            fs = visiveis(con)
        alvo = next((f for f in fs if f["id"] == video_id), None)
        if not alvo:
            raise ToolError(f"A live {video_id} não tem ficha (coleta não encerrada, descartada ou fora desta conta).")
        pos = ficha.posicoes(fs, alvo)
        rot = _rotulos()
        return _json({
            "id": alvo["id"], "nome": _rotulo(alvo), "canal": alvo["canal"], "quando": _data(alvo["inicio"]),
            "categoria": alvo["categoria"], "tipo": tipos.NOMES[alvo["tipo"]][0].lower(), "parcial": alvo["parcial"], "curta": alvo["curta"], "trecho": alvo["trecho"],
            "valores": {rot.get(k, k): v for k, v in alvo["valores"].items()},
            "posicoes": {rec: {"lives_comparadas": p["n"], "metricas": {
                rot.get(k, k): {"posicao": m["posicao"], "de": m["n"], "mediana": m["mediana"]}
                for k, m in p["metricas"].items()}} for rec, p in pos.items() if rec in ("canal", "categoria")},
        })

    @beta_tool
    def comparar(ids: list[str]) -> str:
        """As métricas de 2 a 4 lives lado a lado.

        Args:
            ids: os ids das lives, de 2 a 4.
        """
        ids = list(dict.fromkeys(ids))[:4]
        with closing(db.conectar(multithread=True)) as con:
            fs = {f["id"]: f for f in visiveis(con)}
        faltam = [i for i in ids if i not in fs]
        if faltam:
            raise ToolError(f"Sem ficha nesta conta: {', '.join(faltam)}.")
        rot = _rotulos()
        return _json([{"id": i, "nome": _rotulo(fs[i]), "canal": fs[i]["canal"], "quando": _data(fs[i]["inicio"]),
                       "categoria": fs[i]["categoria"], "parcial": fs[i]["parcial"],
                       "valores": {rot.get(k, k): v for k, v in fs[i]["valores"].items()}} for i in ids])

    @beta_tool
    def audiencia(video_id: str, de_minuto: int | None = None, ate_minuto: int | None = None) -> str:
        """Espectadores, mensagens por minuto e participação ao longo da live, em até 60 pontos.

        Args:
            video_id: id da live.
            de_minuto: minuto de live onde começar (0 é o início). Use para olhar um intervalo de perto.
            ate_minuto: minuto de live onde parar.
        """
        with closing(abrir(video_id)) as con:
            s = serie_live(con, video_id)
            ini = inicio(con, video_id)
        if not s:
            raise ToolError("Esta live não tem série minuto a minuto.")
        idx = [i for i, t in enumerate(s["t"])
               if (de_minuto is None or t >= de_minuto * 60) and (ate_minuto is None or t <= ate_minuto * 60)]
        if not idx:
            raise ToolError("Nenhum minuto nesse intervalo.")
        passo = max(1, math.ceil(len(idx) / 60))
        pontos = []
        for k in range(0, len(idx), passo):
            bloco = idx[k:k + passo]
            esp = [s["esp"][i] for i in bloco if s["esp"][i] is not None]
            part = [s["part"][i] for i in bloco if s["part"][i] is not None]
            t = s["t"][bloco[0]]
            pontos.append({"tempo": _tempo(t), "hora": _hora(ini, t),
                           "espectadores": round(sum(esp) / len(esp)) if esp else None,
                           "msgs_por_min": round(sum(s["mpm"][i] for i in bloco) / len(bloco), 1),
                           "participacao_pct": round(100 * sum(part) / len(part), 3) if part else None})
        validos = [(s["esp"][i], s["t"][i]) for i in idx if s["esp"][i] is not None]
        pico = max(validos) if validos else None
        return _json({"minutos_por_ponto": passo, "sem_leitura_min": sum(1 for i in idx if s["esp"][i] is None),
                      "pico": {"espectadores": pico[0], "hora": _hora(ini, pico[1]), "tempo": _tempo(pico[1])} if pico else None,
                      "pontos": pontos})

    @beta_tool
    def momentos(video_id: str) -> str:
        """Os momentos detectados na live: picos de reação do chat e quedas de audiência, com horário, as palavras que mais subiram naquele minuto e o link do vídeo naquele instante. Para saber o assunto de um momento, use mensagens_do_momento.

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            # "interna" so acrescenta as palavras caracteristicas de cada momento
            # (contagem, sem autor): agregado, dentro da regra de 20/10
            m = secoes.momentos(con, video_id, "interna")
            ini = inicio(con, video_id)
            links = {r["offset_segundos"]: r["url_timestamp"] for r in con.execute(
                "SELECT offset_segundos, url_timestamp FROM momento WHERE video_id = ?", (video_id,))}
            # a queda e contada sobre a serie (secoes.quedas), sem linha na tabela
            no_video = trechos.inicio_no_video(con, video_id)
            l = con.execute("SELECT duracao_segundos, coleta_fim FROM live WHERE video_id = ?", (video_id,)).fetchone()
        rec = m["recordes"]
        # os mesmos picos e quedas que a pagina e o Acervo contam (api/secoes.py), nao cada minuto marcado
        fim = l["duracao_segundos"] if l and l["coleta_fim"] else None
        pico = (rec.get("audiencia") or {}).get("valor")
        contam = sorted(secoes.reacoes(m["lista"]) + [x for x in m["lista"] if x["tipo"] == "queda_audiencia"
                                                       and secoes.queda_conta(x, pico, fim)], key=lambda x: x["t"])
        return _json({
            "mediana_msgs_por_min": m["mediana_mpm"],
            "recordes": {k: (v | {"hora": _hora(ini, v["t"])}) if v else None for k, v in rec.items()},
            "momentos": [{"hora": _hora(ini, x["t"]), "tempo": _tempo(x["t"]), "tipo": x["tipo"],
                          "intensidade": x["magnitude"], "msgs": x["msgs"], "vezes_a_mediana": x["vezes_mediana"],
                          "espectadores": x["espectadores"], "palavras": x["palavras"],
                          "link": links.get(x["t"]) or trechos.link_youtube(video_id, x["t"], no_video)}
                         for x in contam],
        })

    @beta_tool
    def mensagens_do_momento(video_id: str, minuto: int, ate_minuto: int | None = None) -> str:
        """Uma amostra do que foi escrito no chat em volta de um minuto da live (do minuto anterior até dois minutos depois), para entender o assunto de um pico, de uma queda ou de um horário que a pessoa perguntou. Com ate_minuto, a amostra cobre o intervalo inteiro (até 30 minutos), para um momento marcado com começo e fim. Só o texto, nunca quem escreveu; a mesma mensagem repetida vem uma vez, com quantas vezes apareceu.

        Args:
            video_id: id da live.
            minuto: minuto de live do momento: o campo "tempo" 2:58 é o minuto 178.
            ate_minuto: minuto de live em que o momento acaba (só para um intervalo, como um momento marcado com fim).
        """
        t = max(0, int(minuto)) * 60
        depois = 120
        if ate_minuto is not None and int(ate_minuto) > int(minuto):
            depois = min(int(ate_minuto) * 60 - t, 30 * 60) + 60
        with closing(abrir(video_id)) as con:
            a = secoes.amostra_momento(con, video_id, t, n=60 if depois <= 120 else 80, depois=depois)
            ini = inicio(con, video_id)
            link = trechos.link_youtube(video_id, t, trechos.inicio_no_video(con, video_id))
        if not a["amostra"]:
            return _json({"hora": _hora(ini, t), "tempo": _tempo(t), "mensagens_na_janela": a["mensagens"],
                          "aviso": "Ninguém escreveu nessa janela, ou o chat não foi coletado nela."})
        return _json({"hora": _hora(ini, t), "tempo": _tempo(t), "link": link,
                      "mensagens_na_janela": a["mensagens"], "amostra": a["amostra"]})

    @beta_tool
    def momentos_marcados(video_id: str) -> str:
        """Os momentos que a própria pessoa marcou na live (por exemplo "Entrada do anúncio"), com o nome e a descrição que ela escreveu, quando começou e acabou, e os números da janela: espectadores no começo, no fim, o mínimo, o máximo e a média dos 10 minutos antes e depois; mensagens por minuto no momento, nos 10 minutos antes e depois, e a mediana da live. Para saber o que o chat dizia nele, use mensagens_do_momento com minuto e ate_minuto.

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            lista = marcados.listar(con, e.usuario, video_id) or []
            s = serie_live(con, video_id) if lista else None
            ini = inicio(con, video_id)
        if not lista:
            return _json({"momentos": [], "aviso": "A pessoa não marcou momentos nesta live."})
        out = []
        for m in lista:
            fim = m["fim"]
            out.append({
                "nome": m["nome"], "descricao": m["descricao"],
                "hora": _hora(ini, m["ini"]), "tempo": _tempo(m["ini"]), "minuto": m["ini"] // 60,
                "ate_hora": _hora(ini, fim) if fim is not None else None,
                "ate_tempo": _tempo(fim) if fim is not None else None,
                "ate_minuto": fim // 60 if fim is not None else None,
                "duracao_min": round((fim - m["ini"]) / 60, 1) if fim is not None else None,
                "ainda_acontecendo": m["aberto"], "link": m["link"],
                "numeros": marcados.numeros(s, m["ini"], fim),
            })
        return _json({"momentos": out})

    @beta_tool
    def concorrencia(video_id: str) -> str:
        """A audiência de lives de outros canais no ar ao mesmo tempo, quando a Lively as leu.

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            ini = inicio(con, video_id)
            rows = con.execute("""SELECT offset_segundos o, rival_video_id v, rival_canal c, titulo, espectadores
                                  FROM concorrencia WHERE video_id = ? ORDER BY offset_segundos""", (video_id,)).fetchall()
        if not rows:
            return _json({"rivais": [], "aviso": "A Lively não leu lives concorrentes durante esta transmissão."})
        por = {}
        for r in rows:
            por.setdefault(r["v"], {"canal": r["c"], "titulo": r["titulo"], "leituras": []})["leituras"].append(r)
        rivais = []
        for v in sorted(por.values(), key=lambda x: -max(r["espectadores"] or 0 for r in x["leituras"]))[:8]:
            ls = v["leituras"]
            passo = max(1, math.ceil(len(ls) / 12))
            rivais.append({"canal": v["canal"], "titulo": v["titulo"],
                           "maximo": max(r["espectadores"] or 0 for r in ls),
                           "leituras": [{"hora": _hora(ini, r["o"]), "tempo": _tempo(r["o"]), "espectadores": r["espectadores"]}
                                        for r in ls[::passo]]})
        return _json({"rivais": rivais})

    @beta_tool
    def chat_agregado(video_id: str) -> str:
        """Números do chat: tom calculado por regras (positivo, neutro, negativo), palavras e emojis mais frequentes, idiomas, marcas citadas, quanto foram perguntas e a moderação (mensagens apagadas, suspensões, banimentos, quantos moderadores agiram e quando). Nunca traz mensagens nem nomes.

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            ini = inicio(con, video_id)
            c = secoes.conversa(con, video_id, "interna")
            m = secoes.moderacao(con, video_id, "publica")
        # perguntas_top traz o texto de perguntas repetidas: fica de fora
        c.pop("perguntas_top", None)
        c["palavras"] = (c.get("palavras") or [])[:20]
        c["moderacao"] = {k: m[k] for k in ("eventos", "apagadas", "suspensoes", "suspensao_media_s", "banimentos", "moderadores")}
        if m.get("pico"):
            c["moderacao"]["mais_moderacao"] = {"de": _hora(ini, m["pico"]["t"]), "ate": _hora(ini, m["pico"]["t_fim"]), "eventos": m["pico"]["n"]}
        return _json(c)

    @beta_tool
    def pessoas_e_apoio(video_id: str) -> str:
        """Quantas pessoas escreveram, quantas mensagens cada uma mandou (por faixa), quantas já tinham escrito em live anterior do canal, quantas voltaram a escrever em outra live do canal nos 3 dias seguintes, novos membros e apoio pago (Super Chat). Sem nomes.

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            p = secoes.pessoas(con, video_id, "publica")
            a = secoes.apoio(con, video_id, "publica")
        p.pop("top", None)  # nomes de quem mais escreveu: fica de fora
        # com os nomes "voltaram" e "antes" a Fama lia "voltaram" como "veio de
        # outra live": vao com o que querem dizer
        v = p.pop("voltaram", None)
        p["escreveram_de_novo_em_outra_live_do_canal_nos_dias_seguintes"] = (
            {"pessoas": v["n"], "pct": v["pct"], "dias": v["dias"], "lives_no_periodo": v["lives"],
             "periodo_completo": v["completo"]} if v else None)
        ant = p.pop("antes", None)
        p["ja_tinham_escrito_em_live_anterior_do_canal"] = {"pessoas": ant["n"], "pct": ant["pct"]} if ant else None
        for k in ("apoiadores", "presenteadores"):
            a.pop(k, None)
        return _json({"pessoas": p, "apoio": a})

    @beta_tool
    def video_e_canal(video_id: str) -> str:
        """O vídeo da live e o canal em volta dela: horários (anúncio, agendada, início e fim; atraso no início e antecedência do anúncio), mudanças de título e de thumbnail, visualizações do vídeo depois da live (ao fim, +1 h, +6 h, +24 h, +2 d, +3 d, +5 d e +7 d), curtidas e comentários do vídeo, inscritos do canal antes, logo depois e hoje, e as 5 lives anteriores do canal (views, curtidas, duração e atraso).

        Args:
            video_id: id da live.
        """
        with closing(abrir(video_id)) as con:
            ini = inicio(con, video_id)
            v = secoes.video(con, video_id, "publica")
            d = secoes.depois(con, video_id, "publica")
            c = secoes.comparacao(con, video_id, "publica")
        h, ins = v["horarios"], v["inscritos"]
        return _json({
            "horarios": {
                "anunciada_em": _data(h["publicado"]) if h["antecedencia_s"] is not None else None,
                "agendada_para": _data(h["agendada"]), "inicio": _data(h["inicio"]), "fim": _data(h["fim"]),
                "atraso_no_inicio_min": round(h["atraso_s"] / 60) if h["atraso_s"] is not None else None,
                "antecedencia_do_anuncio_h": round(h["antecedencia_s"] / 3600, 1) if h["antecedencia_s"] is not None else None,
            },
            "mudancas": [{"hora": _hora(ini, x["t"]) if x["t"] is not None else None, "tipo": x["tipo"], "de": x["de"],
                          "para": x["para"], "depois_da_live": x["depois_da_live"]} for x in v["mudancas"]],
            "mudancas_monitoradas": v["mudancas_monitoradas"],
            "views_depois": [{"quando": p["rotulo"], "views": p["views"], "lida_em": _data(p["coletado_em"])} for p in d["pontos"]],
            "views_hoje": ({"views": d["hoje"]["views"], "lida_em": _data(d["hoje"]["coletado_em"])} if d["hoje"] else None),
            "curtidas": v["likes_hoje"], "comentarios": d["comentarios"],
            "video_inteiro": d["video_inteiro"],
            "inscritos": {
                "antes": ins["antes"], "logo_depois": ins["depois"], "hoje": ins["hoje"], "hoje_em": _data(ins["hoje_em"]),
                "aviso": ("A API do YouTube arredonda os inscritos para 3 dígitos significativos (1.234.567 vira 1.230.000): "
                          "uma diferença pequena não aparece, e antes igual a depois não quer dizer que nada mudou."),
            },
            "lives_anteriores": [{"titulo": x["titulo"], "inicio": _data(x["inicio"]), "views": x["views"], "curtidas": x["likes"],
                                  "comentarios": x["comentarios"], "duracao_s": x["duracao_s"],
                                  "atraso_min": round(x["atraso_s"] / 60) if x["atraso_s"] is not None else None,
                                  "coleta": x["coleta"], "esta_live": x["esta"]} for x in c["lives"]],
            "contadores_das_anteriores_em": _data(c["contadores_em"]),
        })

    @beta_tool
    def ajuda(tema: str | None = None) -> str:
        """Como a Lively funciona e o que cada métrica significa.

        Args:
            tema: assunto da dúvida, se houver (por exemplo "espectadores que escreveram" ou "planos").
        """
        defs = [f"- {m['rotulo']}: {m['descricao']}" for m in ficha.definicoes()]
        return ajuda_texto() + "\n\nMétricas da ficha\n" + "\n".join(defs)

    return [listar_lives, ficha_live, comparar, audiencia, momentos, mensagens_do_momento, momentos_marcados, concorrencia, chat_agregado,
            pessoas_e_apoio, video_e_canal, ajuda]


# ---------------------------------------------------------------- pergunta

class FamaErro(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def gasto_hoje(con):
    hoje = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return con.execute("SELECT COALESCE(SUM(custo_usd), 0) FROM fama_uso WHERE em >= ?", (hoje,)).fetchone()[0]


def usadas_no_mes(con, usuario):
    """Creditos gastos (sem erro) pela conta no mes corrente, em UTC. Uso antigo, sem creditos, vale 1."""
    mes = datetime.now(timezone.utc).strftime("%Y-%m-01")
    return con.execute("SELECT COALESCE(SUM(COALESCE(creditos, 1)), 0) FROM fama_uso WHERE usuario = ? AND em >= ? AND erro IS NULL",
                       (usuario, mes)).fetchone()[0]


def checar(con, e: Escopo, tipo):
    """Pode gastar `tipo` agora? Levanta FamaErro com o motivo se nao puder."""
    if desligada():
        raise FamaErro(503, desligada())
    if not pode(e):
        raise FamaErro(403, "A Fama faz parte do plano Empresarial.")
    custo = CREDITOS[tipo]
    if not e.admin:
        usadas = usadas_no_mes(con, e.usuario)
        if usadas + custo > LIMITE_MES:
            resto = max(0, LIMITE_MES - usadas)
            raise FamaErro(429, f"Faltam {resto} créditos neste mês e isto usa {custo}. Os créditos renovam no dia 1."
                           if resto else f"Você usou os {LIMITE_MES} créditos deste mês. Eles renovam no dia 1.")
    if tipo == "relatorio" and not e.admin:
        hoje = datetime.now(BRT).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        n = con.execute("""SELECT COUNT(*) FROM fama_uso WHERE usuario = ? AND tipo = 'relatorio' AND erro IS NULL AND em >= ?""",
                        (e.usuario, hoje.strftime("%Y-%m-%dT%H:%M:%S+00:00"))).fetchone()[0]
        if n >= RELATORIOS_DIA:
            raise FamaErro(429, f"Você já gerou {n} relatórios hoje. Amanhã dá para gerar mais.")
    if gasto_hoje(con) >= TETO_DIA_USD:
        raise FamaErro(429, "A Fama chegou ao limite de gasto de hoje. Volta amanhã.")


def registrar(con, usuario, tipo, modelo, chamadas, entrada, saida, lido, escrito, erro=None, conversa_id=None, video_id=None):
    """Uma linha em fama_uso: tokens, custo em dolar e creditos (zero se deu erro); video_id e a live do relatorio."""
    custo = custo_usd(modelo, entrada, saida, lido, escrito)
    con.execute("""INSERT INTO fama_uso (usuario, conversa_id, em, modelo, chamadas, entrada, saida, cache_lido, cache_escrito,
                                         custo_usd, erro, creditos, tipo, video_id)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (usuario, conversa_id, db.agora(), modelo, chamadas, entrada, saida, lido, escrito, custo, erro,
                 0 if erro else CREDITOS[tipo], tipo, video_id))
    con.commit()
    return custo


def chamar_json(sistema, conteudo, schema, max_tokens=4000):
    """
    Uma chamada sem ferramentas que devolve JSON no formato `schema`
    (output_config.format): os relatorios tem sempre as mesmas secoes.
    Devolve (dados, mensagem). Erros da API viram FamaErro.
    """
    try:
        msg = anthropic.Anthropic().beta.messages.create(
            model=MODELO, max_tokens=max_tokens, system=sistema,
            messages=[{"role": "user", "content": conteudo}],
            output_config={"effort": ESFORCO, "format": {"type": "json_schema", "schema": schema}},
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        )
    except anthropic.RateLimitError:
        raise FamaErro(503, "Muita gente usando a Fama ao mesmo tempo. Tente de novo em um minuto.")
    except anthropic.APIStatusError as ex:
        raise FamaErro(503, f"O serviço de IA respondeu com erro ({ex.status_code}). Tente de novo.")
    except anthropic.APIConnectionError:
        raise FamaErro(503, "Não consegui falar com o serviço de IA. Confira a internet e tente de novo.")
    if msg.stop_reason == "refusal":
        return None, msg
    texto = next((b.text for b in msg.content if b.type == "text"), "")
    try:
        return json.loads(texto), msg
    except ValueError:
        return None, msg


def uso_da_mensagem(msg):
    u = msg.usage
    return (msg.model or MODELO, 1, u.input_tokens or 0, u.output_tokens or 0,
            getattr(u, "cache_read_input_tokens", 0) or 0, getattr(u, "cache_creation_input_tokens", 0) or 0)


def uso(con, e: Escopo):
    """Perguntas do mes, limite e quando renova; o admin ve tambem o gasto do mes."""
    agora = datetime.now(timezone.utc)
    prox = (agora.replace(day=1) + timedelta(days=32)).replace(day=1)
    out = {"incluida": pode(e), "usadas": usadas_no_mes(con, e.usuario),
           "limite": None if e.admin else LIMITE_MES, "renova_em": prox.strftime("%Y-%m-%d"), "custos": CREDITOS}
    if e.admin:
        out["gasto_mes_usd"] = round(con.execute(
            "SELECT COALESCE(SUM(custo_usd), 0) FROM fama_uso WHERE em >= ?", (agora.strftime("%Y-%m-01"),)).fetchone()[0], 2)
    return out


def extrato(con, usuario):
    """
    No que os creditos do mes foram gastos, do mais recente: cada relatorio e
    cada comparacao com a sua live; as perguntas juntas por conversa.
    """
    mes = datetime.now(timezone.utc).strftime("%Y-%m-01")
    rows = con.execute(
        """SELECT u.em, COALESCE(u.tipo, 'pergunta') tipo, COALESCE(u.creditos, 1) creditos, u.conversa_id, u.video_id,
                  -- o titulo que o relatorio gravou (o de uma parte, "V~2", nao esta em live)
                  COALESCE((SELECT json_extract(r.conteudo, '$.cab.titulo') FROM fama_relatorio r
                            WHERE r.usuario = u.usuario AND r.video_id = u.video_id ORDER BY r.id DESC LIMIT 1), l.titulo) titulo,
                  (SELECT texto FROM fama_mensagem WHERE conversa_id = u.conversa_id AND papel = 'pessoa' ORDER BY id LIMIT 1) conversa
           FROM fama_uso u LEFT JOIN live l ON l.video_id = u.video_id
           WHERE u.usuario = ? AND u.em >= ? AND u.erro IS NULL AND COALESCE(u.creditos, 1) > 0
           ORDER BY u.em DESC""", (usuario, mes)).fetchall()
    itens, por_conversa = [], {}
    for r in rows:
        if r["tipo"] == "pergunta":
            k = r["conversa_id"]
            if k in por_conversa:
                it = por_conversa[k]
                it["creditos"] += r["creditos"]
                it["n"] += 1
                continue
            it = por_conversa[k] = {"em": r["em"], "tipo": "pergunta", "creditos": r["creditos"], "n": 1, "titulo": r["conversa"]}
        else:
            it = {"em": r["em"], "tipo": r["tipo"], "creditos": r["creditos"], "n": 1, "titulo": r["titulo"]}
        itens.append(it)
    return itens


def conversas(con, usuario, limite=50):
    """As conversas da conta, da mais recente: a primeira pergunta vira o titulo."""
    rows = con.execute(
        """SELECT c.id, c.criada_em, c.atualizada_em,
                  (SELECT texto FROM fama_mensagem WHERE conversa_id = c.id AND papel = 'pessoa' ORDER BY id LIMIT 1) titulo,
                  (SELECT COUNT(*) FROM fama_mensagem WHERE conversa_id = c.id AND papel = 'pessoa') perguntas
           FROM fama_conversa c WHERE c.usuario = ?
           ORDER BY c.atualizada_em DESC LIMIT ?""", (usuario, limite)).fetchall()
    return [{"id": r["id"], "titulo": r["titulo"], "perguntas": r["perguntas"],
             "criada_em": r["criada_em"], "atualizada_em": r["atualizada_em"]} for r in rows if r["perguntas"]]


def apagar(con, usuario, conversa_id):
    c = con.execute("SELECT id FROM fama_conversa WHERE id = ? AND usuario = ?", (conversa_id, usuario)).fetchone()
    if not c:
        return False
    con.execute("DELETE FROM fama_mensagem WHERE conversa_id = ?", (conversa_id,))
    con.execute("DELETE FROM fama_conversa WHERE id = ?", (conversa_id,))
    con.commit()
    return True


def limpar(con):
    """Conversa com mais de 30 dias sai (politica do YouTube para dado lido com a chave)."""
    corte = (datetime.now(timezone.utc) - timedelta(days=GUARDA_DIAS)).isoformat(timespec="seconds")
    velhas = [r[0] for r in con.execute("SELECT id FROM fama_conversa WHERE atualizada_em < ?", (corte,))]
    for i in velhas:
        con.execute("DELETE FROM fama_mensagem WHERE conversa_id = ?", (i,))
        con.execute("DELETE FROM fama_conversa WHERE id = ?", (i,))
    con.commit()


def _contexto_lives(e, ids):
    """Linha de contexto com as lives escolhidas, para a Fama nao precisar procurar."""
    if not ids:
        return ""
    with closing(db.conectar(multithread=True)) as con:
        fs = {f["id"]: f for f in ficha.todas(con) if e.live(f["id"], f["canal_id"])}
    linhas = []
    for i in ids:
        f = fs.get(i)
        linhas.append(f"- {i}: {_rotulo(f)} · {f['canal']} · {_data(f['inicio'])}" if f else f"- {i}")
    return "Lives escolhidas:\n" + "\n".join(linhas) + "\n\n"


def perguntar(con, e: Escopo, pergunta: str, lives: list[str], conversa_id: int | None):
    """
    Uma pergunta a Fama. Devolve a resposta, as fontes (das chamadas feitas)
    e o custo. Guarda a conversa como texto (pergunta e resposta), sem os
    resultados das ferramentas.
    """
    checar(con, e, "pergunta")
    limpar(con)

    agora = db.agora()
    historico = []
    if conversa_id is not None:
        c = con.execute("SELECT * FROM fama_conversa WHERE id = ? AND usuario = ?", (conversa_id, e.usuario)).fetchone()
        if not c:
            raise FamaErro(404, "Conversa não encontrada.")
        historico = [{"role": "user" if r["papel"] == "pessoa" else "assistant", "content": r["texto"]}
                     for r in con.execute("SELECT papel, texto FROM fama_mensagem WHERE conversa_id = ? ORDER BY id", (conversa_id,))]
    else:
        conversa_id = con.execute("INSERT INTO fama_conversa (usuario, criada_em, atualizada_em) VALUES (?, ?, ?)",
                                  (e.usuario, agora, agora)).lastrowid
        con.commit()

    lives = list(dict.fromkeys(lives))[:MAX_LIVES]
    mensagens = historico + [{"role": "user", "content": _contexto_lives(e, lives) + pergunta}]
    tools = ferramentas(e)

    entrada = saida = lido = escrito = chamadas = 0
    modelo_usado, fontes, final, erro = MODELO, [], None, None
    try:
        runner = anthropic.Anthropic().beta.messages.tool_runner(
            model=MODELO,
            max_tokens=16000,
            system=SISTEMA,
            tools=tools,
            messages=mensagens,
            max_iterations=MAX_VOLTAS,
            cache_control={"type": "ephemeral"},
            output_config={"effort": ESFORCO},
            # se o modelo recusar, o proprio servidor tenta de novo num modelo de reserva
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        for msg in runner:
            chamadas += 1
            u = msg.usage
            entrada += u.input_tokens or 0
            saida += u.output_tokens or 0
            lido += getattr(u, "cache_read_input_tokens", 0) or 0
            escrito += getattr(u, "cache_creation_input_tokens", 0) or 0
            modelo_usado = msg.model or modelo_usado
            for b in msg.content:
                if b.type == "tool_use":
                    alvo = b.input.get("video_id") or ",".join(b.input.get("ids") or []) or None
                    fontes.append({"ferramenta": b.name, "rotulo": ROTULOS_FONTE.get(b.name, b.name), "live": alvo})
            final = msg
    except anthropic.RateLimitError:
        erro = "Muita gente perguntando ao mesmo tempo. Tente de novo em um minuto."
    except anthropic.APIStatusError as ex:
        erro = f"O serviço de IA respondeu com erro ({ex.status_code}). Tente de novo."
    except anthropic.APIConnectionError:
        erro = "Não consegui falar com o serviço de IA. Confira a internet e tente de novo."

    custo = registrar(con, e.usuario, "pergunta", modelo_usado, chamadas, entrada, saida, lido, escrito, erro, conversa_id)
    if erro:
        raise FamaErro(503, erro)

    texto = "\n\n".join(b.text for b in final.content if b.type == "text").strip() if final else ""
    if final is None or final.stop_reason == "refusal":
        texto = "Não posso ajudar com isso. Pergunte sobre as suas lives ou sobre a Lively."
    elif final.stop_reason == "tool_use":
        texto = (texto + "\n\n" if texto else "") + "Precisei de consultas demais e parei antes de terminar. Tente uma pergunta mais específica."
    elif final.stop_reason == "max_tokens":
        texto += "\n\n(A resposta foi cortada por ser longa demais.)"
    if not texto:
        texto = "Não consegui montar uma resposta. Tente reformular a pergunta."

    # fontes sem repeticao, na ordem em que foram consultadas
    vistas, unicas = set(), []
    for f in fontes:
        k = (f["ferramenta"], f["live"])
        if k not in vistas:
            vistas.add(k)
            unicas.append(f)

    con.execute("INSERT INTO fama_mensagem (conversa_id, papel, texto, lives, em) VALUES (?, 'pessoa', ?, ?, ?)",
                (conversa_id, pergunta, _json(lives), agora))
    con.execute("INSERT INTO fama_mensagem (conversa_id, papel, texto, fontes, em) VALUES (?, 'fama', ?, ?, ?)",
                (conversa_id, texto, _json(unicas), db.agora()))
    con.execute("UPDATE fama_conversa SET atualizada_em = ? WHERE id = ?", (db.agora(), conversa_id))
    con.commit()
    return {"conversa": conversa_id, "resposta": texto, "fontes": unicas,
            "uso": {"chamadas": chamadas, "entrada": entrada, "saida": saida, "cache_lido": lido,
                    "custo_usd": round(custo, 4), "modelo": modelo_usado}}
