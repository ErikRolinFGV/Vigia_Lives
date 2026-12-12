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

// A última resposta de cada GET: a página que volta aparece na hora, com o
// que já tinha, e relê por trás (11/12/2026; antes toda troca de página
// esperava a API de novo).
const MAX_GUARDADAS = 80;
const guardadas = new Map<string, unknown>();
const emVoo = new Map<string, Promise<unknown>>();
// muda a cada troca de conta: resposta que chega depois não entra no guardado da conta nova
let geracao = 0;

function guardar(caminho: string, d: unknown) {
  guardadas.delete(caminho);
  guardadas.set(caminho, d);
  if (guardadas.size > MAX_GUARDADAS) guardadas.delete(guardadas.keys().next().value as string);
}

/** Esquece o que foi lido: na troca de conta, o que uma vê a outra não vê. */
export function esquecerLeituras() {
  geracao++;
  guardadas.clear();
  emVoo.clear();
}

/** Um GET por vez para o mesmo caminho: quem pede junto recebe a mesma resposta. `nova`: não aproveita a que já está a caminho. */
function ler<T>(caminho: string, nova: boolean): Promise<T> {
  const ja = !nova && emVoo.get(caminho);
  if (ja) return ja as Promise<T>;
  const g = geracao;
  const p: Promise<T> = api<T>(caminho)
    .then(d => { if (g === geracao) guardar(caminho, d); return d; })
    .finally(() => { if (emVoo.get(caminho) === p) emVoo.delete(caminho); });
  emVoo.set(caminho, p);
  return p;
}

type Estado<T> = { dados: T | null; erro: ErroApi | Error | null; carregando: boolean; de: string | null };

/** GET com estado de carregamento. `caminho` nulo não dispara a chamada. */
export function useApi<T>(caminho: string | null) {
  const [st, setSt] = useState<Estado<T>>(() => ({
    dados: caminho ? (guardadas.get(caminho) as T | undefined) ?? null : null,
    erro: null, carregando: !!caminho, de: caminho,
  }));
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    if (!caminho) return;
    let vivo = true;
    // outro caminho (outra live): o que já foi lido dele, nunca os dados do anterior
    setSt(s => ({
      dados: s.de === caminho ? s.dados : (guardadas.get(caminho) as T | undefined) ?? null,
      erro: null, carregando: true, de: caminho,
    }));
    ler<T>(caminho, versao > 0)
      .then(d => vivo && setSt({ dados: d, erro: null, carregando: false, de: caminho }))
      .catch(e => vivo && setSt({ dados: null, erro: e, carregando: false, de: caminho }));
    return () => { vivo = false; };
  }, [caminho, versao]);

  const recarregar = useCallback(() => setVersao(v => v + 1), []);
  // no render em que o caminho acabou de mudar, o efeito ainda não rodou
  const atual = st.de === caminho ? st
    : { dados: caminho ? (guardadas.get(caminho) as T | undefined) ?? null : null, erro: null, carregando: !!caminho };
  return { dados: atual.dados, erro: atual.erro, carregando: atual.carregando, recarregar };
}
