// Gráficos de série temporal. SVG puro, sem biblioteca: viewBox de 1000 de
// largura, como no protótipo.
import type { ReactNode } from "react";
import { barrasDentro, dArea, dBars, dLine, escala, gbox, linhasY, pts, px, py, ticksTempo, type Geo } from "../lib/chart";
import { hhmm, n as fmtN } from "../lib/format";

type Serie = (number | null)[];

export type Hover = { idx: number };

function Eixos({ g, esc, kind, times, fs, showY = true, rotuloX = hhmm, parte }: {
  g: Geo; esc: { max: number; passo: number }; kind: "int" | "pct"; times: number[]; fs: number; showY?: boolean; rotuloX?: (t: number) => string;
  /** só a grade (vai por baixo das barras) ou só os rótulos (por cima de tudo); sem isso, os dois */
  parte?: "grade" | "rotulos";
}) {
  // em %, as casas que o passo pede ("0,5%", não "0,50%")
  const casas = [0, 1, 2].find(c => Math.abs(Math.round(esc.passo * 100 * 10 ** c) - esc.passo * 100 * 10 ** c) < 1e-6) ?? 2;
  const grid = linhasY(esc).map(v => ({ y: py(v, esc.max, g), label: kind === "pct" ? fmtN(v * 100, casas) + "%" : fmtN(v) }));
  const xt = ticksTempo(times, rotuloX).map(t => ({ x: px(t.i, times.length, g), label: t.label }));
  const txt = { fontSize: fs, fontFamily: "Segoe UI, system-ui, sans-serif", style: { fill: "var(--ink4)" } } as const;
  return (
    <g>
      {parte !== "rotulos" && grid.map((gr, i) => <line key={"g" + i} x1={g.L} x2={g.L + g.W} y1={gr.y} y2={gr.y} strokeWidth={1} style={{ stroke: "var(--grid)" }} />)}
      {parte !== "grade" && showY && grid.map((gr, i) => <text key={"y" + i} x={g.L - 8} y={gr.y + 4} textAnchor="end" {...txt}>{gr.label}</text>)}
      {parte !== "grade" && xt.map((x, i) => <text key={"x" + i} x={x.x} y={g.H - 6} textAnchor="middle" {...txt}>{x.label}</text>)}
    </g>
  );
}

export type Marca = { x: number; stroke: string; w: number; tracejada?: boolean };

/**
 * Painel de série: linha+área ou barras. `geo` é a fonte que dimensiona a
 * geometria; painéis com o mesmo `geo` alinham a linha de hover.
 */
export function SerieChart({ vals, times, H, tipo, cor, kind = "int", fs = 26, geo = 26, hoverIdx = -1, marcas, cabeca, extra, animar = true, rotuloX }: {
  vals: Serie; times: number[]; H: number; tipo: "linha" | "barras"; cor: string; kind?: "int" | "pct";
  fs?: number; geo?: number; hoverIdx?: number;
  marcas?: (g: Geo) => Marca[];
  cabeca?: boolean;      // ponto pulsando na ponta da curva (tela ao vivo)
  extra?: (g: Geo, max: number) => ReactNode;
  animar?: boolean;
  rotuloX?: (t: number) => string;  // rótulo do eixo de tempo (padrão: tempo de live)
}) {
  const g0 = gbox(H, fs, geo);
  const g = tipo === "barras" ? barrasDentro(g0, vals.length) : g0;
  const validos = vals.filter((v): v is number => v != null);
  const esc = escala(validos.length ? Math.max(...validos) : 0, kind === "int");
  const max = esc.max;
  const segs = pts(vals, max, g);
  const hx = hoverIdx >= 0 ? px(hoverIdx, vals.length, g) : 0;
  const hv = hoverIdx >= 0 ? vals[hoverIdx] : null;
  const ultimo = segs.length ? segs[segs.length - 1][segs[segs.length - 1].length - 1] : null;
  const anim = (a: string) => (animar ? a : "none");

  return (
    <svg viewBox={`0 0 1000 ${H}`} style={{ display: "block", width: "100%", height: "auto" }} role="img">
      {/* a grade por baixo: por cima, ela riscava as barras */}
      <Eixos g={g} esc={esc} kind={kind} times={times} fs={fs} rotuloX={rotuloX} parte="grade" />
      {marcas?.(g).map((m, i) => <line key={i} x1={m.x} x2={m.x} y1={14} y2={g.bot} strokeWidth={m.w} strokeDasharray={m.tracejada ? "4 4" : undefined} style={{ stroke: m.stroke }} />)}
      {tipo === "linha" ? (
        <>
          <path d={dArea(segs, g)} fillOpacity={0.1} style={{ fill: cor, animation: anim("fadeIn 1.1s ease-out .3s both") }} />
          <path d={dLine(segs)} fill="none" strokeWidth={2.4} pathLength={1} strokeDasharray={animar ? 1 : undefined}
            style={{ stroke: cor, animation: anim("drawIn 1.6s cubic-bezier(.3,.7,.3,1) both") }} />
        </>
      ) : (
        <path d={dBars(vals, max, g)} style={{ fill: cor, animation: anim("growY .8s cubic-bezier(.2,.8,.2,1) both"), transformBox: "fill-box", transformOrigin: "50% 100%" }} />
      )}
      {cabeca && ultimo && (
        <>
          <circle cx={ultimo[0]} cy={ultimo[1]} r={5} opacity={0.5} style={{ fill: cor, animation: "ring 2s ease-out infinite", transformBox: "fill-box", transformOrigin: "50% 50%" }} />
          <circle cx={ultimo[0]} cy={ultimo[1]} r={5} style={{ fill: cor }} />
        </>
      )}
      {extra?.(g, max)}
      <line x1={hx} x2={hx} y1={14} y2={g.bot} strokeWidth={1} opacity={hoverIdx >= 0 ? 1 : 0} style={{ stroke: "var(--ink)", transition: "opacity .15s ease" }} />
      {tipo === "linha" && hv != null && <circle cx={hx} cy={py(hv, max, g)} r={4.5} style={{ fill: cor }} />}
      <Eixos g={g} esc={esc} kind={kind} times={times} fs={fs} rotuloX={rotuloX} parte="rotulos" />
    </svg>
  );
}

/** Barras verticais em HTML (histogramas e séries de 5 min), como no protótipo. */
export function BarrasHtml({ itens, altura = 150 }: {
  itens: { rotulo?: string; valor?: string; h: string; fill: string; stroke?: string; ink?: string; tip?: string }[];
  altura?: number;
}) {
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, minHeight: altura }}>
      {itens.map((b, i) => (
        <div key={i} title={b.tip} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 7, justifyContent: "flex-end" }}>
          {b.valor != null && <div className="tnum" style={{ fontFamily: "var(--fonte)", fontSize: 13, fontWeight: 700, color: b.ink }}>{b.valor}</div>}
          <div style={{ width: "100%", height: b.h, background: b.fill, border: b.stroke ? `1px solid ${b.stroke}` : undefined, borderRadius: "5px 5px 0 0", animation: "growY .7s cubic-bezier(.2,.8,.2,1) both", transformOrigin: "50% 100%" }} />
          {b.rotulo != null && <div className="mono" style={{ fontSize: 11, color: "var(--ink3)", textAlign: "center" }}>{b.rotulo}</div>}
        </div>
      ))}
    </div>
  );
}
