// Geometria dos gráficos, portada do protótipo (gbox, gutter, rmargin, nice,
// pts, dLine, dArea). Tudo em unidades de viewBox de 1000 de largura.
//
// Painéis que dividem o eixo de tempo passam a mesma `geo`: assim dividem as
// margens e uma única linha de hover fica alinhada em todos eles.

/**
 * L e W: a área do gráfico (grade, eixo). pl e pw, se houver: onde ficam os
 * pontos, quando não vão de borda a borda (as barras, que ocupam uma faixa
 * inteira cada uma: barrasDentro).
 */
export type Geo = { L: number; R: number; top: number; bot: number; W: number; H: number; pl?: number; pw?: number };
type Pt = [number, number];

/** A calha do eixo Y cabe o rótulo mais largo ("NNN.NNN" ou "N,NN%"). */
export const gutter = (fs: number) => Math.round(4.06 * fs + 14);
/** Rótulo de tempo é centralizado no tick: a margem cabe meio "N:NN". */
export const rmargin = (fs: number) => Math.max(12, Math.round(1.5 * fs));

export function gbox(H: number, fs: number, geo?: number): Geo {
  const f = geo || fs || 11;
  const L = gutter(f), R = rmargin(f);
  return { L, R, top: 14, bot: H - 30, W: 1000 - L - R, H };
}

export const px = (i: number, n: number, g: Geo) => (g.pl ?? g.L) + (g.pw ?? g.W) * (n <= 1 ? 0 : i / (n - 1));

/**
 * Barras: cada janela no meio da sua faixa, todas dentro da área. Com o ponto
 * na borda, a primeira barra cobria o eixo e a última saía pela direita, o que
 * numa parte de 6 min (barras largas) ficava à vista (30/12/2026).
 */
export function barrasDentro(g: Geo, n: number): Geo {
  if (n < 1) return g;
  const faixa = g.W / n;
  return { ...g, pl: g.L + faixa / 2, pw: g.W - faixa };
}
export const py = (v: number, max: number, g: Geo) => g.bot - (v / max) * (g.bot - g.top);

export function nice(m: number) {
  if (!(m > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(m)));
  return Math.ceil((m * 1.1) / e) * e;
}

/**
 * Teto e passo do eixo Y: de 2 a 5 faixas de 1, 2, 2,5 ou 5 × 10^k. Com o
 * teto de nice() dividido sempre em 4, o eixo das mensagens saía "0 2 4 5 7"
 * (25/12/2026). `inteiro`: contagem, sem passo quebrado.
 */
export function escala(m: number, inteiro = true): { max: number; passo: number } {
  if (!(m > 0)) return inteiro ? { max: 4, passo: 1 } : { max: 1, passo: 0.25 };
  const alvo = m * 1.05;
  const e = Math.pow(10, Math.floor(Math.log10(alvo / 5)));
  for (const f of [1, 2, 2.5, 5, 10]) {
    const passo = f * e;
    if (inteiro && !Number.isInteger(passo)) continue;
    const k = Math.ceil(alvo / passo - 1e-9);
    if (k <= 5) return { max: k * passo, passo };
  }
  return { max: Math.max(1, Math.ceil(alvo)), passo: 1 };
}

/** As linhas do eixo Y de uma escala(): 0, passo, 2 × passo… até o teto. */
export const linhasY = ({ max, passo }: { max: number; passo: number }) =>
  Array.from({ length: Math.round(max / passo) + 1 }, (_, k) => k * passo);

const PASSOS_MIN = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360];

/**
 * Rótulos do eixo de tempo em minutos redondos do próprio rótulo ("0:30",
 * "18:00"), no máximo 8. Antes era uma janela a cada n/8 ("0:11, 0:22").
 */
export function ticksTempo(times: number[], rotulo: (t: number) => string): { i: number; label: string }[] {
  if (!times.length) return [];
  const span = (times[times.length - 1] - times[0]) / 60;
  const passo = PASSOS_MIN.find(p => span / p <= 7) ?? 360;
  const out: { i: number; label: string }[] = [];
  times.forEach((t, i) => {
    const label = rotulo(t);
    const m = /^(\d+):(\d{2})$/.exec(label);
    const min = m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(t / 60);
    if (min % passo === 0) out.push({ i, label });
  });
  return out;
}

/** Segmentos contínuos: um null quebra a linha (nunca interpolar). */
export function pts(vals: (number | null)[], max: number, g: Geo): Pt[][] {
  const segs: Pt[][] = [];
  let cur: Pt[] = [];
  vals.forEach((v, i) => {
    if (v == null) { if (cur.length > 1) segs.push(cur); cur = []; return; }
    cur.push([px(i, vals.length, g), py(v, max, g)]);
  });
  if (cur.length > 1) segs.push(cur);
  return segs;
}

export const dLine = (segs: Pt[][]) =>
  segs.map(p => "M" + p.map(q => q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" L")).join(" ");

export const dArea = (segs: Pt[][], g: Geo) =>
  segs.map(p => "M" + p[0][0].toFixed(1) + " " + g.bot + " L" +
    p.map(q => q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" L") +
    " L" + p[p.length - 1][0].toFixed(1) + " " + g.bot + " Z").join(" ");

export function dBars(vals: (number | null)[], max: number, g: Geo) {
  const n = vals.length, bw = Math.max(2.5, (g.W / n) * 0.6);
  return vals.map((v, i) => {
    if (v == null) return "";
    const x = px(i, n, g) - bw / 2, y = py(v, max, g);
    return `M${x.toFixed(1)} ${g.bot.toFixed(1)} L${x.toFixed(1)} ${y.toFixed(1)} L${(x + bw).toFixed(1)} ${y.toFixed(1)} L${(x + bw).toFixed(1)} ${g.bot.toFixed(1)} Z`;
  }).join(" ");
}

/**
 * Índice da janela sob o mouse, para o hover sincronizado. -1 = fora. Nas
 * barras (barrasDentro) cada janela é dona da sua faixa inteira.
 */
export function indiceHover(fracX: number, n: number, geo: number, barras = false) {
  const L = gutter(geo) / 1000, W = (1000 - gutter(geo) - rmargin(geo)) / 1000;
  if (fracX < L || fracX > L + W) return -1;
  const f = (fracX - L) / W;
  return Math.max(0, Math.min(n - 1, barras ? Math.floor(f * n) : Math.round(f * (n - 1))));
}

