import { useMemo, useRef, useState } from "react";
import { BotaoYouTube, ContextoLinks } from "../../components/Ligacoes";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, useApi } from "../../api/client";
import type { LiveDetalhe, Plano, Serie, SubAba } from "../../api/types";
import { useCrumbs } from "../../components/AppLayout";
import { TAG } from "../../lib/estados";
import { apelido, dataHora, dataLonga, duracao, nomeLive } from "../../lib/format";
import { useSessao } from "../../state/sessao";
import { derivar } from "./derivados";
import { SecaoAudiencia, SecaoChat, SecaoQualidade } from "./secoesSerie";
import { Agendada, NaoEscolhida, Perdida } from "./Estados";
import { SecaoApoio, SecaoComparacao, SecaoComunidade, SecaoConversa, SecaoDepois, SecaoModeracao, SecaoMomentos, SecaoPessoas, SecaoVideo } from "./secoesNovas";
import { AoVivo } from "./AoVivo";
import { VisaoGeral } from "./VisaoGeral";
import { ExportarModal, PublicarModal } from "./Entregas";
import { AvisoDescartada, BotaoDescartar } from "./Descarte";
import st from "./live.module.css";
import { Carregando } from "../../components/Carregando";

const NOMES_SUB: Record<SubAba, string> = {
  resumo: "Visão geral", audiencia: "Audiência", chat: "Chat",
  pessoas: "Pessoas e apoio", contexto: "Vídeo e contexto", qualidade: "Qualidade da coleta", comparar: "Comparar",
};

export function useLive(id: string) {
  const live = useApi<LiveDetalhe>(`/lives/${id}`);
  const serie = useApi<Serie>(live.dados?.tem_serie ? `/lives/${id}/serie` : null);
  return { live, serie };
}

export function useCrumbsLive(l: LiveDetalhe | null, replay = false) {
  useCrumbs(l ? [
    { label: l.canal.nome, to: `/yt/canais/${l.canal.id}` },
    {
      label: apelido(l.titulo), num: l.numero ? `#${l.numero}` : undefined,
      tag: replay ? { t: "replay", bg: "var(--s3)", bd: "var(--line2)", ink: "var(--ink2)" } : l.estado ? TAG[l.estado] : undefined,
    },
  ] : []);
}

export function LivePagina() {
  const { id = "" } = useParams();
  const { live, serie } = useLive(id);
  const l = live.dados;
  useCrumbsLive(l);

  if (live.erro) return <div className={st.pagina}><div className={st.conteudo}><div className={st.erro}>{live.erro.message}</div></div></div>;
  if (!l) return <div className={st.pagina}><div className={st.conteudo}><Carregando texto="Carregando a live…" /></div></div>;

  if (l.estado === "agendada" || l.estado === "fora_do_link") return <Agendada live={l} reler={live.recarregar} />;
  if (l.estado === "perdida" || l.estado === "privada") return <Perdida live={l} reler={live.recarregar} />;
  if (l.estado === "nao_escolhida") return <NaoEscolhida live={l} reler={live.recarregar} />;
  if (l.estado === "no_ar") return <AoVivo live={l} serie={serie.dados} reler={() => { live.recarregar(); serie.recarregar(); }} />;
  return <LiveColetada live={l} serie={serie.dados} carregandoSerie={serie.carregando} reler={live.recarregar} />;
}

type Entrega = "exportar" | "publicar";

function Compartilhar({ abrir }: { abrir: (e: Entrega) => void }) {
  const [aberto, setAberto] = useState(false);
  const escolher = (e: Entrega) => { setAberto(false); abrir(e); };
  return (
    <div className={st.menuWrap} onKeyDown={e => { if (e.key === "Escape") setAberto(false); }}>
      <button type="button" className={st.botao} aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto(a => !a)}>Compartilhar ▾</button>
      {aberto && (
        <>
          <div className={st.menuFundo} onClick={() => setAberto(false)} />
          <div className={st.menu} role="menu">
            <button type="button" role="menuitem" onClick={() => escolher("exportar")}>Exportar arquivo</button>
            <button type="button" role="menuitem" onClick={() => escolher("publicar")}>Publicar link</button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * O relatorio da Fama desta live (plano Empresarial): "Gerar relatorio" ou,
 * se ja existe, "Relatorio ▾" com ver e gerar um novo.
 */
function BotaoRelatorio({ live }: { live: LiveDetalhe }) {
  const nav = useNavigate();
  const { conta } = useSessao();
  const plano = useApi<Plano>("/plano");
  const temFama = !!plano.dados?.fama?.incluida;
  const rels = useApi<{ versoes: { id: number; versao: number; criado_em: string }[] }>(temFama ? `/lives/${encodeURIComponent(live.id)}/relatorios` : null);
  const [aberto, setAberto] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  if (!temFama || !rels.dados) return null;
  const ultima = rels.dados.versoes[0];
  const gerar = async () => {
    setAberto(false); setGerando(true); setErro("");
    try {
      const r = await api<{ id: number }>(`/lives/${encodeURIComponent(live.id)}/relatorios`, { method: "POST" });
      nav(`/yt/relatorios/${r.id}`);
    } catch (e) { setErro((e as Error).message); setGerando(false); }
  };
  if (gerando) return <span className={st.gerando}><Carregando compacto texto="A Fama está escrevendo o relatório…" /></span>;
  return (
    <>
      {erro && <span className={st.erroBotao}>{erro}</span>}
      {!ultima ? <button type="button" className={st.botaoPri} onClick={gerar}>Gerar relatório</button> : (
        <div className={st.menuWrap} onKeyDown={e => { if (e.key === "Escape") setAberto(false); }}>
          <button type="button" className={st.botaoPri} aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto(a => !a)}>Relatório ▾</button>
          {aberto && (
            <>
              <div className={st.menuFundo} onClick={() => setAberto(false)} />
              <div className={st.menu} role="menu">
                <button type="button" role="menuitem" onClick={() => nav(`/yt/relatorios/${ultima.id}`)}>
                  Ver relatório<small className={st.menuNota}>gerado em {dataHora(ultima.criado_em, conta.tz)}</small>
                </button>
                <button type="button" role="menuitem" onClick={gerar}>Gerar um novo<small className={st.menuNota}>5 créditos</small></button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

function LiveColetada({ live, serie, carregandoSerie, reler }: { live: LiveDetalhe; serie: Serie | null; carregandoSerie: boolean; reler: () => void }) {
  const s = serie;
  const { conta } = useSessao();
  const [q, setQ] = useSearchParams();
  // comparar virou o botão do topo, que leva à página Comparar
  const abas: SubAba[] = live.subabas.filter(k => k !== "comparar");
  const pedido = q.get("sub") as SubAba | null;
  const sub: SubAba = pedido && abas.includes(pedido) ? pedido : "resumo";
  const d = useMemo(() => (serie ? derivar(serie) : null), [serie]);
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  const abasRef = useRef<HTMLDivElement>(null);

  const ir = (k: SubAba, rolar = false) => {
    setQ(prev => {
      const n = new URLSearchParams(prev);
      n.set("sub", k);
      n.delete("aba");
      return n;
    }, { replace: true });
    if (rolar) abasRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const noAr = live.duracao_s ?? live.janela_coletada_s;

  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.conteudo}>
        <div className={st.topo}>
          <div className={st.topoLinha}>
            <span className={st.meta}>
              {live.canal.nome} · {dataLonga(live.inicio || live.agendada_para, conta.tz)}{noAr ? ` · ${duracao(noAr)} no ar` : ""}
            </span>
            <div className={st.acoesTopo}>
              {s && <Link to={`/yt/lives/${live.id}/replay`} className={st.botao}>Ver como foi ao vivo ↺</Link>}
              <BotaoYouTube url={live.url} />
              {live.subabas.includes("comparar") && <Link to={`/yt/comparar?ids=${encodeURIComponent(live.id)}`} className={st.botao}>Comparar</Link>}
              <BotaoDescartar live={live} mudou={reler} />
              <Compartilhar abrir={setEntrega} />
              <BotaoRelatorio live={live} />
            </div>
          </div>
          <h1 className={st.titulo}>
            {live.numero && <span className={st.num}>#{live.numero}</span>}
            {nomeLive(live.titulo, 3)}
          </h1>
        </div>

        <AvisoDescartada live={live} mudou={reler} />
        <ContextoLinks live={live} />

        {abas.length > 1 && (
          <div className={st.abas} role="tablist" ref={abasRef}>
            {abas.map(k => (
              <button key={k} type="button" role="tab" aria-selected={k === sub} className={st.aba} data-ativa={k === sub} onClick={() => ir(k)}>{NOMES_SUB[k]}</button>
            ))}
          </div>
        )}

        <div key={sub} style={{ display: "flex", flexDirection: "column", gap: 16, animation: "fadeIn .25s ease-out both" }}>
          {carregandoSerie && live.tem_serie && !s ? <Carregando texto="Carregando os números da live…" /> : (
            <>
              {sub === "resumo" && <VisaoGeral live={live} s={s} ir={k => ir(k, true)} />}
              {sub === "audiencia" && s && <><SecaoAudiencia live={live} s={s} /><SecaoDepois live={live} /></>}
              {sub === "chat" && s && d && <><SecaoChat s={s} d={d} /><SecaoMomentos live={live} /><SecaoConversa live={live} /><SecaoModeracao live={live} /></>}
              {sub === "pessoas" && <><SecaoPessoas live={live} /><SecaoApoio live={live} /><SecaoComunidade live={live} /></>}
              {sub === "contexto" && <><SecaoVideo live={live} s={s} /><SecaoComparacao live={live} /></>}
              {sub === "qualidade" && <SecaoQualidade live={live} s={s} d={d} />}
            </>
          )}
        </div>
      </div>

      {entrega === "exportar" && <ExportarModal live={live} fechar={() => setEntrega(null)} />}
      {entrega === "publicar" && <PublicarModal live={live} fechar={() => setEntrega(null)} />}
    </div>
  );
}
