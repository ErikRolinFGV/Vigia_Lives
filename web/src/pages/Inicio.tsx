// Início (07/12/2026): o ponto de partida. Avisos só quando há algo a fazer,
// uma porta por espaço do menu e, numa conta sem live ouvida, os primeiros passos.
import { useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApi } from "../api/client";
import type { Agenda, ListaCanais, Plano, RelatorioItem } from "../api/types";
import { useCrumbs, useShell } from "../components/AppLayout";
import { BotaoColetar } from "../components/Coleta";
import { LinkModal } from "../components/ModaisCanal";
import { AcompanharModal } from "../components/AcompanharCanal";
import { BarraCapacidade, diaCapacidade, pctDia, renovaAs, rotuloDia } from "../components/Capacidade";
import { Carregando } from "../components/Carregando";
import { falta, ha, nomeLive } from "../lib/format";
import { noGuia } from "../lib/guia";
import { useSessao } from "../state/sessao";
import { useSaude } from "../state/saude";
import s from "./v2.module.css";
import h from "./inicio.module.css";

function saudacao(tz: string) {
  const hr = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date()));
  return hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite";
}

function hoje(tz: string) {
  const t = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function Porta({ to, nome, numero, legenda, linha }: { to: string; nome: string; numero: ReactNode; legenda?: string; linha: ReactNode }) {
  return (
    <Link to={to} className={h.porta}>
      <span className={h.portaNome}>{nome}<span aria-hidden>→</span></span>
      <span className={h.portaNumero}><b>{numero}</b>{legenda && <span>{legenda}</span>}</span>
      <span className={h.portaLinha}>{linha}</span>
    </Link>
  );
}

function Passo({ n, feito, titulo, texto, children }: { n: number; feito?: boolean; titulo: string; texto: string; children?: ReactNode }) {
  return (
    <li className={`${h.passo} ${feito ? h.feito : ""}`}>
      <span className={h.passoNum} aria-label={feito ? "feito" : undefined}>{feito ? "✓" : n}</span>
      <div className={h.passoCorpo}>
        <b>{titulo}</b>
        <span>{texto}</span>
        {children && !feito && <div className={h.passoAcoes}>{children}</div>}
      </div>
    </li>
  );
}

export function Inicio() {
  useCrumbs([]);
  const nav = useNavigate();
  const { abrirServico } = useShell();
  const { conta, acesso, admin } = useSessao();
  const saude = useSaude();
  const agenda = useApi<Agenda>("/agenda");
  const lista = useApi<ListaCanais>("/canais");
  const plano = useApi<Plano>("/plano");
  const temFama = !!plano.dados?.fama?.incluida;
  const rels = useApi<{ relatorios: RelatorioItem[] }>(temFama ? "/relatorios" : null);
  const [add, setAdd] = useState(false);
  const [porLink, setPorLink] = useState(false);
  const recarregar = () => { agenda.recarregar(); lista.recarregar(); plano.recarregar(); };

  const dados = agenda.dados;
  const proximas = dados?.proximas ?? [];
  const ouvindo = proximas.filter(l => l.estado === "no_ar");
  const semOuvir = proximas.filter(l => l.ao_vivo && l.estado === "nao_escolhida");
  const marcadas = proximas.filter(l => l.estado === "agendada" && l.coletar);
  const passam = (dados?.cota ?? []).filter(d => d.total > d.limite);
  const pausa = !!saude && !saude.servico.de_pe && !saude.servico.ligando;
  const capHoje = dados?.cota.find(d => d.dia === diaCapacidade());
  const canais = lista.dados?.canais ?? [];
  const nome = acesso?.usuario ? acesso.usuario.charAt(0).toUpperCase() + acesso.usuario.slice(1) : "";
  const novo = !!dados && dados.ouvidas === 0;

  if (!dados && !agenda.erro) return <div className={s.pagina}><Carregando texto="Carregando o início…" /></div>;

  return (
    <div className={s.pagina}>
      <div className={s.titulo}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span className={s.sub} style={{ fontSize: 13 }}>{hoje(conta.tz)}</span>
          <h1>{saudacao(conta.tz)}{nome && `, ${nome}`}</h1>
        </div>
      </div>

      {(pausa || semOuvir.length > 0 || passam.length > 0) && (
        <section className={`${s.cartao} ${h.avisos}`} aria-label="Precisa de você">
          <div className={s.cab}><h2>Precisa de você</h2></div>
          {pausa && (
            <div className={h.aviso}>
              <i className={h.pontoAmb} />
              <div className={h.avisoTexto}><b>A Lively está em pausa</b><span>Nenhuma live é acompanhada até ela voltar.</span></div>
              {admin && <button type="button" className="botao-escuro" onClick={abrirServico}>Ligar</button>}
            </div>
          )}
          {semOuvir.map(l => (
            <div key={l.id} className={h.aviso}>
              <i className={h.pontoVermelho} />
              <div className={h.avisoTexto}>
                <b><Link to={`/yt/lives/${l.id}`}>{nomeLive(l.titulo)}</Link></b>
                <span>{l.canal} · no ar {ha(l.inicio || l.detectada_em)}, sem acompanhar</span>
              </div>
              <BotaoColetar l={l} mudou={recarregar} />
            </div>
          ))}
          {passam.map(d => (
            <div key={d.dia} className={h.aviso}>
              <i className={h.pontoVermelho} />
              <div className={h.avisoTexto}>
                <b>{rotuloDia(d.dia)}: {pctDia(d.total, d.limite)} da capacidade</b>
                <span>Passa da capacidade do dia. Desligue alguma live antes de ela começar.</span>
              </div>
              <Link to="/yt/agenda" className="botao-claro" style={{ textDecoration: "none" }}>Abrir a Agenda</Link>
            </div>
          ))}
        </section>
      )}

      {novo && (
        <div className={s.duas}>
          <section className={`${s.cartao} ${s.larga}`}>
            <div className={s.cab}>
              <h2>Primeiros passos</h2>
              {plano.dados && <span className={s.sub} style={{ marginLeft: "auto" }}>Plano {plano.dados.nome} · {plano.dados.em_uso} de {plano.dados.limite_slots} canais do plano</span>}
            </div>
            <ol className={h.passos}>
              <Passo n={1} feito={canais.length > 0} titulo="Acompanhe um canal" texto="A Lively segue a agenda dele e acompanha as lives quando entram no ar.">
                <button type="button" className="botao-escuro" onClick={() => setAdd(true)}>+ Acompanhar canal</button>
                <button type="button" className="botao-claro" onClick={() => setPorLink(true)}>Acompanhar uma live pelo link</button>
              </Passo>
              <Passo n={2} feito={marcadas.length > 0 || ouvindo.length > 0} titulo="Marque as lives na Agenda" texto="Ligue “Acompanhar” nas lives que interessam, de olho na capacidade do dia.">
                <Link to="/yt/agenda" className="botao-claro" style={{ textDecoration: "none" }}>Abrir a Agenda</Link>
              </Passo>
              <Passo n={3} titulo="Abra a primeira live acompanhada" texto="Quando ela acabar, fica no Acervo com os números e os gráficos.">
                {ouvindo[0] && <Link to={`/yt/lives/${ouvindo[0].id}`} className="botao-claro" style={{ textDecoration: "none" }}>Abrir a live que está sendo acompanhada</Link>}
              </Passo>
            </ol>
          </section>
          <div className={s.estreita}>
            <section className={s.cartao}>
              <div className={s.cab}><h2>A capacidade do dia</h2></div>
              <div className={s.corpo} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {capHoje && <>
                  <span className={s.sub} style={{ fontSize: 13 }}><b style={{ fontSize: 20, color: "var(--ink)" }}>{pctDia(capHoje.total, capHoje.limite)}</b> reservado hoje · renova às {renovaAs(conta.tz)}</span>
                  <BarraCapacidade d={capHoje} legenda={false} todas={admin} />
                </>}
                <Link to={noGuia("capacidade")} style={{ fontSize: 13, fontWeight: 600 }}>Ler no Guia →</Link>
              </div>
            </section>
          </div>
        </div>
      )}

      <nav className={h.portas} aria-label="Espaços da Lively">
        <Porta to="/yt/canais" nome="Canais"
          numero={lista.dados ? `${lista.dados.em_uso} de ${lista.dados.limite_slots}` : "…"} legenda="canais do plano"
          linha={canais.length ? canais.slice(0, 3).map(c => c.nome).join(", ") + (canais.length > 3 ? ` e mais ${canais.length - 3}` : "") : "Nenhum canal ainda"} />
        <Porta to="/yt/agenda" nome="Agenda"
          numero={capHoje ? pctDia(capHoje.total, capHoje.limite) : "—"} legenda="da capacidade de hoje"
          linha={marcadas[0] ? `Próxima marcada ${falta(marcadas[0].agendada_para)}: ${marcadas[0].canal}` : "Nenhuma live marcada"} />
        <Porta to="/yt/aovivo" nome="Ao vivo"
          numero={ouvindo.length} legenda={ouvindo.length === 1 ? "live acompanhada agora" : "lives acompanhadas agora"}
          linha={semOuvir.length ? `${semOuvir.length} no ar sem acompanhar` : ouvindo[0] ? nomeLive(ouvindo[0].titulo) : "Nenhuma live no ar"} />
        <Porta to="/yt/acervo" nome="Acervo"
          numero={dados?.ouvidas ?? "—"} legenda={dados?.ouvidas === 1 ? "live acompanhada" : "lives acompanhadas"}
          linha={dados?.ultima_ouvida ? `Última: ${nomeLive(dados.ultima_ouvida.titulo)}` : "Nenhuma ainda"} />
        {temFama && (
          <Porta to="/yt/relatorios" nome="Relatórios"
            numero={rels.dados?.relatorios.length ?? "…"} legenda={rels.dados?.relatorios.length === 1 ? "relatório" : "relatórios"}
            linha={rels.dados?.relatorios[0] ? `Último: ${nomeLive(rels.dados.relatorios[0].nome)}` : "A Fama escreve o que os números significam"} />
        )}
        <Porta to="/yt/guia" nome="Guia" numero="?"
          linha="Capacidade, situações de uma live e o que cada número quer dizer" />
      </nav>

      {porLink && <LinkModal fechar={() => setPorLink(false)} marcada={id => { setPorLink(false); nav(`/yt/lives/${id}`); }} />}
      {add && <AcompanharModal fechar={() => setAdd(false)} adicionado={recarregar} />}
    </div>
  );
}
