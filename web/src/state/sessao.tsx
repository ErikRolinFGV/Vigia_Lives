// Sessão. Quem entra, o papel e o perfil (nome e foto) vêm da API (cookie da
// sessão, api/acessos.py); preferências e tema vivem no navegador (localStorage).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, esquecerLeituras, SEM_SESSAO } from "../api/client";
import { aplicarTema, type Tema } from "../theme/tokens";

export type Notif = { noar: boolean; rel: boolean; perdida: boolean };

export type Conta = {
  email: string;
  tz: string;
  notif: Notif;
};

// nome: o escolhido na conta, senão o do Google, senão o usuário; foto: a enviada ou a do Google
export type Acesso = {
  usuario: string; papel: "admin" | "usuario" | "visitante"; plano?: "gratuito" | "pesquisador" | "empresarial" | null;
  expira_em: string | null; email?: string | null; tutorial_visto?: boolean;
  nome?: string; foto?: string | null; foto_propria?: boolean;
};
export type Perfil = { nome?: string | null; foto?: string | null };

type Sessao = {
  logado: boolean;
  verificando: boolean;   // primeira pergunta à API ainda sem resposta
  acesso: Acesso | null;
  admin: boolean;         // ligar e pausar a Lively, Registro e contas; o resto vale por canal (pode_gerenciar)
  conta: Conta;
  tema: Tema;
  entrar: (usuario: string, senha: string) => Promise<void>;
  sair: () => void;
  atualizar: (p: Partial<Conta>) => void;
  mudarPerfil: (p: Perfil) => Promise<void>;   // nome e foto ficam na conta (null volta ao do Google)
  setTema: (t: Tema) => void;
  marcarTutorial: () => void;   // a conta já viu o tutorial: não abre mais sozinho
  alternarTema: () => void;
  nomeConta: string;
  iniciais: string;
  foto: string | null;
};

const CHAVE = "lively.sessao.v1";
const CHAVE_TEMA = "lively.tema";

// chaves de antes do nome Lively (07/12/2026): o perfil, o tema e o Registro visto passam uma vez
try {
  for (const [velha, nova] of [["vigia.sessao.v1", CHAVE], ["vigia.tema", CHAVE_TEMA], ["vigia.registro.visto", "lively.registro.visto"]]) {
    const v = localStorage.getItem(velha);
    if (v !== null && localStorage.getItem(nova) === null) localStorage.setItem(nova, v);
    localStorage.removeItem(velha);
  }
} catch { /* modo privado: nada a passar */ }

const contaPadrao: Conta = {
  email: "",
  tz: "America/Sao_Paulo",
  notif: { noar: false, rel: true, perdida: true },
};

function ler<T>(chave: string, padrao: T): T {
  try {
    const v = localStorage.getItem(chave);
    return v ? { ...padrao, ...JSON.parse(v) } : padrao;
  } catch {
    return padrao;
  }
}

function gravar(chave: string, valor: unknown) {
  try {
    localStorage.setItem(chave, typeof valor === "string" ? valor : JSON.stringify(valor));
  } catch {
    /* modo privado ou storage cheio: a sessão segue só em memória */
  }
}

function lerTema(): Tema {
  try {
    return localStorage.getItem(CHAVE_TEMA) === "escuro" ? "escuro" : "claro";
  } catch {
    return "claro";
  }
}

const Ctx = createContext<Sessao | null>(null);

export function SessaoProvider({ children }: { children: ReactNode }) {
  // nome, foto, instituição e ORCID moravam aqui até 08/12/2026: saem do navegador
  const [estado, setEstado] = useState(() => {
    const { email, tz, notif } = { ...contaPadrao, ...ler(CHAVE, { conta: contaPadrao }).conta };
    return { conta: { email, tz, notif } };
  });
  const [acesso, setAcesso] = useState<Acesso | null>(null);
  const [verificando, setVerificando] = useState(true);
  const [tema, setTemaState] = useState<Tema>(lerTema);

  useEffect(() => { aplicarTema(tema); gravar(CHAVE_TEMA, tema); }, [tema]);
  useEffect(() => { gravar(CHAVE, estado); }, [estado]);

  // a sessão é o cookie: pergunta à API quem está entrando
  useEffect(() => {
    api<Acesso>("/auth/eu").then(setAcesso).catch(() => setAcesso(null)).finally(() => setVerificando(false));
    const caiu = () => { esquecerLeituras(); setAcesso(null); };
    window.addEventListener(SEM_SESSAO, caiu);
    return () => window.removeEventListener(SEM_SESSAO, caiu);
  }, []);

  const entrar = useCallback(async (usuario: string, senha: string) => {
    const a = await api<Acesso>("/auth/entrar", { method: "POST", body: JSON.stringify({ usuario, senha }) });
    esquecerLeituras();
    setAcesso(a);
    setEstado(s => ({ conta: { ...s.conta, email: a.usuario } }));
  }, []);
  const sair = useCallback(() => {
    api("/auth/sair", { method: "POST" }).catch(() => { /* sem rede: o cookie expira sozinho */ });
    esquecerLeituras();
    setAcesso(null);
  }, []);
  const atualizar = useCallback((p: Partial<Conta>) =>
    setEstado(s => ({ ...s, conta: { ...s.conta, ...p } })), []);
  const mudarPerfil = useCallback(async (p: Perfil) => {
    setAcesso(await api<Acesso>("/auth/perfil", { method: "PUT", body: JSON.stringify(p) }));
  }, []);
  const alternarTema = useCallback(() => setTemaState(t => (t === "claro" ? "escuro" : "claro")), []);
  const marcarTutorial = useCallback(() => {
    setAcesso(a => (a ? { ...a, tutorial_visto: true } : a));
    api("/auth/tutorial", { method: "POST" }).catch(() => { /* sem rede: abre de novo na próxima entrada */ });
  }, []);

  const valor = useMemo<Sessao>(() => {
    const email = acesso?.usuario || estado.conta.email || "pesquisa@lively.app";
    const padrao = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    const nomeConta = acesso?.nome || padrao;
    const iniciais = nomeConta.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "L";
    return {
      logado: !!acesso, verificando, acesso, admin: acesso?.papel === "admin",
      conta: { ...estado.conta, email },
      tema, entrar, sair, atualizar, mudarPerfil,
      setTema: setTemaState, alternarTema, marcarTutorial,
      nomeConta, iniciais, foto: acesso?.foto ?? null,
    };
  }, [estado, acesso, verificando, tema, entrar, sair, atualizar, mudarPerfil, alternarTema, marcarTutorial]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSessao(): Sessao {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSessao fora do SessaoProvider");
  return s;
}
