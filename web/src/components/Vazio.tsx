// Estado vazio de uma lista: um ícone num círculo, uma frase e, quando há o
// que fazer, um botão. Entra subindo de leve (20/12/2026).
import type { ReactNode } from "react";
import s from "./Vazio.module.css";

const tr = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

const ICONE = {
  busca: <><circle cx="8" cy="8" r="4.8" {...tr} /><path d="M11.6 11.6L15.5 15.5" {...tr} /></>,
  agenda: <><rect x="2.5" y="3.5" width="13" height="12" rx="1.5" {...tr} /><path d="M2.5 7.5h13M6 2v3M12 2v3" {...tr} /></>,
  doc: <><path d="M5 2.5h6l3 3v10H5z" {...tr} /><path d="M7.5 9.5h4M7.5 12.5h4" {...tr} /></>,
  acervo: <><rect x="2" y="3" width="14" height="4" rx="1" {...tr} /><path d="M3 7v7.5h12V7M7 10h4" {...tr} /></>,
  comparar: <path d="M4 14.5V9M9 14.5V4M14 14.5v-6" {...tr} strokeWidth={1.8} />,
};

export function Vazio({ icone, children, acao }: { icone: keyof typeof ICONE; children: ReactNode; acao?: ReactNode }) {
  return (
    <div className={s.vazio}>
      <span className={s.icone} aria-hidden>
        <svg width="20" height="20" viewBox="0 0 18 18">{ICONE[icone]}</svg>
      </span>
      <div className={s.texto}>{children}</div>
      {acao && <div className={s.acao}>{acao}</div>}
    </div>
  );
}
