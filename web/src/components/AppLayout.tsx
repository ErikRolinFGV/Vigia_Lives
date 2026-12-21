import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigationType } from "react-router-dom";
import { api } from "../api/client";
import { useSessao } from "../state/sessao";
import { useSaude } from "../state/saude";
import { ContaBotao, ThemeToggle } from "./basicos";
import { ContaDrawer } from "./ContaDrawer";
import { Tutorial, passosDoTutorial } from "./Tutorial";
import { Fama } from "./Fama";
import { ServicoModal } from "./ModaisCanal";
import { CapacidadeMenu } from "./Capacidade";
import { CreditosMenu } from "./Creditos";
import s from "./layout.module.css";
import { BarraCarregando } from "./Carregando";
import { BuscaRapida } from "./BuscaRapida";
import { useDeslizante, usePresenca } from "../lib/movimento";
import { useApi } from "../api/client";
import type { Plano } from "../api/types";
import { Avisos } from "./Avisos";

export type Crumb = {
  label: string;
  to?: string;           // ausente = item atual, não clicável
  num?: string;          // "#3"
  tag?: { t: string; bg: string; bd: string; ink: string; dot?: string };
};

type Shell = { setCrumbs: (c: Crumb[]) => void; abrirTutorial: () => void; abrirServico: () => void };
const ShellCtx = createContext<Shell | null>(null);

/** A página declara o próprio caminho (depois de "Canais"). */
export function useCrumbs(crumbs: Crumb[]) {
  const ctx = useContext(ShellCtx);
  const chave = JSON.stringify(crumbs);
  useEffect(() => {
    ctx?.setCrumbs(crumbs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
}

export function useShell() {
  const ctx = useContext(ShellCtx);
  if (!ctx) throw new Error("useShell fora do AppLayout");
  return ctx;
}

// quando o admin abriu o Registro pela última vez: o selo conta o que veio depois
export const CHAVE_VISTO = "lively.registro.visto";

/** Só para o admin: aparece quando houve erro depois da última vez que ele abriu o Sistema. */
function SeloRegistro() {
  const [r, setR] = useState<{ erros_24h: number; ultimo_erro_em: string | null } | null>(null);
  const [visto, setVisto] = useState(lerVisto);
  useEffect(() => {
    const ler = () => api<typeof r>("/operacao/eventos/resumo").then(setR, () => setR(null));
    ler();
    const t = window.setInterval(ler, 60_000);
    const abriu = () => setVisto(lerVisto());
    window.addEventListener(CHAVE_VISTO, abriu);
    return () => { window.clearInterval(t); window.removeEventListener(CHAVE_VISTO, abriu); };
  }, []);
  if (!r?.ultimo_erro_em || (visto && r.ultimo_erro_em <= visto)) return null;
  return (
    <Link to="/yt/registro" className={s.selo} title={`${r.erros_24h} erro(s) nas últimas 24 h`}>
      <span className={s.ponto} style={{ background: "#E5484D" }} />erro novo
    </Link>
  );
}

function lerVisto() {
  try { return localStorage.getItem(CHAVE_VISTO) || ""; } catch { return ""; }
}

/** Exige sessão; sem login, volta para /login. */
export function Protegido({ children }: { children: JSX.Element }) {
  const { logado, verificando } = useSessao();
  if (verificando) return null;
  return logado ? children : <Navigate to="/login" replace />;
}

const ICONE: Record<string, ReactNode> = {
  inicio: <path d="M3 8l6-5 6 5v7H11v-4H7v4H3z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />,
  canais: <><rect x="2" y="4" width="14" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M7.5 7v4l3.5-2z" fill="currentColor" /></>,
  acervo: <><rect x="2" y="3" width="14" height="4" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M3 7v7.5h12V7M7 10h4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></>,
  comparar: <path d="M4 14.5V9M9 14.5V4M14 14.5v-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  agenda: <><rect x="2.5" y="3.5" width="13" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M2.5 7.5h13M6 2v3M12 2v3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /><rect x="5.5" y="10" width="2.5" height="2.5" rx=".5" fill="currentColor" /></>,
  guia: <><path d="M9 4.5C7.5 3.3 5.3 3 2.5 3.2v10.6c2.8-.2 5 .1 6.5 1.3 1.5-1.2 3.7-1.5 6.5-1.3V3.2C12.7 3 10.5 3.3 9 4.5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M9 4.5v10.6" stroke="currentColor" strokeWidth="1.5" /></>,
  relatorios: <><path d="M5 2.5h6l3 3v10H5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M7.5 9.5h4M7.5 12.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></>,
  sistema: <><circle cx="9" cy="9" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M9 2v2M9 14v2M2 9h2M14 9h2M4 4l1.4 1.4M12.6 12.6L14 14M4 14l1.4-1.4M12.6 5.4L14 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></>,
};

function Item({ to, icone, rotulo, ativo, conta }: { to: string; icone: string; rotulo: string; ativo: boolean; conta?: number }) {
  return (
    <Link to={to} className={`${s.item} ${ativo ? s.on : ""}`} aria-current={ativo ? "page" : undefined} data-tour={icone}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>{ICONE[icone]}</svg>{rotulo}
      {/* a chave muda com o número: o selo dá um salto quando entra ou sai uma live */}
      {!!conta && <span key={conta} className={s.conta} aria-label={`${conta} ${conta === 1 ? "live sendo acompanhada" : "lives sendo acompanhadas"}`}>{conta}</span>}
    </Link>
  );
}

/** Página nova começa do topo; voltar (ou avançar) devolve a rolagem de antes. */
function useRolagem() {
  const loc = useLocation();
  const tipo = useNavigationType();
  const posicoes = useRef(new Map<string, number>());
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  }, []);
  useLayoutEffect(() => {
    const chave = loc.key;
    const mapa = posicoes.current;
    let tentativas = 0;
    let t: number | undefined;
    if (tipo === "POP" && mapa.has(chave)) {
      // a página pode crescer depois (dados que chegam): tenta por até 1 s
      const alvo = mapa.get(chave)!;
      const tentar = () => {
        const cabe = document.documentElement.scrollHeight - window.innerHeight >= alvo - 2;
        window.scrollTo(0, alvo);
        if (!cabe && ++tentativas < 20) t = window.setTimeout(tentar, 50);
      };
      tentar();
    } else if (!loc.hash) {
      window.scrollTo(0, 0);
    }
    return () => { window.clearTimeout(t); mapa.set(chave, window.scrollY); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname, loc.key]);
}

// nome de cada seção na aba do navegador
const SECOES: Record<string, string> = {
  inicio: "Início", canais: "Canais", agenda: "Agenda", acervo: "Acervo", relatorios: "Relatórios",
  guia: "Guia", registro: "Sistema", comparar: "Comparar", lives: "Live",
};

export function AppLayout() {
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const [tutorial, setTutorial] = useState(false);
  const [conta, setConta] = useState(false);
  const painelConta = usePresenca(conta, 200);
  const { pathname } = useLocation();
  const topo = useRef<HTMLElement>(null);
  useRolagem();
  // a aba diz onde se está: "Acervo · Lively", "Bayern × Werder Bremen · Lively"
  useEffect(() => {
    const aqui = crumbs[crumbs.length - 1]?.label || SECOES[pathname.split("/")[2] ?? ""];
    document.title = aqui ? `${aqui} · Lively` : "Lively";
  }, [crumbs, pathname]);
  useEffect(() => () => { document.title = "Lively"; }, []);
  const { admin, acesso, marcarTutorial } = useSessao();
  const [servico, setServico] = useState(false);
  const saude = useSaude();
  const plano = useApi<Plano>("/plano");
  const temFama = !!plano.dados?.fama?.incluida;
  // primeira entrada da conta: o tutorial abre sozinho, uma vez (depois, pelo "?")
  const primeiraVez = acesso?.tutorial_visto === false && !plano.carregando;
  useEffect(() => {
    if (primeiraVez) { setTutorial(true); marcarTutorial(); }
  }, [primeiraVez, marcarTutorial]);
  const fecharTutorial = useCallback(() => setTutorial(false), []);
  const v = saude?.servico;
  const dePe = !!v?.de_pe;
  const nColetas = saude?.coletas?.length ?? 0;
  const rotulo = v?.parando ? "Pausando…" : v?.ligando ? "Ligando…"
    : dePe ? (nColetas ? `Acompanhando ${nColetas} ${nColetas === 1 ? "live" : "lives"}` : "Pronta para acompanhar") : "Serviço em pausa";
  const transicao = !!(v?.parando || v?.ligando);

  const em = (p: string) => pathname.startsWith(p);
  const naLive = em("/yt/lives") || em("/yt/canais/");
  // o realce do item aberto desliza até o item novo, em vez de pular
  const { caixa: menu, marcador } = useDeslizante<HTMLElement, HTMLSpanElement>('[aria-current="page"]', [pathname, temFama, admin]);

  // a barra azul ganha sombra quando a página rola por baixo dela
  useEffect(() => {
    const rolar = () => topo.current?.toggleAttribute("data-rolou", window.scrollY > 2);
    rolar();
    window.addEventListener("scroll", rolar, { passive: true });
    return () => window.removeEventListener("scroll", rolar);
  }, []);

  return (
    <ShellCtx.Provider value={{ setCrumbs, abrirTutorial: () => setTutorial(true), abrirServico: () => setServico(true) }}>
      <div className={s.app}>
        <header className={s.topo} ref={topo} data-imprimir="nao">
          <Link to="/yt/inicio" className={s.marca} aria-label="Lively, início">
            <img src="/logo-azul.svg" alt="" width={51} height={28} />
            <span className={s.wordmark}>live<span style={{ color: "#F0B54A" }}>ly</span></span>
          </Link>
          <BuscaRapida admin={admin} fama={temFama} />
          <div className={s.direita} data-tour="conta">
            {admin && <SeloRegistro />}
            <ThemeToggle />
            <Link to="/yt/guia" className={s.ajuda} aria-label="Guia da Lively" title="Guia da Lively">?</Link>
            <ContaBotao onClick={() => setConta(true)} />
          </div>
        </header>
        <BarraCarregando />

        <div className={s.corpo} data-imprimir-corpo>
          <nav className={s.menu} ref={menu} aria-label="Principal" data-imprimir="nao">
            <span className={s.marcador} ref={marcador} aria-hidden />
            <Item to="/yt/inicio" icone="inicio" rotulo="Início" ativo={em("/yt/inicio")} conta={nColetas} />
            <Item to="/yt/canais" icone="canais" rotulo="Canais" ativo={em("/yt/canais") || em("/yt/lives")} />
            <Item to="/yt/agenda" icone="agenda" rotulo="Agenda" ativo={em("/yt/agenda")} />
            <Item to="/yt/acervo" icone="acervo" rotulo="Acervo" ativo={em("/yt/acervo")} />
            <Item to="/yt/comparar" icone="comparar" rotulo="Comparar" ativo={em("/yt/comparar")} />
            {temFama && <Item to="/yt/relatorios" icone="relatorios" rotulo="Relatórios" ativo={em("/yt/relatorios")} />}
            <div className={s.sep} />
            <Item to="/yt/guia" icone="guia" rotulo="Guia" ativo={em("/yt/guia")} />
            {admin && <Item to="/yt/registro" icone="sistema" rotulo="Sistema" ativo={em("/yt/registro")} />}
            <div className={s.pe}>
              <CapacidadeMenu todas={admin} />
              {temFama && <CreditosMenu />}
              {/* o estado do serviço: o admin liga e pausa; os outros só veem */}
              <button type="button" className={s.servico} disabled={!saude || transicao || !admin} onClick={() => setServico(true)}>
                {/* acompanhando: o ponto solta uma onda azul; ligando ou pausando: pisca */}
                <span className={`${s.ponto} ${dePe && !v?.parando && nColetas ? "ao-vivo" : ""}`} style={dePe && !v?.parando
                  ? { background: "#3347C9", ["--onda" as string]: "rgba(51,71,201,.45)" }
                  : { background: "var(--latao)", animation: transicao ? "pulseDot 1.2s ease-in-out infinite" : undefined }} />
                {saude ? rotulo : "…"}
              </button>
            </div>
          </nav>

          <main className={s.main}>
            {naLive && crumbs.length > 0 && (
              <nav className={s.trilha} aria-label="Caminho">
                <Link to="/yt/canais">Canais</Link>
                {crumbs.map((c, i) => (
                  <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span aria-hidden>›</span>
                    {c.num && <span>{c.num}</span>}
                    {c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current="page" style={{ color: "var(--ink)" }}>{c.label}</span>}
                    {c.tag && (
                      <span className={s.tag} style={{ background: c.tag.bg, borderColor: c.tag.bd }}>
                        {c.tag.dot && <span className={s.tagDot} style={{ background: c.tag.dot }} />}
                        <span className={s.tagTxt} style={{ color: c.tag.ink }}>{c.tag.t}</span>
                      </span>
                    )}
                  </span>
                ))}
              </nav>
            )}
            <Outlet />
          </main>
        </div>

        {painelConta.montado && <ContaDrawer saindo={painelConta.saindo} fechar={() => setConta(false)} />}
        {tutorial && <Tutorial passos={passosDoTutorial(temFama)} fechar={fecharTutorial} />}
        {servico && <ServicoModal saude={saude} fechar={() => setServico(false)} />}
        <Fama />
        <Avisos />
      </div>
    </ShellCtx.Provider>
  );
}
