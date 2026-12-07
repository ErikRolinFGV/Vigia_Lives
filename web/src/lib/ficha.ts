// Formato e regras de comparação da ficha de métricas (espelho de api/ficha.py).
import type { Ficha, FormatoMetrica, MetricaDef } from "../api/types";
import { brl, duracao, n } from "./format";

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
  if (f.curta) return "coleta de menos de 15 min";
  if (m.escopo === "total" && f.parcial) return "coleta parcial: o total é da janela coletada";
  if (m.escopo === "video" && f.trecho) return "número do vídeo inteiro, não do trecho";
  if (f.valores[m.chave] == null) return "sem dado";
  return null;
}

/** Cores das lives na comparação lado a lado (até 4). */
export const CORES_COMPARAR = ["var(--aud)", "var(--msg)", "var(--part)", "var(--amb)"];

/**
 * As métricas da ficha que as telas mostram, por pilar (decisão de 04/12/2026).
 * O resto da ficha continua calculado para a Fama, mas fica fora da tela.
 * `soComValor`: o grupo só aparece quando alguma live tem o número.
 */
export const PILARES: { titulo: string; chaves: string[]; soComValor?: boolean }[] = [
  { titulo: "Audiência", chaves: ["pico", "media"] },
  { titulo: "Conversa", chaves: ["pessoas", "mensagens"] },
  { titulo: "Momentos", chaves: ["momentos"] },
  { titulo: "Visualizações", chaves: ["views_24h"] },
  { titulo: "Apoio", chaves: ["novos_membros", "apoio_brl"], soComValor: true },
  { titulo: "Coleta", chaves: ["duracao", "acompanhada"] },
];

/**
 * O que cada número quer dizer, com as mesmas palavras na página da live, no
 * relatório e no Comparar (aparece ao passar o mouse; 07/12/2026).
 */
export const DEFINICAO = {
  pico: "O maior número de pessoas assistindo ao mesmo tempo.",
  media: "Quantas pessoas assistiam, em média, a cada minuto da live.",
  mensagens: "Mensagens escritas no chat durante a live.",
  pessoas: "Pessoas diferentes que mandaram pelo menos uma mensagem no chat.",
  mpm: "Quantas mensagens o chat recebeu por minuto, na média da live.",
  views24: "Visualizações do vídeo 24 horas depois do fim da live.",
  ouvida: "Quanto do tempo da live a Lively ouviu.",
};
