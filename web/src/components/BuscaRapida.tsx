// A busca do topo (20/12/2026): resultados enquanto se digita (páginas,
// canais e lives do acervo), setas para escolher e Enter para abrir.
// Em repouso é curta e, com o foco, abre espaço para os resultados; no celular
// é só a lupa, que se expande pela barra. "/" ou Ctrl+K levam até ela de qualquer tela. Sem nada escolhido, o Enter
// abre o Acervo filtrado, como antes.
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "../api/client";
import type { ListaCanais, ListaFichas } from "../api/types";
import { nomeLive, quandoFoi } from "../lib/format";
import { useSessao } from "../state/sessao";
import { CanalAvatar } from "./CanalFoto";
import s from "./BuscaRapida.module.css";

/** Sem acento e em minúsculas: "Coruña" acha "coruna". */
export function normalizar(t: string | null | undefined): string {
  return (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

type Item = { chave: string; grupo: string; rotulo: string; sub?: string; ir: string; icone: ReactNode };

const PAGINAS: { rotulo: string; ir: string; termos: string; fama?: boolean; admin?: boolean }[] = [
  { rotulo: "Início", ir: "/yt/inicio", termos: "inicio no ar agora" },
  { rotulo: "Canais", ir: "/yt/canais", termos: "canais acompanhar canal" },
  { rotulo: "Agenda", ir: "/yt/agenda", termos: "agenda proximas marcadas capacidade" },
  { rotulo: "Acervo", ir: "/yt/acervo", termos: "acervo todas as lives" },
  { rotulo: "Comparar lives", ir: "/yt/comparar", termos: "comparar lives" },
  { rotulo: "Relatórios", ir: "/yt/relatorios", termos: "relatorios relatorio do mes", fama: true },
  { rotulo: "Guia", ir: "/yt/guia", termos: "guia ajuda como funciona" },
  { rotulo: "Sistema", ir: "/yt/registro", termos: "sistema registro erros", admin: true },
];

const ICONE_PAGINA = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
    <path d="M4 2.5h5l3 3v8H4z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M9 2.5v3h3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);
const ICONE_LIVE = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
    <rect x="1.5" y="3.5" width="13" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M6.6 6.2v3.6l3.1-1.8z" fill="currentColor" />
  </svg>
);

/** O trecho que casou com a busca, em destaque. */
function Realce({ texto, termo }: { texto: string; termo: string }) {
  const n = normalizar(texto);
  const i = termo ? n.indexOf(termo) : -1;
  // só quando a versão sem acento tem o mesmo tamanho (cada letra no mesmo lugar)
  if (i < 0 || n.length !== texto.length) return <>{texto}</>;
  return <>{texto.slice(0, i)}<mark className={s.marca}>{texto.slice(i, i + termo.length)}</mark>{texto.slice(i + termo.length)}</>;
}

export function BuscaRapida({ admin, fama }: { admin: boolean; fama: boolean }) {
  const nav = useNavigate();
  const { conta } = useSessao();
  const [texto, setTexto] = useState("");
  const [aberta, setAberta] = useState(false);
  // o acervo só é lido na primeira vez que a busca recebe o foco
  const [usada, setUsada] = useState(false);
  const [ativo, setAtivo] = useState(-1);
  // expandida enquanto tem o foco ou algum texto
  const [comFoco, setComFoco] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const fichas = useApi<ListaFichas>(usada ? "/fichas" : null);
  const canais = useApi<ListaCanais>(usada ? "/canais" : null);

  // "/" e Ctrl+K: de qualquer lugar que não seja um campo de texto
  useEffect(() => {
    const tecla = (e: globalThis.KeyboardEvent) => {
      const alvo = e.target as HTMLElement | null;
      const digitando = !!alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName));
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); campo.current?.focus(); campo.current?.select(); }
      else if (e.key === "/" && !digitando && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); campo.current?.focus(); }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);

  // clique fora fecha
  useEffect(() => {
    if (!aberta) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberta(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberta]);

  const termo = normalizar(texto.trim());
  const itens = useMemo<Item[]>(() => {
    const lista = [...(fichas.dados?.fichas ?? [])].sort((a, b) => (b.inicio ?? "").localeCompare(a.inicio ?? ""));
    const live = (f: (typeof lista)[number]): Item => ({
      chave: "l" + f.id, grupo: termo ? "Lives" : "Recentes", rotulo: nomeLive(f.titulo),
      sub: `${f.canal} · ${quandoFoi(f.inicio, conta.tz)}`, ir: `/yt/lives/${f.id}`, icone: ICONE_LIVE,
    });
    if (!termo) return lista.slice(0, 5).map(live);
    const paginas = PAGINAS.filter(p => (!p.admin || admin) && (!p.fama || fama)
      && (normalizar(p.rotulo).includes(termo) || p.termos.includes(termo)))
      .slice(0, 3).map<Item>(p => ({ chave: "p" + p.ir, grupo: "Páginas", rotulo: p.rotulo, ir: p.ir, icone: ICONE_PAGINA }));
    const cs = (canais.dados?.canais ?? [])
      .filter(c => normalizar(c.nome).includes(termo) || normalizar(c.handle).includes(termo))
      .slice(0, 3).map<Item>(c => ({
        chave: "c" + c.id, grupo: "Canais", rotulo: c.nome, sub: c.handle ?? undefined, ir: `/yt/canais/${c.id}`,
        icone: <CanalAvatar id={c.id} nome={c.nome} foto={c.foto} size={22} />,
      }));
    const ls = lista.filter(f => [f.titulo, f.nucleo, f.canal, f.categoria].some(x => normalizar(x).includes(termo)))
      .slice(0, 6).map(live);
    return [...paginas, ...cs, ...ls];
  }, [fichas.dados, canais.dados, termo, admin, fama, conta.tz]);

  // a lista mudou: nada escolhido até a seta
  useEffect(() => { setAtivo(-1); }, [termo]);

  const fechar = () => { setAberta(false); setAtivo(-1); campo.current?.blur(); };
  const ir = (para: string) => { setTexto(""); fechar(); nav(para); };
  const noAcervo = () => ir(`/yt/acervo${texto.trim() ? `?q=${encodeURIComponent(texto.trim())}` : ""}`);

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (ativo >= 0 && itens[ativo]) ir(itens[ativo].ir);
    else noAcervo();
  };
  const teclas = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAberta(true);
      if (!itens.length) return;
      // -1 é "nada escolhido": desce até o último e volta ao campo
      const n = itens.length;
      setAtivo(a => e.key === "ArrowDown" ? (a >= n - 1 ? -1 : a + 1) : (a <= -1 ? n - 1 : a - 1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      fechar();
    }
  };

  // a escolhida fica sempre à vista ao descer com as setas
  useEffect(() => {
    if (ativo < 0) return;
    caixa.current?.querySelector(`[data-i="${ativo}"]`)?.scrollIntoView({ block: "nearest" });
  }, [ativo]);

  const carregando = usada && !fichas.dados && fichas.carregando;
  const mostrar = aberta && (termo || itens.length > 0 || carregando);
  const grupos: { titulo: string; itens: { item: Item; i: number }[] }[] = [];
  itens.forEach((item, i) => {
    const g = grupos[grupos.length - 1];
    if (g && g.titulo === item.grupo) g.itens.push({ item, i });
    else grupos.push({ titulo: item.grupo, itens: [{ item, i }] });
  });

  return (
    <div className={s.caixa} ref={caixa} data-aberta={mostrar ? "" : undefined} data-larga={comFoco || texto ? "" : undefined}
      onFocus={() => setComFoco(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setComFoco(false); }}>
      <form className={s.busca} onSubmit={enviar} role="search">
        <svg className={s.lupa} width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <input ref={campo} type="search" value={texto} placeholder={comFoco ? "Pesquisar lives, canais e páginas" : "Pesquisar"}
          role="combobox" aria-label="Pesquisar" aria-expanded={!!mostrar} aria-controls="busca-rapida" aria-autocomplete="list"
          aria-activedescendant={ativo >= 0 ? `busca-${ativo}` : undefined}
          onChange={e => { setTexto(e.target.value); setAberta(true); }}
          onFocus={() => { setUsada(true); setAberta(true); }}
          onKeyDown={teclas} />
        <kbd className={s.atalho} aria-hidden>/</kbd>
        <button type="button" className={s.fechar} aria-label="Fechar a pesquisa" onMouseDown={e => e.preventDefault()} onClick={() => { setTexto(""); fechar(); }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
      </form>

      {mostrar && (
        <div className={s.painel} id="busca-rapida" role="listbox" aria-label="Resultados" onMouseDown={e => e.preventDefault()}>
          {grupos.map(g => (
            <div key={g.titulo} className={s.grupo} role="group" aria-label={g.titulo}>
              <div className={s.gTitulo}>{g.titulo}</div>
              {g.itens.map(({ item, i }) => (
                <button key={item.chave} type="button" id={`busca-${i}`} data-i={i} role="option" aria-selected={ativo === i}
                  className={s.item} onMouseMove={() => ativo !== i && setAtivo(i)} onClick={() => ir(item.ir)}>
                  <span className={s.icone}>{item.icone}</span>
                  <span className={s.txt}>
                    <span className={s.rotulo}><Realce texto={item.rotulo} termo={termo} /></span>
                    {item.sub && <span className={s.sub}>{item.sub}</span>}
                  </span>
                  <span className={s.seta} aria-hidden>↵</span>
                </button>
              ))}
            </div>
          ))}
          {carregando && !itens.length && (
            <div className={s.esqueleto} aria-hidden>
              {[0, 1, 2].map(k => <span key={k} className="esq" style={{ height: 34, opacity: 1 - k * .25 }} />)}
            </div>
          )}
          {termo && !carregando && !itens.length && <div className={s.nada}>Nada com “{texto.trim()}”.</div>}
          {termo && (
            <button type="button" className={s.rodape} onClick={noAcervo}>
              Ver tudo com “{texto.trim()}” no Acervo<span className={s.tecla}>Enter</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
