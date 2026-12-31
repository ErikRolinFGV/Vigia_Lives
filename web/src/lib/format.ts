// Formatação pt-BR e os helpers de nome do protótipo (apelido, slug, hhmm).

/** Número pt-BR; null vira "—" (campo sem dado nunca vira estimativa). */
export function n(v: number | null | undefined, casas = 0): string {
  if (v == null || Number.isNaN(v)) return "—";
  return v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

export function pct(v: number | null | undefined, casas = 1): string {
  return v == null ? "—" : n(v, casas) + "%";
}

/** Segundos → "1:02" (horas:minutos), como no eixo dos gráficos. */
export function hhmm(s: number): string {
  return Math.floor(s / 3600) + ":" + String(Math.floor((s % 3600) / 60)).padStart(2, "0");
}

/** Duração legível: "1h51", "33 min". */
export function duracao(s: number | null | undefined): string {
  if (s == null) return "—";
  // arredonda o total, não só os minutos: 2h59min40s é "3h00", não "2h60"
  const tot = Math.round(s / 60), h = Math.floor(tot / 60), m = tot % 60;
  if (h === 0) return `${m} min`;
  return `${h}h${String(m).padStart(2, "0")}`;
}

// O título do YouTube vem em caixa alta. As telas, os relatórios e a Fama o
// escrevem do mesmo jeito: titulo_bonito() em api/texto.py segue estas regras
// (mude os dois juntos).
const SIGLAS = new Set(("FIFA UEFA CBF CNN PSG LDU VAR RB NBA NFL UFC EUA CPI STF TSE ONU OAB PIB PEC INSS IBGE PT PL ATP " +
  "WTA TAFC GTA MMA ESPN WWE TV VOD NEC OFI CEO II III IV VII VIII").split(" "));
const MINUSCULAS = new Set(("de da do das dos e em na no nas nos o a os as um uma com para pra pras por pela pelo " +
  "pelas pelos ao aos à às sem é que vs di").split(" "));
const GRAFIA: Record<string, string> = { "cazétv": "CazéTV", laliga: "LaLiga", youtube: "YouTube", tiktok: "TikTok" };
// sem vogal, mas não são siglas
const ABREVIATURAS = new Set(["dr", "sr", "sra", "jr", "vs", "km", "kg"]);
const VOGAL = /[aeiouyáéíóúâêôãõàü]/;
const PONTAS = /^([^\p{L}\p{N}_]*)(.*?)([^\p{L}\p{N}_]*)$/su;

/** "BTS", "FC", "CR7"; "20h" e "Dr" não. */
function sigla(low: string): boolean {
  return SIGLAS.has(low.toUpperCase()) || (low.replace(/[^\p{L}]/gu, "").length >= 2 && /^[\p{L}\p{N}]+$/u.test(low)
    && !VOGAL.test(low) && !ABREVIATURAS.has(low));
}

function palavra(w: string, maiuscula: boolean, aposSigla = false): string {
  const [, pre, nucleo, pos] = w.match(PONTAS)!;
  const low = nucleo.toLowerCase();
  let r: string;
  if (GRAFIA[low]) r = GRAFIA[low];
  else if (sigla(low) || (low === "vi" && aposSigla)) r = nucleo.toUpperCase();  // "GTA VI", mas "Já Vi"
  else if (MINUSCULAS.has(low) && !maiuscula && !pre) r = low;
  else r = low.split("-").map(x => x && sigla(x) ? x.toUpperCase() : x.charAt(0).toUpperCase() + x.slice(1)).join("-");  // "Saint-Germain", "Athletico-PR"
  return pre + r + pos;
}

/** "COPA DO MUNDO DE ESQUI | X" → "Copa do Mundo de Esqui | X", com siglas e marcas na grafia certa. */
export function tituloBonito(t: string | null | undefined): string {
  const ws = String(t ?? "").trim().replace(/\s+[xX]\s+/g, " × ").split(/\s+/).filter(Boolean);
  let maiuscula = true, ant = "";
  return ws.map(w => {
    const r = w === "×" ? w : palavra(w, maiuscula, ant.length >= 2 && ant === ant.toUpperCase() && ant !== ant.toLowerCase());
    ant = r.match(PONTAS)![2];
    // depois de fim de frase, do "×" ou de um travessão, a palavra seguinte abre com maiúscula
    maiuscula = ["×", "-", "–", "—", "·", "|"].includes(w) || "!?:.".includes(w.slice(-1));
    return r;
  }).join(" ");
}

// o que o prefixo tirado do título diz e o nome precisa guardar: o mesmo jogo passa com
// narração, com som ambiente e, depois, completo (30/12/2026)
const PREFIXO = /^\s*(AO VIVO|JOGO COMPLETO)?\s*(\([^)]*\))?\s*:\s*/i;

/**
 * O título do YouTube é longo e cheio de qualificador; o que identifica a
 * transmissão para uma pessoa é o confronto ou a fase. Porte de nome_live().
 */
export function apelido(t: string | null | undefined, max = 26): string {
  if (!t) return "—";
  const inteiro = String(t).split("|")[0], prefixo = inteiro.match(PREFIXO)?.[0] ?? "";
  const marca = /SOM AMBIENTE/i.test(prefixo) ? " (som ambiente)" : /JOGO COMPLETO/i.test(prefixo) ? " (jogo completo)" : "";
  const s = tituloBonito(inteiro.slice(prefixo.length));
  return (s.length > max ? s.slice(0, max - 1).trim() + "…" : s) + marca;
}

export function slug(s: string): string {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/×/g, "x").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// ---- datas no fuso da conta

function partes(iso: string, tz: string) {
  const f = new Intl.DateTimeFormat("pt-BR", {
    timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const g = (t: string) => f.find(p => p.type === t)?.value ?? "";
  return { d: g("day"), m: g("month"), a: g("year"), h: g("hour"), min: g("minute") };
}

/** "08/09 09:00" */
export function dataHora(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  const p = partes(iso, tz);
  return `${p.d}/${p.m} ${p.h}:${p.min}`;
}

/** "08/09/2026" */
export function dataCurta(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  const p = partes(iso, tz);
  return `${p.d}/${p.m}/${p.a}`;
}

/** "hoje 16:00", "ontem 14:45" ou "08/09/2026": para listas curtas, como a busca do topo */
export function quandoFoi(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  const p = partes(iso, tz);
  const dia = (x: { d: string; m: string; a: string }) => `${x.a}-${x.m}-${x.d}`;
  const agora = Date.now();
  if (dia(p) === dia(partes(new Date(agora).toISOString(), tz))) return `hoje ${p.h}:${p.min}`;
  if (dia(p) === dia(partes(new Date(agora - 86_400_000).toISOString(), tz))) return `ontem ${p.h}:${p.min}`;
  return `${p.d}/${p.m}/${p.a}`;
}

/** "08 set 2026" */
export function dataLonga(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  const meses = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const p = partes(iso, tz);
  return `${p.d} ${meses[Number(p.m) - 1]} ${p.a}`;
}

/** "em 21 h", "em 1 d 07 h", "em 40 min", "em 181 dias" — contagem regressiva da agenda. */
export function falta(iso: string | null | undefined, agora = Date.now()): string {
  if (!iso) return "—";
  const s = (new Date(iso).getTime() - agora) / 1000;
  if (s <= 0) return "atrasada";
  if (s < 3600) return `em ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `em ${Math.round(s / 3600)} h`;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  // de 2 dias em diante as horas não dizem nada ("em 181 d 00 h", 25/12/2026)
  return d >= 2 ? `em ${d} dias` : `em ${d} d ${String(h).padStart(2, "0")} h`;
}

/** "há 12 min", "há 1 d 04 h", "há 17 dias" */
export function ha(iso: string | null | undefined, agora = Date.now()): string {
  if (!iso) return "—";
  const s = (agora - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `há ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  return d >= 2 ? `há ${d} dias` : `há ${d} d ${String(h).padStart(2, "0")} h`;
}

/**
 * Título limpo para listas: sem "AO VIVO:", com os trechos separados por
 * "·" e sem caixa alta. "AO VIVO: OITAVAS | COPA SUB-20" → "Oitavas · Copa Sub-20".
 */
export function nomeLive(t: string | null | undefined, trechos = 2): string {
  if (!t) return "—";
  return String(t).split("|").map(p => p.trim()).filter(Boolean).slice(0, trechos)
    .map(p => apelido(p, 200)).join(" · ");
}

/**
 * Como a tela chama um link do YouTube: pelo que ele era quando abriu.
 * O canal pode trocar o título no meio (e passar outra coisa no mesmo link);
 * o nome do link não muda com isso.
 */
export function nomeLink(comecouComo: string | null | undefined, max = 40): string {
  return `“${apelido(nomeLive(comecouComo, 1), max)}”`;
}

/** "2ª parte do link “Vasco × Boca Juniors”": de onde vem uma parte, em listas. */
export function origemTrecho(n: number, comecouComo: string | null | undefined, max = 30): string {
  return `${n}ª parte do link ${nomeLink(comecouComo, max)}`;
}

/** "412 mil", "1,7 mi" — para contadores públicos grandes. */
export function compacto(v: number | null | undefined): string {
  if (v == null) return "—";
  if (Math.abs(v) >= 1e6) return n(v / 1e6, v >= 1e7 ? 0 : 1) + " mi";
  if (Math.abs(v) >= 1e4) return n(Math.round(v / 1e3)) + " mil";
  return n(v);
}

export function brl(v: number | null | undefined): string {
  return v == null ? "—" : "R$ " + n(v, 2);
}

/** "4 min", "1 h 05 min" para atrasos e diferenças curtas. */
export function minutos(s: number | null | undefined): string {
  if (s == null) return "—";
  const m = Math.round(Math.abs(s) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Hora local "09:04" no fuso da conta. */
export function hora(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  return dataHora(iso, tz).slice(6);
}
