// Comparar (20/12/2026, de volta ao menu): 2 a 4 lives acompanhadas lado a
// lado. Cada vaga do topo dá a cor de uma live e fica presa ao rolar; passar o
// mouse numa vaga acende aquela live em todos os números e gráficos.
//
// Os números vêm da lista (/fichas) e a curva de cada live chega sozinha
// (/comparar?ids=uma, guardada no cache do front): tirar uma live é na hora e
// pôr outra só lê a que entrou. As vagas guardam o lugar ("a,,c" na URL), então
// tirar a primeira não troca a cor das outras.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as EventoPonteiro, ReactNode, RefObject } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { Comparacao, DetalheComparacao, Ficha, ListaFichas, MetricaDef } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { Secao } from "../components/blocos";
import { Contador } from "../components/Contador";
import { Dica } from "../components/Dica";
import { EsqLinhas, Osso } from "../components/Esqueleto";
import { normalizar } from "../components/BuscaRapida";
import { usePolegar } from "../components/Segmentos";
import { Vazio } from "../components/Vazio";
import { escala, gbox, linhasY, py } from "../lib/chart";
import { CORES_COMPARAR, PILARES, foraDoRanking, soComValor, valorMetrica } from "../lib/ficha";
import { dataCurta, dataHora, hhmm, n as fmtN, nomeLive, origemTrecho } from "../lib/format";
import { semMovimento, useInclinacao, usePresenca, useRevelar } from "../lib/movimento";
import { useSessao } from "../state/sessao";
import { perguntarFama } from "./live/Pilares";
import { useTemFama } from "./live/useRelatorio";
import v from "./v2.module.css";
import c from "./Comparar.module.css";

const MAX = 4;
const css = (o: Record<string, string | number | undefined>) => o as CSSProperties;

// ---------------------------------------------------------------- vagas na URL

function lerVagas(q: string | null): (string | null)[] {
  const vistos = new Set<string>();
  const vs = (q ?? "").split(",").slice(0, MAX).map(x => {
    const id = x.trim();
    if (!id || vistos.has(id)) return null;
    vistos.add(id);
    return id;
  });
  while (vs.length && vs[vs.length - 1] == null) vs.pop();
  return vs;
}

function escreverVagas(vs: (string | null)[]): string {
  const a = [...vs];
  while (a.length && a[a.length - 1] == null) a.pop();
  return a.map(x => x ?? "").join(",");
}

type Escolhida = { f: Ficha; cor: string; d: DetalheComparacao | null; lendo: boolean };

// ---------------------------------------------------------------- vagas

function Vagas({ vagas, porId, carregou, tirar, abrir, foco, setFoco }: {
  vagas: (string | null)[]; porId: Map<string, Ficha>; carregou: boolean;
  tirar: (id: string) => void; abrir: () => void; foco: string | null; setFoco: (id: string | null) => void;
}) {
  const { conta } = useSessao();
  const sentinela = useRef<HTMLDivElement>(null);
  const [preso, setPreso] = useState(false);
  useEffect(() => {
    const el = sentinela.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setPreso(!e.isIntersecting && e.boundingClientRect.top < 60), { rootMargin: "-49px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const x = <svg viewBox="0 0 12 12" aria-hidden><path d="M3 3l6 6M9 3l-6 6" /></svg>;

  return (
    <>
      <div ref={sentinela} className={c.sentinela} aria-hidden />
      <div className={c.vagas} data-preso={preso || undefined} role="list" aria-label="Lives na comparação">
        {Array.from({ length: MAX }, (_, i) => {
          const id = vagas[i] ?? null;
          const f = id ? porId.get(id) : undefined;
          if (id && f) {
            const nome = nomeLive(f.titulo);
            return (
              <div key={id} role="listitem" className={c.vaga} style={css({ "--cor": CORES_COMPARAR[i] })}
                data-foco={foco === id || undefined} data-apagada={(foco && foco !== id) || undefined}
                onPointerEnter={() => setFoco(id)} onPointerLeave={() => setFoco(null)}>
                <Link to={`/yt/lives/${id}`} className={c.vagaLink} title={nome} onFocus={() => setFoco(id)} onBlur={() => setFoco(null)}>
                  <span className={c.vagaNome}>{nome}</span>
                  <span className={c.vagaMeta}>{f.canal} · {dataCurta(f.inicio, conta.tz)}{f.trecho_n ? ` · ${f.trecho_n}ª parte` : ""}</span>
                </Link>
                <button type="button" className={c.tirar} aria-label={`Tirar ${nome} da comparação`} onClick={() => tirar(id)}>{x}</button>
              </div>
            );
          }
          if (id && !carregou) return <div key={`o${i}`} role="listitem" className={c.vaga} style={css({ "--cor": CORES_COMPARAR[i] })}><Osso w="70%" h={11} /></div>;
          if (id) {
            return (
              <div key={id} role="listitem" className={c.vaga} data-falha="">
                <span style={{ flex: 1 }}>Live indisponível</span>
                <button type="button" className={c.tirar} aria-label="Tirar da comparação" onClick={() => tirar(id)}>{x}</button>
              </div>
            );
          }
          return (
            <button key={`v${i}`} type="button" role="listitem" className={c.vazia} onClick={abrir}>
              <svg viewBox="0 0 14 14" aria-hidden><path d="M7 2.5v9M2.5 7h9" /></svg>Escolher live
            </button>
          );
        })}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- escolha

function Escolha({ fichas, vagas, marcar, aberta, busca, setBusca, campo }: {
  fichas: Ficha[]; vagas: (string | null)[]; marcar: (id: string) => void; aberta: boolean;
  busca: string; setBusca: (t: string) => void; campo: RefObject<HTMLInputElement>;
}) {
  const { conta } = useSessao();
  const [canal, setCanal] = useState<string | null>(null);
  const canais = useMemo(() => [...new Set(fichas.map(f => f.canal))].sort(), [fichas]);
  const termo = normalizar(busca.trim());
  const lista = fichas.filter(f => (!canal || f.canal === canal)
    && (!termo || [f.titulo, f.nucleo, f.canal, f.categoria].some(x => normalizar(x).includes(termo))))
    .sort((a, b) => (b.inicio ?? "").localeCompare(a.inicio ?? ""));
  const cheio = vagas.filter(Boolean).length >= MAX;
  const pilulas = usePolegar<HTMLDivElement>('[aria-checked="true"]', [canal, canais.length, aberta], "pilula");
  const dobra = useRef<HTMLDivElement>(null);
  // fechada, a lista não recebe foco nem clique
  useEffect(() => { if (dobra.current) dobra.current.inert = !aberta; }, [aberta]);

  return (
    <div ref={dobra} className={c.dobra} data-aberta={aberta || undefined} id="comparar-escolha">
      <div>
        <section className={v.cartao}>
          <div className={v.cab} style={{ gap: 10 }}>
            <input ref={campo} className={v.inp} style={{ flex: "1 1 240px" }} type="search" value={busca} onChange={e => setBusca(e.target.value)}
              placeholder="Buscar título, time, campeonato" aria-label="Buscar live" />
            {canais.length > 1 && canais.length <= 6 && (
              <div ref={pilulas.caixa} className={c.pilulas} role="radiogroup" aria-label="Canal">
                {pilulas.polegar}
                {[null, ...canais].map(k => (
                  <button key={k ?? "todos"} type="button" role="radio" aria-checked={canal === k} className={c.pilula} onClick={() => setCanal(k)}>{k ?? "Todos"}</button>
                ))}
              </div>
            )}
            {canais.length > 6 && (
              <select className={v.inp} style={{ flex: "0 1 200px" }} value={canal ?? ""} onChange={e => setCanal(e.target.value || null)} aria-label="Canal">
                <option value="">Todos os canais</option>
                {canais.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            )}
            <span key={lista.length} className={v.sub} style={{ marginLeft: "auto", animation: "fadeIn .3s ease both" }}>{lista.length} {lista.length === 1 ? "live" : "lives"}</span>
          </div>
          {lista.length === 0
            ? <Vazio icone="busca" acao={<button type="button" className="botao-claro" onClick={() => { setBusca(""); setCanal(null); }}>Limpar a busca</button>}>
                Nenhuma live com {busca.trim() ? <b>“{busca.trim()}”</b> : "esse filtro"}{canal && <> em <b>{canal}</b></>}.
              </Vazio>
            : (
              <div className={`${c.lista} cascata`} role="group" aria-label="Lives acompanhadas">
                {lista.map(f => {
                  const i = vagas.indexOf(f.id);
                  const marcada = i >= 0;
                  const extra = [f.trecho_n && f.link ? origemTrecho(f.trecho_n, f.link.comecou_como, 18) : null,
                    f.curta ? "curta" : f.parcial ? "acompanhada em parte" : null].filter(Boolean).join(" · ");
                  return (
                    <button key={f.id} type="button" role="checkbox" aria-checked={marcada} disabled={!marcada && cheio}
                      className={c.opcao} style={marcada ? css({ "--cor": CORES_COMPARAR[i] }) : undefined}
                      title={!marcada && cheio ? `Já há ${MAX} lives na comparação` : undefined} onClick={() => marcar(f.id)}>
                      <span className={c.marca}><svg viewBox="0 0 10 10" aria-hidden><path d="M2 5.2l2 2 4-4.4" /></svg></span>
                      <span className={`${c.data} tnum`}>{dataHora(f.inicio, conta.tz)}</span>
                      <span className={c.opNome}>{nomeLive(f.titulo)}</span>
                      <span className={c.opMeta}>{f.canal}{extra ? ` · ${extra}` : ""}</span>
                    </button>
                  );
                })}
              </div>
            )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- cartão

function Cartao({ titulo, sub, direita, children }: { titulo: string; sub?: string; direita?: ReactNode; children: ReactNode }) {
  return (
    <section className={v.cartao}>
      <div className={v.cab}>
        <div style={{ minWidth: 0 }}>
          <h2>{titulo}</h2>
          {sub && <div key={sub} className={v.sub} style={{ marginTop: 2, animation: "fadeIn .3s ease both" }}>{sub}</div>}
        </div>
        {direita && <div style={{ marginLeft: "auto" }}>{direita}</div>}
      </div>
      <div className={v.corpo}>{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------- números por pilar

function Numeros({ es, metricas, foco, setFoco }: { es: Escolhida[]; metricas: MetricaDef[]; foco: string | null; setFoco: (id: string | null) => void }) {
  const def = new Map(metricas.map(m => [m.chave, m]));
  const apagada = (id: string) => (foco && foco !== id) || undefined;
  let k = 0;   // ordem das barras, para entrarem uma depois da outra

  const linha = (m: MetricaDef) => {
    const dentro = es.filter(e => !foraDoRanking(e.f, m)).map(e => e.f.valores[m.chave] as number);
    // empate geral (todas em 0, por exemplo) não tem destaque
    const top = dentro.length > 1 && Math.max(...dentro) > Math.min(...dentro) ? Math.max(...dentro) : null;
    const escala = Math.max(0, ...es.map(e => e.f.valores[m.chave] ?? 0));
    return (
      <Fragment key={m.chave}>
        <span className={c.rotulo}><Dica sublinhar texto={m.descricao}>{m.rotulo}</Dica></span>
        {es.map(e => {
          const fora = foraDoRanking(e.f, m);
          const val = e.f.valores[m.chave];
          const lider = !fora && top != null && val === top;
          const cinza = !!fora && m.escopo !== "contexto";
          return (
            <div key={e.f.id} className={c.celula} title={fora ?? undefined}
              data-lider={lider || undefined} data-fora={cinza || undefined} data-apagada={apagada(e.f.id)}>
              <span className={c.valor}>
                <i className={c.ponto} style={{ background: e.cor, opacity: lider ? 1 : 0, transform: lider ? "none" : "scale(.3)" }} />
                <Contador valor={val} formato={x => valorMetrica(x, m.formato)} duracao={800} />
              </span>
              <span className={c.barra}>
                <i style={css({ width: `${escala > 0 && val ? (100 * val) / escala : 0}%`, background: cinza ? "var(--ink4)" : e.cor, opacity: cinza ? 0.45 : 1, "--k": k++ })} />
              </span>
            </div>
          );
        })}
      </Fragment>
    );
  };

  return (
    <Cartao titulo="Números-chave">
      <div className={v.rolar} style={{ margin: "-16px" }}>
        <div className={c.metricas} style={{ gridTemplateColumns: `minmax(150px,1.3fr) repeat(${es.length}, minmax(112px,1fr))`, minWidth: 150 + 134 * es.length }}>
          <span />
          {es.map(e => (
            <span key={e.f.id} className={c.colCab} data-apagada={apagada(e.f.id)}
              onPointerEnter={() => setFoco(e.f.id)} onPointerLeave={() => setFoco(null)}>
              <i style={{ background: e.cor }} /><span>{nomeLive(e.f.titulo, 1)}</span>
            </span>
          ))}
          {PILARES.map(p => {
            // só a linha que alguma live tem (nada de "—" em todas; no apoio, nada de "R$ 0,00")
            const ms = p.chaves.map(ch => def.get(ch))
              .filter((m): m is MetricaDef => !!m && es.some(e => soComValor(p, m.chave) ? e.f.valores[m.chave] : e.f.valores[m.chave] != null));
            return ms.length ? (
              <Fragment key={p.titulo}>
                <div className={c.grupo}>{p.titulo}</div>
                {ms.map(linha)}
              </Fragment>
            ) : null;
          })}
        </div>
      </div>
    </Cartao>
  );
}

// ---------------------------------------------------------------- gráfico de linhas

type Linha = { id: string; nome: string; cor: string; xs: number[]; ys: (number | null)[] };

/** Índice do ponto de `xs` (em ordem) mais perto de `t`. */
function maisPerto(xs: number[], t: number) {
  let lo = 0, hi = xs.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] < t) lo = m; else hi = m;
  }
  return Math.abs(xs[lo] - t) <= Math.abs(xs[hi] - t) ? lo : hi;
}

/** Ticks de tempo (segundos desde o início) num passo que caiba ~8 rótulos. */
function ticksTempo(tMax: number) {
  const passo = [600, 1800, 3600, 7200].find(p => tMax / p <= 8) ?? 7200;
  return Array.from({ length: Math.floor(tMax / passo) + 1 }, (_, i) => ({ x: i * passo, label: hhmm(i * passo) }));
}

/** O minuto sob o ponteiro, em segundos desde o início, ou null fora do gráfico. */
function minutoSob(e: EventoPonteiro<HTMLElement>, xMax: number, L: number, W: number) {
  const r = e.currentTarget.getBoundingClientRect();
  const vx = ((e.clientX - r.left) / r.width) * 1000;
  if (vx < L - 6 || vx > L + W + 6) return null;
  const t = Math.max(0, Math.min(xMax, ((vx - L) / W) * xMax));
  return Math.round(t / 60) * 60;
}

/**
 * Várias linhas num eixo só. Um null quebra a linha: nunca interpolar. A curva
 * nasce desenhando e, quando a escala muda (Valores ↔ Forma, uma live a mais),
 * desliza até o novo desenho em vez de pular.
 */
function Linhas({ linhas, xMax, yFmt, vFmt, yMax, H = 270, tH, setTH, foco }: {
  linhas: Linha[]; xMax: number; yFmt: (v: number) => string; vFmt: (v: number) => string; yMax?: number; H?: number;
  tH: number | null; setTH: (t: number | null) => void; foco: string | null;
}) {
  const fs = 15;
  const g = gbox(H, fs, fs);
  // em valores, o teto e as linhas redondas de escala(); na forma (yMax), quartos do teto
  const esc = yMax != null ? { max: yMax, passo: yMax / 4 } : escala(Math.max(0, ...linhas.flatMap(l => l.ys.filter((y): y is number => y != null))));
  const max = esc.max;
  const x = (t: number) => g.L + (g.W * t) / (xMax || 1);
  const txt = { fontSize: fs, fontFamily: "Segoe UI, system-ui, sans-serif", style: { fill: "var(--ink4)" } } as const;
  const leituras = tH == null ? [] : linhas.flatMap(l => {
    const j = maisPerto(l.xs, tH);
    const y = j >= 0 ? l.ys[j] : null;
    return j >= 0 && y != null && Math.abs(l.xs[j] - tH) <= 90 ? [{ l, y }] : [];
  });
  const hx = tH == null ? 0 : x(tH);
  const pender = useInclinacao<HTMLDivElement>();

  return (
    <div className={c.grafico} data-inclina onPointerMove={e => setTH(minutoSob(e, xMax, g.L, g.W))} onPointerLeave={() => setTH(null)}>
      <svg viewBox={`0 0 1000 ${H}`} style={{ display: "block", width: "100%", height: "auto" }} role="img">
        {linhasY(esc).map((val, k) => {
          const y = py(val, max, g);
          return (
            <g key={k}>
              <line x1={g.L} x2={g.L + g.W} y1={y} y2={y} strokeWidth={1} style={{ stroke: "var(--grid)" }} />
              <text key={yFmt(val)} className={c.rotY} x={g.L - 8} y={y + 4} textAnchor="end" {...txt}>{yFmt(val)}</text>
            </g>
          );
        })}
        {ticksTempo(xMax).map(t => <text key={t.x} x={x(t.x)} y={g.H - 6} textAnchor="middle" {...txt}>{t.label}</text>)}
        {linhas.map((l, i) => {
          let d = "", aberto = false;
          l.ys.forEach((y, j) => {
            if (y == null) { aberto = false; return; }
            d += `${aberto ? "L" : "M"}${x(l.xs[j]).toFixed(1)},${py(Math.min(y, max), max, g).toFixed(1)}`;
            aberto = true;
          });
          return (
            <path key={l.id} className={c.linha} d={d} pathLength={1} strokeDasharray={1} data-foco={foco === l.id || undefined}
              style={css({ stroke: l.cor, d: `path("${d}")`, opacity: foco && foco !== l.id ? 0.13 : 1, "--k": i })} />
          );
        })}
        {tH != null && (
          <>
            <line className={c.mira} x1={hx} x2={hx} y1={g.top} y2={g.bot} />
            {leituras.map(({ l, y }) => (
              <circle key={l.id} className={c.ponta} cx={hx} cy={py(Math.min(y, max), max, g)} r={5.5}
                style={{ fill: l.cor, opacity: foco && foco !== l.id ? 0.25 : 1 }} />
            ))}
          </>
        )}
      </svg>
      {tH != null && leituras.length > 0 && (
        <div ref={pender} className={c.leitura} data-lado={hx > 640 ? "esq" : undefined} style={{ left: `${hx / 10}%` }}>
          <span className={c.leituraT}>{hhmm(tH)} de live</span>
          {leituras.map(({ l, y }) => (
            <div key={l.id} className={c.leituraL} style={{ opacity: foco && foco !== l.id ? 0.4 : 1 }}>
              <i style={{ background: l.cor }} /><span>{l.nome}</span><b>{vFmt(y)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Escala({ forma, setForma }: { forma: boolean; setForma: (v: boolean) => void }) {
  const chips = usePolegar<HTMLDivElement>('[aria-checked="true"]', [forma], "pilula");
  return (
    <div ref={chips.caixa} className={c.pilulas} role="radiogroup" aria-label="Escala">
      {chips.polegar}
      {[false, true].map(f => (
        <button key={String(f)} type="button" role="radio" aria-checked={forma === f} className={c.pilula} onClick={() => setForma(f)}>
          {f ? "Forma" : "Valores"}
        </button>
      ))}
    </div>
  );
}

function mediaMovel(vs: (number | null)[], k: number) {
  return vs.map((_, i) => {
    const jan = vs.slice(Math.max(0, i - k + 1), i + 1).filter((x): x is number => x != null);
    return vs[i] == null || !jan.length ? null : jan.reduce((a, b) => a + b, 0) / jan.length;
  });
}

const porMaximo = (ys: (number | null)[]) => {
  const m = Math.max(0, ...ys.filter((y): y is number => y != null));
  return ys.map(y => (y == null || !m ? y : y / m));
};

type Curvas = { es: Escolhida[]; tMax: number; tH: number | null; setTH: (t: number | null) => void; foco: string | null };

/** O cartão de uma curva: espera a primeira live chegar e desenha as que já chegaram. */
function CartaoCurva({ titulo, sub, subForma, es, tMax, tH, setTH, foco, valores, vFmt, H }: Curvas & {
  titulo: string; sub?: string; subForma: string; valores: (d: NonNullable<DetalheComparacao["serie"]>) => (number | null)[];
  vFmt: (v: number) => string; H?: number;
}) {
  const [forma, setForma] = useState(false);
  const com = es.filter(e => e.d?.serie);
  const linhas: Linha[] = com.map(e => {
    const ys = valores(e.d!.serie!);
    return { id: e.f.id, nome: nomeLive(e.f.titulo, 1), cor: e.cor, xs: e.d!.serie!.t, ys: forma ? porMaximo(ys) : ys };
  });
  const pct = (x: number) => fmtN(x * 100) + "%";
  return (
    <Cartao titulo={titulo} sub={forma ? subForma : sub} direita={<Escala forma={forma} setForma={setForma} />}>
      {linhas.length
        ? <Linhas linhas={linhas} xMax={tMax} H={H} tH={tH} setTH={setTH} foco={foco}
            yFmt={forma ? pct : x => fmtN(x)} vFmt={forma ? pct : vFmt} yMax={forma ? 1 : undefined} />
        : es.some(e => e.lendo) ? <Osso h={H ? H * 0.62 : 170} r={8} /> : <div className={v.sub}>Sem leitura nestas lives.</div>}
    </Cartao>
  );
}

/** Uma faixa por live, com os picos de reação no tempo (tamanho = força). */
function Picos({ es, tMax, tH, setTH, foco }: Curvas) {
  const x = (t: number) => (100 * t) / (tMax || 1);
  const mover = (e: EventoPonteiro<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTH(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * tMax / 60) * 60);
  };
  const com = es.filter(e => e.d?.serie);
  return (
    <Cartao titulo="Picos de reação no tempo" sub="maior = mais forte">
      {!com.length && (es.some(e => e.lendo) ? <EsqLinhas n={es.length} /> : <div className={v.sub}>Sem leitura nestas lives.</div>)}
      {com.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {com.map(({ f, d, cor }) => {
            const picos = d!.momentos.filter(m => m.tipo === "pico_chat");
            const t = d!.serie!.t;
            return (
              <div key={f.id} className={c.picoLinha} data-apagada={(foco && foco !== f.id) || undefined}>
                <span className={c.picoNome}><i style={{ background: cor }} /><span>{nomeLive(f.titulo, 1)}</span></span>
                <div className={c.trilho} onPointerMove={mover} onPointerLeave={() => setTH(null)}>
                  <span className={c.base} style={{ left: `${x(t[0])}%`, width: `${x(t[t.length - 1]) - x(t[0])}%`, background: cor }} />
                  {picos.map((m, k) => {
                    const r = 6 + Math.min(2 * (m.vezes ?? 0), 14);
                    return <span key={k} className={c.pico} title={`${hhmm(m.t)} de live${m.vezes != null ? ` · ${fmtN(m.vezes, 1)}× o normal` : ""}`}
                      style={css({ left: `${x(m.t)}%`, width: r, height: r, background: cor, "--k": k })} />;
                  })}
                  {tH != null && <span className={c.miraV} style={{ left: `${x(tH)}%` }} />}
                </div>
                <span className={c.picoN}>{picos.length} {picos.length === 1 ? "pico" : "picos"}</span>
              </div>
            );
          })}
          <div className={c.picoLinha} style={{ paddingTop: 0 }}>
            <span />
            <div className={c.eixo}>{ticksTempo(tMax).map(tk => <span key={tk.x} style={{ left: `${x(tk.x)}%` }}>{tk.label}</span>)}</div>
            <span />
          </div>
        </div>
      )}
    </Cartao>
  );
}

// ---------------------------------------------------------------- ir aos resultados

/**
 * Com a lista aberta, a comparação nasce abaixo da tela e ninguém via que ela
 * tinha aparecido (21/12/2026). A pílula fica presa no pé da tela enquanto os
 * resultados estão lá embaixo e some quando eles chegam.
 */
function IrAosResultados({ alvo }: { alvo: RefObject<HTMLDivElement> }) {
  const [longe, setLonge] = useState(false);
  useEffect(() => {
    const el = alvo.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setLonge(!e.isIntersecting && e.boundingClientRect.top > 0),
      { rootMargin: "0px 0px -12% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [alvo]);
  const { montado, saindo } = usePresenca(longe, 200);
  const ir = () => alvo.current?.scrollIntoView({ block: "start", behavior: semMovimento() ? "auto" : "smooth" });
  return (
    <div className={c.irAncora}>
      {montado && (
        <button type="button" className={`botao-escuro ${c.ir}`} data-saindo={saindo || undefined} tabIndex={saindo ? -1 : undefined} onClick={ir}>
          Ver comparação
          <svg viewBox="0 0 14 14" aria-hidden><path d="M7 2.5v8.5M3 7.5l4 4 4-4" /></svg>
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- página

const caminho = (id: string | null | undefined) => (id ? `/comparar?ids=${encodeURIComponent(id)}` : null);

export function Comparar() {
  useCrumbs([]);
  const temFama = useTemFama();
  const [q, setQ] = useSearchParams();
  const vagas = lerVagas(q.get("ids"));
  const ids = vagas.filter((x): x is string => !!x);
  const mudar = (vs: (string | null)[]) => {
    const t = escreverVagas(vs);
    setQ(t ? { ids: t } : {}, { replace: true });
  };

  const lista = useApi<ListaFichas>("/fichas");
  const porId = useMemo(() => new Map((lista.dados?.fichas ?? []).map(f => [f.id, f])), [lista.dados]);
  // uma leitura por vaga: cada curva chega sozinha e fica guardada
  const leituras = [useApi<Comparacao>(caminho(vagas[0])), useApi<Comparacao>(caminho(vagas[1])),
    useApi<Comparacao>(caminho(vagas[2])), useApi<Comparacao>(caminho(vagas[3]))];

  const es: Escolhida[] = vagas.flatMap((id, i) => {
    const f = id ? porId.get(id) : undefined;
    if (!id || !f) return [];
    const l = leituras[i];
    return [{ f, cor: CORES_COMPARAR[i], d: l.dados?.detalhes[id] ?? null, lendo: !l.dados && !l.erro }];
  });

  const [aberta, setAberta] = useState(() => ids.length < 2);
  const [busca, setBusca] = useState("");
  const campo = useRef<HTMLInputElement>(null);
  const [focoBruto, setFoco] = useState<string | null>(null);
  const foco = focoBruto && ids.includes(focoBruto) ? focoBruto : null;
  const [tH, setTH] = useState<number | null>(null);

  const tirar = (id: string) => mudar(vagas.map(x => (x === id ? null : x)));
  const marcar = (id: string) => {
    if (vagas.includes(id)) return tirar(id);
    const vs = [...vagas];
    const livre = vs.indexOf(null);
    if (livre >= 0) vs[livre] = id;
    else if (vs.length < MAX) vs.push(id);
    else return;
    mudar(vs);
  };
  const abrir = () => {
    setAberta(true);
    // espera a lista começar a abrir para levar a tela até ela
    requestAnimationFrame(() => {
      campo.current?.focus({ preventScroll: true });
      document.getElementById("comparar-escolha")?.scrollIntoView({ block: "nearest", behavior: semMovimento() ? "auto" : "smooth" });
    });
  };

  const dois = es.length >= 2;
  const tMax = Math.max(60, ...es.map(e => (e.d?.serie ? e.d.serie.t[e.d.serie.t.length - 1] : 0)));
  const revelar = useRevelar<HTMLDivElement>([dois]);
  const poucas = !!lista.dados && lista.dados.fichas.length < 2;
  const curvas: Curvas = { es, tMax, tH, setTH, foco };

  return (
    <div className={v.pagina}>
      <div className={v.titulo}>
        <h1>Comparar</h1>
        {!poucas && (
          <div className={v.acoes}>
            <button type="button" className="botao-claro" aria-expanded={aberta} aria-controls="comparar-escolha" onClick={() => (aberta ? setAberta(false) : abrir())}>
              Escolher lives<span className={c.seta} aria-hidden>▾</span>
            </button>
            {temFama && dois && (
              <button type="button" className="botao-escuro" onClick={() => perguntarFama("O que mais diferencia estas lives?", es.map(e => e.f.id))}>Perguntar à Fama</button>
            )}
          </div>
        )}
      </div>

      {lista.erro && <div className={v.cartao} style={{ padding: 16 }}>Não consegui ler as lives: {lista.erro.message}</div>}
      {poucas
        ? <section className={v.cartao}><Vazio icone="comparar">Com duas lives acompanhadas, elas aparecem aqui lado a lado.</Vazio></section>
        : (
          <>
            <Vagas vagas={vagas} porId={porId} carregou={!!lista.dados} tirar={tirar} abrir={abrir} foco={foco} setFoco={setFoco} />
            {lista.dados
              ? <Escolha fichas={lista.dados.fichas} vagas={vagas} marcar={marcar} aberta={aberta} busca={busca} setBusca={setBusca} campo={campo} />
              : !lista.erro && <section className={v.cartao}><EsqLinhas n={6} /></section>}
          </>
        )}

      {dois && lista.dados && <IrAosResultados alvo={revelar} />}
      {dois && lista.dados && (
        <div ref={revelar} className={c.resultados}>
          <Numeros es={es} metricas={lista.dados.metricas} foco={foco} setFoco={setFoco} />
          <Secao titulo="Audiência" />
          <CartaoCurva {...curvas} titulo="Espectadores ao longo da live" subForma="cada curva dividida pelo próprio pico"
            valores={sr => sr.esp} vFmt={x => fmtN(x)} />
          <Secao titulo="Conversa" />
          <CartaoCurva {...curvas} titulo="Mensagens por minuto" sub="média de 3 minutos" subForma="cada curva dividida pelo próprio máximo"
            valores={sr => mediaMovel(sr.mpm, 3)} vFmt={x => fmtN(x, x < 10 ? 1 : 0)} H={240} />
          <Picos {...curvas} />
        </div>
      )}
    </div>
  );
}

