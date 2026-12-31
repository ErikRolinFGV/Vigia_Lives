// A página de uma live coletada: "o que aconteceu", com tudo o que a coleta
// mede, em números e gráficos, sem conclusão pronta (refeita em 07/12/2026,
// quando a versão de 04/12 ficou simples demais e só o relatório mostrava
// tom, palavras e pessoas). Interpretar e comparar fica com o relatório e a
// Fama. Os mesmos blocos servem ao link público (pages/Publico.tsx).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useApi } from "../../api/client";
import type { EnquetePilar, FamaEstado, LiveDetalhe, MomentoMarcado, MomentoPilar, MudouPilar, Pilares, Serie } from "../../api/types";
import { SerieChart, type Marca } from "../../components/charts";
import { BarraH, useHoverSync } from "../../components/blocos";
import { Dica } from "../../components/Dica";
import { BotaoProgresso } from "../../components/BotaoProgresso";
import { Contador } from "../../components/Contador";
import { useDeslizante, useInclinacao, useRevelar } from "../../lib/movimento";
import { barrasDentro, gbox, px, type Geo } from "../../lib/chart";
import { DEFINICAO } from "../../lib/ficha";
import { brl, compacto, duracao, hhmm, hora, n, nomeLive, pct } from "../../lib/format";
import { useSessao } from "../../state/sessao";
import s from "./pilares.module.css";
import { useRelatorio, useTemFama } from "./useRelatorio";
import { EsqSecoes } from "../../components/Esqueleto";
import { ListaMarcados, MarcarMomento, MarcasMarcados, perguntaMarcado, useMarcados, type Marcados } from "../../components/Marcados";

const GEO = 26;
/** Onde a seção para ao rolar até ela: abaixo da barra do topo e do menu (igual ao scroll-margin-top do .bloco). */
const MARGEM_SECAO = 104;
/** Rolagem que sobra depois da penúltima seção chegar ao menu (useFolga). */
const SOBRA_FIM = 48;
const NOME: Record<MomentoPilar["tipo"], string> = {
  pico_chat: "Pico de reação", queda_audiencia: "Queda de audiência", recorde: "Recorde de audiência",
};
const COR: Record<MomentoPilar["tipo"], string> = {
  pico_chat: "var(--msg)", queda_audiencia: "var(--red)", recorde: "var(--aud)",
};
const IDIOMA: Record<string, string> = {
  pt: "português", es: "espanhol", en: "inglês", fr: "francês", it: "italiano", de: "alemão", ja: "japonês", ko: "coreano",
};

/** Abre a Fama com a pergunta escrita (components/Fama.tsx); a pessoa revisa e envia. */
export function perguntarFama(pergunta: string, lives: string[]) {
  window.dispatchEvent(new CustomEvent("lively:fama", { detail: { pergunta, lives } }));
}

/** Segundos desde o início → hora do relógio no fuso da conta ("23:28"). */
export function useRelogio(inicio: string | null) {
  const { conta } = useSessao();
  return (t: number) => (inicio ? hora(new Date(Date.parse(inicio) + t * 1000).toISOString(), conta.tz) : hhmm(t));
}

/** ajustar: abre a janela "Quando a live mudou" (só para quem adicionou o canal). */
export function PaginaPilares({ live, serie, ajustar }: { live: LiveDetalhe; serie: Serie | null; ajustar?: () => void }) {
  const p = useApi<Pilares>(`/lives/${encodeURIComponent(live.id)}/pilares`);
  if (p.erro) return <div className={s.erro}>{p.erro.message}</div>;
  if (!p.dados) return <EsqSecoes />;
  return <Conteudo live={live} serie={serie} p={p.dados} ajustar={ajustar} />;
}

function Conteudo({ live, serie, p, ajustar }: { live: LiveDetalhe; serie: Serie | null; p: Pilares; ajustar?: () => void }) {
  const { admin } = useSessao();
  const fama = useApi<FamaEstado>("/fama/estado");
  const { hash } = useLocation();
  const marcados = useMarcados(live.id);
  // "Ver na live" do relatório chega com #secao: a página só existe depois dos números
  useEffect(() => {
    const el = hash ? document.getElementById(hash.slice(1)) : null;
    el?.scrollIntoView({ block: "start" });
  }, [hash]);
  return (
    // os marcados aparecem quando a lista chega (uma API de antes deles não tem a rota)
    <SecoesLive p={p} serie={serie} comFama={!!fama.dados?.liberada} interno ajustar={ajustar} marcados={marcados.carregou ? marcados : undefined}
      coleta={admin ? <Coleta live={live} p={p} /> : null} />
  );
}

type Secao = { id: string; nome: string };

/** A página inteira: faixa de números, menu e seções. */
export function SecoesLive({ p, serie, comFama, interno = false, ajustar, coleta, marcados }: {
  p: Pilares; serie: Serie | null; comFama: boolean;
  /** os momentos que a conta marcou (só dentro da Lively; o link público não tem) */
  marcados?: Marcados;
  /** dentro da Lively: botão do Comparar e links para as outras partes (o link público não tem essas telas) */
  interno?: boolean;
  ajustar?: () => void;
  coleta?: ReactNode;
}) {
  const relogio = useRelogio(p.inicio);
  const temSerie = !!serie && serie.t.length > 1;
  const temDepois = p.visualizacoes.pontos.length > 0 || p.visualizacoes.curtidas != null || p.visualizacoes.mudancas.length > 0;
  // com os marcados, a seção sempre existe: é onde se marca
  const temMomentos = p.momentos.lista.length > 0 || !!marcados;
  const temEnquetes = p.momentos.enquetes.length > 0;
  const secoes: Secao[] = [
    { id: "audiencia", nome: "Audiência" },
    ...(p.conversa ? [{ id: "conversa", nome: "Conversa" }] : []),
    ...(temMomentos ? [{ id: "momentos", nome: "Momentos" }] : []),
    ...(temEnquetes ? [{ id: "enquetes", nome: "Enquetes" }] : []),
    ...(p.publico ? [{ id: "publico", nome: "Público" }] : []),
    ...(temDepois ? [{ id: "depois", nome: "Depois da live" }] : []),
    ...(p.mudou ? [{ id: "mudou", nome: "Quando a live mudou" }] : []),
  ];
  const folga = useFolga(secoes.map(x => x.id).join(","));
  // as seções abaixo da tela entram subindo quando a rolagem chega nelas
  const pagina = useRevelar<HTMLDivElement>([p.id]);
  return (
    <div className={s.pagina} ref={pagina}>
      <Faixa p={p} relogio={relogio} />
      <Menu secoes={secoes} />
      <Audiencia p={p} serie={temSerie ? serie : null} relogio={relogio} marcados={marcados?.lista} />
      {p.conversa && <Conversa p={p} c={p.conversa} serie={temSerie ? serie : null} relogio={relogio} marcados={marcados?.lista} />}
      {temMomentos && <Momentos id={p.id} p={p} relogio={relogio} comFama={comFama} serie={temSerie ? serie : null} marcados={marcados} />}
      {temEnquetes && <Enquetes lista={p.momentos.enquetes} relogio={relogio} />}
      {p.publico && <Publico u={p.publico} />}
      {temDepois && <Depois p={p} relogio={relogio} />}
      {p.mudou && <Mudou id={p.id} m={p.mudou} interno={interno} ajustar={ajustar} />}
      {interno && p.comparavel && (
        <div className={s.compararFim}>
          <Link to={`/yt/comparar?ids=${encodeURIComponent(p.id)}`} className="botao-claro">Comparar com outras lives</Link>
        </div>
      )}
      {coleta}
      <div ref={folga.ref} aria-hidden className={s.folga} style={{ height: folga.altura }} />
    </div>
  );
}

/**
 * Espaço vazio no fim da página. Sem ele, "Público" e "Depois da live", curtas
 * e no fim, ficavam juntas na tela e clicar nelas não mexia a página
 * (07/12/2026). Mas deixar a última subir até o menu sobrava branco demais:
 * a folga só deixa a penúltima subir até o menu (com uma sobra, para ela não
 * coincidir com o fim da página); a última vai para o fim e fica na metade de
 * cima da tela.
 */
function useFolga(ids: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [altura, setAltura] = useState(0);
  useEffect(() => {
    const fim = ref.current, pagina = fim?.parentElement;
    const lista = ids ? ids.split(",") : [];
    if (!fim || !pagina || lista.length < 2) { setAltura(0); return; }
    const medir = () => {
      const ultima = document.getElementById(lista[lista.length - 1]);
      const penultima = document.getElementById(lista[lista.length - 2]);
      if (!ultima || !penultima) return;
      // da borda de cima da seção até o fim do conteúdo (inclui o botão do Comparar e a Coleta)
      const ate = (el: HTMLElement) => fim.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const alcance = window.innerHeight - MARGEM_SECAO;
      const tudo = alcance - ate(ultima);
      const quase = alcance - ate(penultima) + SOBRA_FIM;
      setAltura(Math.max(0, Math.round(Math.min(tudo, quase))));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(pagina);
    window.addEventListener("resize", medir);
    return () => { ro.disconnect(); window.removeEventListener("resize", medir); };
  }, [ids]);
  return { ref, altura };
}

// ---------------------------------------------------------------- faixa e menu

function diaMes(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/**
 * Os números do topo. O rótulo diz o que é o número sem jargão; a definição
 * aparece ao passar o mouse ou focar, sem texto fixo embaixo do número.
 * "Espectadores que escreveram" (1 a cada N) saiu daqui por ser difícil de
 * entender: fica para a Fama responder, se perguntarem (07/12/2026).
 */
function Faixa({ p, relogio }: { p: Pilares; relogio: (t: number) => string }) {
  const a = p.audiencia, c = p.conversa, v = p.visualizacoes;
  const views = v.h24 ?? v.ultima;
  const itens: { k: string; v: ReactNode; cor: string; def: string }[] = [
    a.recebeu ? { k: "Recebeu da parte anterior", v: <Contador valor={a.recebeu} formato={compacto} />, cor: "var(--aud)", def: DEFINICAO.recebeu }
    : { k: "Pico de espectadores", v: <Contador valor={a.pico} formato={compacto} />, cor: "var(--aud)",
      def: a.pico_t != null ? DEFINICAO.pico.replace(".", `, às ${relogio(a.pico_t)}.`) : DEFINICAO.pico },
    { k: "Média de espectadores", v: <Contador valor={a.media} formato={compacto} />, cor: "var(--aud)", def: DEFINICAO.media },
    ...(c ? [
      { k: "Escreveram no chat", v: <Contador valor={c.pessoas} formato={compacto} />, cor: "var(--msg)", def: DEFINICAO.pessoas },
      // abaixo de 10, com uma casa ("1,9", não "2"), como na tabela das partes (25/12/2026)
      { k: "Mensagens por minuto", v: <Contador valor={c.mpm} formato={x => n(x, c.mpm != null && c.mpm < 10 ? 1 : 0)} />, cor: "var(--msg)", def: DEFINICAO.mpm },
    ] : []),
    // as visualizações são do vídeo: aparecem uma vez, na parte de maior audiência dele
    ...(views != null && !v.contadas_em ? [{
      k: v.h24 != null ? (v.h24_lida_em ? `Visualizações em ${diaMes(v.h24_lida_em)}` : "Visualizações em 24 h") : "Visualizações até agora",
      v: <Contador valor={views} formato={compacto} />, cor: "var(--ink3)",
      def: (v.h24 == null ? "Visualizações do vídeo na leitura mais recente. A de 24 horas depois do fim ainda não chegou."
        : v.h24_lida_em ? `Visualizações do vídeo lidas em ${diaMes(v.h24_lida_em)}: a leitura de 24 horas depois do fim saiu atrasada.`
        : DEFINICAO.views24)
        // parte de um link: o YouTube conta as views do vídeo todo, não de cada parte
        + (v.video_inteiro ? " São do vídeo inteiro, com todas as partes do link." : ""),
    }] : []),
  ];
  return (
    <div className={s.faixaCaixa}>
      <div className={`${s.faixaNum} cascata`} style={{ ["--n" as string]: itens.length, ["--n3" as string]: itens.length === 4 ? 2 : Math.min(itens.length, 3) }}>
        {itens.map(x => (
          <Dica key={x.k} bloco texto={x.def} className={s.num6}>
            <span className={s.num6k}><i style={{ background: x.cor }} /><span>{x.k}</span></span>
            <b>{x.v}</b>
          </Dica>
        ))}
      </div>
    </div>
  );
}

function Menu({ secoes }: { secoes: Secao[] }) {
  const { hash } = useLocation();
  const pedida = secoes.find(x => `#${x.id}` === hash)?.id;
  const [ativa, setAtiva] = useState(pedida ?? secoes[0]?.id);
  // depois de um clique (ou de chegar por "Ver na live"), a rolagem suave não troca a seção marcada
  const travada = useRef(pedida ? Date.now() + 1500 : 0);
  const ids = secoes.map(x => x.id).join(",");
  useEffect(() => {
    const els = ids.split(",").map(id => document.getElementById(id)).filter((x): x is HTMLElement => !!x);
    let quadro = 0;
    const medir = () => {
      quadro = 0;
      if (Date.now() < travada.current || !els.length) return;
      // a ativa é a última cujo topo já passou do menu; no fim da página, a última que já aparece bem na tela
      const noFim = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      // fora do fim, vale a seção que já ocupa o terço de cima da tela (o clique num marcador do gráfico centraliza o item)
      const linha = noFim ? window.innerHeight - 160 : Math.max(130, window.innerHeight * 0.35);
      let atual = els[0];
      for (const el of els) if (el.getBoundingClientRect().top <= linha) atual = el;
      setAtiva(atual.id);
    };
    const rolou = () => { if (!quadro) quadro = requestAnimationFrame(medir); };
    window.addEventListener("scroll", rolou, { passive: true });
    return () => { window.removeEventListener("scroll", rolou); if (quadro) cancelAnimationFrame(quadro); };
  }, [ids]);
  // o sublinhado da seção ativa desliza de um botão para o outro
  const { caixa, marcador } = useDeslizante<HTMLElement, HTMLSpanElement>('[data-ativa="true"]', [ativa, ids]);
  if (secoes.length < 2) return null;
  const ir = (id: string) => {
    setAtiva(id);
    travada.current = Date.now() + 1000;
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <nav className={s.menu} ref={caixa} aria-label="Seções da live">
      <span className={`deslizante ${s.sublinhado}`} ref={marcador} aria-hidden />
      {secoes.map(x => (
        <button key={x.id} type="button" data-ativa={x.id === ativa} onClick={() => ir(x.id)}>{x.nome}</button>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- peças

function Bloco({ id, cor, titulo, nota, acoes, children }: { id: string; cor: string; titulo: string; nota?: string; acoes?: ReactNode; children: ReactNode }) {
  const h2 = <h2 className={s.titulo}><i style={{ background: cor }} />{titulo}{nota && <small>{nota}</small>}</h2>;
  return (
    <section id={id} className={s.bloco}>
      {acoes ? <div className={s.tituloLinha}>{h2}<div className={s.tituloAcoes}>{acoes}</div></div> : h2}
      {children}
    </section>
  );
}

function Num({ k, v, nota, largo }: { k: string; v: ReactNode; nota?: ReactNode; largo?: boolean }) {
  return (
    <div className={s.numero} data-largo={largo || undefined}>
      <span>{k}</span><b>{v}</b>{nota && <small>{nota}</small>}
    </div>
  );
}

/** Gráfico de uma seção, com a leitura do minuto sob o mouse e os momentos numerados. */
/**
 * Leva até um item de uma seção ("momento-3", "enquete-9") e o destaca por
 * um instante. A enquete escondida atrás do "Mostrar as 15" abre antes.
 */
function irAte(id: string) {
  window.dispatchEvent(new CustomEvent("lively:mostrar", { detail: id }));
  let tentativas = 0;
  const ir = () => {
    const el = document.getElementById(id);
    if (!el) { if (++tentativas < 20) requestAnimationFrame(ir); return; }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.removeAttribute("data-destaque");
    void el.offsetWidth; // recomeça a animação se o mesmo item for clicado de novo
    el.setAttribute("data-destaque", "");
    window.setTimeout(() => el.removeAttribute("data-destaque"), 2200);
  };
  ir();
}

/**
 * Gráfico de uma seção, com a leitura do minuto sob o mouse, os momentos
 * numerados e as enquetes (quadrados na base). Clicar num momento ou numa
 * enquete leva ao item na seção dele (07/12/2026).
 */
function Grafico({ sr, vals, tipo, cor, H, unidade, relogio, momentos, enquetes = [], extras = [], trocas = [], marcados = [] }: {
  sr: { t: number[] }; vals: (number | null)[]; tipo: "linha" | "barras"; cor: string; H: number; unidade: string;
  relogio: (t: number) => string; momentos: MomentoPilar[]; enquetes?: EnquetePilar[]; extras?: number[];
  /** os momentos que a conta marcou: faixa do intervalo e bandeira no começo */
  marcados?: MomentoMarcado[];
  /** troca do que o link passava: linha forte com a hora em cima */
  trocas?: number[];
}) {
  const hover = useHoverSync(sr.t.length, GEO, tipo === "barras");
  const i = hover.idx;
  const idx = (t: number) => { const k = sr.t.findIndex(x => x >= t); return k < 0 ? sr.t.length - 1 : k; };
  const linhas = (g: Geo): Marca[] => [
    ...extras.map(t => ({ x: px(idx(t), sr.t.length, g), stroke: "var(--ink4)", w: 1, tracejada: true })),
    ...trocas.map(t => ({ x: px(idx(t), sr.t.length, g), stroke: "var(--ink2)", w: 2, tracejada: true })),
    ...momentos.map(m => ({ x: px(idx(m.t), sr.t.length, g), stroke: COR[m.tipo], w: 1.4 })),
  ];
  const numeros = (g: Geo) => {
    // momentos colados (recorde e queda no mesmo minuto) descem um degrau para não se cobrirem
    let antes = -Infinity, nivel = 0;
    return (
      <g>
        {marcados.length > 0 && (
          <MarcasMarcados lista={marcados} g={g} x={t => px(idx(t), sr.t.length, g)} relogio={relogio} clicar={m => irAte(`marcado-${m.id}`)} />
        )}
        {momentos.map((m, k) => {
          const x = px(idx(m.t), sr.t.length, g);
          nivel = x - antes < 24 ? nivel + 1 : 0;
          antes = x;
          const y = g.top + 9 + nivel * 24;
          return (
            <g key={k} className={s.marcador} onClick={() => irAte(`momento-${k + 1}`)}>
              <title>{`${k + 1} · ${NOME[m.tipo]} às ${relogio(m.t)}`}</title>
              <circle cx={x} cy={y} r={11} style={{ fill: COR[m.tipo], stroke: "var(--surface)", strokeWidth: 2 }} />
              <text x={x} y={y + 4.5} textAnchor="middle" fontSize={13} fontWeight={700} style={{ fill: "#fff" }}>{k + 1}</text>
            </g>
          );
        })}
        {trocas.map(t => {
          const x = px(idx(t), sr.t.length, g);
          return <text key={`t${t}`} x={x + 6} y={g.top + 4} fontSize={13} fontWeight={600} style={{ fill: "var(--ink2)" }}>{relogio(t)}</text>;
        })}
        {enquetes.map((e, k) => {
          if (e.t == null) return null;
          const x = px(idx(e.t), sr.t.length, g);
          return (
            <g key={`e${k}`} className={s.marcador} onClick={() => irAte(`enquete-${k + 1}`)}>
              <title>{`Enquete às ${relogio(e.t)}${e.pergunta ? `: ${e.pergunta}` : ""}`}</title>
              <rect x={x - 6} y={g.bot - 14} width={12} height={12} rx={2} style={{ fill: "var(--surface)", stroke: "var(--msg)", strokeWidth: 2.5 }} />
            </g>
          );
        })}
      </g>
    );
  };
  const v = i >= 0 ? vals[i] : null;
  const pender = useInclinacao<HTMLSpanElement>("baixo");
  const caixa = gbox(H, 13, GEO);
  const em = i >= 0 ? px(i, sr.t.length, tipo === "barras" ? barrasDentro(caixa, sr.t.length) : caixa) / 10 : 0;
  return (
    <div className={s.grafico} data-inclina>
      <div className={s.leitura}>
        {i >= 0 && (
          <span ref={pender} style={{ "--em": `${em.toFixed(2)}%` } as CSSProperties}>
            {relogio(sr.t[i])} · <b>{v == null ? "sem leitura" : n(v)}</b> {v == null ? "" : unidade}
          </span>
        )}
      </div>
      <div {...hover.area}>
        <SerieChart vals={vals} times={sr.t} H={H} tipo={tipo} cor={cor} fs={13} geo={GEO}
          hoverIdx={i} marcas={linhas} extra={numeros} rotuloX={relogio} />
      </div>
      {(enquetes.some(e => e.t != null) || marcados.length > 0) && (
        <div className={s.legMarcas}>
          {momentos.length > 0 && <span><i className={s.legBola} />momento</span>}
          {enquetes.some(e => e.t != null) && <span><i className={s.legQuad} />enquete</span>}
          {marcados.length > 0 && <span><i className={s.legBandeira} />marcado por você</span>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- seções

function atraso(seg: number | null): string | undefined {
  if (seg == null) return undefined;
  if (Math.abs(seg) < 60) return "no horário marcado";
  const m = duracao(Math.abs(seg));
  return seg > 0 ? `${m} de atraso` : `${m} antes do horário`;
}

function Audiencia({ p, serie, relogio, marcados }: { p: Pilares; serie: Serie | null; relogio: (t: number) => string; marcados?: MomentoMarcado[] }) {
  const a = p.audiencia;
  const mudancas = p.visualizacoes.mudancas.flatMap(m => (m.t != null && !m.depois_da_live ? [m.t] : []));
  return (
    <Bloco id="audiencia" cor="var(--aud)" titulo="Audiência">
      <div className={s.linhaNumeros}>
        {a.recebeu
          ? <Num k="Recebeu da parte anterior" v={n(a.recebeu)}
              nota={a.ficaram != null ? `${n(a.ficaram)}% ainda assistia ${n(a.ficaram_min)} min depois` : undefined} />
          : <Num k="Pico" v={n(a.pico)} nota={a.pico_t != null ? `às ${relogio(a.pico_t)}` : undefined} />}
        <Num k="Média" v={n(a.media)} />
        {a.ao_fim != null && <Num k="Ao fim" v={n(a.ao_fim)} nota={a.ao_fim_t != null ? `às ${relogio(a.ao_fim_t)}` : undefined} />}
        <Num k="Começou" v={relogio(0)} nota={atraso(a.atraso_s)} />
        {a.duracao_s != null && <Num k="Duração" v={duracao(a.duracao_s)} />}
      </div>
      {serie && (
        <Grafico sr={serie} vals={serie.esp} tipo="linha" cor="var(--aud)" H={240} unidade="assistindo"
          relogio={relogio} momentos={p.momentos.lista} enquetes={p.momentos.enquetes} extras={mudancas} marcados={marcados} />
      )}
    </Bloco>
  );
}

/** ["Moderação", "Emojis", "Marcas citadas"] → "Moderação, emojis e marcas citadas" */
function resumo(itens: string[]) {
  const t = itens.join(", ").replace(/, ([^,]*)$/, " e $1");
  return t.charAt(0) + t.slice(1).toLowerCase();
}

function Conversa({ p, c, serie, relogio, marcados }: { p: Pilares; c: NonNullable<Pilares["conversa"]>; serie: Serie | null; relogio: (t: number) => string; marcados?: MomentoMarcado[] }) {
  const idiomas = c.idiomas.map(x => `${IDIOMA[x.idioma] ?? x.idioma} ${x.pct < 0.5 ? "<1%" : pct(x.pct, 0)}`).join(" · ");
  const mod = c.moderacao;
  const recolhidos = [
    mod && { k: "Moderação", v: [`${n(mod.banimentos)} ${mod.banimentos === 1 ? "banimento" : "banimentos"}`,
      `${n(mod.suspensoes)} ${mod.suspensoes === 1 ? "suspensão" : "suspensões"}`,
      `${n(mod.apagadas)} ${mod.apagadas === 1 ? "mensagem apagada" : "mensagens apagadas"}`,
      `${n(mod.moderadores)} ${mod.moderadores === 1 ? "moderador" : "moderadores"}`].join(" · ") },
    c.emojis.length > 0 && { k: "Emojis", v: c.emojis.map(x => `${x.e} ${n(x.n)}`).join("  ") },
    c.marcas.length > 0 && { k: "Marcas citadas", v: c.marcas.map(x => `${x.marca} ${n(x.n)}`).join(" · ") },
  ].filter((x): x is { k: string; v: string } => !!x);
  return (
    <Bloco id="conversa" cor="var(--msg)" titulo="Conversa">
      <div className={s.linhaNumeros}>
        <Num k="Mensagens" v={n(c.mensagens)} />
        {/* sem a "mediana" embaixo: termo técnico para quem lê (25/12/2026) */}
        <Num k="Por minuto" v={c.mpm != null ? n(c.mpm, c.mpm < 10 ? 1 : 0) : "—"} />
        <Num k="Escreveram" v={n(c.pessoas)} />
        {c.perguntas_pct != null && <Num k="Perguntas" v={pct(c.perguntas_pct, 1)} />}
        {idiomas && <Num k="Idiomas" v={idiomas} largo />}
      </div>
      {serie && (
        <Grafico sr={serie} vals={serie.mpm} tipo="barras" cor="var(--msg)" H={190} unidade="mensagens no minuto"
          relogio={relogio} momentos={p.momentos.lista} enquetes={p.momentos.enquetes} marcados={marcados} />
      )}
      {(c.tom || c.palavras.length > 0) && (
        <div className={s.linhaDupla}>
          {c.tom && (
            <div className={s.parte}>
              <span className={s.rotPeq}>Tom das mensagens</span>
              <div className={s.tom}>
                <i style={{ width: `${c.tom.positivo}%`, background: "var(--ok)" }} />
                <i style={{ width: `${c.tom.neutro}%`, background: "var(--line2)" }} />
                <i style={{ width: `${c.tom.negativo}%`, background: "var(--red)" }} />
              </div>
              <div className={s.leg}>
                <span><i style={{ background: "var(--ok)" }} />positivo {pct(c.tom.positivo, 0)}</span>
                <span><i style={{ background: "var(--line2)" }} />neutro {pct(c.tom.neutro, 0)}</span>
                <span><i style={{ background: "var(--red)" }} />negativo {pct(c.tom.negativo, 0)}</span>
              </div>
            </div>
          )}
          {c.palavras.length > 0 && (
            <div className={s.parte}>
              <span className={s.rotPeq}>Palavras da live</span>
              <div className={s.palavras}>{c.palavras.map(w => <span key={w.p}>{w.p} <small>{n(w.n)}</small></span>)}</div>
            </div>
          )}
        </div>
      )}
      {recolhidos.length > 0 && (
        <details className={s.recolhido}>
          <summary>{resumo(recolhidos.map(x => x.k))}</summary>
          <div className={s.recolhidoCorpo}>
            {recolhidos.map(x => <div key={x.k}><span className={s.rotPeq}>{x.k}</span><span>{x.v}</span></div>)}
          </div>
        </details>
      )}
    </Bloco>
  );
}

// ---------------------------------------------------------------- momentos

function fatos(m: MomentoPilar): string {
  if (m.tipo === "pico_chat") {
    return [m.vezes != null ? `${n(m.vezes, 1)}× o normal` : null, m.msgs != null ? `${n(m.msgs)} mensagens no minuto` : null]
      .filter(Boolean).join(" · ");
  }
  if (m.tipo === "queda_audiencia") {
    return `−${n(m.queda_pct)}%` + (m.espectadores != null ? ` · ${n(m.espectadores)} assistindo` : "");
  }
  return `${n(m.espectadores)} assistindo` + (m.chat_junto != null ? ` · recorde do chat no mesmo minuto (${n(m.chat_junto)} mensagens)` : "");
}

function pergunta(m: MomentoPilar, quando: string): string {
  if (m.tipo === "queda_audiencia") return `O que acontecia ${quando}, quando a audiência caiu?`;
  if (m.tipo === "recorde") return `O que acontecia ${quando}, no recorde de audiência?`;
  return `Do que o chat falava ${quando}?`;
}

function Momentos({ id, p, relogio, comFama, serie, marcados }: {
  id: string; p: Pilares; relogio: (t: number) => string; comFama: boolean; serie: Serie | null; marcados?: Marcados;
}) {
  const lista = p.momentos.lista;
  const [janela, setJanela] = useState<MomentoMarcado | "novo" | null>(null);
  const meus = marcados?.lista ?? [];
  const fimLive = Math.max(p.audiencia.duracao_s ?? 0, serie?.t.at(-1) ?? 0);
  return (
    <Bloco id="momentos" cor="var(--amb)" titulo="Momentos"
      acoes={marcados && p.inicio ? <button type="button" className="botao-claro" onClick={() => setJanela("novo")}>Marcar momento</button> : undefined}>
      {lista.length > 0 && (
        <ol className={s.momentos}>
          {lista.map((m, k) => {
            const quando = `às ${relogio(m.t)} (${hhmm(m.t)} de live)`;
            return (
              <li key={k} id={`momento-${k + 1}`} className={s.momento}>
                <span className={s.bola} style={{ background: COR[m.tipo] }}>{k + 1}</span>
                <span className={s.hora}>{relogio(m.t)}</span>
                <div className={s.momCorpo}>
                  <div><b>{NOME[m.tipo]}</b> <span className={s.fatos}>{fatos(m)}</span></div>
                  {m.palavras.length > 0 && (
                    <div className={s.palavras}>{m.palavras.map(w => <span key={w}>{w}</span>)}</div>
                  )}
                </div>
                <div className={s.acoes}>
                  <a href={m.link} target="_blank" rel="noopener noreferrer">Assistir ↗</a>
                  {comFama && <button type="button" onClick={() => perguntarFama(pergunta(m, quando), [id])}>Perguntar à Fama</button>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {meus.length > 0 && (
        <div className={s.marcados} data-depois={lista.length > 0 || undefined}>
          <span className={s.rotPeq}>Marcados por você</span>
          <ListaMarcados lista={meus} relogio={relogio} editar={m => setJanela(m)}
            acabou={m => marcados!.mudar(m.id, { acabou_agora: true })}
            perguntar={comFama ? m => perguntarFama(perguntaMarcado(m, relogio), [id]) : undefined} />
        </div>
      )}
      {marcados?.carregou && !lista.length && !meus.length && (
        <div className={s.semMomentos}>Marque um momento, como a entrada de um anúncio, para guardar o que aconteceu.</div>
      )}
      {janela && marcados && p.inicio && (
        <MarcarMomento inicio={p.inicio} serie={serie} fimLive={fimLive} editar={janela === "novo" ? undefined : janela}
          salvar={c => (janela === "novo" ? marcados.criar(c) : marcados.mudar(janela.id, c))}
          apagar={janela === "novo" ? undefined : () => marcados.apagar(janela.id)}
          fechar={() => setJanela(null)} />
      )}
    </Bloco>
  );
}

// ---------------------------------------------------------------- enquetes

/** As enquetes do chat, cada uma com todas as opções; as 6 primeiras, e o resto ao pedir. */
function Enquetes({ lista, relogio }: { lista: Pilares["momentos"]["enquetes"]; relogio: (t: number) => string }) {
  const [todas, setTodas] = useState(false);
  // clique num quadrado do gráfico: a enquete pode estar entre as escondidas
  useEffect(() => {
    const abrir = (ev: Event) => {
      const m = /^enquete-(\d+)$/.exec(String((ev as CustomEvent).detail));
      if (m && +m[1] > 6) setTodas(true);
    };
    window.addEventListener("lively:mostrar", abrir);
    return () => window.removeEventListener("lively:mostrar", abrir);
  }, []);
  const vistas = todas ? lista : lista.slice(0, 6);
  return (
    <Bloco id="enquetes" cor="var(--msg)" titulo="Enquetes" nota={lista.length > 1 ? `${lista.length} no chat` : undefined}>
      <div className={s.enquetes}>
        {vistas.map((e, k) => (
          <div key={k} id={`enquete-${k + 1}`} className={s.enquete}>
            <div className={s.enqCab}>
              <span>{e.t != null ? relogio(e.t) : "—"}</span>
              {e.votos != null && <span>{n(e.votos)} {e.votos === 1 ? "voto" : "votos"}</span>}
            </div>
            <div className={s.pergunta}>{e.pergunta || "Enquete sem pergunta"}</div>
            <div className={s.opcoes}>
              {e.opcoes.map((o, i) => (
                // o texto inteiro em cima e a barra embaixo: opção de enquete costuma ser longa
                <div key={i} className={s.opcao} data-lider={i === 0 || undefined}>
                  <span>{o.texto || "—"}</span>
                  <b>{o.pct != null ? pct(o.pct, 0) : "—"}</b>
                  <i><i style={{ width: `${o.pct ?? 0}%` }} /></i>
                </div>
              ))}
            </div>
            {e.link && <a href={e.link} target="_blank" rel="noopener noreferrer" className={s.enqAssistir}>Assistir ↗</a>}
          </div>
        ))}
      </div>
      {lista.length > 6 && (
        <button type="button" className={s.mais} onClick={() => setTodas(t => !t)}>{todas ? "Mostrar menos" : `Mostrar as ${lista.length}`}</button>
      )}
    </Bloco>
  );
}

// ---------------------------------------------------------------- público e depois da live

function Publico({ u }: { u: NonNullable<Pilares["publico"]> }) {
  const max = Math.max(1, ...u.faixas.map(x => x.n));
  return (
    <Bloco id="publico" cor="var(--part)" titulo="Público">
      <div className={s.corpo}>
        <div className={s.barras}>
          <span className={s.rotPeq}>Pessoas por quantidade de mensagens</span>
          {u.faixas.map(x => <BarraH key={x.faixa} rotulo={x.faixa} w={`${(x.n / max) * 100}%`} valor={n(x.n)} cor="var(--part)" colRotulo={96} colValor={64} />)}
        </div>
        <div className={s.numeros}>
          {u.uma_vez_pct != null && <Num k="Escreveram 1 vez" v={pct(u.uma_vez_pct, 0)} />}
          {u.top10 && <Num k="10% mais ativos" v={pct(u.top10.pct_msgs, 0)} nota="das mensagens" />}
          <Num k="Membros que escreveram" v={n(u.membros_no_chat)} />
          {u.novos_membros > 0 && <Num k="Novos membros" v={n(u.novos_membros)} />}
          {u.total_brl > 0 && <Num k="Super Chat" v={brl(u.total_brl)} nota={`${n(u.superchats)} ${u.superchats === 1 ? "mensagem" : "mensagens"}`} />}
          {u.presentes > 0 && <Num k="Assinaturas presenteadas" v={n(u.presentes)} />}
          {u.antes && (
            <Num k="Já escreveram antes" v={u.antes.pct >= 1 ? pct(u.antes.pct, 0) : n(u.antes.n)}
              nota={u.antes.pct >= 1 ? "em outra live do canal" : u.antes.n === 1 ? "pessoa, em outra live do canal" : "pessoas, em outra live do canal"} />
          )}
          {u.voltaram && (
            <Num k="Voltaram a escrever" v={u.voltaram.pct >= 1 ? pct(u.voltaram.pct, 0) : n(u.voltaram.n)}
              nota={`${u.voltaram.pct >= 1 ? "" : u.voltaram.n === 1 ? "pessoa, " : "pessoas, "}nos ${u.voltaram.dias} dias seguintes${u.voltaram.completo ? "" : ", até agora"}`} />
          )}
        </div>
      </div>
    </Bloco>
  );
}

function Depois({ p, relogio }: { p: Pilares; relogio: (t: number) => string }) {
  const v = p.visualizacoes;
  const max = Math.max(1, ...v.pontos.map(x => x.views));
  // as trocas do mesmo minuto juntas: "título e thumbnail trocados às 17:53", não uma lista corrida (25/12/2026)
  const quando = new Map<string, Set<string>>();
  for (const m of v.mudancas) {
    const q = m.depois_da_live ? " depois da live" : m.t != null ? ` às ${relogio(m.t)}` : "";
    quando.set(q, (quando.get(q) ?? new Set()).add(m.tipo === "thumbnail" ? "thumbnail" : "título"));
  }
  const mudancas = [...quando].map(([q, tipos]) =>
    (tipos.size > 1 ? "título e thumbnail trocados" : tipos.has("thumbnail") ? "thumbnail trocada" : "título trocado") + q);
  return (
    <Bloco id="depois" cor="var(--ink3)" titulo="Depois da live" nota={v.contadas_em ? `números do vídeo inteiro, com “${nomeLive(v.contadas_em.titulo, 1)}”` : v.video_inteiro ? "números do vídeo inteiro" : undefined}>
      <div className={s.corpo}>
        {v.pontos.length > 0 && (
          <div className={s.barras}>
            <span className={s.rotPeq}>Visualizações do vídeo</span>
            {v.pontos.map(x => (
              <BarraH key={x.rotulo} w={`${(x.views / max) * 100}%`} valor={compacto(x.views)} cor="var(--ink3)" colRotulo={150} colValor={64}
                rotulo={<>{x.rotulo}{x.lida_em && <small className={s.lida}> · lida em {diaMes(x.lida_em)}</small>}</>} />
            ))}
          </div>
        )}
        <div className={s.numeros}>
          {v.curtidas != null && <Num k="Curtidas" v={compacto(v.curtidas)} />}
          {v.comentarios != null && <Num k="Comentários" v={n(v.comentarios)} />}
          {mudancas.length > 0 && <Num k="Mudanças no vídeo" v={mudancas.join(" · ")} largo />}
        </div>
      </div>
    </Bloco>
  );
}

// ---------------------------------------------------------------- quando a live mudou

/**
 * O canal trocou o que passava no mesmo link, com quem já estava assistindo
 * (a CazéTV emenda o pós-jogo, um compacto ou o jogo seguinte). Cada parte é
 * um trecho com página própria; aqui ficam a troca, a audiência dos 5 min de
 * cada lado e os números de cada parte, para ver a outra parte sem sair desta
 * página (07/12/2026). Na página de um trecho, a curva do link inteiro mostra
 * a troca; no link inteiro, ela já está no gráfico de Audiência.
 */
function Mudou({ id, m, interno, ajustar }: { id: string; m: MudouPilar; interno: boolean; ajustar?: () => void }) {
  const relogio = useRelogio(m.inicio);
  const desde = (iso: string) => (Date.parse(iso) - Date.parse(m.inicio)) / 1000;
  const acoes = interno && (ajustar || !m.link_inteiro) ? <>
    {ajustar && <button type="button" className="botao-claro" onClick={ajustar}>Ajustar</button>}
    {!m.link_inteiro && <RelatorioDaMudanca id={id} />}
  </> : undefined;
  return (
    <Bloco id="mudou" cor="var(--ink2)" titulo="Quando a live mudou" acoes={acoes}>
      {m.cortes.map(c => (
        <div key={c.t} className={s.troca}>
          <div className={s.trocaCab}>
            <span className={s.hora}>{relogio(c.t)}</span>
            <span>{nomeLive(c.de, 1)} <span className={s.seta}>→</span> <b>{nomeLive(c.para, 1)}</b></span>
          </div>
          <div className={s.linhaNumeros}>
            <Num k="Assistindo antes" v={c.antes != null ? n(c.antes) : "—"} nota="média dos 5 min antes" />
            <Num k="Assistindo depois" v={c.depois != null ? n(c.depois) : "—"} nota="média dos 5 min depois" />
          </div>
        </div>
      ))}
      {m.serie && m.serie.t.length > 1 && (
        <Grafico sr={m.serie} vals={m.serie.esp} tipo="linha" cor="var(--aud)" H={180} unidade="assistindo"
          relogio={relogio} momentos={[]} trocas={m.cortes.map(c => c.t)} />
      )}
      <div className={s.rolar}>
        <table className={s.partes}>
          <thead>
            <tr>
              <th>Parte</th><th>Horário</th><th className={s.nCol}>Duração</th>
              <th className={s.nCol}><Dica sublinhar texto={DEFINICAO.pico}>Pico</Dica></th>
              <th className={s.nCol}><Dica sublinhar texto={DEFINICAO.media}>Média</Dica></th>
              <th className={s.nCol}><Dica sublinhar texto={DEFINICAO.mpm}>Msg. por minuto</Dica></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {m.partes.map(x => (
              <tr key={x.id} data-atual={x.atual || undefined}>
                <td><span className={s.parteN}>{x.n}ª</span>{nomeLive(x.titulo, 1)}</td>
                <td className="tnum">{relogio(desde(x.inicio))}–{x.fim ? relogio(desde(x.fim)) : x.no_ar ? "agora" : "fim"}</td>
                <td className={s.nCol}>{x.duracao_s != null ? duracao(x.duracao_s) : "—"}</td>
                <td className={s.nCol}>{x.pico != null ? n(x.pico)
                  : x.recebeu != null ? <span className={s.recebeu} title={DEFINICAO.recebeu}>recebeu {n(x.recebeu)}</span> : "—"}</td>
                <td className={s.nCol}>{x.media != null ? n(x.media) : "—"}</td>
                <td className={s.nCol}>{x.mpm != null ? n(x.mpm, 1) : "—"}</td>
                <td className={s.nCol}>
                  {x.atual ? <span className={s.estaPagina}>esta página</span>
                    : x.no_ar ? <><span className={s.estaPagina}>{interno && "acompanhando "}agora</span>{interno && <> · <Link to={`/yt/lives/${encodeURIComponent(x.id)}`} className={s.abrirParte}>Abrir</Link></>}</>
                    : !x.coletada ? <span className={s.estaPagina}>não acompanhada</span>
                    : interno ? <Link to={`/yt/lives/${encodeURIComponent(x.id)}`} className={s.abrirParte}>Abrir</Link> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Bloco>
  );
}

/**
 * O relatório desta parte já tem a seção "Quando a live mudou"? Abre nela;
 * se não (nenhum relatório, ou um de antes de a troca ser marcada), gera.
 */
function RelatorioDaMudanca({ id }: { id: string }) {
  const temFama = useTemFama();
  const r = useRelatorio(temFama ? id : null);
  if (!temFama || !r.pronto) return null;
  return (
    <>
      {r.erro && <span className={s.erroAcao}>{r.erro}</span>}
      {r.ultima?.mudou
        ? <Link to={`/yt/relatorios/${r.ultima.id}#mudou`} className="botao-claro">Ver no relatório</Link>
        : <BotaoProgresso fase={r.fase} className="botao-claro" onClick={() => r.gerar("#mudou")}>Gerar relatório</BotaoProgresso>}
    </>
  );
}

function Coleta({ live, p }: { live: LiveDetalhe; p: Pilares }) {
  const c = p.coleta;
  return (
    <details className={s.coleta}>
      <summary>Como foi acompanhada</summary>
      <div className={s.faixa}>
        <span><b>{pct(c.acompanhada, 1)}</b> da transmissão acompanhada</span>
        {c.minutos != null && <span><b>{n(c.minutos - (c.minutos_sem_leitura ?? 0))}</b> de {n(c.minutos)} minutos com leitura de audiência</span>}
        <span title={`${n(live.cota_unidades)} unidades`}><b>{pct((live.cota_unidades / 10000) * 100, 1)}</b> da capacidade do dia</span>
      </div>
    </details>
  );
}
