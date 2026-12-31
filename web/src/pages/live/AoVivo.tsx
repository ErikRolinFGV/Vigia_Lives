// Tela ao vivo. Dois modos:
//  - coleta em andamento: a série vem da API e é relida periodicamente;
//  - replay: a série de uma coleta encerrada avança janela a janela, como
//    avançou no dia. A tela diz que é replay em todo momento.
import { BotaoYouTube, HistoriaLive } from "../../components/Ligacoes";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { LiveDetalhe, MomentoMarcado, Serie } from "../../api/types";
import { SerieChart } from "../../components/charts";
import { hhmm, n, nomeLive, dataCurta } from "../../lib/format";
import { useSessao } from "../../state/sessao";
import { useCrumbsLive, useLive } from "./LivePagina";
import st from "./live.module.css";
import { Carregando } from "../../components/Carregando";
import { MarcarMudanca } from "../../components/MarcarMudanca";
import { PararLiveModal } from "../../components/ModaisCanal";
import { Contador } from "../../components/Contador";
import { useHoverSync } from "../../components/blocos";
import { ListaMarcados, MarcarAgora, MarcarMomento, MarcasMarcados, perguntaMarcado, useMarcados } from "../../components/Marcados";
import { px } from "../../lib/chart";
import { DEFINICAO } from "../../lib/ficha";
import { perguntarFama, useRelogio } from "./Pilares";
import { useTemFama } from "./useRelatorio";

const COTA_DIA = 10000;
const PASSO_REPLAY_MS = 2400;
const RELER_MS = 20000;

function ultimoNaoNulo<T>(a: (T | null)[], ate: number): T | null {
  for (let i = ate; i >= 0; i--) if (a[i] != null) return a[i];
  return null;
}

export function AoVivo({ live, serie, replay = false, reler }: { live: LiveDetalhe; serie: Serie | null; replay?: boolean; reler?: () => void }) {
  const { conta, admin } = useSessao();
  const total = serie?.t.length ?? 0;
  // o replay começa a 40% da transmissão, como no protótipo: dá contexto
  // sem obrigar a esperar o começo morno da live
  const [li, setLi] = useState(() => (replay ? Math.max(0, Math.floor(total * 0.4)) : total - 1));

  const [parado, setParado] = useState(false);
  const [parando, setParando] = useState(false);
  const [marcando, setMarcando] = useState(false);
  // momentos que a conta marca enquanto assiste (components/Marcados.tsx)
  const marc = useMarcados(live.id, !replay);
  const [marcar, setMarcar] = useState<MomentoMarcado | "novo" | null>(null);
  const temFama = useTemFama();
  const relogio = useRelogio(live.inicio);
  useEffect(() => { if (!replay) setLi(total - 1); }, [replay, total]);
  // a linha sob o mouse anda junto nos dois gráficos
  const hover = useHoverSync(Math.max(0, li) + 1);
  useEffect(() => {
    if (!replay) {
      if (!reler) return;
      const iv = setInterval(reler, RELER_MS);   // ao vivo de verdade: relê cabeçalho e série
      return () => clearInterval(iv);
    }
    const iv = setInterval(() => setLi(i => Math.min(total - 1, i + 1)), PASSO_REPLAY_MS);
    return () => clearInterval(iv);
  }, [replay, total, reler]);

  if (!serie || total === 0) {
    return (
      <div className={`${st.pagina} view-in`}><div className={st.conteudo}>
        <div className={st.carregando}>A Lively começou a acompanhar e ainda não fechou o primeiro minuto.</div>
      </div></div>
    );
  }

  const fim = Math.max(0, li);
  const esp = serie.esp.slice(0, fim + 1), mpm = serie.mpm.slice(0, fim + 1), tt = serie.t.slice(0, fim + 1);
  const espNow = ultimoNaoNulo(serie.esp, fim);
  const validos = esp.filter((v): v is number => v != null);
  const pico = validos.length ? Math.max(...validos) : null;
  const msgs = mpm.reduce((a, v) => a + v, 0);
  // o ritmo de agora é a média dos 5 últimos minutos fechados: com a live no ar o último minuto
  // ainda está correndo e o chat é lido uma vez por minuto, então ele vem baixo ou zerado. Abaixo
  // de 10 vai com uma casa, como na página da live (30/12/2026: "0 por minuto" com gente escrevendo)
  const fechados = fim > 0 ? mpm.slice(Math.max(0, fim - 5), fim) : mpm.slice(0, 1);
  const ritmo = fechados.reduce((a, v) => a + v, 0) / fechados.length;
  const janelaRitmo = fechados.length > 1 ? `nos últimos ${fechados.length} min` : "no último minuto";
  const textoRitmo = replay ? `${n(mpm[fim])} neste minuto`
    : ritmo ? `${n(ritmo, ritmo < 10 ? 1 : 0)} por minuto ${janelaRitmo}` : `nenhuma ${janelaRitmo}`;
  const cota = serie.cota.slice(0, fim + 1).reduce((a, v) => a + v, 0);
  let lead = 0;
  while (lead < esp.length && esp[lead] == null) lead++;
  const consultadas = Math.max(0, fim + 1 - lead);
  const ok = validos.length;
  // a queda dos 2 primeiros minutos (a live ou a parte abrindo) e a de quase ninguém assistindo não contam,
  // como na página da live (QUEDA_DEPOIS_S e QUEDA_MIN_DO_PICO em api/secoes.py, 25/12/2026); os picos já
  // chegam pela regra da página e, com a coleta fechada, sem as quedas dos 2 últimos minutos
  // o pico da série inteira (no replay, o da live): a queda não some da lista quando o pico sobe
  const picoTodo = Math.max(0, ...serie.esp.filter((v): v is number => v != null));
  const espEm = (t: number) => { const i = serie.t.findIndex(x => x <= t && t < x + 60); return i >= 0 ? serie.esp[i] : null; };
  const moms = live.momentos.filter(m => {
    if (m.t > serie.t[fim]) return false;
    if (m.tipo !== "queda_audiencia") return true;
    const e = espEm(m.t);
    return m.t >= 120 && (!picoTodo || e == null || e >= 0.2 * picoTodo);
  }).sort((a, b) => b.t - a.t);
  // força do pico como na página da live: mensagens no minuto ÷ o normal (a mediana) até agora
  const normal = mpm.length ? [...mpm].sort((a, b) => a - b)[Math.floor(mpm.length / 2)] : 0;
  const vezes = (t: number) => { const i = tt.findIndex(x => x <= t && t < x + 60); return i >= 0 && normal ? mpm[i] / normal : null; };
  const nPicos = moms.filter(m => m.tipo === "pico_chat").length;
  const decorrido = (serie.t[fim] - serie.t[0]) + 60;
  const cotaPct = (cota / COTA_DIA) * 100;
  const kpi = (bg: string, bd: string) => ({ background: bg, border: `1px solid ${bd}`, borderRadius: "var(--r2)", padding: "18px 20px" });
  const rot = { fontSize: 11.5, letterSpacing: ".06em", textTransform: "uppercase" as const, color: "var(--ink3)", marginBottom: 7 };
  const cabGrafico = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 6, minHeight: 21 };
  const hi = hover.idx < tt.length ? hover.idx : -1;
  const leitura = (serieV: (number | null)[], unidade: string) => hi >= 0 && (
    <span className="tnum" style={{ fontSize: 12.5, color: "var(--ink2)", whiteSpace: "nowrap" }}>
      {hhmm(tt[hi])} · <b style={{ color: "var(--ink)" }}>{serieV[hi] == null ? "sem leitura" : n(serieV[hi])}</b>{serieV[hi] == null ? "" : ` ${unidade}`}
    </span>
  );
  // segundos → posição no eixo dos gráficos (o minuto da série que começa nele ou depois)
  const xDe = (t: number, g: Parameters<typeof px>[2]) => {
    const k = tt.findIndex(u => u >= t);
    return px(k < 0 ? tt.length - 1 : k, tt.length, g);
  };
  const marcas = (g: Parameters<typeof px>[2]) => (
    <MarcasMarcados lista={marc.lista} g={g} x={t => xDe(t, g)} relogio={relogio} ateAgora={tt[tt.length - 1]}
      clicar={m => document.getElementById(`marcado-${m.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })} />
  );
  const valor = (c: string) => ({ fontFamily: "var(--titulo)", fontSize: 34, lineHeight: 1, fontWeight: 700, letterSpacing: "-.03em", fontVariantNumeric: "tabular-nums", color: c });

  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.conteudo}>
        {replay && (
          <div style={{ marginTop: 24, background: "var(--dosT)", border: "1px solid var(--dosLine)", borderRadius: "var(--r2)", padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 13.5 }}>
            <b>Replay da live de {dataCurta(live.inicio, conta.tz)}.</b>
            <span style={{ color: "var(--ink2)" }}>Cada minuto da live passa em {n(PASSO_REPLAY_MS / 1000, 1)} s.</span>
            <Link to={`/yt/lives/${live.id}`} className={st.botao} style={{ marginLeft: "auto", fontSize: 13, padding: "7px 13px" }}>Voltar aos dados</Link>
          </div>
        )}

        <div style={{ padding: "28px 0 20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 11, flexWrap: "wrap" }}>
            <div className={st.selo} style={{ background: "var(--redT)", borderColor: "var(--redLine)", marginBottom: 0 }}>
              <span className="ao-vivo" style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--red)" }} />
              <span className={st.seloTxt} style={{ color: "var(--redInk)" }}>{replay ? "REPLAY" : "ACOMPANHANDO"}</span>
            </div>
            <span className="mono" style={{ fontSize: 12.5, color: "var(--ink3)" }}>
              {live.canal.nome} · {replay ? `minuto ${hhmm(serie.t[fim])} da transmissão` : `acompanhando há ${hhmm(decorrido).replace(":", " h ")} min`}
            </span>
            <span style={{ marginLeft: "auto" }} />
            <BotaoYouTube url={live.url} />
            {!replay && marc.carregou && <button type="button" className={st.botao} onClick={() => setMarcar("novo")}>Marcar momento</button>}
            {!replay && (
              <button aria-busy={parado || undefined} type="button" className={st.botao} disabled={parado} onClick={() => setParando(true)}>
                {parado ? "Parando…" : "Parar de acompanhar esta live"}
              </button>
            )}
          </div>
          <div style={{ height: 2, background: "var(--track)", borderRadius: 2, overflow: "hidden", marginBottom: 13 }}>
            <div style={{ width: "24%", height: "100%", background: "var(--red)", borderRadius: 2, animation: "sweep 2.4s cubic-bezier(.4,0,.6,1) infinite" }} />
          </div>
          <h1 className={st.titulo}>{nomeLive(live.titulo, 3)}</h1>
        </div>

        {!replay && <HistoriaLive live={live} ajustar={live.pode_dividir ? () => setMarcando(true) : undefined} />}
        {marcando && <MarcarMudanca live={live} fechar={() => setMarcando(false)} />}
        {marcar === "novo" && <MarcarAgora salvar={marc.criar} fechar={() => setMarcar(null)} />}
        {marcar && marcar !== "novo" && live.inicio && (
          <MarcarMomento inicio={live.inicio} serie={{ t: serie.t, esp: serie.esp }} fimLive={serie.t[fim] + 60} editar={marcar}
            salvar={c => marc.mudar(marcar.id, c)} apagar={() => marc.apagar(marcar.id)} fechar={() => setMarcar(null)} />
        )}
        {parando && <PararLiveModal liveId={live.id} fechar={() => setParando(false)} parado={() => { setParado(true); setParando(false); }} />}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 16, marginBottom: 16 }}>
          <div style={kpi("var(--audT)", "var(--audLine)")}>
            <div style={rot}>{replay ? "Assistindo" : "Assistindo agora"}</div>
            <div style={valor("var(--aud)")}><Contador valor={espNow} formato={v => n(v)} duracao={replay ? 700 : 900} /></div>
            <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>{live.recebeu ? <span title={DEFINICAO.recebeu}>recebeu {n(live.recebeu)} da parte anterior</span> : <>pico até agora {n(pico)}</>}</div>
          </div>
          <div style={kpi("var(--msgT)", "var(--msgLine)")}>
            <div style={rot}>Mensagens</div>
            <div style={valor("var(--msg)")}><Contador valor={msgs} formato={v => n(v)} duracao={replay ? 700 : 900} /></div>
            <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>{textoRitmo}</div>
          </div>
          <div style={kpi("var(--partT)", "var(--partLine)")}>
            <div style={rot}>Picos de reação</div>
            <div style={valor("var(--part)")}><Contador valor={nPicos} formato={v => n(v)} duracao={replay ? 700 : 900} /></div>
            <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>até agora</div>
          </div>
          {admin && <div style={kpi("var(--rose)", "var(--roseLine)")}>
            <div style={rot}>Capacidade usada</div>
            <div style={valor("var(--ink)")} title={`${n(cota)} unidades`}><Contador valor={cotaPct} formato={v => n(v, 1) + "%"} duracao={replay ? 700 : 900} /></div>
            <div style={{ height: 6, background: "var(--track)", borderRadius: 3, overflow: "hidden", marginTop: 9 }}>
              <div style={{ width: Math.min(100, cotaPct) + "%", height: "100%", background: "var(--accent)", transition: "width .6s cubic-bezier(.2,.8,.2,1)" }} />
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 7 }}>da capacidade do dia, por esta live</div>
          </div>}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))", gap: 12, marginBottom: 12 }}>
          <div style={{ ...kpi("var(--audT)", "var(--audLine)"), paddingBottom: 8 }}>
            <div style={cabGrafico}>
              <div style={{ fontFamily: "var(--titulo)", fontSize: 15.5, fontWeight: 700, letterSpacing: "-.01em" }}>Espectadores</div>
              {leitura(esp, "assistindo")}
            </div>
            <div {...hover.area}>
              <SerieChart vals={esp} times={tt} H={220} tipo="linha" cor="var(--aud)" animar={false} cabeca hoverIdx={hi} extra={marc.lista.length ? marcas : undefined} />
            </div>
          </div>
          <div style={{ ...kpi("var(--msgT)", "var(--msgLine)"), paddingBottom: 8 }}>
            <div style={cabGrafico}>
              <div style={{ fontFamily: "var(--titulo)", fontSize: 15.5, fontWeight: 700, letterSpacing: "-.01em" }}>Mensagens por minuto</div>
              {leitura(mpm, "mensagens")}
            </div>
            <div {...hover.areaBarras}>
              <SerieChart vals={mpm} times={tt} H={220} tipo="barras" cor="var(--msg)" animar={false} hoverIdx={hi} extra={marc.lista.length ? marcas : undefined} />
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: 12 }}>
          <div className={st.cartao} style={{ marginBottom: 0, padding: "18px 20px" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 13, flexWrap: "wrap" }}>
              <div style={{ fontFamily: "var(--titulo)", fontSize: 15.5, fontWeight: 700, letterSpacing: "-.01em" }}>Momentos até agora</div>
            </div>
            {marc.lista.length > 0 && (
              <div style={{ marginBottom: moms.length ? 12 : 0 }}>
                <ListaMarcados lista={[...marc.lista].reverse()} relogio={relogio} editar={m => setMarcar(m)}
                  acabou={m => marc.mudar(m.id, { acabou_agora: true })}
                  perguntar={temFama ? m => perguntarFama(perguntaMarcado(m, relogio), [live.id]) : undefined} />
              </div>
            )}
            {moms.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {moms.map(m => (
                  <div key={m.t} style={{ background: "var(--s2)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "11px 13px", display: "flex", alignItems: "center", gap: 12, animation: "riseIn .3s ease-out both" }}>
                    <span className="tnum" style={{ fontFamily: "var(--titulo)", fontSize: 16, fontWeight: 700, width: 48, flex: "0 0 48px" }}>{hhmm(m.t)}</span>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, color: "var(--ink2)" }}>{m.tipo === "queda_audiencia" ? "Queda de audiência" : "Pico de reação"}</span>
                    <span className="tnum" style={{ fontSize: 12.5, flex: "0 0 auto", color: "var(--ink3)" }}>
                      {m.tipo === "queda_audiencia" ? `−${n(m.magnitude * 100)}%` : vezes(m.t) != null ? `${n(vezes(m.t), 1)}× o normal` : ""}
                    </span>
                  </div>
                ))}
              </div>
            ) : !marc.lista.length && <div style={{ fontSize: 13.5, color: "var(--ink3)", padding: "6px 0" }}>Nenhum pico de reação ainda.</div>}
          </div>

          {admin && <div className={st.cartao} style={{ marginBottom: 0, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 15.5, fontWeight: 700, letterSpacing: "-.01em" }}>Como está sendo acompanhada</div>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 7 }}>
                <span style={{ fontSize: 13.5, color: "var(--ink2)" }}>Consulta de espectadores</span>
                <b className="mono tnum" style={{ fontSize: 13, color: "var(--ink2)" }}>{consultadas ? n((ok / consultadas) * 100, 1) + "%" : "—"}</b>
              </div>
              <div className={st.trilho}><div style={{ width: consultadas ? (ok / consultadas) * 100 + "%" : 0, height: "100%", background: "var(--aud)" }} /></div>
              <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 7 }}>{n(ok)} de {n(consultadas)} consultas com número reportado</div>
              {lead > 0 && <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 4 }}>as {n(lead)} primeiras janelas saem da conta: o YouTube ainda não reportava simultâneos</div>}
              <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6, textWrap: "pretty" }}>Quanto do chat foi acompanhado, o número declarado no relatório, tem janela e denominador próprios e só fecha no fim da live.</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--div)", paddingTop: 13 }}>
              <div className={st.kv} style={{ fontSize: 13.5 }}><span>Escreveram no chat</span><span className="mono" style={{ fontSize: 12.5, color: "var(--ink3)" }}>só no fechamento</span></div>
              <div className={st.kv} style={{ fontSize: 13.5, borderTop: 0, paddingTop: 0 }}><span>Enquetes capturadas</span><span className="mono" style={{ fontSize: 12.5, color: "var(--ink3)" }}>não consta ao vivo</span></div>
            </div>
            <div style={{ marginTop: "auto", background: "var(--s3)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "13px 15px", fontSize: 13, color: "var(--ink2)", textWrap: "pretty" }}>
              {replay
                ? "No dia, o relatório ficou pronto quando a live acabou. Os dados completos estão na aba da transmissão."
                : "O relatório final fica pronto quando a transmissão encerrar. Pode fechar a aba: a Lively continua acompanhando."}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}

/** Rota /yt/lives/:id/replay */
export function Replay() {
  const { id = "" } = useParams();
  const { live, serie } = useLive(id);
  useCrumbsLive(live.dados, true);
  if (!live.dados || !serie.dados) {
    const erro = live.erro?.message || serie.erro?.message;
    return <div className={st.pagina}><div className={erro ? `${st.conteudo} ${st.carregando}` : st.conteudo}>{erro || <Carregando texto="Carregando o replay…" />}</div></div>;
  }
  return <AoVivo live={live.dados} serie={serie.dados} replay />;
}
