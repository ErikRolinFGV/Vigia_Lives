// Comparação lado a lado de 2 a 4 lives coletadas, nos pilares da página da
// live (04/12/2026): os números de cada pilar e as curvas de espectadores e de
// mensagens, com os picos de reação no tempo. O resto da ficha fica com a Fama.
import { useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { Comparacao, DetalheComparacao, Ficha, ListaFichas, MetricaDef } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { Painel, Secao } from "../components/blocos";
import { gbox, nice, py } from "../lib/chart";
import { CORES_COMPARAR, PILARES, foraDoRanking, valorMetrica } from "../lib/ficha";
import { Dica } from "../components/Dica";
import { dataHora, hhmm, n as fmtN, nomeLive, origemTrecho } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./canais.module.css";
import { Carregando } from "../components/Carregando";
import { usePolegar } from "../components/Segmentos";
import { EsqLinhas } from "../components/Esqueleto";

const MAX = 4;

// ---------------------------------------------------------------- gráfico de linhas

type Linha = { cor: string; xs: number[]; ys: (number | null)[]; tracejada?: boolean; pontos?: boolean };

/** Várias linhas num eixo só. Um null quebra a linha: nunca interpolar. */
function Linhas({ linhas, xMax, xTicks, yFmt, yMax, H = 280, fs = 15 }: {
  linhas: Linha[]; xMax: number; xTicks: { x: number; label: string }[]; yFmt: (v: number) => string; yMax?: number; H?: number;
  fs?: number;  // painel estreito: fonte maior no viewBox, para o rotulo nao encolher
}) {
  const g = gbox(H, fs, fs);
  const max = yMax ?? nice(Math.max(1e-9, ...linhas.flatMap(l => l.ys.filter((v): v is number => v != null))));
  const x = (v: number) => g.L + (g.W * v) / (xMax || 1);
  const txt = { fontSize: fs, fontFamily: "Segoe UI, system-ui, sans-serif", style: { fill: "var(--ink4)" } } as const;
  return (
    <svg viewBox={`0 0 1000 ${H}`} style={{ display: "block", width: "100%", height: "auto" }} role="img">
      {[0, 1, 2, 3, 4].map(k => {
        const v = (max * k) / 4, y = py(v, max, g);
        return (
          <g key={k}>
            <line x1={g.L} x2={g.L + g.W} y1={y} y2={y} strokeWidth={1} style={{ stroke: "var(--grid)" }} />
            <text x={g.L - 8} y={y + 4} textAnchor="end" {...txt}>{yFmt(v)}</text>
          </g>
        );
      })}
      {xTicks.map(t => <text key={t.x} x={x(t.x)} y={g.H - 6} textAnchor="middle" {...txt}>{t.label}</text>)}
      {linhas.map((l, i) => {
        let d = "", aberto = false;
        l.ys.forEach((v, j) => {
          if (v == null) { aberto = false; return; }
          d += `${aberto ? "L" : "M"}${x(l.xs[j]).toFixed(1)},${py(Math.min(v, max), max, g).toFixed(1)}`;
          aberto = true;
        });
        return (
          <g key={i}>
            <path d={d} fill="none" strokeWidth={2.2} strokeDasharray={l.tracejada ? "7 5" : undefined} style={{ stroke: l.cor }} />
            {l.pontos && l.ys.map((v, j) => v == null ? null : <circle key={j} cx={x(l.xs[j])} cy={py(v, max, g)} r={4.5} style={{ fill: l.cor }} />)}
          </g>
        );
      })}
    </svg>
  );
}

/** Ticks de tempo (segundos desde o início) num passo que caiba ~8 rótulos. */
function ticksTempo(tMax: number) {
  const passo = [600, 1800, 3600, 7200].find(p => tMax / p <= 8) ?? 7200;
  return Array.from({ length: Math.floor(tMax / passo) + 1 }, (_, i) => ({ x: i * passo, label: hhmm(i * passo) }));
}

function mediaMovel(v: (number | null)[], k: number) {
  return v.map((_, i) => {
    const jan = v.slice(Math.max(0, i - k + 1), i + 1).filter((x): x is number => x != null);
    return v[i] == null || !jan.length ? null : jan.reduce((a, b) => a + b, 0) / jan.length;
  });
}

function Escala({ forma, setForma }: { forma: boolean; setForma: (v: boolean) => void }) {
  const chips = usePolegar<HTMLDivElement>('[aria-checked="true"]', [forma], "pilula");
  return (
    <div ref={chips.caixa} role="radiogroup" aria-label="Escala" style={{ position: "relative", display: "flex", gap: 6 }}>
      {chips.polegar}
      {[false, true].map(v => (
        <button key={String(v)} type="button" role="radio" aria-checked={forma === v} onClick={() => setForma(v)}
          style={{ position: "relative", zIndex: 1, fontSize: 12.5, fontWeight: 600, borderRadius: 99, padding: "5px 11px", cursor: "pointer",
            border: `1px solid ${forma === v ? "transparent" : "var(--line2)"}`, background: "transparent",
            color: forma === v ? "var(--ink)" : "var(--ink3)", transition: "color var(--t2) ease, border-color var(--t2) ease" }}>{v ? "Forma (÷ máximo)" : "Valores"}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- escolha

function Escolher({ fichas, ids, mudar }: { fichas: Ficha[]; ids: string[]; mudar: (ids: string[]) => void }) {
  const { conta } = useSessao();
  const canais = [...new Set(fichas.map(f => f.canal))];
  const [canal, setCanal] = useState<string | null>(null);
  // as que chegaram marcadas (o "Comparar com outras lives" da página da live) ficam no topo,
  // senão a live marcada some lá embaixo da lista; as marcadas depois não mudam de lugar
  const [chegaram] = useState(() => new Set(ids));
  const lista = fichas.filter(f => !canal || f.canal === canal).slice().reverse()
    .sort((x, y) => Number(chegaram.has(y.id)) - Number(chegaram.has(x.id)));
  const cheio = ids.length >= MAX;
  return (
    <Painel titulo="Lives acompanhadas" sub={`marque de 2 a ${MAX} · só entram lives que já acabaram`}
      direita={
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[null, ...canais].map(c => (
            <button key={c ?? "todas"} type="button" onClick={() => setCanal(c)}
              style={{ fontSize: 12.5, fontWeight: 600, borderRadius: 99, padding: "5px 11px", cursor: "pointer",
                border: `1px solid ${canal === c ? "var(--lineH)" : "var(--line2)"}`, background: canal === c ? "var(--surface)" : "transparent",
                color: canal === c ? "var(--ink)" : "var(--ink3)" }}>{c ?? "Todos os canais"}</button>
          ))}
        </div>
      }>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 290, overflowY: "auto" }}>
        {lista.map(f => {
          const i = ids.indexOf(f.id);
          const marcada = i >= 0;
          const bloqueada = !marcada && cheio;
          return (
            <label key={f.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", borderRadius: "var(--r1)",
              border: `1px solid ${marcada ? "var(--lineH)" : "var(--div)"}`, cursor: bloqueada ? "not-allowed" : "pointer", opacity: bloqueada ? 0.5 : 1 }}>
              <input type="checkbox" checked={marcada} disabled={bloqueada}
                onChange={() => mudar(marcada ? ids.filter(x => x !== f.id) : [...ids, f.id])} />
              <span style={{ width: 10, height: 10, borderRadius: "50%", flex: "0 0 10px", background: marcada ? CORES_COMPARAR[i] : "transparent", border: marcada ? "none" : "1px solid var(--line2)" }} />
              <span className="mono tnum" style={{ fontSize: 12, color: "var(--ink3)", width: 92, flex: "0 0 92px" }}>{dataHora(f.inicio, conta.tz)}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13.5, fontWeight: 600 }}>{nomeLive(f.titulo)}</span>
              <span className={s.mono12} style={{ whiteSpace: "nowrap" }} title={f.trecho_n && f.link ? origemTrecho(f.trecho_n, f.link.comecou_como, 60) : undefined}>
                {f.canal}{f.trecho_n && f.link ? ` · ${origemTrecho(f.trecho_n, f.link.comecou_como, 18)}` : ""}{f.curta ? " · curta" : f.parcial ? " · acompanhada em parte" : ""}
              </span>
            </label>
          );
        })}
      </div>
    </Painel>
  );
}

/** Legenda fixa no topo dos gráficos: cor → live. */
function Legenda({ fichas }: { fichas: Ficha[] }) {
  const { conta } = useSessao();
  return (
    <div style={{ position: "sticky", top: 64, zIndex: 2, display: "flex", gap: 8, flexWrap: "wrap", padding: "10px 12px", borderRadius: "var(--r2)",
      background: "var(--surface)", border: "1px solid var(--line)", boxShadow: "0 4px 14px rgba(0,0,0,.12)" }}>
      {fichas.map((f, i) => (
        <Link key={f.id} to={`/yt/lives/${f.id}`} style={{ display: "flex", alignItems: "center", gap: 7, textDecoration: "none", color: "var(--ink)",
          border: "1px solid var(--line2)", borderRadius: 99, padding: "4px 11px", minWidth: 0, maxWidth: "100%" }}>
          <span style={{ width: 12, height: 4, borderRadius: 2, background: CORES_COMPARAR[i], flex: "0 0 12px" }} />
          <span style={{ fontSize: 12.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nomeLive(f.titulo, 1)}</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--ink3)", whiteSpace: "nowrap" }} title={f.trecho_n && f.link ? origemTrecho(f.trecho_n, f.link.comecou_como, 60) : undefined}>{dataHora(f.inicio, conta.tz)}{f.trecho_n ? ` · ${f.trecho_n}ª parte` : ""}</span>
        </Link>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- números por pilar

function Tabela({ c }: { c: Comparacao }) {
  const { fichas } = c;
  const def = new Map(c.metricas.map(m => [m.chave, m]));
  const lider = (m: MetricaDef) => {
    const vals = fichas.filter(f => !foraDoRanking(f, m)).map(f => f.valores[m.chave] as number);
    // empate geral (todas em 0, por exemplo) não tem destaque
    return vals.length > 1 && Math.max(...vals) > Math.min(...vals) ? Math.max(...vals) : null;
  };
  const cols = `minmax(170px,1.4fr) repeat(${fichas.length}, minmax(100px,1fr))`;
  const linha = (m: MetricaDef) => {
    const top = lider(m);
    return (
      <div key={m.chave} style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "8px 0", borderTop: "1px solid var(--div)", alignItems: "baseline" }}>
        <span style={{ fontSize: 13.5, color: "var(--ink2)" }}><Dica sublinhar texto={m.descricao}>{m.rotulo}</Dica></span>
        {fichas.map((f, i) => {
          const fora = foraDoRanking(f, m);
          const v = f.valores[m.chave];
          const e = !fora && top != null && v === top;
          return (
            <span key={f.id} className="tnum" title={fora ?? undefined}
              style={{ fontSize: 14, fontWeight: e ? 800 : 500, color: fora && m.escopo !== "contexto" ? "var(--ink4)" : "var(--ink)", display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: CORES_COMPARAR[i], flex: "0 0 8px", opacity: e ? 1 : 0 }} />
              {valorMetrica(v, m.formato)}
            </span>
          );
        })}
      </div>
    );
  };
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: 170 + 100 * fichas.length }}>
        {PILARES.map(p => {
          // apoio: só a linha que alguma live tem (nada de "R$ 0,00" em todas)
          const ms = p.chaves.map(k => def.get(k))
            .filter((m): m is MetricaDef => !!m && (!p.soComValor || fichas.some(f => f.valores[m.chave])));
          return ms.length ? (
            <div key={p.titulo} style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11.5, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--ink3)", marginBottom: 2 }}>{p.titulo}</div>
              {ms.map(linha)}
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- seções

type Dados = { f: Ficha; d: DetalheComparacao; cor: string };

function SemSerie({ texto }: { texto: ReactNode }) {
  return <div style={{ fontSize: 13, color: "var(--ink3)", padding: "8px 0" }}>{texto}</div>;
}

function Audiencia({ ds }: { ds: Dados[] }) {
  const [forma, setForma] = useState(false);
  const tMax = Math.max(60, ...ds.map(x => x.d.serie!.t[x.d.serie!.t.length - 1]));
  const linhas: Linha[] = ds.map(({ d, cor }) => {
    const ys = d.serie!.esp;
    const m = Math.max(0, ...ys.filter((v): v is number => v != null));
    return { cor, xs: d.serie!.t, ys: forma ? ys.map(v => (v == null || !m ? v : v / m)) : ys };
  });
  return (
    <Painel titulo="Espectadores ao longo da live" sub={forma ? "cada curva dividida pelo próprio pico: compara a forma, não o tamanho" : "espectadores simultâneos, média de cada minuto · as curvas começam juntas no início de cada live"}
      direita={<Escala forma={forma} setForma={setForma} />}>
      <Linhas linhas={linhas} xMax={tMax} xTicks={ticksTempo(tMax)} yFmt={v => (forma ? fmtN(v * 100) + "%" : fmtN(v))} yMax={forma ? 1 : undefined} />
    </Painel>
  );
}

function Conversa({ ds }: { ds: Dados[] }) {
  const [forma, setForma] = useState(false);
  const tMax = Math.max(60, ...ds.map(x => x.d.serie!.t[x.d.serie!.t.length - 1]));

  const mpm: Linha[] = ds.map(({ d, cor }) => {
    const ys = mediaMovel(d.serie!.mpm, 3);
    const m = Math.max(0, ...ys.filter((v): v is number => v != null));
    return { cor, xs: d.serie!.t, ys: forma ? ys.map(v => (v == null || !m ? v : v / m)) : ys };
  });
  return (
    <>
      <Painel titulo="Mensagens por minuto" sub={forma ? "cada curva dividida pelo próprio máximo" : "média móvel de 3 minutos"} direita={<Escala forma={forma} setForma={setForma} />}>
        <Linhas linhas={mpm} xMax={tMax} xTicks={ticksTempo(tMax)} yFmt={v => (forma ? fmtN(v * 100) + "%" : fmtN(v))} yMax={forma ? 1 : undefined} H={240} />
      </Painel>
      <Picos ds={ds} tMax={tMax} />
    </>
  );
}

/** Uma faixa por live, com os picos de reação no tempo (tamanho = força). */
function Picos({ ds, tMax }: { ds: Dados[]; tMax: number }) {
  const x = (t: number) => (100 * t) / tMax;
  return (
    <Painel titulo="Picos de reação no tempo" sub="cada ponto é uma janela de 60 s em que o chat passou do limiar de detecção · maior = mais forte">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {ds.map(({ f, d, cor }) => {
          const picos = d.momentos.filter(m => m.tipo === "pico_chat");
          const t = d.serie!.t;
          return (
            <div key={f.id} style={{ display: "grid", gridTemplateColumns: "170px minmax(0,1fr) 70px", gap: 12, alignItems: "center" }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nomeLive(f.titulo, 1)}</span>
              <div style={{ position: "relative", height: 26 }}>
                <div style={{ position: "absolute", left: `${x(t[0])}%`, width: `${x(t[t.length - 1]) - x(t[0])}%`, top: 12, height: 2, background: cor, opacity: 0.35, borderRadius: 1 }} />
                {picos.map((m, i) => {
                  const r = 5 + Math.min(m.magnitude, 14);
                  return <span key={i} title={`${hhmm(m.t)} · ${fmtN(m.magnitude, 1)} σ`} style={{ position: "absolute", left: `calc(${x(m.t)}% - ${r / 2}px)`, top: 13 - r / 2, width: r, height: r, borderRadius: "50%", background: cor, opacity: 0.85 }} />;
                })}
              </div>
              <span className="tnum" style={{ fontSize: 12.5, color: "var(--ink3)", textAlign: "right" }}>{picos.length} {picos.length === 1 ? "pico" : "picos"}</span>
            </div>
          );
        })}
        <div style={{ display: "grid", gridTemplateColumns: "170px minmax(0,1fr) 70px", gap: 12 }}>
          <span />
          <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--ink4)" }}>
            {ticksTempo(tMax).map(tk => <span key={tk.x}>{tk.label}</span>)}
          </div>
        </div>
      </div>
    </Painel>
  );
}

// ---------------------------------------------------------------- página

export function Comparar() {
  useCrumbs([{ label: "Comparar transmissões" }]);
  const [q, setQ] = useSearchParams();
  const ids = (q.get("ids") ?? "").split(",").filter(Boolean).slice(0, MAX);
  const mudar = (novos: string[]) => setQ(novos.length ? { ids: novos.join(",") } : {}, { replace: true });
  const lista = useApi<ListaFichas>("/fichas");
  const comp = useApi<Comparacao>(ids.length >= 2 ? `/comparar?ids=${encodeURIComponent(ids.join(","))}` : null);
  const c = ids.length >= 2 ? comp.dados : null;
  const ds: Dados[] = c ? c.fichas.map((f, i) => ({ f, d: c.detalhes[f.id], cor: CORES_COMPARAR[i] })) : [];
  const comSerie = ds.filter(x => x.d?.serie);

  return (
    <div className={`${s.pagina} view-in`}>
      <div className={s.conteudo}>
        <div style={{ padding: "36px 0 18px" }}>
          <h1 className={s.h1}>Comparar transmissões</h1>
          <p style={{ margin: 0, fontSize: 15, color: "var(--ink2)", maxWidth: "70ch", textWrap: "pretty" }}>
            Duas a quatro lives acompanhadas, seção por seção. As curvas começam juntas: o eixo é o tempo desde o início de cada transmissão.
          </p>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 40 }}>
          {lista.erro && <div className={s.erroCaixa}>{lista.erro.message}</div>}
          {!lista.dados && !lista.erro && <EsqLinhas n={6} />}
          {lista.dados && <Escolher fichas={lista.dados.fichas} ids={ids} mudar={mudar} />}
          {ids.length < 2 && <div className={s.vazioLista}>Marque pelo menos duas lives para comparar.</div>}
          {comp.erro && ids.length >= 2 && <div className={s.erroCaixa}>{comp.erro.message}</div>}
          {ids.length >= 2 && !c && !comp.erro && <Carregando texto="Comparando…" />}
          {c && (
            <>
              <Legenda fichas={c.fichas} />
              <Painel titulo="Números-chave" sub="o ponto colorido marca o maior valor · valor em cinza fica fora da comparação (passe o mouse para ver por quê)">
                <Tabela c={c} />
              </Painel>

              <Secao titulo="Audiência" />
              {comSerie.length ? <Audiencia ds={comSerie} /> : <SemSerie texto="Sem leitura de audiência nestas lives." />}

              <Secao titulo="Conversa e momentos" />
              {comSerie.length ? <Conversa ds={comSerie} /> : <SemSerie texto="Sem série de chat nestas lives." />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
