// Visão geral de uma live coletada: os KPIs principais e uma seção por
// assunto, cada uma com seus números e um gráfico. A página não tira
// conclusão nem compara: interpretar fica com quem usa (e com a Fama).
import type { ReactNode } from "react";
import { useApi } from "../../api/client";
import type { FichaLive, LiveDetalhe, Momento, SecApoio, SecPessoas, Serie, SubAba } from "../../api/types";
import { SerieChart, type Marca } from "../../components/charts";
import { BarraH, useHoverSync } from "../../components/blocos";
import { passoTicks, px } from "../../lib/chart";
import { brl, hhmm, n, pct } from "../../lib/format";
import st from "./live.module.css";

const GEO = 26;

/** "720 mil", "26,3 mil", "1,2 mi": uma casa abaixo de 100 mil, para a faixa de KPIs. */
function curto(v: number | null | undefined): string {
  if (v == null) return "—";
  if (Math.abs(v) >= 1e6) return n(v / 1e6, 1) + " mi";
  if (Math.abs(v) >= 1e5) return n(Math.round(v / 1e3)) + " mil";
  if (Math.abs(v) >= 1e4) return n(v / 1e3, 1) + " mil";
  return n(v);
}

function marcas(momentos: Momento[], s: Serie, tipos: Momento["tipo"][], cor: string) {
  return (g: Parameters<typeof px>[2]): Marca[] => momentos.filter(m => tipos.includes(m.tipo)).map(m => {
    const i = s.t.findIndex(t => t >= m.t);
    return { x: px(i < 0 ? s.t.length - 1 : i, s.t.length, g), stroke: cor, w: 1.4 };
  });
}

function Cartao({ titulo, abrir, children }: { titulo: string; abrir?: () => void; children: ReactNode }) {
  return (
    <section className={st.secCartao}>
      <div className={st.secCab}>
        <h2 className={st.secTitulo}>{titulo}</h2>
        {abrir && <button type="button" className={st.mais} onClick={abrir}>Todas as métricas ›</button>}
      </div>
      {children}
    </section>
  );
}

function Mini({ itens }: { itens: { k: string; v: string; extra?: string }[] }) {
  return (
    <div className={st.miniKpis}>
      {itens.map(i => (
        <div key={i.k}><span>{i.k}</span><b>{i.v}{i.extra && <small> {i.extra}</small>}</b></div>
      ))}
    </div>
  );
}

function Grafico({ s, vals, tipo, cor, marcasFn, unidade, kind }: {
  s: Serie; vals: (number | null)[]; tipo: "linha" | "barras"; cor: string; marcasFn?: (g: Parameters<typeof px>[2]) => Marca[]; unidade: string; kind?: "int" | "pct";
}) {
  const hover = useHoverSync(s.t.length, GEO);
  const v = hover.idx >= 0 ? vals[hover.idx] : null;
  return (
    <div className={st.secGrafico}>
      <div className={st.leitura}>{hover.idx >= 0 ? <>{hhmm(s.t[hover.idx])} · <b>{v == null ? "sem leitura" : kind === "pct" ? n(v * 100, 2) + "%" : n(v)}</b> {v == null ? "" : unidade}</> : " "}</div>
      <div {...hover.area}>
        <SerieChart vals={vals} times={s.t} H={200} tipo={tipo} cor={cor} kind={kind} fs={13} geo={GEO}
          every={passoTicks(s.t.length)} hoverIdx={hover.idx} marcas={marcasFn} />
      </div>
    </div>
  );
}

export function VisaoGeral({ live, s, ir }: { live: LiveDetalhe; s: Serie | null; ir: (sub: SubAba) => void }) {
  const ficha = useApi<FichaLive>(`/lives/${live.id}/ficha`);
  const pessoas = useApi<SecPessoas>(live.tem_chat ? `/lives/${live.id}/secoes/pessoas` : null);
  const apoio = useApi<SecApoio>(live.tem_chat ? `/lives/${live.id}/secoes/apoio` : null);
  // a ficha é a mesma conta do Acervo e do Comparar; sem ela (coleta sem
  // ficha), os números saem da live e da série
  const f = ficha.dados?.ficha.valores ?? {};
  const esperando = ficha.carregando;
  const mensagens = f.mensagens ?? live.mensagens_live;
  const nPessoas = f.pessoas ?? live.pessoas;
  const tem = (k: SubAba) => live.subabas.includes(k);

  const validos = s ? s.esp.filter((v): v is number => v != null) : [];
  const media = f.media ?? (validos.length ? validos.reduce((a, b) => a + b, 0) / validos.length : null);
  const iPico = s && validos.length ? s.esp.indexOf(Math.max(...validos)) : -1;
  const participacao = f.participacao ?? (live.pico ? (nPessoas / live.pico) * 100 : null);
  const minutos = s ? s.t.length : null;
  const mpm = f.mpm ?? (minutos ? mensagens / minutos : null);
  const picosChat = live.momentos.filter(m => m.tipo === "pico_chat").length;

  const kpis = [
    { k: "Pico", v: curto(live.pico) },
    { k: "Média", v: curto(media) },
    { k: "Mensagens", v: curto(mensagens) },
    { k: "Pessoas no chat", v: curto(nPessoas) },
    { k: "Participação", v: pct(participacao, 2) },
    { k: "Acompanhada", v: pct(live.acompanhada, 0) },
  ].map(k => ({ ...k, v: esperando ? "…" : k.v }));

  const faixas = pessoas.dados?.disponivel ? pessoas.dados.faixas : [];
  const maxFaixa = Math.max(1, ...faixas.map(x => x.n));

  return (
    <div className={st.visao}>
      <div className={st.kpis}>
        {kpis.map(k => <div key={k.k} className={st.kpi}><span>{k.k}</span><b>{k.v}</b></div>)}
      </div>

      {s && (
        <Cartao titulo="Audiência" abrir={tem("audiencia") ? () => ir("audiencia") : undefined}>
          <Mini itens={[
            { k: "Pico", v: n(live.pico), extra: iPico >= 0 ? `em ${hhmm(s.t[iPico])}` : undefined },
            { k: "Média", v: esperando ? "…" : n(media) },
            ...(f.views_24h != null ? [{ k: "Views em 24 h", v: curto(f.views_24h) }] : []),
          ]} />
          <Grafico s={s} vals={s.esp} tipo="linha" cor="var(--aud)" unidade="assistindo"
            marcasFn={marcas(live.momentos, s, ["queda_audiencia", "pico_audiencia"], "var(--redSoft)")} />
        </Cartao>
      )}

      {s && live.tem_chat && (
        <Cartao titulo="Chat" abrir={tem("chat") ? () => ir("chat") : undefined}>
          <Mini itens={[
            { k: "Mensagens", v: esperando ? "…" : n(mensagens) },
            { k: "Por minuto", v: esperando ? "…" : n(mpm, 1) },
            { k: "Picos de reação", v: n(picosChat) },
          ]} />
          <Grafico s={s} vals={s.mpm} tipo="barras" cor="var(--msg)" unidade="mensagens por minuto"
            marcasFn={marcas(live.momentos, s, ["pico_chat"], "var(--msgMid)")} />
        </Cartao>
      )}

      <div className={st.duas}>
        {live.tem_chat && (
          <Cartao titulo="Pessoas e apoio" abrir={tem("pessoas") ? () => ir("pessoas") : undefined}>
            <Mini itens={[
              { k: "Novos membros", v: apoio.dados ? n(apoio.dados.novos_membros) : "…" },
              { k: "Apoio pago", v: apoio.dados ? brl(apoio.dados.total_brl) : "…" },
            ]} />
            {faixas.length > 0 && (
              <div className={st.faixas}>
                <span className={st.faixasRot}>Pessoas por quantidade de mensagens</span>
                {faixas.map(x => (
                  <BarraH key={x.faixa} rotulo={x.faixa} w={`${(x.n / maxFaixa) * 100}%`} valor={n(x.n)} cor="var(--part)" colRotulo={96} colValor={64} />
                ))}
              </div>
            )}
          </Cartao>
        )}

        <Cartao titulo="Qualidade da coleta" abrir={tem("qualidade") ? () => ir("qualidade") : undefined}>
          <Mini itens={[
            { k: "Acompanhada", v: pct(live.acompanhada, 0) },
            ...(s ? [{ k: "Minutos com leitura", v: n(validos.length), extra: `de ${n(s.t.length)}` }] : []),
            { k: "Cota gasta", v: n(live.cota_unidades), extra: "un." },
          ]} />
          {s && (
            <div className={st.faixaColeta}>
              <div className={st.faixaTrilho}>
                {s.esp.map((v, i) => <span key={i} title={hhmm(s.t[i])} style={{ background: v != null ? "var(--ok)" : "var(--redSoft)" }} />)}
              </div>
              <div className={st.faixaEixo}><span>{hhmm(s.t[0])}</span><span>{hhmm(s.t[s.t.length - 1])}</span></div>
              <div className={st.legendaC}>
                <span><i style={{ background: "var(--ok)" }} />com leitura</span>
                <span><i style={{ background: "var(--redSoft)" }} />sem leitura</span>
              </div>
            </div>
          )}
        </Cartao>
      </div>
    </div>
  );
}
