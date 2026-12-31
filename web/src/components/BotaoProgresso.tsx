// O botão que vira progresso (30/12/2026): "Gerar relatório" leva uns 15 s. No
// clique, o próprio botão vira a barra e, no fim, mostra um "Pronto" antes de
// abrir o relatório. O andamento é pelo tempo de costume, sem porcentagem: o
// servidor não diz quanto falta.
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { semMovimento } from "../lib/movimento";
import s from "./BotaoProgresso.module.css";

export type Fase = "parado" | "fazendo" | "pronto";
/** Quanto o "Pronto" fica na tela antes de seguir. */
export const PRONTO_MS = 520;
/** Espera o "Pronto" aparecer; sem movimento, segue na hora. */
export const mostrarPronto = () => new Promise<void>(ok => window.setTimeout(ok, semMovimento() ? 0 : PRONTO_MS));

// [segundos, quanto da barra]: corre no começo, chega a 80% no tempo de costume e quase para
const RITMO: [number, number][] = [[0, .04], [4, .34], [9, .6], [15, .8], [25, .9], [60, .96]];
const TOTAL_S = 60;
const corte = (k: number) => `inset(0 ${((1 - k) * 100).toFixed(1)}% 0 0)`;

export function BotaoProgresso({ fase, className, onClick, disabled, children, fazendo = "Escrevendo…" }: {
  fase: Fase; className: string; onClick?: () => void; disabled?: boolean; children: ReactNode; fazendo?: string;
}) {
  const cheia = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = cheia.current;
    if (!el || fase === "parado" || semMovimento()) return;
    const de = getComputedStyle(el).clipPath;
    const anim = fase === "fazendo"
      ? el.animate(RITMO.map(([t, k]) => ({ clipPath: corte(k), offset: t / TOTAL_S })), { duration: TOTAL_S * 1000, fill: "forwards" })
      : el.animate([{ clipPath: de }, { clipPath: corte(1) }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
    // a barra que completa parte de onde a outra estava
    return () => { if (fase === "fazendo") { try { anim.commitStyles(); } catch { /* saiu da tela */ } } anim.cancel(); };
  }, [fase]);
  useEffect(() => { if (fase === "parado" && cheia.current) cheia.current.style.clipPath = ""; }, [fase]);

  const texto = fase === "pronto"
    ? <><svg width="13" height="13" viewBox="0 0 12 12" aria-hidden><path className={s.certo} pathLength={1} d="M2.2 6.3l2.5 2.5 5.1-5.4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>Pronto</>
    : fazendo;
  return (
    <button type="button" className={`${className} ${s.botao}`} data-fase={fase} onClick={onClick} disabled={disabled || fase !== "parado"}
      aria-busy={fase === "fazendo" || undefined}>
      {/* os dois textos moram no mesmo lugar: o botão não muda de largura no meio do caminho */}
      <span className={s.rotulo}>{children}</span>
      <span className={s.faz} aria-live="polite">{fase !== "parado" && texto}</span>
      <span className={s.cheia} ref={cheia} aria-hidden>{fase !== "parado" && texto}</span>
    </button>
  );
}
