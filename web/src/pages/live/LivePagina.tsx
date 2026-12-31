import { useState } from "react";
import { BotaoYouTube, HistoriaLive } from "../../components/Ligacoes";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../../api/client";
import type { LiveDetalhe, Serie } from "../../api/types";
import { useCrumbs } from "../../components/AppLayout";
import { apelido, dataHora, dataLonga, duracao, nomeLive, pct } from "../../lib/format";
import { useSessao } from "../../state/sessao";
import { Agendada, NaoAcompanhada, NaoEscolhida, Perdida } from "./Estados";
import { AoVivo } from "./AoVivo";
import { PaginaPilares } from "./Pilares";
import { ExportarModal, PublicarModal } from "./Entregas";
import { AvisoDescartada, ModalDescartar } from "./Descarte";
import st from "./live.module.css";
import { Menu } from "../../components/Menu";
import { BotaoProgresso } from "../../components/BotaoProgresso";
import { MarcarMudanca } from "../../components/MarcarMudanca";
import { useRelatorio, useTemFama } from "./useRelatorio";
import { Dica } from "../../components/Dica";
import { definicao } from "../../lib/guia";
import { EsqLive, EsqSecoes } from "../../components/Esqueleto";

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
      // o estado já está no selo da página, logo abaixo: a trilha só marca o replay (25/12/2026)
      tag: replay ? { t: "replay", bg: "var(--s3)", bd: "var(--line2)", ink: "var(--ink2)" } : undefined,
    },
  ] : []);
}

export function LivePagina() {
  const { id = "" } = useParams();
  const { live, serie } = useLive(id);
  const l = live.dados;
  useCrumbsLive(l);

  if (live.erro) return <div className={st.pagina}><div className={st.conteudo}><div className={st.erro}>{live.erro.message}</div></div></div>;
  if (!l) return <div className={st.pagina}><div className={st.conteudo}><EsqLive /></div></div>;

  if (l.estado === "agendada" || l.estado === "fora_do_link") return <Agendada live={l} reler={live.recarregar} />;
  if (l.estado === "perdida" || l.estado === "privada") return <Perdida live={l} reler={live.recarregar} />;
  if (l.estado === "nao_escolhida") return <NaoEscolhida live={l} reler={live.recarregar} />;
  if (l.estado === "no_ar") return <AoVivo live={l} serie={serie.dados} reler={() => { live.recarregar(); serie.recarregar(); }} />;
  // sem estado: o link inteiro de um vídeo dividido (a página junta as partes) ou a live que não foi acompanhada
  const linkComPartes = !l.trecho && l.trechos.some(t => t.estado === "coletada" || t.estado === "parcial");
  if (!l.estado && !linkComPartes) return <NaoAcompanhada live={l} />;
  return <LiveColetada live={l} serie={serie.dados} carregandoSerie={serie.carregando} reler={live.recarregar} />;
}

type Entrega = "exportar" | "publicar";

function Compartilhar({ abrir }: { abrir: (e: Entrega) => void }) {
  return (
    <Menu rotulo="Compartilhar" className={st.botao}>
      {fechar => (
        <>
          <button type="button" role="menuitem" onClick={() => { fechar(); abrir("exportar"); }}>Exportar arquivo</button>
          <button type="button" role="menuitem" onClick={() => { fechar(); abrir("publicar"); }}>Publicar link</button>
        </>
      )}
    </Menu>
  );
}

/**
 * O relatorio da Fama desta live (plano Empresarial): "Gerar relatorio" ou,
 * se ja existe, "Relatorio ▾" com ver e gerar um novo. No link inteiro de um
 * link que mudou de transmissao, o relatorio e de cada parte: o menu lista as
 * partes (07/12/2026).
 */
function BotaoRelatorio({ live }: { live: LiveDetalhe }) {
  const temFama = useTemFama();
  if (!temFama) return null;
  const partes = !live.trecho && live.trechos.length > 1;
  return partes ? <RelatoriosDasPartes live={live} /> : <RelatorioDestaLive live={live} />;
}

function RelatorioDestaLive({ live }: { live: LiveDetalhe }) {
  const nav = useNavigate();
  const { conta } = useSessao();
  const r = useRelatorio(live.id);
  if (!r.pronto) return null;
  const ultima = r.ultima;
  return (
    <>
      {r.erro && <span className={st.erroBotao}>{r.erro}</span>}
      {!ultima || r.fase !== "parado" ? <BotaoProgresso fase={r.fase} className={st.botaoPri} onClick={() => r.gerar()}>Gerar relatório</BotaoProgresso> : (
        <Menu rotulo="Relatório" className={st.botaoPri}>
          {fechar => (
            <>
              <button type="button" role="menuitem" onClick={() => nav(`/yt/relatorios/${ultima.id}`)}>
                Ver relatório<small>gerado em {dataHora(ultima.criado_em, conta.tz)}</small>
              </button>
              <button type="button" role="menuitem" onClick={() => { fechar(); r.gerar(); }}>Gerar um novo</button>
            </>
          )}
        </Menu>
      )}
    </>
  );
}

/** Link inteiro: um relatório por parte, cada um aberto ou gerado daqui. */
function RelatoriosDasPartes({ live }: { live: LiveDetalhe }) {
  const partes = live.trechos.filter(t => t.trecho && (t.estado === "coletada" || t.estado === "parcial"));
  if (!partes.length) return null;
  return (
    <Menu rotulo="Relatórios" className={st.botaoPri} largo>
      {() => partes.map(t => <ItemRelatorioParte key={t.id} id={t.id} n={t.trecho!.n} titulo={t.titulo} />)}
    </Menu>
  );
}

function ItemRelatorioParte({ id, n, titulo }: { id: string; n: number; titulo: string | null }) {
  const nav = useNavigate();
  const r = useRelatorio(id);
  const nome = `${n}ª parte · ${apelido(nomeLive(titulo, 1), 30)}`;
  const parado = (nota: string) => <span role="menuitem" aria-disabled>{nome}<small>{nota}</small></span>;
  if (r.fase !== "parado") return parado("a Fama está escrevendo…");
  if (r.erro) return parado(r.erro);
  if (!r.pronto) return parado("…");
  return r.ultima
    ? <button type="button" role="menuitem" onClick={() => nav(`/yt/relatorios/${r.ultima!.id}`)}>{nome}<small>ver relatório</small></button>
    : <button type="button" role="menuitem" onClick={() => r.gerar()}>{nome}<small>gerar</small></button>;
}

/** O que sai do topo para não competir com os números: replay, comparar, quando a live mudou e descartar. */
function Mais({ live, temSerie, descartar, marcar }: { live: LiveDetalhe; temSerie: boolean; descartar: () => void; marcar: () => void }) {
  const comparar = live.subabas.includes("comparar");
  if (!temSerie && !comparar && live.descartada && !live.pode_dividir) return null;
  return (
    <Menu rotulo="Mais" nome="Mais ações" className={st.botao}>
      {fechar => (
        <>
          {temSerie && <Link role="menuitem" to={`/yt/lives/${live.id}/replay`}>Ver como foi ao vivo</Link>}
          {comparar && <Link role="menuitem" to={`/yt/comparar?ids=${encodeURIComponent(live.id)}`}>Comparar com outras lives</Link>}
          {live.pode_dividir && (
            <button type="button" role="menuitem" onClick={() => { fechar(); marcar(); }}>
              {live.trechos.length > 1 ? "Ajustar quando a live mudou" : "Marcar quando a live mudou"}
            </button>
          )}
          {!live.descartada && <button type="button" role="menuitem" onClick={() => { fechar(); descartar(); }}>Descartar live</button>}
        </>
      )}
    </Menu>
  );
}

/** Quanto da transmissão a Lively ouviu, ao lado do título; ouvida em parte em destaque. */
function SeloOuvida({ live }: { live: LiveDetalhe }) {
  if (live.acompanhada == null) return null;
  const parcial = live.estado === "parcial";
  return (
    <Dica texto={definicao("ouvida")} guia="numeros">
      <span className={st.seloColeta} data-parcial={parcial}>
        {parcial ? `Acompanhada em parte · ${pct(live.acompanhada, 0)}` : `${pct(live.acompanhada, 0)} acompanhada`}
      </span>
    </Dica>
  );
}

function LiveColetada({ live, serie, carregandoSerie, reler }: { live: LiveDetalhe; serie: Serie | null; carregandoSerie: boolean; reler: () => void }) {
  const { conta } = useSessao();
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  const [descartando, setDescartando] = useState(false);
  const [marcando, setMarcando] = useState(false);
  const marcar = live.pode_dividir ? () => setMarcando(true) : undefined;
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
              <BotaoYouTube url={live.url} />
              <Compartilhar abrir={setEntrega} />
              <Mais live={live} temSerie={!!serie} descartar={() => setDescartando(true)} marcar={() => setMarcando(true)} />
              <BotaoRelatorio live={live} />
            </div>
          </div>
          <h1 className={st.titulo}>
            {live.numero && <span className={st.num}>#{live.numero}</span>}
            {nomeLive(live.titulo, 3)}
            <SeloOuvida live={live} />
          </h1>
        </div>

        <AvisoDescartada live={live} mudou={reler} />
        <HistoriaLive live={live} ajustar={marcar} />

        {carregandoSerie && live.tem_serie && !serie ? <EsqSecoes /> : <PaginaPilares live={live} serie={serie} ajustar={marcar} />}
      </div>

      {entrega === "exportar" && <ExportarModal live={live} fechar={() => setEntrega(null)} />}
      {entrega === "publicar" && <PublicarModal live={live} fechar={() => setEntrega(null)} />}
      {descartando && <ModalDescartar live={live} fechar={() => setDescartando(false)} mudou={reler} />}
      {marcando && <MarcarMudanca live={live} fechar={() => setMarcando(false)} />}
    </div>
  );
}
