import type { CSSProperties, MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useSessao } from "../state/sessao";
import { aplicarTema } from "../theme/tokens";
import { semMovimento } from "../lib/movimento";
import s from "./ui.module.css";

type ComTransicao = Document & { startViewTransition?: (mudar: () => void) => { ready: Promise<void> } };

export { semMovimento } from "../lib/movimento";

/** Balão de chat com três pontos: o logo atual da Lively (a deusa da repaginação ainda não entrou). */
/** Ícone da Lively (a deusa no quadrado azul), o mesmo da aba do navegador. `cor` ficou do balão antigo e não muda mais nada. */
export function Logo({ size = 28 }: { size?: number; cor?: string }) {
  return <img src="/icone-lively.svg?v=2" width={size} height={size} alt="" style={{ display: "block", flex: `0 0 ${size}px` }} />;
}

export function Wordmark({ size = 19 }: { size?: number }) {
  return (
    <span style={{ fontFamily: "Figtree, sans-serif", fontWeight: 800, fontSize: size, letterSpacing: size >= 30 ? "-.035em" : "-.03em", color: "var(--marca)" }}>
      live<span style={{ color: "var(--latao)" }}>ly</span>
    </span>
  );
}

/**
 * Claro ↔ escuro. Onde o navegador sabe (View Transitions), o tema novo se
 * abre num círculo que nasce no botão; nos outros, troca na hora.
 */
export function ThemeToggle() {
  const { tema, alternarTema } = useSessao();
  const claro = tema === "claro";
  const trocar = (e: MouseEvent<HTMLButtonElement>) => {
    const doc = document as ComTransicao;
    if (!doc.startViewTransition || semMovimento()) { alternarTema(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const raio = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const t = doc.startViewTransition(() => {
      flushSync(alternarTema);
      aplicarTema(claro ? "escuro" : "claro");
    });
    t.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${raio}px at ${x}px ${y}px)`] },
        { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" },
      );
    }).catch(() => { /* a transição foi pulada: o tema já trocou */ });
  };
  return (
    <button type="button" className={s.iconBtn} onClick={trocar} title={claro ? "Mudar para tema escuro" : "Mudar para tema claro"}>
      {claro ? (
        <svg key="lua" width="16" height="16" viewBox="0 0 24 24" style={{ display: "block", animation: "girarIcone .45s var(--mola) both" }}>
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg key="sol" width="16" height="16" viewBox="0 0 24 24" style={{ display: "block", animation: "girarIcone .45s var(--mola) both" }}>
          <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.9" />
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

export function Avatar({ size, fs }: { size: number; fs: number }) {
  const { foto, iniciais } = useSessao();
  const base: CSSProperties = { width: size, height: size, borderRadius: "50%", display: "block" };
  // a foto do Google não carrega com o endereço do app como referência
  if (foto) return <img src={foto} alt="" referrerPolicy="no-referrer" style={{ ...base, objectFit: "cover" }} />;
  return (
    <span style={{ ...base, display: "flex", alignItems: "center", justifyContent: "center", background: "#F0B54A", color: "#242424", fontFamily: "var(--fonte)", fontWeight: 600, fontSize: fs }}>
      {iniciais}
    </span>
  );
}

export function ContaBotao({ onClick }: { onClick: () => void }) {
  const { nomeConta } = useSessao();
  return (
    <button type="button" className={s.contaBtn} onClick={onClick} title="Sua conta: perfil, plano, avisos e preferências">
      <span className={s.contaAvatar}><Avatar size={30} fs={12} /></span>
      <span className={s.contaTxt}>
        <span className={s.contaNome}>{nomeConta}</span>
        <span className={s.contaSub}>Minha conta</span>
      </span>
      <svg width="12" height="12" viewBox="0 0 12 12" style={{ display: "block", flex: "0 0 12px", marginLeft: 2 }}>
        <path d="M2.5 4.5 L6 8 L9.5 4.5" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: "var(--ink2)" }} />
      </svg>
    </button>
  );
}

export function Erro({ texto }: { texto: string }) {
  return (
    <div className={s.erro} role="alert">
      <span className={s.erroDot} />
      <span className={s.erroTxt}>{texto}</span>
    </div>
  );
}

export const emailValido = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
