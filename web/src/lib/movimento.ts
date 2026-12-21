// O movimento do app (20/12/2026): ganchos pequenos, sem biblioteca.
// Quem pede "reduzir movimento" no sistema recebe tudo parado e na hora.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Pede menos movimento no sistema? Então nada se anima. */
export const semMovimento = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Para o que entra e sai (janela, menu, barra): continua montado por `ms`
 * depois de fechar, com `saindo` ligado, para a animação de saída rodar.
 */
export function usePresenca(aberto: boolean, ms = 180) {
  const [montado, setMontado] = useState(aberto);
  const [saindo, setSaindo] = useState(false);
  useEffect(() => {
    if (aberto) { setMontado(true); setSaindo(false); return; }
    if (!montado) return;
    if (semMovimento()) { setMontado(false); return; }
    setSaindo(true);
    const t = window.setTimeout(() => { setMontado(false); setSaindo(false); }, ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);
  return { montado, saindo };
}

/** Curva de saída: rápido no começo, pousa devagar. */
export const sair = (k: number) => 1 - Math.pow(1 - k, 3);

/**
 * Os filhos do contêiner que nascem abaixo da tela entram subindo quando a
 * rolagem chega neles. O que já aparece ao abrir a página fica como está
 * (nada pisca), e no PDF tudo aparece (global.css).
 */
export function useRevelar<T extends HTMLElement>(deps: unknown[] = []) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const pai = ref.current;
    if (!pai || semMovimento() || typeof IntersectionObserver === "undefined") return;
    const filhos = Array.from(pai.children) as HTMLElement[];
    const tempos: number[] = [];
    const io = new IntersectionObserver(es => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        el.removeAttribute("data-oculto");
        // depois de entrar, as transições do próprio elemento voltam a valer
        tempos.push(window.setTimeout(() => el.removeAttribute("data-revela"), 700));
      }
    }, { rootMargin: "0px 0px -6% 0px" });
    const H = window.innerHeight;
    for (const el of filhos) {
      if (el.getBoundingClientRect().top < H) continue;
      el.setAttribute("data-revela", "");
      el.setAttribute("data-oculto", "");
      io.observe(el);
    }
    return () => {
      io.disconnect();
      tempos.forEach(t => window.clearTimeout(t));
      filhos.forEach(el => { el.removeAttribute("data-oculto"); el.removeAttribute("data-revela"); });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/**
 * O realce que desliza até o item ativo (abas, segmentos, menu): mede o item
 * marcado com `seletor` dentro do contêiner e move o marcador até ele.
 */
export function useDeslizante<C extends HTMLElement, M extends HTMLElement>(seletor: string, deps: unknown[]) {
  const caixa = useRef<C>(null);
  const marcador = useRef<M>(null);
  useLayoutEffect(() => {
    const medir = () => {
      const m = marcador.current;
      const el = caixa.current?.querySelector<HTMLElement>(seletor);
      if (!m) return;
      if (!el) { m.style.opacity = "0"; return; }
      m.style.opacity = "1";
      m.style.width = `${el.offsetWidth}px`;
      m.style.height = `${el.offsetHeight}px`;
      m.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`;
      // a primeira medida não anima: o marcador já nasce no lugar
      if (!m.dataset.pronto) requestAnimationFrame(() => { m.dataset.pronto = "1"; });
    };
    medir();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(medir) : null;
    if (caixa.current) ro?.observe(caixa.current);
    window.addEventListener("resize", medir);
    return () => { ro?.disconnect(); window.removeEventListener("resize", medir); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { caixa, marcador };
}
