// Número que sobe até o valor quando aparece na tela (e anda do antigo para o
// novo quando muda). O texto final é sempre o do formato: o movimento é só o
// caminho até ele. Fora da tela, ou com "reduzir movimento", mostra o final direto.
import { useLayoutEffect, useRef, useState } from "react";
import { sair, semMovimento } from "../lib/movimento";

type Props = {
  valor: number | null | undefined;
  formato: (v: number) => string;
  duracao?: number;
  className?: string;
};

export function Contador({ valor, formato, duracao = 900, className }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const [mostra, setMostra] = useState<number | null>(null);   // null = o valor final
  const anterior = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (valor == null || !Number.isFinite(valor)) { anterior.current = null; return; }
    const de = anterior.current ?? 0;
    anterior.current = valor;
    const el = ref.current;
    if (!el || de === valor || semMovimento()) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return;
    const inteiro = Number.isInteger(valor);
    const t0 = performance.now();
    let raf = 0;
    let fim = false;
    const passo = (t: number) => {
      const k = Math.min(1, (t - t0) / duracao);
      if (k >= 1) { fim = true; setMostra(null); return; }
      const x = de + (valor - de) * sair(k);
      setMostra(inteiro ? Math.round(x) : x);
      raf = requestAnimationFrame(passo);
    };
    setMostra(de);
    raf = requestAnimationFrame(passo);
    return () => {
      cancelAnimationFrame(raf);
      // cortado no meio: a próxima vez parte de onde estava
      if (!fim) anterior.current = de;
      setMostra(null);
    };
  }, [valor, duracao]);

  return (
    // herda a letra do número em volta: regras como ".kpi span" não podem encolher o valor
    <span ref={ref} className={className} style={{ font: "inherit", color: "inherit", letterSpacing: "inherit", textDecoration: "inherit", fontVariantNumeric: "tabular-nums" }}>
      {valor == null || !Number.isFinite(valor) ? "—" : formato(mostra ?? valor)}
    </span>
  );
}
