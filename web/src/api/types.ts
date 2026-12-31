// Contrato dos endpoints. Espelha o que api/ devolve.
// Datas chegam em ISO 8601 UTC; a formatação para o fuso da conta é do front.

export type Plano = {
  nome: string;
  limite_slots: number;
  em_uso: number;
  papel?: "admin" | "usuario" | "visitante";
  expira_em?: string | null;
  // perguntas à Fama no mês; limite null = sem limite (admin)
  fama?: { incluida: boolean; usadas: number; limite: number | null; renova_em: string; gasto_mes_usd?: number; custos?: Record<"pergunta" | "relatorio" | "comparacao", number> };
};

// perdida: devia ser coletada e não foi (falha). nao_escolhida: ninguém escolheu coletar (decisão).
export type EstadoLive = "no_ar" | "coletada" | "parcial" | "agendada" | "perdida" | "nao_escolhida" | "privada" | "fora_do_link";

export type LiveResumo = {
  id: string;
  numero: number;
  estado: EstadoLive;
  titulo: string | null;
  agendada_para: string | null;
  inicio: string | null;
  fim: string | null;
  coleta_inicio: string | null;
  coleta_fim: string | null;
  duracao_s: number | null;
  cobertura: number | null;         // % da janela do coletor sem buraco
  janela_coletada_s: number | null; // quanto tempo o coletor esteve ligado
  coletado: Coletado;               // e quando
  acompanhada: number | null;       // % da transmissão inteira que a janela cobriu
  pico: number | null;
  // parte que começou com o público da anterior e não passou disso: no lugar do pico, que ela não tem
  recebeu: number | null;
  tipo: TipoLive;
  mensagens: number;
  detectada_em: string | null;
  ao_vivo: boolean;   // no ar segundo o YouTube; com estado "perdida", sem coletor
  coletar: boolean;                 // entra na coleta (escolha da live ou modo do canal)
  coletar_escolha: boolean | null;  // escolha feita nesta live; null = segue o canal
  // trecho de um vídeo que carregou mais de uma transmissão (id "V~n");
  // ini/fim em segundos desde o início do vídeo, fim null = até o fim
  trecho: { n: number; total: number; video_id: string; ini: number; fim: number | null } | null;
  nucleo: string;   // título sem "AO VIVO"/campeonato: identifica o mesmo jogo
  avulsa: boolean;  // colada pelo link, de canal que não é acompanhado
  // o link (vídeo do YouTube) de onde vem e como ele começou: diz "quem é quem"
  // quando o canal reaproveita um link para outra transmissão
  link: LinkOrigem;
  // descartada pelo analista (reversível): fora da lista, comparações e totais.
  // do_video: o descarte foi do link inteiro, e vale para este trecho
  descartada: { motivo: string; em: string; do_video: boolean } | null;
  // o mesmo conteúdo em outro link do canal: "sem_coleta" = esta foi coletada e a outra não
  // (o chat de lá ficou de fora); "coletado" = esta não, mas a outra sim. Só na lista do canal.
  outro_link?: "sem_coleta" | "coletado" | null;
};

/** O que "Ler" trouxe de um link de live, antes de confirmar a coleta. */
export type LinkLido = {
  id: string;
  titulo: string | null;
  canal: string | null;
  canal_acompanhado: boolean;
  agendada_para: string | null;
  no_ar: boolean;
  ja_marcada: boolean;
};

export type Ligada = { id: string; titulo: string | null; estado: EstadoLive; inicio?: string | null; fim?: string | null; trecho: LiveResumo["trecho"]; link?: LinkOrigem };

/** Um vídeo do YouTube (uma URL), pelo que ele era quando abriu. */
export type LinkOrigem = { video_id: string; comecou_como: string | null; inicio: string | null; fim: string | null };

/** Um link no mapa da página de transmissão, com os trechos que ele carregou. */
/** Quando a coleta esteve de pé: [início, fim] de cada intervalo sem buraco. null = sem medida. */
export type Coletado = [string, string][] | null;

export type LinkMapa = LinkOrigem & {
  // conteudo: o que diz que dois links passam a mesma coisa (o núcleo do título e, se ele é só o esporte, o confronto)
  trechos: { id: string; n: number | null; titulo: string | null; nucleo: string; conteudo?: string; estado: EstadoLive; inicio: string | null; fim: string | null; coletado: Coletado }[];
};

export type ModoColeta = "todas" | "escolhidas";

export type Canal = {
  id: string;
  nome: string;
  handle: string | null;
  foto: string | null;
  url: string;
  acompanhado: boolean;
  acompanhado_desde: string | null;
  agenda_lida_em: string | null;
  modo_coleta: ModoColeta;
  estado: "no_ar" | "fora_do_ar" | "aguardando";
  no_ar: LiveResumo | null;
  proxima: LiveResumo | null;
  ultima: LiveResumo | null;
  n_coletadas: number;
  n_perdidas: number;
  n_nao_escolhidas: number;
  cobertura_media: number | null;
  pico: number | null;
  // espaço de cada conta (api/escopo.py)
  dono: string | null;          // quem adicionou; nulo = o admin
  pode_gerenciar: boolean;      // modo, foto e parar de acompanhar
  compartilhado: boolean;       // o admin liberou este canal para a conta
  // autorização do dono (api/conexao.py); null: a conta não pode conectar este canal, e a tela não fala disso
  conexao?: { estado: "nenhuma" | "ativa" | "vencida"; desde: string | null } | null;
};

/** O tipo da live, lido do título (api/tipos.py). */
export type TipoLive = "jogo" | "esporte" | "programa" | "reprise" | "som_ambiente";

export type Tipica = { n: number; tipo: TipoLive | null; medianas: Record<"pico" | "media" | "pessoas" | "mpm" | "duracao", number | null> };

// tipica: a mediana das lives acompanhadas inteiras do canal (null com menos de 5): a do tipo
// principal e, em `tipos`, a de cada tipo com 5 lives ou mais (vazio em canal de um tipo só)
export type CanalDetalhe = Canal & {
  lives: LiveResumo[];
  tipica: (Tipica & { tipos: Tipica[] }) | null;
};

/** Um canal do YouTube na busca de "Acompanhar canal" (e na confirmação). */
export type CanalSugestao = {
  id: string;
  nome: string;
  handle: string | null;
  foto: string | null;
  inscritos: string | null;     // como o YouTube escreve: "42 mi de inscritos"
  verificado: boolean;
  url: string;
  situacao: "acompanha" | "outra_conta" | null;
};

export type ListaCanais = { limite_slots: number; em_uso: number; canais: Canal[] };

// custo: unidades que a live deve gastar se for ouvida (só nas próximas que ainda não estão sendo ouvidas)
/** Se a live cabe na capacidade do dia: inteira, em parte (a capacidade acaba no meio dela) ou não. */
export type Cabe = "sim" | "parte" | "nao";
export type ItemAgenda = LiveResumo & { canal_id: string; canal: string; custo?: number; cabe?: Cabe };
export type CotaDia = {
  dia: string;              // data do dia de cota (meia-noite do Pacífico)
  lives: { id: string; titulo: string | null; canal: string; agendada_para: string; custo: number; fim_estimado: string; cabe: Cabe }[];
  // gasto: já usado hoje; em_curso: o que as lives acompanhadas agora ainda devem usar
  estimado: number; gasto: number; em_curso: number; agenda: number; total: number; limite: number;
  // esgotou_em: quando a de hoje acabou; acaba_em: quando deve acabar, pelo previsto (null: cabe)
  esgotou_em?: string | null; acaba_em?: string | null;
  pico_simultaneas: number; pico_em: string | null;
};
export type Agenda = {
  // recentes: as últimas 5 acompanhadas (Início, "Acabaram de acontecer"); ouvidas: quantas a conta já acompanhou
  proximas: ItemAgenda[]; recentes: ItemAgenda[]; cota: CotaDia[]; limite: number;
  ouvidas: number; ultima_ouvida: ItemAgenda | null;
};

/** Só o admin: a capacidade do dia em unidades (Sistema). */
export type CapacidadeAdmin = {
  dia: string; limite: number; gasto: number;
  por_leitura: { leitura: string; metodo: string; unidades: number; chamadas: number }[];
  por_conta: { conta: string; unidades: number }[];
  dias: CotaDia[];
};

export type Momento = { t: number; tipo: "pico_chat" | "pico_audiencia" | "pico_doacao" | "queda_audiencia" | "virada_sentimento"; magnitude: number; url: string };

export type LiveDetalhe = Omit<LiveResumo, "numero" | "estado"> & {
  numero: number | null;
  estado: EstadoLive | null;
  canal: { id: string; nome: string; handle: string | null };
  pessoas: number;
  mensagens_live: number;
  cota_unidades: number;
  momentos: Momento[];
  tem_serie: boolean;
  tem_chat: boolean;
  subabas: SubAba[];
  url: string;
  mesmo_jogo: Ligada[];   // o mesmo conteúdo em outra transmissão do canal
  trechos: Ligada[];      // os trechos do mesmo vídeo, inclusive este
  links: LinkMapa[];      // este link e os outros do canal em volta (mesmo conteúdo ou coleta no mesmo horário)
  sem_capacidade?: string[];  // quando a coleta do link parou porque a capacidade do dia acabou
  // marcada que o YouTube parou de devolver, e o que a página do vídeo disse dela
  sumida: { motivo: "privada" | "indisponivel" | "fora_do_ar" | "no_ar" | "sem_resposta"; desde: string; visto_em: string } | null;
  /** marcar ou ajustar quando a live mudou: só quem adicionou o canal (e o admin) */
  pode_dividir: boolean;
};

/** GET /lives/{id}/divisao: as partes do link e o que a janela "Quando a live mudou" precisa para marcar a troca. */
export type Divisao = {
  video_id: string; inicio: string | null; duracao_s: number | null; automatico: boolean;
  partes: { ini: number; nome: string | null; titulo: string | null }[];
  titulos: { t: number; titulo: string }[];
  serie: { t: number[]; esp: (number | null)[] } | null;
  pode: boolean; parte_min_s: number;
};

export type SubAba = "resumo" | "audiencia" | "chat" | "pessoas" | "contexto" | "qualidade" | "comparar";

export type Serie = { t: number[]; esp: (number | null)[]; mpm: number[]; part: (number | null)[]; cota: number[] };

/** Um momento do pilar Momentos (api/pilares.py): a mesma escolha do relatório da Fama. */
export type MomentoPilar = { t: number; link: string; palavras: string[]; espectadores: number | null } & (
  | { tipo: "pico_chat"; msgs: number | null; vezes: number | null }
  | { tipo: "queda_audiencia"; queda_pct: number }
  | { tipo: "recorde"; chat_junto: number | null }
);
export type EnquetePilar = { t: number | null; pergunta: string | null; votos: number | null; link: string | null; opcoes: { texto: string; pct: number | null }[] };

/** O link passou outra coisa no meio (trechos): as partes e cada troca, com a audiência dos 5 min de cada lado. */
export type MudouPilar = {
  inicio: string; link_inteiro: boolean;
  partes: { id: string; n: number; titulo: string; inicio: string; fim: string | null; duracao_s: number | null;
            pico: number | null; recebeu: number | null; media: number | null; mpm: number | null; pessoas: number | null;
            coletada: boolean; no_ar: boolean; atual: boolean; nomeada: boolean }[];
  cortes: { t: number; de: string; para: string; antes: number | null; depois: number | null }[];
  /** a curva do link inteiro, só na página de um trecho */
  serie: { t: number[]; esp: (number | null)[] } | null;
};

/** A página de uma live coletada (GET /lives/{id}/pilares): "o que aconteceu", em números e gráficos. */
export type Pilares = {
  id: string;
  inicio: string | null;
  audiencia: {
    pico: number | null; pico_t: number | null; media: number | null;
    // parte que começou com o público da anterior: no lugar do pico; ficaram em %, depois de ficaram_min
    recebeu: number | null; ficaram: number | null; ficaram_min: number | null;
    ao_fim: number | null; ao_fim_t: number | null; atraso_s: number | null; duracao_s: number | null;
  };
  conversa: {
    pessoas: number; mensagens: number; mpm: number | null; mediana_mpm: number | null;
    perguntas_pct: number | null;
    idiomas: { idioma: string; pct: number }[];
    tom: { positivo: number; neutro: number; negativo: number } | null;
    palavras: { p: string; n: number }[];   // vazio no link público
    emojis: { e: string; n: number }[];     // vazio no link público
    marcas: { marca: string; n: number }[];
    moderacao: { apagadas: number; suspensoes: number; banimentos: number; moderadores: number } | null;
  } | null;
  momentos: { picos: number | null; mediana_mpm: number | null; lista: MomentoPilar[]; enquetes: EnquetePilar[] };
  publico: {
    faixas: { faixa: string; n: number }[]; uma_vez_pct: number | null; top10: { pessoas: number; pct_msgs: number } | null;
    membros_no_chat: number; voltaram: { pct: number; n: number; dias: number; completo: boolean } | null;
    antes: { pct: number; n: number } | null;
    novos_membros: number; total_brl: number; superchats: number; presentes: number;
  } | null;
  visualizacoes: {
    ao_fim: number | null; h24: number | null; h24_lida_em: string | null; d7: number | null; ultima: number | null;
    // lida_em: a leitura saiu bem depois da hora marcada (Lively em pausa)
    pontos: { rotulo: string; views: number; lida_em: string | null }[];
    curtidas: number | null; comentarios: number | null;
    mudancas: { t: number | null; tipo: string; depois_da_live: boolean }[];
    video_inteiro: boolean;
    // a parte do vídeo que mostra as visualizações no topo, quando não é esta
    contadas_em: { id: string; titulo: string | null } | null;
  };
  /** está no Comparar (coleta encerrada, não descartada, não um link inteiro dividido) */
  comparavel: boolean;
  mudou: MudouPilar | null;
  coleta: { acompanhada: number | null; parcial: boolean; trecho: boolean; trecho_n: number | null; minutos: number | null; minutos_sem_leitura: number | null };
};

export type Previsao = {
  unidades_hora: number; unidades_hora_medida: boolean;
  duracao_estimada_s: number; duracao_do_canal: boolean;
  custo: number; cota_dia: number; dia_cota: string | null;
  outras: { id: string; titulo: string; canal: string; agendada_para: string; custo: number }[];
  reservado: number;
  escolhida: boolean;  // não escolhida: custo é quanto custaria, fora do reservado
  fora: boolean;       // o YouTube tirou do ar, ou o conteúdo foi para outro link: não reserva cota
  dia?: CotaDia | null;  // o dia de capacidade dela, como a Agenda mostra
  cabe?: Cabe | null;    // marcada: se cabe nesse dia
};

// ---- seções da aba Dados (api/secoes.py). Campo null = sem dado.

export type SecMomentos = {
  recordes: {
    audiencia: { valor: number; t: number } | null;
    chat: { valor: number; t: number } | null;
    apoio: { valor_brl: number; t: number; t_fim: number } | null;
  };
  mediana_mpm: number | null;
  lista: { t: number; tipo: Momento["tipo"]; magnitude: number; msgs: number | null; vezes_mediana: number | null; espectadores: number | null; superchats: number; palavras: string[] }[];
};

export type SecConversa = {
  disponivel: boolean;
  metodo?: string;
  mensagens?: number;
  tom?: { positivo: number; neutro: number; negativo: number };
  serie_tom?: { t: number; n: number; pos: number | null; neu: number | null; neg: number | null }[];
  perguntas?: { n: number; pct: number };
  idiomas?: { idioma: "pt" | "es" | "en"; pct: number }[];
  idioma_indeterminado?: number;
  marcas?: { marca: string; n: number; primeira_t: number }[];
  palavras?: { p: string; n: number }[];
  emojis?: { e: string; n: number }[];
  perguntas_top?: { q: string; n: number }[];
};

export type SecModeracao = {
  eventos: number; apagadas: number; pct_apagadas: number | null; suspensoes: number; suspensao_media_s: number | null;
  banimentos: number; moderadores: number; serie5: { t: number; n: number }[];
  pico?: { t: number; t_fim: number; n: number };
  quem?: { autor: string; apagou: number; suspendeu: number; baniu: number }[];
};

export type SecPessoas = {
  disponivel: boolean;
  pessoas: number; mensagens: number; msgs_por_pessoa: number; mediana_msgs: number;
  uma_vez: { n: number; pct: number };
  voltaram: { n: number; pct: number; dias: number; lives: number; completo: boolean } | null;
  composicao: { tipo: "membros" | "moderadores" | "dono" | "verificados" | "demais"; pessoas: number; msgs: number }[];
  faixas: { faixa: string; n: number }[];
  top10pct: { pessoas: number; pct_msgs: number };
  top?: { autor: string; msgs: number; selo: "membro" | "moderador" | "dono" | null }[];
};

export type SecApoio = {
  total_brl: number; superchats: number; superstickers: number; pessoas_pagantes: number; sem_cambio: number;
  novos_membros: number; niveis: { nivel: string | null; n: number }[];
  presentes: { assinaturas: number; pessoas: number };
  marcos: { n: number; max_meses: number | null };
  serie5: { t: number; brl: number }[];
  faixas: { faixa: string; n: number }[];
  moedas: { moeda: string; n: number; brl: number }[];
  apoiadores?: { autor: string; brl: number; qtd: number; msg: string | null }[];
  presenteadores?: { autor: string; n: number }[];
};

export type SecComunidade = {
  enquetes: { t: number | null; pergunta: string | null; status?: string; opcoes: { texto: string; votos: number | null }[]; total: number | null; detalhe: boolean }[];
};

export type SecVideo = {
  horarios: { publicado: string | null; agendada: string | null; inicio: string | null; fim: string | null; duracao_s: number | null; atraso_s: number | null; antecedencia_s: number | null };
  likes: (number | null)[] | null; t: number[] | null; likes_hoje: number | null;
  mudancas: { t: number | null; quando: string | null; tipo: string; de: string; para: string; depois_da_live: boolean }[];
  mudancas_monitoradas: boolean;
  video_inteiro: boolean;  // trecho: inscritos são do vídeo inteiro
  inscritos: { antes: number | null; depois: number | null; hoje: number | null; hoje_em: string | null };
  ficha: { k: string; v: string | null }[] | null;
};

export type SecDepois = {
  pontos: { rotulo: string; views: number | null; coletado_em: string | null; depois_s?: number | null }[];
  fim_coleta: { views: number; coletado_em: string } | null;
  hoje: { views: number; likes: number; comentarios: number; coletado_em: string } | null;
  comentarios: number | null;
  acompanhado: boolean;
  video_inteiro: boolean;  // trecho: os números são do vídeo inteiro
  top_comentarios?: { autor: string; texto: string; likes: number; respostas: number }[];
};

export type SecComparacao = {
  lives: { id: string; inicio: string; titulo: string; views: number | null; likes: number | null; comentarios: number | null; duracao_s: number | null; atraso_s: number | null; coleta: "coletada" | "perdida" | "não acompanhada"; esta: boolean }[];
  contadores_em: string | null;
  concorrencia: { quando: string; total: number; lista: { canal: string; titulo: string; espectadores: number; esta: boolean }[] } | null;
};

// ---- relatório final, publicação

export type Dossie = {
  gerado_em: string; modelo: string;
  veredito: string; veredito_sub: string;
  insights: { titulo: string; texto: string; base: string }[];
  recomendacao: string;
  achados: { rotulo: string; valor: string; unidade: string; cor: "aud" | "msg" | "part" | "ink3"; bar: number; texto: string }[];
  entrada: string[]; nao_entrada: string[];
};
export type EstadoDossie = { gerado: boolean; dossie: Dossie | null; modelo_atual?: string };

export type Publicacao = { canal_slug: string; slug: string; emitido_em: string; caminho: string };
export type EstadoPublicacao = { publicada: Publicacao | null; proposta: { canal_slug: string; slug: string; caminho: string } };

export type RelatorioPublico = {
  canal: { nome: string; handle: string | null; foto: string | null };
  titulo: string; inicio: string | null; duracao_s: number | null; janela_coletada_s: number | null;
  acompanhada: number | null;
  pilares: Pilares;               // os mesmos da página da live, sem as palavras do chat
  serie: { t: number[]; esp: (number | null)[]; mpm: number[] } | null;
  publicado: { em: string; autor_nome: string | null };
  url_video: string;
  outro_link_sem_coleta: boolean;  // o mesmo conteúdo passou em outro link, sem coleta
  relatorio: Relatorio | null;     // publicado de dentro de um relatório da Fama
};

// ---- ficha de métricas e comparação entre lives (api/ficha.py)

export type FormatoMetrica = "int" | "dec1" | "pct" | "pct1" | "pct2" | "x" | "brl" | "dur";
/** total: fora do ranking em coleta parcial · video: só na parte principal do vídeo · contexto: não ranqueia */
export type EscopoMetrica = "total" | "taxa" | "video" | "contexto";
export type MetricaDef = { chave: string; grupo: string; rotulo: string; formato: FormatoMetrica; escopo: EscopoMetrica; descricao: string };

export type Ficha = {
  versao: string;
  id: string;
  titulo: string | null;
  nucleo: string;
  canal_id: string;
  canal: string;
  inicio: string | null;
  estado: EstadoLive;
  categoria_id: string | null;
  categoria: string | null;
  tipo: TipoLive;
  parcial: boolean;   // acompanhou menos de 90% da transmissão
  curta: boolean;     // coleta com menos de 15 min: fora de todo ranking
  trecho: boolean;    // trecho de um vídeo que carregou mais de uma transmissão
  trecho_n: number | null;
  link: { comecou_como: string | null; inicio: string | null } | null;  // só em trecho
  // a parte que leva as visualizações do vídeo (a de maior audiência), quando não é esta
  views_em: { id: string; titulo: string | null } | null;
  ficaram_min: number | null;   // os minutos de valores.ficaram
  valores: Record<string, number | null>;
};

/** Momento marcado pela própria conta (api/marcados.py): segundos desde o início da live aberta. */
export type MomentoMarcado = {
  id: number; ini: number; fim: number | null; aberto: boolean;
  nome: string; descricao: string | null; link: string; criado_em: string;
};

export type Recorte = "canal" | "categoria" | "todas";
export type Posicao = { posicao: number | null; empatadas: number; n: number; min: number; mediana: number; max: number; valores: { id: string; nome: string | null; v: number }[] };
type FichaBase = { metricas: MetricaDef[]; grupos: Record<string, string>; versao: string };
export type FichaLive = FichaBase & { ficha: Ficha; posicoes: Record<Recorte, { n: number; metricas: Record<string, Posicao> }> };
export type ListaFichas = FichaBase & { fichas: Ficha[] };
export type DetalheComparacao = {
  serie: { t: number[]; esp: (number | null)[]; mpm: number[] } | null;
  // os picos de reação que a ficha conta, com a força em vezes o normal da live
  momentos: { t: number; tipo: string; vezes: number | null }[];
};
export type Comparacao = FichaBase & { fichas: Ficha[]; detalhes: Record<string, DetalheComparacao> };

// ---- Fama, a assistente de IA (api/fama.py)

export type FamaEstado = { liberada: boolean; motivo: "plano" | "desligada" | null; texto: string | null; max_lives?: number; limite_mes?: number | null; usadas_mes?: number };
// o saldo do mês, quanto custa cada coisa e no que foi gasto (perguntas juntas por conversa)
export type FamaCreditos = {
  incluida: boolean; usadas: number; limite: number | null; renova_em: string; gasto_mes_usd?: number;
  custos: Record<"pergunta" | "relatorio" | "comparacao", number>;
  extrato: { em: string; tipo: "pergunta" | "relatorio" | "comparacao"; creditos: number; n: number; titulo: string | null }[];
};
export type FamaConversaResumo = { id: number; titulo: string; perguntas: number; criada_em: string; atualizada_em: string };
export type FamaConversa = { id: number; mensagens: { papel: "pessoa" | "fama"; texto: string; em: string; lives: string[] | null; fontes: FamaFonte[] | null }[] };
export type FamaFonte = { ferramenta: string; rotulo: string; live: string | null };
export type FamaResposta = {
  conversa: number; resposta: string; fontes: FamaFonte[];
  uso: { chamadas: number; entrada: number; saida: number; cache_lido: number; custo_usd: number; modelo: string };
};

// ---- Relatórios da Fama (api/relatorios.py)

// contexto: o assunto do chat naquele minuto, resumido pela Fama (relatórios desde 04/12/2026)
export type RelatorioMomento = { t: number; hora: string; tempo: string; tipo: "queda_audiencia" | "pico_chat" | "recorde"; texto: string; link: string; contexto?: string };
export type RelatorioComparacao = {
  modo: "parecidas" | "canal" | "escolhidas"; grupo: string; n: number;
  linhas: ({ id: string; nome: string; canal: string; data: string; eu: boolean } & Record<string, number | string | boolean | null>)[];
  medianas: Record<string, number | null>; posicoes: Record<string, [number, number]>;
  metricas: { chave: string; rotulo: string }[]; texto: string; ids_comparar: string[]; criado_em: string;
  // todas as lives do grupo, da mais recente (desde 08/12/2026; antes, só as de "linhas")
  nomes?: { nome: string; data: string }[];
};
// uma conclusão do topo do relatório: o tom de "Audiência" e "Chat" contra o grupo vem da conta da Lively
export type Conclusao = { tema: string; tom: "bom" | "ruim" | "neutro"; texto: string };

// o texto da Fama em cada seção com gráfico: desde 08/12/2026 a conclusão e o que ela significa; antes, um parágrafo
export type TextoSecao = string | { leitura: string; texto: string };

export type Relatorio = {
  id: number; video_id: string; versao: number; criado_em: string; modelo: string | null;
  cab: { video_id: string; nome: string; titulo: string | null; canal: string; canal_id: string; categoria: string | null; data: string | null;
         inicio: string | null; fim: string | null; duracao_s: number | null; trecho: boolean; parcial: boolean; url: string };
  kpis: { pico: number | null; media: number | null; mensagens: number | null; pessoas: number | null;
          mpm: number | null; acompanhada: number | null; uma_vez_pct: number | null; sem_leitura_min: number | null;
          views_24h?: number | null;     // relatórios desde 08/12/2026
          // só na parte que começou com o público da anterior (desde 30/12/2026)
          recebeu_da_parte_anterior?: number; ficaram_pct?: number | null; ficaram_depois_de_min?: number | null };
  serie: { t: number[]; esp: (number | null)[]; mpm: number[] } | null;
  quedas_t: number[]; picos_t: number[];
  chat: { disponivel: boolean; tom: { positivo: number; neutro: number; negativo: number } | null; perguntas_pct: number | null;
          palavras: string[]; mediana_mpm: number | null; recorde: { valor: number; hora: string } | null };
  publico: { faixas: { faixa: string; n: number }[]; uma_vez: { n: number; pct: number } | null; top10pct: { pessoas: number; pct_msgs: number } | null;
             novos_membros: number | null; apoio_brl: number | null; superchats: number | null; voltaram_em_3_dias: { pessoas: number; pct: number; periodo_completo: boolean } | null };
  momentos: RelatorioMomento[];
  ressalvas: string[];
  // manchete e conclusões: o topo executivo (desde 08/12/2026); resumo: o dos relatórios de antes
  textos: { manchete?: string; conclusoes?: Conclusao[]; resumo?: string[]; audiencia: TextoSecao; chat: TextoSecao; publico: TextoSecao; mudanca?: string };
  /** o selo do topo, calculado pela Lively contra o grupo da comparação (api/relatorios.py veredito) */
  veredito?: { tom: "acima" | "abaixo" | "na" | "misto"; rotulo: string; acima: number; abaixo: number; na: number } | null;
  comparacao: RelatorioComparacao | null;
  /** quando a live mudou (relatórios desde 07/12/2026); null se o link teve uma transmissão só */
  mudou?: RelatorioMudou | null;
  versoes?: { id: number; versao: number; criado_em: string }[];
};
export type RelatorioMudou = {
  parte: number;
  partes: { n: number; nome: string; atual: boolean; inicio: string; fim: string | null; duracao_s: number | null;
            pico: number | null; recebeu_da_parte_anterior?: number; media: number | null; mpm: number | null; pessoas: number | null; coletada: boolean }[];
  trocas: { hora: string; de: string; para: string; antes: number | null; depois: number | null; depois_pct: number | null;
            lado: "comecou" | "terminou" }[];
};
export type RelatorioItem = { id: number; video_id: string; nome: string; canal: string; data: string | null; criado_em: string; versoes: number };

// ---- Relatório do mês (api/relatorio_mes.py, 09/12/2026): chega sozinho no dia 1º, um por conta
export type MesItem = { mes: string; rotulo: string; criado_em: string; visto: boolean; canais: string[]; lives: number };
type Medianas = Record<"pico" | "media" | "mpm" | "pessoas" | "views_24h", number | null>;
// tipo, parcial, acompanhada e recebeu: relatórios desde 30/12/2026 (antes, a parcial era só um nome em `parciais`)
export type MesLive = { id: string; nome: string; data: string; relatorio_id: number | null; tipo?: TipoLive; parcial?: boolean;
  acompanhada?: number | null; recebeu?: number | null; ficaram?: number | null; ficaram_min?: number | null } & Medianas;
export type MesMomento = {
  video_id: string; live: string; data: string; t: number; hora: string; msgs: number; vezes: number | null;
  palavras: string[]; link: string; assunto?: string;
};
export type MesCanal = {
  canal_id: string; canal: string;
  /** dd/mm, só quando a conta passou a acompanhar o canal dentro do mês */
  desde: string | null;
  n: number; n_inteiras: number; horas: number; medianas: Medianas;
  /** o tipo das lives da mediana, quantas são e como a tela a chama ("jogo típico"); relatórios desde 30/12/2026 */
  tipo?: TipoLive | null; n_tipica?: number; tipica?: string;
  por_tipo?: { tipo: TipoLive; nome: string; n: number; medianas: Medianas }[];
  /** com MIN_LIVES lives inteiras a Lively conclui; com elas também no mês anterior, compara */
  conclusivo: boolean; comparavel: boolean;
  anterior: { n: number; medianas: Medianas } | null;
  dif: Partial<Record<keyof Medianas, number>>;
  selo: { tom: "acima" | "abaixo" | "na" | "misto"; rotulo: string } | null;
  lives: MesLive[]; parciais: { id: string; nome: string; data: string }[];
  competicoes: { nome: string; n: number; pico: number | null; mpm: number | null; pessoas: number | null; lives: string[];
    /** algum jogo foi acompanhado em parte: o pico é "pelo menos" */ pelo_menos?: boolean }[];
  momentos: MesMomento[]; palavras: { p: string; n: number }[];
};
export type RelatorioMes = {
  id: number; mes: string; rotulo: string; anterior: string; anterior_rotulo: string; criado_em: string; modelo: string | null;
  visto: boolean; n_lives: number; canais: MesCanal[];
  textos: { manchete: string; conclusoes: (Conclusao & { canal?: string })[] };
  ressalvas: string[];
};
