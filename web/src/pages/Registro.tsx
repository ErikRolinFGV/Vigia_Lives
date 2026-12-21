// Sistema: a capacidade do dia em unidades (07/12/2026) e o registro de avisos
// e erros do serviço, dos coletores e da API (collector/registro.py). Só o admin
// vê. É o que substitui olhar o terminal quando a Lively roda numa VM.
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useApi } from "../api/client";
import { CHAVE_VISTO, useCrumbs } from "../components/AppLayout";
import { dataHora, ha, n, nomeLive } from "../lib/format";
import type { CapacidadeAdmin } from "../api/types";
import { PainelCapacidade, pctDia, rotuloDia } from "../components/Capacidade";
import t from "./v2.module.css";
import { useSessao } from "../state/sessao";
import s from "./canais.module.css";
import { EsqLinhas, Osso } from "../components/Esqueleto";

export type Evento = {
  id: number; em: string; ultimo_em: string; nivel: "aviso" | "erro" | "critico"; origem: "servico" | "coletor" | "api";
  video_id: string | null; titulo: string | null; mensagem: string; detalhe: string | null; repeticoes: number;
};

const NIVEL = {
  critico: { t: "caiu", bg: "var(--redT)", bd: "var(--redLine)", ink: "var(--redInk)" },
  erro: { t: "erro", bg: "var(--redT)", bd: "var(--redLine)", ink: "var(--redInk)" },
  aviso: { t: "aviso", bg: "var(--ambT)", bd: "var(--ambLine)", ink: "var(--ambInk)" },
};
const ORIGEM = { servico: "serviço", coletor: "coletor", api: "API" };

function Linha({ e, tz }: { e: Evento; tz: string }) {
  const [aberto, setAberto] = useState(false);
  const c = NIVEL[e.nivel];
  return (
    <div style={{ borderTop: "1px solid var(--line)", padding: "12px 2px" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}>
        <span className="mono" style={{ fontSize: 12.5, color: "var(--ink3)", width: 132, flex: "0 0 132px" }} title={e.ultimo_em}>
          {dataHora(e.ultimo_em, tz)}
        </span>
        <span className={s.chipP} style={{ background: c.bg, borderColor: c.bd, color: c.ink, width: 52, textAlign: "center", flex: "0 0 52px" }}>{c.t}</span>
        <span style={{ fontSize: 12.5, color: "var(--ink2)", width: 56, flex: "0 0 56px" }}>{ORIGEM[e.origem]}</span>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ fontSize: 14, color: "var(--ink)", textWrap: "pretty", overflowWrap: "anywhere" }}>{e.mensagem}</div>
          <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 3, display: "flex", gap: 10, flexWrap: "wrap" }}>
            {e.video_id && <Link to={`/yt/lives/${e.video_id}`} style={{ color: "var(--ink2)" }}>{e.titulo ? nomeLive(e.titulo) : e.video_id}</Link>}
            {e.repeticoes > 1 && <span>repetiu {e.repeticoes}× desde {dataHora(e.em, tz)}</span>}
            {e.detalhe && (
              <button type="button" onClick={() => setAberto(a => !a)}
                style={{ border: 0, background: "none", padding: 0, color: "var(--ink2)", textDecoration: "underline", cursor: "pointer", fontSize: 12.5 }}>
                {aberto ? "esconder detalhe" : "ver detalhe técnico"}
              </button>
            )}
          </div>
          {aberto && e.detalhe && (
            <pre className="mono" style={{ fontSize: 11.5, background: "var(--s3)", border: "1px solid var(--line)", borderRadius: "var(--r1)",
              padding: "10px 12px", marginTop: 8, overflowX: "auto", whiteSpace: "pre", color: "var(--ink2)" }}>{e.detalhe}</pre>
          )}
        </div>
      </div>
    </div>
  );
}

/** A capacidade de hoje em unidades da API: por tipo de leitura, por conta e a previsão. */
function Capacidade({ tz }: { tz: string }) {
  const { dados: c, erro } = useApi<CapacidadeAdmin>("/operacao/capacidade");
  if (erro) return <div className={s.erroCaixa}>{erro.message}</div>;
  if (!c) return <div className={`${s.painel} esqueleto`} style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 12 }}><Osso w={200} h={16} /><Osso h={90} /><Osso w="70%" h={12} /></div>;
  const tabela = (titulo: string, linhas: { k: string; nome: string; u: number; extra?: string }[]) => (
    <div style={{ flex: "1 1 320px", minWidth: 0 }}>
      <table className={t.tabela}>
        <thead><tr><th>{titulo}</th><th className={t.n}>Unidades</th><th className={t.n}>Do dia</th></tr></thead>
        <tbody>
          {linhas.map(l => (
            <tr key={l.k}><td>{l.nome}{l.extra && <span className={t.sub}> · {l.extra}</span>}</td><td className={t.n}>{n(l.u)}</td><td className={t.n}>{pctDia(l.u, c.limite)}</td></tr>
          ))}
          {!linhas.length && <tr><td colSpan={3} className={t.sub}>Nada gasto hoje.</td></tr>}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className={s.painel} style={{ marginTop: 18 }}>
      <div className={s.painelTopo}>
        <h2 className={s.h2}>Capacidade de hoje</h2>
        <span className="mono tnum" style={{ fontSize: 13, color: "var(--ink2)" }}>{n(c.gasto)} de {n(c.limite)} unidades gastas · {pctDia(c.gasto, c.limite)}</span>
      </div>
      <div style={{ display: "flex", gap: 20, flexWrap: "wrap", marginBottom: 20 }}>
        {tabela("Por leitura", c.por_leitura.map(x => ({ k: x.metodo, nome: x.leitura, u: x.unidades, extra: `${n(x.chamadas)} chamadas` })))}
        {tabela("Por conta", c.por_conta.map(x => ({ k: x.conta, nome: x.conta, u: x.unidades })))}
      </div>
      {/* a mesma barra da Agenda, um dia embaixo do outro (20/12/2026: antes era um painel próprio) */}
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        {c.dias.slice(0, 3).map(d => (
          <div key={d.dia}>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 14.5, fontWeight: 700, marginBottom: 10 }}>{rotuloDia(d.dia)}</div>
            <PainelCapacidade d={d} tz={tz} admin />
          </div>
        ))}
        <div style={{ fontSize: 11.5, color: "var(--ink4)", textWrap: "pretty" }}>
          Estimativa: chat e audiência pelo gasto medido nas lives acompanhadas do canal × duração típica das lives dele, até 3 buscas de concorrência por live (100 un. cada) e a leitura da agenda. O dia vira à meia-noite do Pacífico.
        </div>
      </div>
    </div>
  );
}

export function Registro() {
  useCrumbs([{ label: "Sistema" }]);
  const { admin, conta } = useSessao();
  const [nivel, setNivel] = useState<"" | "erro" | "aviso">("");
  const [origem, setOrigem] = useState("");
  const q = new URLSearchParams({ ...(nivel && { nivel }), ...(origem && { origem }) }).toString();
  const { dados, erro, carregando, recarregar } = useApi<{ eventos: Evento[]; guardados_dias: number }>(
    admin ? `/operacao/eventos${q ? "?" + q : ""}` : null);

  // abriu o registro: o selo do cabeçalho zera
  useEffect(() => {
    try { localStorage.setItem(CHAVE_VISTO, new Date().toISOString()); } catch { /* sem storage: o selo só não zera */ }
    window.dispatchEvent(new Event(CHAVE_VISTO));
  }, [dados]);

  if (!admin) return <Navigate to="/yt/canais" replace />;
  const lista = dados?.eventos ?? [];
  const sel = { fontSize: 13, padding: "6px 10px", borderRadius: "var(--r1)", border: "1px solid var(--line2)", background: "var(--surface)", color: "var(--ink)" };

  return (
    <div className={s.pagina}>
      <div className={s.conteudo}>
        <div style={{ padding: "36px 0 6px" }}>
          <h1 className={s.h1}>Sistema</h1>
        </div>

        <Capacidade tz={conta.tz} />

        <div className={s.painel} style={{ marginTop: 18 }}>
          <div className={s.painelTopo} style={{ alignItems: "center" }}>
            <h2 className={s.h2} style={{ marginRight: 8 }}>Registro</h2>
            <select aria-label="Nível" value={nivel} onChange={e => setNivel(e.target.value as typeof nivel)} style={sel}>
              <option value="">Avisos e erros</option>
              <option value="erro">Só erros</option>
              <option value="aviso">Só avisos</option>
            </select>
            <select aria-label="Origem" value={origem} onChange={e => setOrigem(e.target.value)} style={sel}>
              <option value="">Todas as origens</option>
              <option value="servico">Serviço</option>
              <option value="coletor">Coletores</option>
              <option value="api">API</option>
            </select>
            <button type="button" className={s.botaoLinha} style={{ marginLeft: "auto" }} onClick={recarregar}>Atualizar</button>
          </div>
          {erro && <div className={s.erroCaixa}>{erro.message}</div>}
          {carregando && !dados && <EsqLinhas n={6} />}
          {dados && lista.length === 0 && (
            <div className={s.vazioLista}>Nada registrado{nivel || origem ? " com esse filtro" : ""}. Quando algo der errado, aparece aqui.</div>
          )}
          {lista.map(e => <Linha key={e.id} e={e} tz={conta.tz} />)}
          {lista.length > 0 && (
            <div className={s.vazioLista} style={{ paddingTop: 12 }}>
              Último registro {ha(lista[0].ultimo_em)}. Mostrando os {lista.length} mais recentes; o que se repete em poucos minutos vira uma linha só e fica guardado {dados?.guardados_dias} dias.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
