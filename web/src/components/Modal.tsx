import { useCallback, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useEsc } from "./ContaDrawer";
import { semMovimento } from "../lib/movimento";

/**
 * Modal centralizado: clique fora ou Esc fecha. Vai direto no <body>: dentro
 * da página, o transform da animação de entrada (.view-in) vira a referência
 * do position: fixed, e o modal aberto do fim da página (o "Ajustar" de
 * "Quando a live mudou") abria no topo dela, fora da tela (07/12/2026).
 *
 * Entra crescendo um pouco sobre o fundo desfocado; fechado pelo Esc ou pelo
 * clique fora, sai encolhendo antes de sumir (20/12/2026).
 */
export function Modal({ fechar, largura = 520, children, estilo }: {
  fechar: () => void; largura?: number; children: ReactNode; estilo?: CSSProperties;
}) {
  const [saindo, setSaindo] = useState(false);
  const fechando = useRef(false);
  const fecharSuave = useCallback(() => {
    if (fechando.current) return;
    if (semMovimento()) { fechar(); return; }
    fechando.current = true;
    setSaindo(true);
    window.setTimeout(fechar, 150);
  }, [fechar]);
  useEsc(fecharSuave);
  return createPortal(
    <div onClick={fecharSuave} role="presentation"
      style={{ position: "fixed", inset: 0, background: "var(--overlay)", backdropFilter: "blur(3px)", WebkitBackdropFilter: "blur(3px)", zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, animation: saindo ? "sumir .16s ease-in both" : "fadeIn .22s ease-out both" }}>
      <div role="dialog" aria-modal data-janela onClick={e => e.stopPropagation()}
        style={{ width: `min(${largura}px, 100%)`, maxHeight: "calc(100vh - 48px)", overflowY: "auto", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: "var(--r3)", padding: "26px 28px 24px", boxShadow: "var(--popShadow)", animation: saindo ? "encolher .15s var(--ease-in) both" : "janela .3s var(--ease) both", ...estilo }}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export const btnCancelar: CSSProperties = {
  fontSize: 14, fontWeight: 600, color: "var(--ink2)", border: "1px solid var(--line2)", background: "transparent",
  borderRadius: "var(--r1)", padding: "10px 16px", cursor: "pointer",
  transition: "background var(--t1) ease, border-color var(--t1) ease, transform var(--t1) var(--ease)",
};

export function btnAcao(ativo: boolean, cor = "var(--accent)"): CSSProperties {
  return {
    fontSize: 14, fontWeight: 700, color: cor === "var(--accent)" ? "var(--onAccent)" : "#FFFFFF", border: 0,
    background: ativo ? cor : "var(--lineDash)", borderRadius: "var(--r1)", padding: "10px 18px", cursor: ativo ? "pointer" : "default",
    transition: "background var(--t2) ease, filter var(--t1) ease, transform var(--t1) var(--ease)",
  };
}
