// Acervo da Lively (v2): todas as lives acompanhadas numa tabela, com filtro,
// ordem por coluna e seleção de 2 a 4 para comparar.
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { Ficha, ListaFichas, TipoLive } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { DEFINICAO, valorMetrica } from "../lib/ficha";
import { dataCurta, nomeLive } from "../lib/format";
import { TIPOS, nomeTipo } from "../lib/tipos";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import { EsqLinhas } from "../components/Esqueleto";
import { normalizar } from "../components/BuscaRapida";
import { usePresenca } from "../lib/movimento";
import { Vazio } from "../components/Vazio";

const MAX = 4;

// colunas que ordenam a tabela; sem nada no endereço, a mais recente primeiro
type Coluna = "data" | "pico" | "pessoas" | "momentos" | "views_24h";
const COLUNAS: Coluna[] = ["data", "pico", "pessoas", "momentos", "views_24h"];

/** O número pelo qual a coluna ordena; sem número, a live vai para o fim nos dois sentidos. */
function chave(f: Ficha, c: Coluna): number | null {
  if (c === "data") return f.inicio ? Date.parse(f.inicio) : null;
  return f.valores[c] ?? null;
}

export function Acervo() {
  useCrumbs([]);
  const nav = useNavigate();
  const { conta } = useSessao();
  const [q, setQ] = useSearchParams();
  const lista = useApi<ListaFichas>("/fichas");
  const [busca, setBusca] = useState(q.get("q") ?? "");
  const [canal, setCanal] = useState("");
  const [tipo, setTipo] = useState<TipoLive | "">("");
  const [sel, setSel] = useState<string[]>([]);
  // a busca do topo, com o Acervo já aberto, troca o filtro daqui
  const pedida = q.get("q") ?? "";
  useEffect(() => { setBusca(pedida); }, [pedida]);
  const barra = usePresenca(sel.length > 0, 220);

  // a ordem fica no endereço: abrir uma live e voltar mantém a tabela como estava
  const pedidaOrdem = q.get("ordem") as Coluna | null;
  const ordem: Coluna = pedidaOrdem && COLUNAS.includes(pedidaOrdem) ? pedidaOrdem : "data";
  const cresc = q.get("cresc") === "1";
  const mudar = (f: (p: URLSearchParams) => void) => setQ(p => { const x = new URLSearchParams(p); f(x); return x; }, { replace: true });
  // 1º clique: o maior em cima; de novo na mesma coluna: inverte
  const ordenar = (c: Coluna) => mudar(x => {
    const subir = c === ordem && !cresc;
    if (c === "data" && !subir) x.delete("ordem"); else x.set("ordem", c);
    if (subir) x.set("cresc", "1"); else x.delete("cresc");
  });

  const fichas = lista.dados?.fichas ?? [];
  const canais = useMemo(() => [...new Set(fichas.map(f => f.canal))].sort(), [fichas]);
  const tipos = useMemo(() => TIPOS.filter(t => fichas.some(f => f.tipo === t.tipo)), [fichas]);
  const termo = normalizar(busca.trim());
  const linhas = fichas.filter(f => (!canal || f.canal === canal) && (!tipo || f.tipo === tipo)
    && (!termo || [f.titulo, f.nucleo, f.canal, f.categoria].some(x => normalizar(x).includes(termo))))
    .sort((a, b) => {
      const x = chave(a, ordem), y = chave(b, ordem);
      if (x !== y) {
        if (x == null) return 1;
        if (y == null) return -1;
        return cresc ? x - y : y - x;
      }
      return (b.inicio ?? "").localeCompare(a.inicio ?? "");
    });

  const cab = (c: Coluna, rotulo: string) => {
    const ativa = ordem === c;
    const num = c !== "data";
    // a seta fica do lado de dentro: nas colunas de número, o rótulo segue alinhado com os números
    const seta = <span className={s.seta} aria-hidden="true">{ativa && cresc ? "↑" : "↓"}</span>;
    return (
      <th className={num ? s.n : undefined} aria-sort={ativa ? (cresc ? "ascending" : "descending") : undefined}>
        <button type="button" className={`${s.ordem} ${ativa ? s.ordemAtiva : ""}`} onClick={() => ordenar(c)}>
          {num && seta}{rotulo}{!num && seta}
        </button>
      </th>
    );
  };

  const marcar = (id: string) => setSel(a => a.includes(id) ? a.filter(x => x !== id) : a.length >= MAX ? a : [...a, id]);
  const comparar = () => nav(`/yt/comparar?ids=${encodeURIComponent(sel.join(","))}`);

  return (
    // com a barra das marcadas embaixo, sobra espaço para a última linha não ficar atrás dela
    <div className={s.pagina} style={barra.montado ? { paddingBottom: 110 } : undefined}>
      <div className={s.titulo}>
        <h1>Acervo</h1>
      </div>

      <section className={s.cartao}>
        <div className={s.cab} style={{ gap: 8 }}>
          <input className={s.inp} style={{ flex: "2 1 240px" }} type="search" value={busca} onChange={e => setBusca(e.target.value)}
            placeholder="Buscar título, time, campeonato" aria-label="Buscar no acervo" />
          <select className={s.inp} style={{ flex: "1 1 160px" }} value={canal} onChange={e => setCanal(e.target.value)} aria-label="Canal">
            <option value="">Todos os canais</option>
            {canais.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {tipos.length > 1 && (
            <select className={s.inp} style={{ flex: "1 1 160px" }} value={tipo} onChange={e => setTipo(e.target.value as TipoLive | "")} aria-label="Tipo de live">
              <option value="">Todos os tipos</option>
              {tipos.map(t => <option key={t.tipo} value={t.tipo}>{t.varios}</option>)}
            </select>
          )}
          <span key={linhas.length} className={s.sub} style={{ marginLeft: "auto", animation: "fadeIn .3s ease both" }}>{linhas.length} {linhas.length === 1 ? "live" : "lives"}</span>
        </div>
        {lista.erro && <div className={s.vazio}>Não consegui ler o acervo: {lista.erro.message}</div>}
        {!lista.dados && !lista.erro && <EsqLinhas n={8} />}
        {lista.dados && linhas.length === 0 && (fichas.length === 0
          ? <Vazio icone="acervo">Nenhuma live acompanhada ainda.</Vazio>
          : <Vazio icone="busca" acao={<button type="button" className="botao-claro" onClick={() => { setBusca(""); setCanal(""); setTipo(""); if (pedida) mudar(x => x.delete("q")); }}>Limpar a busca</button>}>
              Nenhuma live com {busca.trim() ? <b>“{busca.trim()}”</b> : "esse filtro"}{canal && <> em <b>{canal}</b></>}{tipo && <> em <b>{TIPOS.find(t => t.tipo === tipo)?.varios}</b></>}.
            </Vazio>)}
        {linhas.length > 0 && (
          <div className={s.rolar}>
            <table className={s.tabela}>
              <thead>
                <tr>
                  <th style={{ width: 36 }}><span style={{ position: "absolute", left: -9999 }}>Selecionar</span></th>
                  {cab("data", "Data")}<th>Live</th>{cab("pico", "Pico")}
                  {cab("pessoas", "Escreveram no chat")}{cab("momentos", "Picos de reação")}{cab("views_24h", "Views em 24 h")}
                </tr>
              </thead>
              <tbody className="cascata">
                {linhas.map(f => {
                  const v = f.valores;
                  const marcada = sel.includes(f.id);
                  return (
                    <tr key={f.id} className={`${s.linha} ${marcada ? s.sel : ""}`} onClick={() => nav(`/yt/lives/${f.id}`)}>
                      <td onClick={e => e.stopPropagation()}>
                        <input type="checkbox" className={s.cb} checked={marcada} disabled={!marcada && sel.length >= MAX}
                          onChange={() => marcar(f.id)} aria-label={`Selecionar ${nomeLive(f.titulo)}`} />
                      </td>
                      <td className="tnum" style={{ whiteSpace: "nowrap", color: "var(--ink2)" }}>{dataCurta(f.inicio, conta.tz)}</td>
                      <td>
                        <span className={s.nome}>{nomeLive(f.titulo)}</span>{" "}
                        {f.parcial && <span className={`${s.st} ${s.parte}`}>Acompanhada em parte · {valorMetrica(v.acompanhada, "pct")}</span>}{" "}
                        <span className={s.sub}>{f.canal}{tipos.length > 1 && ` · ${nomeTipo(f.tipo)}`}{f.categoria && ` · ${f.categoria}`}{v.duracao ? ` · ${valorMetrica(v.duracao, "dur")}` : ""}</span>
                      </td>
                      {v.pico == null && v.recebeu
                        ? <td className={s.n} title={DEFINICAO.recebeu} style={{ color: "var(--ink3)" }}>recebeu {valorMetrica(v.recebeu, "int")}</td>
                        : <td className={s.n} style={{ fontWeight: 600 }}>{valorMetrica(v.pico, "int")}</td>}
                      <td className={s.n}>{valorMetrica(v.pessoas, "int")}</td>
                      <td className={s.n}>{valorMetrica(v.momentos, "int")}</td>
                      <td className={s.n} title={f.views_em ? `As visualizações são do vídeo inteiro e ficam em “${nomeLive(f.views_em.titulo, 1)}”` : f.trecho ? "do vídeo inteiro, com todas as partes" : undefined}
                        style={f.views_em ? { color: "var(--ink4)" } : undefined}>{valorMetrica(v.views_24h, "int")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* marcou uma live: a barra sobe com o que fazer com as marcadas */}
      {barra.montado && (
        <div className={s.flutua} data-saindo={barra.saindo || undefined} role="region" aria-label="Lives marcadas">
          <span key={sel.length} className={s.flutuaNum}>{sel.length}</span>
          <span className={s.flutuaTxt}>
            {sel.length === 1 ? "live marcada" : "lives marcadas"}
            <span className={s.flutuaSub}>{sel.length < 2 ? "marque mais uma para comparar" : `de até ${MAX}`}</span>
          </span>
          <button type="button" className={s.flutuaLimpar} onClick={() => setSel([])}>Limpar</button>
          <button type="button" className="botao-escuro" disabled={sel.length < 2} onClick={comparar}>Comparar</button>
        </div>
      )}
    </div>
  );
}
