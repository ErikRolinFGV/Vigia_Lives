// Segurar para confirmar (30/12/2026): nas ações que não voltam atrás, o botão
// enche enquanto a pessoa segura e só age quando completa. Soltar antes
// desiste. Vale também para Espaço e Enter segurados; o clique do leitor de
// tela, que não tem como segurar, confirma direto.
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import s from "./Segurar.module.css";

export function Segurar({ rotulo, fazendo, ocupado = false, aoConfirmar, ms = 900, discreto = false, style }: {
  /** diz o gesto: "Segure para parar" */
  rotulo: string;
  /** o texto enquanto o servidor responde: "Parando…" */
  fazendo: string;
  ocupado?: boolean;
  aoConfirmar: () => void;
  ms?: number;
  /** só texto, sem o fundo vermelho (uma ação secundária da janela) */
  discreto?: boolean;
  style?: CSSProperties;
}) {
  const [segura, setSegura] = useState(false);
  const [feito, setFeito] = useState(false);
  const relogio = useRef<number>();
  useEffect(() => () => window.clearTimeout(relogio.current), []);
  // deu erro no servidor: o botão esvazia e pode ser segurado de novo
  useEffect(() => { if (!ocupado) setFeito(false); }, [ocupado]);

  const parado = ocupado || feito;
  const confirmar = () => { setSegura(false); setFeito(true); aoConfirmar(); };
  const comecar = () => {
    if (parado || relogio.current !== undefined) return;
    setSegura(true);
    relogio.current = window.setTimeout(() => {
      relogio.current = undefined;
      navigator.vibrate?.(12);
      confirmar();
    }, ms);
  };
  const soltar = () => {
    window.clearTimeout(relogio.current);
    relogio.current = undefined;
    setSegura(false);
  };
  const tecla = (e: KeyboardEvent) => e.key === " " || e.key === "Enter";

  const texto = parado ? fazendo : rotulo;
  return (
    <button type="button" className={s.botao} data-discreto={discreto || undefined} data-segura={segura || undefined} data-feito={parado || undefined}
      disabled={ocupado} style={{ ...style, "--dura": `${ms}ms` } as CSSProperties}
      onPointerDown={(e: PointerEvent) => { if (e.button === 0) comecar(); }}
      onPointerUp={soltar} onPointerLeave={soltar} onPointerCancel={soltar} onBlur={soltar}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => { if (tecla(e)) { e.preventDefault(); if (!e.repeat) comecar(); } }}
      onKeyUp={e => { if (tecla(e)) { e.preventDefault(); soltar(); } }}
      onClick={e => { if (e.detail === 0 && !parado) confirmar(); }}>
      {/* os dois textos moram no mesmo lugar: o botão não encolhe ao confirmar */}
      <span className={s.rotulo} data-some={parado || undefined}>{rotulo}</span>
      <span className={s.rotulo} data-some={!parado || undefined} aria-hidden={!parado}>{fazendo}</span>
      <span className={s.cheia} aria-hidden>{texto}</span>
    </button>
  );
}
