// Carregamento: a barra fina sob o topo (qualquer espera de mais de 0,3 s)
// e o bloco com animação no lugar de uma tela que ainda não tem dados.
import { useEffect, useState } from "react";
import { ouvirPendentes } from "../api/client";
import s from "./Carregando.module.css";

const ATRASO_MS = 300;

/** Barra indeterminada sob o topo do app, enquanto alguma chamada passa de 0,3 s. */
export function BarraCarregando() {
  const [visivel, setVisivel] = useState(false);
  useEffect(() => {
    let t: number | undefined;
    const parar = ouvirPendentes(n => {
      window.clearTimeout(t);
      if (n > 0) t = window.setTimeout(() => setVisivel(true), ATRASO_MS);
      else setVisivel(false);
    });
    return () => { parar(); window.clearTimeout(t); };
  }, []);
  return visivel ? <div className={s.barra} role="progressbar" aria-label="Carregando" data-imprimir="nao" /> : null;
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
