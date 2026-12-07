import type { EstadoLive } from "../api/types";

export type Chip = { label: string; bg: string; border: string; ink: string; accent: string };

// Uma palavra para cada situação, em todas as telas e no Guia (07/12/2026):
// a live é acompanhada (nem "coletada" nem "ouvida"); quem não foi marcada é "não marcada".
export const CHIP: Record<EstadoLive, Chip> = {
  no_ar: { label: "ACOMPANHANDO", bg: "var(--redT)", border: "var(--redLine)", ink: "var(--redInk)", accent: "var(--red)" },
  coletada: { label: "ACOMPANHADA", bg: "var(--okT)", border: "var(--okLine)", ink: "var(--okInk)", accent: "var(--ok)" },
  parcial: { label: "ACOMPANHADA EM PARTE", bg: "var(--ambT)", border: "var(--ambLine)", ink: "var(--ambInk)", accent: "var(--amb)" },
  perdida: { label: "PERDIDA", bg: "var(--redT)", border: "var(--redLine)", ink: "var(--redInk)", accent: "var(--red)" },
  // agendada com "Acompanhar" ligado; desligado, vale NAO_MARCADA
  agendada: { label: "MARCADA", bg: "var(--marcaT)", border: "var(--marca)", ink: "var(--marcaInk)", accent: "var(--marca)" },
  // decisão, não falha: tom neutro, nunca o vermelho de "perdida"
  nao_escolhida: { label: "NÃO MARCADA", bg: "transparent", border: "var(--line2)", ink: "var(--ink3)", accent: "var(--line)" },
  // foi ao ar privada: sem chat público, não havia o que acompanhar
  privada: { label: "PRIVADA", bg: "transparent", border: "var(--line2)", ink: "var(--ink3)", accent: "var(--line)" },
  // marcada, mas o link sumiu na hora: o conteudo, se foi ao ar, foi em outro link
  fora_do_link: { label: "FORA DO LINK", bg: "transparent", border: "var(--ambLine)", ink: "var(--ambInk)", accent: "var(--amb)" },
};

export const NAO_MARCADA: Chip = { ...CHIP.nao_escolhida };
export const NO_AR_SEM_OUVIR: Chip = { label: "NO AR, SEM ACOMPANHAR", bg: "transparent", border: "var(--redLine)", ink: "var(--redInk)", accent: "var(--red)" };
export const DESCARTADA: Chip = { label: "DESCARTADA", bg: "transparent", border: "var(--line2)", ink: "var(--ink3)", accent: "var(--line)" };

/** O selo de uma live: agendada se divide em marcada e não marcada; no ar sem ouvir tem selo próprio. */
export function chipDa(l: { estado: EstadoLive; coletar: boolean; ao_vivo?: boolean }): Chip {
  if (l.estado === "agendada" && !l.coletar) return NAO_MARCADA;
  if ((l.estado === "nao_escolhida" || l.estado === "perdida") && l.ao_vivo) return NO_AR_SEM_OUVIR;
  return CHIP[l.estado];
}

/** Os selos que o Guia explica, pela chave "selo" de web/src/lib/guia.json. */
export const SELO: Record<string, Chip> = {
  marcada: CHIP.agendada,
  nao_marcada: NAO_MARCADA,
  ouvindo: CHIP.no_ar,
  no_ar_sem_ouvir: NO_AR_SEM_OUVIR,
  ouvida: CHIP.coletada,
  parcial: CHIP.parcial,
  perdida: CHIP.perdida,
  privada: CHIP.privada,
  fora_do_link: CHIP.fora_do_link,
  descartada: DESCARTADA,
};

/** Selo pequeno do breadcrumb (agendada sem "Acompanhar" vira "não marcada", como em chipDa). */
export const TAG: Record<EstadoLive, { t: string; bg: string; bd: string; ink: string; dot?: string }> = {
  no_ar: { t: "acompanhando", bg: "var(--redT)", bd: "var(--redLine)", ink: "var(--redInk)", dot: "var(--red)" },
  coletada: { t: "acompanhada", bg: "var(--okT)", bd: "var(--okLine)", ink: "var(--okInk)" },
  parcial: { t: "acompanhada em parte", bg: "var(--ambT)", bd: "var(--ambLine)", ink: "var(--ambInk)" },
  perdida: { t: "perdida", bg: "var(--redT)", bd: "var(--redLine)", ink: "var(--redInk)" },
  agendada: { t: "marcada", bg: "var(--marcaT)", bd: "var(--marca)", ink: "var(--marcaInk)" },
  nao_escolhida: { t: "não marcada", bg: "transparent", bd: "var(--line2)", ink: "var(--ink3)" },
  privada: { t: "privada", bg: "transparent", bd: "var(--line2)", ink: "var(--ink3)" },
  fora_do_link: { t: "fora do link", bg: "transparent", bd: "var(--ambLine)", ink: "var(--ambInk)" },
};
