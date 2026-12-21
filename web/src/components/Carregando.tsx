// Carregamento: a barra fina sob o topo (qualquer espera de mais de 0,3 s)
// e o bloco com animação no lugar de uma tela que ainda não tem dados.
import { useEffect, useRef } from "react";
import { ouvirPendentes } from "../api/client";
import s from "./Carregando.module.css";

const ATRASO_MS = 300;

/**
 * Barra sob o topo do app, enquanto alguma chamada passa de 0,3 s: avança
 * rápido no começo e cada vez mais devagar, e completa quando tudo chegou.
 * Mexe direto no estilo: nenhuma tela redesenha por causa dela.
 */
export function BarraCarregando() {
  const barra = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let espera: number | undefined;
    let andando = false;
    const comecar = () => {
      const b = barra.current;
      if (!b) return;
      andando = true;
      b.style.transition = "none";
      b.style.opacity = "1";
      b.style.transform = "scaleX(0)";
      void b.offsetWidth;   // aplica o zero antes de animar
      b.style.transition = "transform 9s cubic-bezier(.08, .8, .2, 1)";
      b.style.transform = "scaleX(.92)";
    };
    const terminar = () => {
      const b = barra.current;
      if (!b || !andando) return;
      andando = false;
      b.style.transition = "transform .2s var(--ease), opacity .3s ease .2s";
      b.style.transform = "scaleX(1)";
      b.style.opacity = "0";
    };
    const parar = ouvirPendentes(n => {
      window.clearTimeout(espera);
      if (n > 0) { if (!andando) espera = window.setTimeout(comecar, ATRASO_MS); }
      else terminar();
    });
    return () => { parar(); window.clearTimeout(espera); };
  }, []);
  return <div ref={barra} className={s.barra} aria-hidden data-imprimir="nao" />;
}

/** Bloco "Carregando…" com animação, para o lugar de uma tela ou seção sem dados ainda. */
export function Carregando({ texto = "Carregando…", compacto = false }: { texto?: string; compacto?: boolean }) {
  return (
    <div className={compacto ? `${s.bloco} ${s.compacto}` : s.bloco} role="status" aria-live="polite">
      <span className={s.roda} aria-hidden />
      <span>{texto}</span>
    </div>
  );
}
