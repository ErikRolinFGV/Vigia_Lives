// O movimento do app (20/12/2026): ganchos pequenos, sem biblioteca.
// Quem pede "reduzir movimento" no sistema recebe tudo parado e na hora.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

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

type Caixa = { x: number; y: number; w: number; h: number };

/** Onde o marcador está agora, mesmo no meio de um deslize. */
function caixaAtual(m: HTMLElement): Caixa {
  const e = getComputedStyle(m);
  const t = e.transform === "none" ? null : new DOMMatrix(e.transform);
  return { x: t?.m41 ?? 0, y: t?.m42 ?? 0, w: parseFloat(e.width), h: parseFloat(e.height) };
}

/**
 * O deslize do marcador (30/12/2026): a ponta da frente sai antes e a de trás
 * vem depois, então ele estica no caminho e se acerta ao chegar. O quanto
 * estica tem teto: de uma ponta à outra do menu, ele não cobre a lista toda.
 */
function deslizar(m: HTMLElement, de: Caixa, para: Caixa) {
  const dx = para.x - de.x, dy = para.y - de.y;
  const deitado = Math.abs(dx) >= Math.abs(dy);
  const eixo = deitado ? dx : dy;
  const tam = deitado ? (de.w + para.w) / 2 : (de.h + para.h) / 2;
  const estica = Math.min(Math.abs(eixo) * .5, tam * .7);
  const meio: Caixa = { x: de.x + dx * .55, y: de.y + dy * .55, w: (de.w + para.w) / 2, h: (de.h + para.h) / 2 };
  // cresce para os dois lados do ponto do caminho e afina um pouco no outro sentido
  const fino = Math.min(deitado ? meio.h * .1 : meio.w * .03, 4);
  if (deitado) { meio.x -= estica / 2; meio.w += estica; meio.y += fino / 2; meio.h -= fino; }
  else { meio.y -= estica / 2; meio.h += estica; meio.x += fino / 2; meio.w -= fino; }
  const q = (c: Caixa) => ({ transform: `translate(${c.x}px, ${c.y}px)`, width: `${c.w}px`, height: `${c.h}px` });
  m.animate([
    { ...q(de), easing: "cubic-bezier(.4,0,.7,.6)" },
    { ...q(meio), offset: .36, easing: "cubic-bezier(.15,.7,.2,1)" },
    q(para),
  ], { duration: 400 });
}

/**
 * O realce que desliza até o item ativo (abas, segmentos, menu): mede o item
 * marcado com `seletor` dentro do contêiner e leva o marcador até ele. Só a
 * troca de item anima; mudar o tamanho da janela só reposiciona.
 */
export function useDeslizante<C extends HTMLElement, M extends HTMLElement>(seletor: string, deps: unknown[]) {
  const caixa = useRef<C>(null);
  const marcador = useRef<M>(null);
  const onde = useRef<Caixa | null>(null);
  useLayoutEffect(() => {
    const medir = (anima: boolean) => {
      const m = marcador.current;
      const el = caixa.current?.querySelector<HTMLElement>(seletor);
      if (!m) return;
      if (!el) { m.style.opacity = "0"; onde.current = null; return; }
      const novo = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      const velho = onde.current;
      if (velho && velho.x === novo.x && velho.y === novo.y && velho.w === novo.w && velho.h === novo.h) return;
      const vai = anima && !!velho && !semMovimento() && typeof m.animate === "function";
      const de = vai ? caixaAtual(m) : null;
      m.getAnimations?.().forEach(a => { if (!(a instanceof CSSTransition)) a.cancel(); });
      m.style.opacity = "1";
      m.style.width = `${novo.w}px`;
      m.style.height = `${novo.h}px`;
      m.style.transform = `translate(${novo.x}px, ${novo.y}px)`;
      onde.current = novo;
      if (de) deslizar(m, de, novo);
      // a primeira medida não anima: o marcador já nasce no lugar
      if (!m.dataset.pronto) requestAnimationFrame(() => { m.dataset.pronto = "1"; });
    };
    medir(true);
    const parado = () => medir(false);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(parado) : null;
    if (caixa.current) ro?.observe(caixa.current);
    window.addEventListener("resize", parado);
    return () => { ro?.disconnect(); window.removeEventListener("resize", parado); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { caixa, marcador };
}

/** Uma mola que segue um alvo quadro a quadro e para sozinha quando chega. */
export function criarMola(n: number, aplicar: (v: number[]) => void, rigidez = 190, atrito = 15) {
  const v = Array<number>(n).fill(0), vel = Array<number>(n).fill(0);
  let alvo = Array<number>(n).fill(0), quadro = 0, antes = 0;
  const passo = (agora: number) => {
    const dt = Math.min(.032, Math.max(.001, (agora - antes) / 1000));
    antes = agora;
    let chegou = true;
    for (let i = 0; i < n; i++) {
      vel[i] += (rigidez * (alvo[i] - v[i]) - atrito * vel[i]) * dt;
      v[i] += vel[i] * dt;
      if (Math.abs(vel[i]) > .05 || Math.abs(alvo[i] - v[i]) > .02) chegou = false;
    }
    if (chegou) for (let i = 0; i < n; i++) { v[i] = alvo[i]; vel[i] = 0; }
    aplicar(v);
    quadro = chegou ? 0 : requestAnimationFrame(passo);
  };
  return {
    valor: v,
    ir: (...para: number[]) => {
      alvo = para;
      if (!quadro) { antes = performance.now(); quadro = requestAnimationFrame(passo); }
    },
    parar: () => { cancelAnimationFrame(quadro); quadro = 0; },
  };
}

const entre = (x: number, lim: number) => Math.max(-lim, Math.min(lim, x));

/**
 * Botão com ímã: quando o mouse chega perto, ele se inclina alguns pixels na
 * direção do ponteiro e volta com mola. Só com mouse, e só na ação principal
 * da tela: em todo botão vira enjoo. `--ix` e `--iy` deixam o ícone andar um
 * pouco mais que o resto.
 */
export function useMagnetico<T extends HTMLElement>(forca = .28, alcance = 30, max = 8) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || semMovimento() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const mola = criarMola(2, ([x, y]) => {
      // translate próprio: não briga com o transform do hover e do clique
      el.style.translate = x || y ? `${x.toFixed(2)}px ${y.toFixed(2)}px` : "";
      el.style.setProperty("--ix", `${(x * .45).toFixed(2)}px`);
      el.style.setProperty("--iy", `${(y * .45).toFixed(2)}px`);
    }, 210, 17);
    let perto = false;
    const mover = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      // a posição de descanso, sem o deslocamento de agora
      const dx = e.clientX - (r.left + r.width / 2 - mola.valor[0]);
      const dy = e.clientY - (r.top + r.height / 2 - mola.valor[1]);
      const dentro = Math.abs(dx) <= r.width / 2 + alcance && Math.abs(dy) <= r.height / 2 + alcance;
      if (dentro) mola.ir(entre(dx * forca, max), entre(dy * forca, max));
      else if (perto) mola.ir(0, 0);
      perto = dentro;
    };
    const saiu = () => { perto = false; mola.ir(0, 0); };
    window.addEventListener("pointermove", mover, { passive: true });
    document.documentElement.addEventListener("pointerleave", saiu);
    return () => {
      window.removeEventListener("pointermove", mover);
      document.documentElement.removeEventListener("pointerleave", saiu);
      mola.parar();
    };
  }, [forca, alcance, max]);
  return ref;
}

/**
 * O que segue o mouse (a leitura dos gráficos) pende para trás conforme a
 * velocidade e se endireita quando o mouse para, a tempo de ler o número.
 * `preso`: a ponta que não sai do lugar. Escuta a área marcada com
 * data-inclina, ou o elemento de fora.
 */
export function useInclinacao<T extends HTMLElement>(preso: "cima" | "baixo" = "cima", max = 7) {
  const soltar = useRef<() => void>();
  return useCallback((el: T | null) => {
    soltar.current?.();
    soltar.current = undefined;
    const area = el?.closest<HTMLElement>("[data-inclina]") ?? el?.parentElement;
    if (!el || !area || semMovimento()) return;
    const lado = preso === "cima" ? 1 : -1;
    const mola = criarMola(1, ([g]) => { el.style.rotate = g ? `${g.toFixed(2)}deg` : ""; }, 160, 13);
    let x: number | null = null, t = 0, vel = 0, espera = 0;
    const mover = (e: PointerEvent) => {
      const agora = performance.now();
      if (x != null && agora > t) {
        // pixels por milissegundo, suavizados: um tremor da mão não balança nada
        vel = vel * .6 + ((e.clientX - x) / (agora - t)) * .4;
        mola.ir(lado * entre(vel * 7, max));
      }
      x = e.clientX; t = agora;
      window.clearTimeout(espera);
      espera = window.setTimeout(() => { vel = 0; mola.ir(0); }, 50);
    };
    area.addEventListener("pointermove", mover, { passive: true });
    soltar.current = () => { area.removeEventListener("pointermove", mover); window.clearTimeout(espera); mola.parar(); };
  }, [preso, max]);
}

// esqueleto que durou menos que isto quase não apareceu: troca direto
const VISTO_MS = 220;

/**
 * A passagem do esqueleto para a tela: quando os dados chegam, uma cópia do
 * esqueleto fica no mesmo lugar e se desfaz por cima do conteúdo, que entra
 * parado embaixo dela (--sobe: 0). Nada pisca nem pula. Vale para qualquer
 * tela que use os esqueletos, sem ela saber.
 */
export function usePassagem<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const nasceu = performance.now(), pagina = window.location.pathname;
    // um esqueleto no lugar de outro (a página chegou, as seções ainda não): continua, sem piscar
    const capas = document.querySelectorAll(".passagem");
    if (el && capas.length) {
      capas.forEach(x => x.remove());
      el.style.animation = "none";
    }
    return () => {
      // mudou de página: o esqueleto era de outra tela
      if (!el || !el.isConnected || semMovimento() || performance.now() - nasceu < VISTO_MS || window.location.pathname !== pagina) return;
      const r = el.getBoundingClientRect();
      const alto = Math.min(r.height, window.innerHeight - r.top);
      if (alto <= 0) return;
      const capa = document.createElement("div");
      capa.className = "passagem";
      capa.setAttribute("aria-hidden", "true");
      capa.setAttribute("data-imprimir", "nao");
      Object.assign(capa.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${alto}px` });
      const copia = el.cloneNode(true) as HTMLElement;
      copia.removeAttribute("role");
      copia.removeAttribute("aria-live");
      capa.appendChild(copia);
      document.body.appendChild(capa);
      const raiz = document.documentElement.style;
      raiz.setProperty("--sobe", "0px");
      window.setTimeout(() => capa.remove(), 420);
      window.setTimeout(() => raiz.removeProperty("--sobe"), 900);
    };
  }, []);
  return ref;
}
