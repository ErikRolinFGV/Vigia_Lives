// Avisos rápidos (20/12/2026): a confirmação de uma ação aparece no canto de
// baixo, some sozinha e não empurra a tela. Qualquer lugar chama avisar().
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Avisos.module.css";

type Tipo = "ok" | "erro";
type Aviso = { id: number; texto: string; tipo: Tipo; saindo?: boolean };

const EVENTO = "lively:aviso";
const DURA_MS = 3800;
const SAIDA_MS = 220;

/** Mostra um aviso rápido no canto da tela. */
export function avisar(texto: string, tipo: Tipo = "ok") {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { texto, tipo } }));
}

/** Copia e avisa; devolve se deu certo. */
export async function copiarComAviso(texto: string, ok: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    avisar(ok);
    return true;
  } catch {
    avisar("Não consegui copiar; selecione o texto e copie à mão.", "erro");
    return false;
  }
}

export function Avisos() {
  const [lista, setLista] = useState<Aviso[]>([]);
  const seq = useRef(0);
  const tempos = useRef(new Map<number, number>());

  const tirar = (id: number) => {
    setLista(l => l.map(a => (a.id === id ? { ...a, saindo: true } : a)));
    window.setTimeout(() => setLista(l => l.filter(a => a.id !== id)), SAIDA_MS);
  };
  const agendar = (id: number, ms = DURA_MS) => {
    window.clearTimeout(tempos.current.get(id));
    tempos.current.set(id, window.setTimeout(() => tirar(id), ms));
  };

  useEffect(() => {
    const novo = (e: Event) => {
      const { texto, tipo } = (e as CustomEvent<{ texto: string; tipo: Tipo }>).detail;
      const id = ++seq.current;
      // no máximo três na tela: o mais antigo sai
      setLista(l => [...l.filter(a => !a.saindo).slice(-2), { id, texto, tipo }]);
      agendar(id);
    };
    window.addEventListener(EVENTO, novo);
    const t = tempos.current;
    return () => { window.removeEventListener(EVENTO, novo); t.forEach(x => window.clearTimeout(x)); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    <div className={s.pilha} role="status" aria-live="polite" data-imprimir="nao">
      {lista.map(a => (
        <div key={a.id} className={s.aviso} data-tipo={a.tipo} data-saindo={a.saindo || undefined}
          onMouseEnter={() => window.clearTimeout(tempos.current.get(a.id))} onMouseLeave={() => agendar(a.id, 1600)}>
          <span className={s.icone} aria-hidden>
            {a.tipo === "ok" ? (
              <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            ) : "!"}
          </span>
          <span className={s.texto}>{a.texto}</span>
          <button type="button" className={s.fechar} onClick={() => tirar(a.id)} aria-label="Fechar aviso">×</button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
