import { useCallback, useEffect, useState } from "react";

export class ErroApi extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

// sessão expirada ou revogada no meio do uso: a SessaoProvider volta ao login
export const SEM_SESSAO = "lively:sem-sessao";

// quantas chamadas estão em andamento: a barra de progresso do topo lê isto
let pendentes = 0;
const ouvintes = new Set<(n: number) => void>();
function mudarPendentes(d: number) {
  pendentes += d;
  ouvintes.forEach(f => f(pendentes));
}
/** Avisa quando muda o número de chamadas em andamento. Devolve quem desliga o aviso. */
export function ouvirPendentes(f: (n: number) => void) {
  ouvintes.add(f);
  return () => { ouvintes.delete(f); };
}

export async function api<T>(caminho: string, init?: RequestInit): Promise<T> {
  mudarPendentes(1);
  try {
    return await chamar<T>(caminho, init);
  } finally {
    mudarPendentes(-1);
  }
}

async function chamar<T>(caminho: string, init?: RequestInit): Promise<T> {
  const r = await fetch("/api" + caminho, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData)
      ? { "Content-Type": "application/json", ...init?.headers }
      : init?.headers,
  });
  if (r.status === 401 && !caminho.startsWith("/auth/")) window.dispatchEvent(new Event(SEM_SESSAO));
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const j = await r.json();
      msg = j.detail || msg;
    } catch { /* corpo sem JSON */ }
    throw new ErroApi(r.status, msg);
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

type Estado<T> = { dados: T | null; erro: ErroApi | Error | null; carregando: boolean };

/** GET com estado de carregamento. `caminho` nulo não dispara a chamada. */
export function useApi<T>(caminho: string | null) {
  const [st, setSt] = useState<Estado<T>>({ dados: null, erro: null, carregando: !!caminho });
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    if (!caminho) return;
    let vivo = true;
    setSt(s => ({ ...s, carregando: true, erro: null }));
    api<T>(caminho)
      .then(d => vivo && setSt({ dados: d, erro: null, carregando: false }))
      .catch(e => vivo && setSt({ dados: null, erro: e, carregando: false }));
    return () => { vivo = false; };
  }, [caminho, versao]);

  const recarregar = useCallback(() => setVersao(v => v + 1), []);
  return { ...st, recarregar };
}
