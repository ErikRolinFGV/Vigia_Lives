// Relatórios da Fama: a lista (uma linha por live, com quantas versões tem) e
// a página de cada relatório, com versões, PDF, link público, gerar um novo e
// a comparação pedida no fim.
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { ListaFichas, Plano, Publicacao, Relatorio, RelatorioItem } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { Carregando } from "../components/Carregando";
import { RelatorioVista } from "../components/RelatorioVista";
import { dataCurta, dataHora, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import r from "./Relatorios.module.css";

export function Relatorios() {
  useCrumbs([]);
  const nav = useNavigate();
  const { conta } = useSessao();
  const plano = useApi<Plano>("/plano");
  const lista = useApi<{ relatorios: RelatorioItem[] }>("/relatorios");
  const semPlano = plano.dados && !plano.dados.fama?.incluida;

  return (
    <div className={s.pagina}>
      <div className={s.titulo}><h1>Relatórios</h1></div>
      <section className={s.cartao}>
        {semPlano ? <div className={s.vazio}>Os relatórios da Fama fazem parte do plano Empresarial.</div>
          : !lista.dados ? (lista.erro ? <div className={s.vazio}>{lista.erro.message}</div> : <Carregando texto="Carregando os relatórios…" />)
          : lista.dados.relatorios.length === 0 ? <div className={s.vazio}>Nenhum relatório ainda. Gere um na página de uma live.</div> : (
            <div className={s.rolar}>
              <table className={s.tabela}>
                <thead><tr><th>Live</th><th>Canal</th><th>Data da live</th><th>Gerado em</th><th className={s.n}>Versões</th></tr></thead>
                <tbody>
                  {lista.dados.relatorios.map(x => (
                    <tr key={x.id} className={s.linha} onClick={() => nav(`/yt/relatorios/${x.id}`)}>
                      <td className={s.nome}>{x.nome}</td><td>{x.canal}</td><td className="tnum">{x.data}</td>
                      <td className="tnum">{dataHora(x.criado_em, conta.tz)}</td><td className={s.n}>{x.versoes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
    </div>
  );
}

type Modo = "parecidas" | "canal" | "escolhidas";

function Comparar({ rel, mudou }: { rel: Relatorio; mudou: () => void }) {
  const { conta } = useSessao();
  const [aberto, setAberto] = useState(false);
  // a comparação do relatório já é com as parecidas: refazer começa por outro grupo
  const [modo, setModo] = useState<Modo>(rel.comparacao ? "canal" : "parecidas");
  const [ids, setIds] = useState<string[]>([]);
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const fichas = useApi<ListaFichas>(aberto && modo === "escolhidas" ? "/fichas" : null);
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (fichas.dados?.fichas ?? []).filter(f => f.id !== rel.video_id)
      .filter(f => !t || (f.titulo || "").toLowerCase().includes(t) || f.canal.toLowerCase().includes(t))
      .sort((a, b) => (b.inicio || "").localeCompare(a.inicio || "")).slice(0, 30);
  }, [fichas.dados, busca, rel.video_id]);

  const pedir = async () => {
    setEnviando(true); setErro("");
    try {
      await api(`/relatorios/${rel.id}/comparacao`, { method: "POST", body: JSON.stringify({ modo, ids }) });
      setAberto(false);
      mudou();
    } catch (e) { setErro((e as Error).message); } finally { setEnviando(false); }
  };

  if (!aberto) {
    return (
      <div className={r.compararLinha} data-imprimir="nao">
        <button type="button" className="botao-claro" onClick={() => setAberto(true)}>
          {rel.comparacao ? "Comparar com outro grupo" : "Comparar com outras lives"}
        </button>
      </div>
    );
  }
  const opcoes: [Modo, string][] = [["parecidas", "Lives parecidas do canal"], ["canal", "Todas as lives do canal"], ["escolhidas", "Lives que eu escolher"]];
  return (
    <section className={r.comparar} data-imprimir="nao" aria-label="Comparar com outras lives">
      <h2 className={r.compTitulo}>Comparar com</h2>
      <div className={r.opcoes} role="radiogroup">
        {opcoes.map(([m, t]) => (
          <label key={m} className={r.opcao} data-on={modo === m}>
            <input type="radio" name="modo" checked={modo === m} onChange={() => setModo(m)} />{t}
          </label>
        ))}
      </div>
      {modo === "escolhidas" && (
        <div className={r.escolher}>
          <input className={s.inp} value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar live ou canal" aria-label="Buscar live" />
          {!fichas.dados ? <Carregando compacto texto="Carregando as lives…" /> : (
            <div className={r.escolherLista}>
              {lista.map(f => {
                const sel = ids.includes(f.id);
                return (
                  <label key={f.id} className={r.escolherItem} data-sel={sel}>
                    <input type="checkbox" checked={sel} disabled={!sel && ids.length >= 4}
                      onChange={() => setIds(sel ? ids.filter(x => x !== f.id) : [...ids, f.id])} />
                    <span>{nomeLive(f.titulo, 2)}</span><small>{f.canal} · {dataCurta(f.inicio, conta.tz)}</small>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
      {erro && <div className={r.erro}>{erro}</div>}
      {enviando ? <Carregando compacto texto="A Fama está comparando…" /> : (
        <div className={r.acoes}>
          <button type="button" className="botao-escuro" disabled={modo === "escolhidas" && !ids.length} onClick={pedir}>Comparar · 2 créditos</button>
          <button type="button" className="botao-claro" onClick={() => setAberto(false)}>Cancelar</button>
        </div>
      )}
    </section>
  );
}

export function RelatorioPagina() {
  useCrumbs([]);
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { conta, nomeConta } = useSessao();
  const rel = useApi<Relatorio>(`/relatorios/${id}`);
  const [gerando, setGerando] = useState(false);
  const [aviso, setAviso] = useState("");

  if (rel.erro) return <div className={s.pagina}><section className={s.cartao}><div className={s.vazio}>{rel.erro.message}</div></section></div>;
  if (!rel.dados) return <div className={s.pagina}><Carregando texto="Carregando o relatório…" /></div>;
  const x = rel.dados;

  const gerarNovo = async () => {
    setGerando(true); setAviso("");
    try {
      const novo = await api<Relatorio>(`/lives/${encodeURIComponent(x.video_id)}/relatorios`, { method: "POST" });
      nav(`/yt/relatorios/${novo.id}`);
    } catch (e) { setAviso((e as Error).message); } finally { setGerando(false); }
  };
  const publicar = async () => {
    setAviso("");
    try {
      const p = await api<Publicacao>(`/relatorios/${x.id}/publicar`, {
        method: "POST", body: JSON.stringify({ autor_nome: nomeConta, instituicao: conta.inst || null, orcid: conta.orcid || null }),
      });
      const url = location.origin + p.caminho;
      try { await navigator.clipboard.writeText(url); setAviso(`Link publicado e copiado: ${url}`); } catch { setAviso(`Link publicado: ${url}`); }
    } catch (e) { setAviso((e as Error).message); }
  };

  const acoes = (
    <div className={r.topoAcoes} data-imprimir="nao">
      {x.versoes && x.versoes.length > 1 && (
        <select className={s.inp} value={x.id} onChange={e => nav(`/yt/relatorios/${e.target.value}`)} aria-label="Versão do relatório">
          {x.versoes.map(v => <option key={v.id} value={v.id}>Versão {v.versao} · {dataHora(v.criado_em, conta.tz)}</option>)}
        </select>
      )}
      <button type="button" className="botao-claro" onClick={() => window.print()}>Baixar PDF</button>
      <button type="button" className="botao-claro" onClick={publicar}>Publicar link</button>
      <button type="button" className="botao-escuro" disabled={gerando} onClick={gerarNovo}>{gerando ? "Gerando…" : "Gerar um novo"}</button>
    </div>
  );

  return (
    <div className={s.pagina}>
      {aviso && <div className={r.aviso} data-imprimir="nao">{aviso}</div>}
      {gerando && <Carregando texto="A Fama está escrevendo o relatório…" />}
      <RelatorioVista r={x} topo={acoes} comparar={<Comparar rel={x} mudou={rel.recarregar} />} />
    </div>
  );
}
