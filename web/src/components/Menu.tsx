// O menu de ações (30/12/2026): nasce do botão que o abriu e volta para ele ao
// fechar. Abre para cima quando não cabe embaixo e troca de lado perto da
// borda; o ponto de origem acompanha. Antes, cada tela tinha o próprio.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { usePresenca } from "../lib/movimento";
import s from "./Menu.module.css";

type Lugar = { acima: boolean; esquerda: boolean; origem: number };

export function Menu({ rotulo, nome, className, largo = false, semSeta = false, children }: {
  rotulo: ReactNode;
  /** para o leitor de tela, quando o rótulo não diz tudo ("⋯") */
  nome?: string;
  className: string;
  largo?: boolean;
  semSeta?: boolean;
  /** os itens (role="menuitem"); `fechar` é de quem não sai da página */
  children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const { montado, saindo } = usePresenca(aberto, 130);
  const [lugar, setLugar] = useState<Lugar | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // aberto pelo teclado: o foco já vai para o primeiro item
  const pelaTecla = useRef(false);
  const fechar = () => setAberto(false);

  const itens = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled])') ?? []);

  useLayoutEffect(() => {
    if (!montado || !botao.current || !menu.current) return;
    const b = botao.current.getBoundingClientRect();
    const w = menu.current.offsetWidth, h = menu.current.offsetHeight;
    const acima = b.bottom + 6 + h > window.innerHeight - 8 && b.top - 6 - h > 56;
    const esquerda = b.right - w < 8;
    setLugar({ acima, esquerda, origem: b.left + b.width / 2 - (esquerda ? b.left : b.right - w) });
    if (pelaTecla.current) itens()[0]?.focus();
  }, [montado]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto]);

  const teclas = (e: KeyboardEvent) => {
    if (e.key === "Escape" && aberto) { e.stopPropagation(); fechar(); botao.current?.focus(); return; }
    if (e.key === "Tab") { fechar(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (!aberto) { pelaTecla.current = true; setAberto(true); return; }
    const xs = itens();
    if (!xs.length) return;
    const i = xs.indexOf(document.activeElement as HTMLElement);
    const k = e.key === "Home" ? 0 : e.key === "End" ? xs.length - 1 : e.key === "ArrowDown" ? (i + 1) % xs.length : (i <= 0 ? xs.length : i) - 1;
    xs[k].focus();
  };

  return (
    <div className={s.caixa} ref={caixa} onKeyDown={teclas}>
      <button type="button" ref={botao} className={className} aria-haspopup="menu" aria-expanded={aberto} aria-label={nome}
        onClick={e => { pelaTecla.current = e.detail === 0; setAberto(a => !a); }}>
        {rotulo}
        {!semSeta && <svg className={s.seta} width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </button>
      {montado && (
        <div ref={menu} role="menu" className={s.menu} data-largo={largo || undefined} data-saindo={saindo || undefined}
          data-acima={lugar?.acima || undefined} data-esquerda={lugar?.esquerda || undefined}
          style={{ "--origem": `${lugar?.origem ?? 0}px` } as CSSProperties}>
          {children(fechar)}
        </div>
      )}
    </div>
  );
}
