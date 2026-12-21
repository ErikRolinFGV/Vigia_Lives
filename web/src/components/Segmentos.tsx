// O polegar dos seletores (20/12/2026): um realce só, que desliza até a opção
// escolhida, em vez de cada botão acender e apagar sozinho.
import { useDeslizante } from "../lib/movimento";

/**
 * `seletor` acha a opção escolhida dentro da caixa (ex.: '[aria-checked="true"]').
 * Ponha `polegar` como primeiro filho da caixa, que precisa de position: relative;
 * as opções ficam por cima dele (z-index 1) e sem fundo próprio quando escolhidas.
 */
export function usePolegar<C extends HTMLElement>(seletor: string, deps: unknown[], forma: "seg" | "pilula" | "marca" | "cheio" = "seg") {
  const { caixa, marcador } = useDeslizante<C, HTMLSpanElement>(seletor, deps);
  return { caixa, polegar: <span className={`deslizante polegar-${forma}`} ref={marcador} aria-hidden /> };
}
