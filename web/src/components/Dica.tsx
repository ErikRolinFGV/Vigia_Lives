import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { noGuia } from "../lib/guia";
import s from "./Dica.module.css";

type Pos = { top?: number; bottom?: number; left?: number; right?: number; transformOrigin?: string };

/**
 * Um número (ou o nome dele) com a definição: aparece ao passar o mouse ou
 * focar pelo teclado, nunca como texto fixo embaixo do número (07/12/2026).
 * O balão vai para o body, para não ser cortado por cartões com overflow
 * escondido, e fecha ao rolar a tela.
 */
export function Dica({ texto, children, className, style, bloco = false, sublinhar = false, guia }: {
  texto: ReactNode;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** div em vez de span: o alvo é um cartão inteiro */
  bloco?: boolean;
  /** pontilhado embaixo do próprio alvo (quando ele é só o nome) */
  sublinhar?: boolean;
  /** seção do Guia que explica o termo: clicar no alvo abre o Guia ali */
  guia?: string;
}) {
  const nav = useNavigate();
  const id = useId();
  const alvo = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  // o mouse que só passa por cima não acende o balão; o foco do teclado acende na hora
  const espera = useRef<number>();
  useEffect(() => () => window.clearTimeout(espera.current), []);

  useEffect(() => {
    if (!pos) return;
    const fechar = () => setPos(null);
    window.addEventListener("scroll", fechar, { capture: true, passive: true });
    window.addEventListener("resize", fechar);
    return () => {
      window.removeEventListener("scroll", fechar, { capture: true });
      window.removeEventListener("resize", fechar);
    };
  }, [pos]);

  const abrir = () => {
    const r = alvo.current?.getBoundingClientRect();
    if (!r) return;
    const W = window.innerWidth, H = window.innerHeight;
    // perto da borda direita, o balão se alinha pela direita do alvo; sem espaço embaixo, vai para cima
    const p: Pos = r.left + 300 > W - 8 ? { right: Math.max(8, W - r.right) } : { left: Math.max(8, r.left) };
    if (r.bottom + 90 > H && r.top > 90) p.bottom = H - r.top + 6;
    else p.top = r.bottom + 6;
    // cresce a partir do que o mouse aponta; num alvo largo (um cartão), do começo dele
    const meio = Math.min(r.width, 160) / 2;
    p.transformOrigin = `${p.right != null ? `calc(100% - ${meio}px)` : `${meio}px`} ${p.bottom != null ? "100%" : "0"}`;
    setPos(p);
  };
  const fechar = () => { window.clearTimeout(espera.current); setPos(null); };
  const abrirDepois = () => { window.clearTimeout(espera.current); espera.current = window.setTimeout(abrir, 140); };
  const props = {
    ref: (el: HTMLElement | null) => { alvo.current = el; },
    className: [s.alvo, sublinhar && s.sublinhado, className].filter(Boolean).join(" "),
    style, tabIndex: 0, "aria-describedby": pos ? id : undefined,
    onMouseEnter: abrirDepois, onMouseLeave: fechar, onFocus: abrir, onBlur: fechar,
    ...(guia ? {
      role: "link",
      onClick: () => nav(noGuia(guia)),
      onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter") nav(noGuia(guia)); },
    } : {}),
  };
  const balao = pos && createPortal(
    <div id={id} role="tooltip" className={s.balao} style={pos} data-lado={pos.bottom != null ? "cima" : "baixo"}>{texto}{guia && <span className={s.guia}>Clique para ver no Guia</span>}</div>,
    document.body);
  return bloco ? <div {...props}>{children}{balao}</div> : <span {...props}>{children}{balao}</span>;
}
