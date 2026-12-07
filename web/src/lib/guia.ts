// O Guia da Lively: o texto mora em guia.json, que a página Guia, as dicas dos
// números e a Fama (api/guia.py) leem. Mude o texto só lá (07/12/2026).
// Cada conta lê o Guia do próprio plano: "planos" e "se" escolhem o que entra.
import dados from "./guia.json";

export type PlanoGuia = "gratuito" | "pesquisador" | "empresarial" | "visitante";
type Condicao = { planos?: PlanoGuia[]; se?: "compartilhado" };
export type ItemGuia = Condicao & { titulo?: string; termo?: string; texto: string; valor?: string; selo?: string; chave?: string; largo?: boolean };
export type BlocoGuia = Condicao & (
  | { tipo: "texto"; texto: string }
  | { tipo: "passos" | "numeros" | "cartoes" | "termos"; itens: ItemGuia[] });
export type SecaoGuia = Condicao & { id: string; titulo: string; destaque?: boolean; blocos: BlocoGuia[] };

export const GUIA = (dados as unknown as { secoes: SecaoGuia[] }).secoes;

/** Para quem o Guia é escrito: o plano e o que preenche {plano}, {canais}, {expira} e {creditos}. */
export type LeitorGuia = { plano: PlanoGuia; compartilhado: boolean; valores: Record<string, string> };

export const NOME_PLANO: Record<PlanoGuia, string> = { gratuito: "Gratuito", pesquisador: "Pesquisador", empresarial: "Empresarial", visitante: "Visitante" };
// canais por plano, como em api/escopo.py: só para o admin ver o Guia de outro plano
export const CANAIS_DO_PLANO: Record<PlanoGuia, number> = { gratuito: 1, pesquisador: 10, empresarial: 4, visitante: 3 };

const vale = (x: Condicao, l: LeitorGuia) => (!x.planos || x.planos.includes(l.plano)) && (x.se !== "compartilhado" || l.compartilhado);
const preencher = (t: string, l: LeitorGuia) => t.replace(/\{(\w+)\}/g, (m, k: string) => l.valores[k] ?? m);

/** O Guia de um leitor: só o que vale para o plano dele, com os números dele. */
export function guiaPara(l: LeitorGuia): SecaoGuia[] {
  return GUIA.filter(s => vale(s, l)).map(s => ({
    ...s,
    blocos: s.blocos.filter(b => vale(b, l)).map((b): BlocoGuia => b.tipo === "texto"
      ? { ...b, texto: preencher(b.texto, l) }
      : { ...b, itens: b.itens.filter(i => vale(i, l)).map(i => ({ ...i, texto: preencher(i.texto, l) })) }),
  })).filter(s => s.blocos.length > 0);
}

const termos = GUIA.flatMap(s => s.blocos).flatMap(b => (b.tipo === "texto" ? [] : b.itens));

/** O texto do Guia para um número ("pico", "media"...), o mesmo da dica de passar o mouse. */
export function definicao(chave: string): string {
  return termos.find(t => t.chave === chave)?.texto ?? "";
}

/** O primeiro parágrafo de uma seção do Guia ("capacidade"), para uma dica. */
export function textoDa(secao: string): string {
  const b = GUIA.find(s => s.id === secao)?.blocos.find(b => b.tipo === "texto");
  return b && b.tipo === "texto" ? b.texto : "";
}

/** Endereço de uma seção do Guia, para "Ver no Guia". */
export const noGuia = (secao: string) => `/yt/guia#${secao}`;
