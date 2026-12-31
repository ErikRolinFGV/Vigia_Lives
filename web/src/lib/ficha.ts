// Formato e regras de comparação da ficha de métricas (espelho de api/ficha.py).
import type { Ficha, FormatoMetrica, MetricaDef } from "../api/types";
import { brl, duracao, n } from "./format";
import { definicao } from "./guia";

export function valorMetrica(v: number | null | undefined, f: FormatoMetrica): string {
  if (v == null) return "—";
  switch (f) {
    case "int": return n(v);
    case "dec1": return n(v, 1);
    case "pct": return n(v) + "%";
    case "pct1": return n(v, 1) + "%";
    case "pct2": return n(v, 2) + "%";
    case "x": return n(v, v >= 10 ? 0 : 1) + "×";
    case "brl": return brl(v);
    case "dur": return duracao(v);
  }
}

/** Por que o valor desta live não entra no ranking; null = entra. */
export function foraDoRanking(f: Ficha, m: MetricaDef): string | null {
  if (m.escopo === "contexto") return "contexto, não ranqueia";
  if (f.curta) return "acompanhada por menos de 15 min";
  if (m.escopo === "total" && f.parcial) return "acompanhada em parte: o total é só do que foi acompanhado";
  if (m.escopo === "video" && f.views_em) return "número do vídeo inteiro: fica na parte de maior audiência";
  if ((m.chave === "pico" || m.chave === "pico_em") && f.valores.recebeu) return "começou com o público da parte anterior e não passou disso";
  if (f.valores[m.chave] == null) return "sem dado";
  return null;
}

/** Cores das lives na comparação lado a lado (até 4). */
export const CORES_COMPARAR = ["var(--aud)", "var(--msg)", "var(--part)", "var(--amb)"];

/**
 * As métricas da ficha que as telas mostram, por pilar (decisão de 04/12/2026).
 * O resto da ficha continua calculado para a Fama, mas fica fora da tela.
 * O Comparar ganhou mais números em 21/12/2026 (pedido do Erik): os mesmos
 * que a página da live mostra em cada seção.
 * `soComValor`: a linha (true: o grupo todo) só aparece quando alguma live tem o número.
 */
export const PILARES: { titulo: string; chaves: string[]; soComValor?: boolean | string[] }[] = [
  { titulo: "Audiência", chaves: ["pico", "recebeu", "ficaram", "media", "ao_fim", "pico_em"], soComValor: ["recebeu", "ficaram"] },
  { titulo: "Conversa", chaves: ["pessoas", "mensagens", "mpm", "msgs_pessoa"] },
  { titulo: "Momentos", chaves: ["momentos", "concentracao", "enquetes"], soComValor: ["enquetes"] },
  { titulo: "Visualizações", chaves: ["views_24h", "views_7d", "curtidas_24h"] },
  { titulo: "Apoio", chaves: ["novos_membros", "apoio_brl", "apoio_mil"], soComValor: true },
  { titulo: "Quanto foi acompanhado", chaves: ["duracao", "acompanhada"] },
];

/** Se a linha `chave` do pilar `p` só aparece quando alguma live tem o número. */
export const soComValor = (p: (typeof PILARES)[number], chave: string) =>
  p.soComValor === true || (Array.isArray(p.soComValor) && p.soComValor.includes(chave));

/**
 * O que cada número quer dizer, com as mesmas palavras na página da live, no
 * relatório, no Comparar e no Guia (aparece ao passar o mouse; 07/12/2026).
 * O texto vem do Guia (lib/guia.json).
 */
export const DEFINICAO = {
  pico: definicao("pico"),
  recebeu: definicao("recebeu"),
  tipica: definicao("tipica"),
  media: definicao("media"),
  mensagens: definicao("mensagens"),
  pessoas: definicao("pessoas"),
  mpm: definicao("mpm"),
  views24: definicao("views24"),
  ouvida: definicao("ouvida"),
};
