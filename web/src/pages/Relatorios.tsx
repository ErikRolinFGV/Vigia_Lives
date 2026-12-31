// Relatórios da Fama: as listas (os do mês, que chegam sozinhos no dia 1º, e
// os de uma live, com quantas versões cada um tem) e as páginas: a de uma live,
// com versões, PDF, link público, gerar um novo e a comparação pedida no fim;
// a do mês, com o PDF.
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { ListaFichas, MesItem, Plano, Publicacao, Relatorio, RelatorioItem, RelatorioMes } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { Carregando } from "../components/Carregando";
import { avisarCreditos } from "../components/Creditos";
import { RelatorioVista } from "../components/RelatorioVista";
import { RelatorioMesVista } from "../components/RelatorioMesVista";
import { dataCurta, dataHora, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import r from "./Relatorios.module.css";
import { avisar } from "../components/Avisos";
import { EsqDocumento, EsqLinhas } from "../components/Esqueleto";
import { BotaoProgresso, mostrarPronto, type Fase } from "../components/BotaoProgresso";
import { Vazio } from "../components/Vazio";

export function Relatorios() {
  useCrumbs([]);
  const nav = useNavigate();
  const { conta } = useSessao();
  const plano = useApi<Plano>("/plano");
  const lista = useApi<{ relatorios: RelatorioItem[] }>("/relatorios");
  const semPlano = plano.dados && !plano.dados.fama?.incluida;
  const meses = useApi<{ relatorios: MesItem[] }>(plano.dados?.fama?.incluida ? "/relatorios-mes" : null);

  return (
    <div className={s.pagina}>
      <div className={s.titulo}><h1>Relatórios</h1></div>
      {meses.dados && (
        <section className={s.cartao}>
          <div className={r.cab}><h2>Do mês</h2></div>
          {meses.dados.relatorios.length === 0 ? <div className={s.vazio}>O primeiro chega no dia 1º do mês que vem, com as lives deste mês.</div> : (
            <div className={s.rolar}>
              <table className={s.tabela}>
                <thead><tr><th>Mês</th><th>Canais</th><th className={s.n}>Lives</th><th>Chegou em</th></tr></thead>
                <tbody className="cascata">
                  {meses.dados.relatorios.map(x => (
                    <tr key={x.mes} className={s.linha} onClick={() => nav(`/yt/relatorios/mes/${x.mes}`)}>
                      <td className={s.nome}>{x.rotulo.charAt(0).toUpperCase() + x.rotulo.slice(1)}{!x.visto && <span className={r.novo}>novo</span>}</td>
                      <td>{x.canais.join(", ")}</td><td className={s.n}>{x.lives}</td>
                      <td className="tnum">{dataHora(x.criado_em, conta.tz)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <section className={s.cartao}>
        {meses.dados && <div className={r.cab}><h2>De uma live</h2></div>}
        {semPlano ? <Vazio icone="doc">Os relatórios da Fama fazem parte do plano Empresarial.</Vazio>
          : !lista.dados ? (lista.erro ? <div className={s.vazio}>{lista.erro.message}</div> : <EsqLinhas n={4} />)
          : lista.dados.relatorios.length === 0 ? <Vazio icone="doc">Nenhum relatório ainda. Gere um na página de uma live.</Vazio> : (
            <div className={s.rolar}>
              <table className={s.tabela}>
                <thead><tr><th>Live</th><th>Canal</th><th>Data da live</th><th>Gerado em</th><th className={s.n}>Versões</th></tr></thead>
                <tbody className="cascata">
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
  const [fase, setFase] = useState<Fase>("parado");
  const [erro, setErro] = useState("");
  const fichas = useApi<ListaFichas>(aberto && modo === "escolhidas" ? "/fichas" : null);
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (fichas.dados?.fichas ?? []).filter(f => f.id !== rel.video_id)
      .filter(f => !t || (f.titulo || "").toLowerCase().includes(t) || f.canal.toLowerCase().includes(t))
      .sort((a, b) => (b.inicio || "").localeCompare(a.inicio || "")).slice(0, 30);
  }, [fichas.dados, busca, rel.video_id]);

  const pedir = async () => {
    setFase("fazendo"); setErro("");
    try {
      await api(`/relatorios/${rel.id}/comparacao`, { method: "POST", body: JSON.stringify({ modo, ids }) });
      avisarCreditos();
      setFase("pronto");
      await mostrarPronto();
      setAberto(false);
      mudou();
    } catch (e) { setErro((e as Error).message); } finally { setFase("parado"); }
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
  const opcoes: [Modo, string][] = [["parecidas", "As mais parecidas do canal"], ["canal", "Todas as lives do canal"], ["escolhidas", "Lives que eu escolher"]];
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
      <div className={r.acoes}>
        <BotaoProgresso fase={fase} fazendo="Comparando…" className="botao-escuro" disabled={modo === "escolhidas" && !ids.length} onClick={pedir}>Comparar · 2 créditos</BotaoProgresso>
        {fase === "parado" && <button type="button" className="botao-claro" onClick={() => setAberto(false)}>Cancelar</button>}
      </div>
    </section>
  );
}

export function RelatorioMesPagina() {
  const { mes = "" } = useParams();
  const rel = useApi<RelatorioMes>(`/relatorios-mes/${mes}`);
  useCrumbs(rel.dados ? [{ label: `Relatório de ${rel.dados.rotulo}` }] : []);
  if (rel.erro) return <div className={s.pagina}><section className={s.cartao}><div className={s.vazio}>{rel.erro.message}</div></section></div>;
  if (!rel.dados) return <div className={s.pagina}><EsqDocumento /></div>;
  const acoes = (
    <div className={r.topoAcoes} data-imprimir="nao">
      <button type="button" className="botao-claro" onClick={() => window.print()}>Baixar PDF</button>
    </div>
  );
  return <div className={s.pagina}><RelatorioMesVista r={rel.dados} topo={acoes} /></div>;
}

export function RelatorioPagina() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { conta } = useSessao();
  const rel = useApi<Relatorio>(`/relatorios/${id}`);
  useCrumbs(rel.dados ? [{ label: `Relatório · ${rel.dados.cab.nome}` }] : []);
  const [fase, setFase] = useState<Fase>("parado");
  const [aviso, setAviso] = useState("");

  if (rel.erro) return <div className={s.pagina}><section className={s.cartao}><div className={s.vazio}>{rel.erro.message}</div></section></div>;
  if (!rel.dados) return <div className={s.pagina}><EsqDocumento /></div>;
  const x = rel.dados;

  const gerarNovo = async () => {
    setFase("fazendo"); setAviso("");
    try {
      const novo = await api<Relatorio>(`/lives/${encodeURIComponent(x.video_id)}/relatorios`, { method: "POST" });
      avisarCreditos();
      setFase("pronto");
      await mostrarPronto();
      nav(`/yt/relatorios/${novo.id}`);
    } catch (e) { setAviso((e as Error).message); } finally { setFase("parado"); }
  };
  const publicar = async () => {
    setAviso("");
    try {
      const p = await api<Publicacao>(`/relatorios/${x.id}/publicar`, { method: "POST" });
      const url = location.origin + p.caminho;
      try { await navigator.clipboard.writeText(url); avisar("Link publicado e copiado."); } catch { setAviso(`Link publicado: ${url}`); }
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
      <BotaoProgresso fase={fase} className="botao-escuro" onClick={gerarNovo}>Gerar um novo</BotaoProgresso>
    </div>
  );

  return (
    <div className={s.pagina}>
      {aviso && <div className={r.aviso} data-imprimir="nao">{aviso}</div>}
      <RelatorioVista r={x} topo={acoes} comparar={<Comparar rel={x} mudou={rel.recarregar} />} />
    </div>
  );
}
