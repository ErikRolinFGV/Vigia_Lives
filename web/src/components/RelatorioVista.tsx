// O relatório da Fama, do jeito que se lê: no app (com ações e comparação no
// fim) e no link público. Números e gráficos vêm calculados pela Lively; os
// textos marcados "Fama" são os que ela escreveu.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Relatorio } from "../api/types";
import { SerieChart, type Marca } from "./charts";
import { BarraH, useHoverSync } from "./blocos";
import { passoTicks, px } from "../lib/chart";
import { brl, hhmm, n, pct } from "../lib/format";
import s from "./RelatorioVista.module.css";

const GEO = 26;

function curto(v: number | null | undefined): string {
  if (v == null) return "—";
  if (Math.abs(v) >= 1e6) return n(v / 1e6, 1) + " mi";
  if (Math.abs(v) >= 1e5) return n(Math.round(v / 1e3)) + " mil";
  if (Math.abs(v) >= 1e4) return n(v / 1e3, 1) + " mil";
  return n(v);
}

function Fama({ children }: { children: ReactNode }) {
  return (
    <div className={s.texto}>
      <span className={s.porFama}><img src="/logo.svg" alt="" />Fama</span>
      {children}
    </div>
  );
}

function Grafico({ r, vals, tipo, cor, marcas, unidade }: {
  r: Relatorio; vals: (number | null)[]; tipo: "linha" | "barras"; cor: string; marcas: { t: number; cor: string }[]; unidade: string;
}) {
  const st = r.serie!;
  const hover = useHoverSync(st.t.length, GEO);
  const v = hover.idx >= 0 ? vals[hover.idx] : null;
  const fn = (g: Parameters<typeof px>[2]): Marca[] => marcas.map(m => {
    const i = st.t.findIndex(t => t >= m.t);
    return { x: px(i < 0 ? st.t.length - 1 : i, st.t.length, g), stroke: m.cor, w: 1.6 };
  });
  return (
    <div>
      <div className={s.leitura}>{hover.idx >= 0 ? <>{hhmm(st.t[hover.idx])} · <b>{v == null ? "sem leitura" : n(v)}</b> {v == null ? "" : unidade}</> : " "}</div>
      <div {...hover.area}>
        <SerieChart vals={vals} times={st.t} H={210} tipo={tipo} cor={cor} fs={13} geo={GEO} every={passoTicks(st.t.length)} hoverIdx={hover.idx} marcas={fn} />
      </div>
    </div>
  );
}

export function RelatorioVista({ r, publico = false, topo, fim }: { r: Relatorio; publico?: boolean; topo?: ReactNode; fim?: ReactNode }) {
  const k = r.kpis, c = r.chat, p = r.publico, comp = r.comparacao;
  const maxFaixa = Math.max(1, ...p.faixas.map(x => x.n));
  const kpis: { k: string; v: string; nota?: string }[] = [
    { k: "Pico", v: curto(k.pico) },
    { k: "Média", v: curto(k.media) },
    { k: "Mensagens", v: curto(k.mensagens), nota: k.mpm != null ? `${n(k.mpm, 1)} por minuto` : undefined },
    { k: "Pessoas no chat", v: curto(k.pessoas), nota: k.uma_vez_pct != null ? `${n(k.uma_vez_pct, 1)}% escreveram 1 vez` : undefined },
    { k: "Participação", v: pct(k.participacao, 2) },
    { k: "Acompanhada", v: pct(k.acompanhada, 0), nota: k.sem_leitura_min != null ? `${k.sem_leitura_min} min sem leitura` : undefined },
  ];
  const rotulo = (ch: string) => comp?.metricas.find(m => m.chave === ch)?.rotulo ?? ch;
  const valor = (ch: string, x: unknown) => typeof x !== "number" ? "—" : ch === "participacao" ? pct(x, 2) : ch === "mpm" ? n(x, 1) : curto(x);

  return (
    <article className={s.rel}>
      <header className={s.topo}>
        <div className={s.topoTexto}>
          <h1 className={s.nome}>{r.cab.nome}</h1>
          <div className={s.meta}>
            {[r.cab.canal, r.cab.categoria, r.cab.data && `${r.cab.data}${r.cab.inicio ? `, ${r.cab.inicio}${r.cab.fim ? ` às ${r.cab.fim}` : ""}` : ""}`].filter(Boolean).join(" · ")}
            {!publico && <> · Relatório gerado em {new Date(r.criado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às")} · versão {r.versao}</>}
          </div>
        </div>
        {topo}
      </header>

      {r.textos.resumo.length > 0 && (
        <section className={s.resumo} aria-label="Em resumo">
          <span className={s.porFama}><img src="/logo.svg" alt="" />Em resumo</span>
          <ul>{r.textos.resumo.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </section>
      )}

      <div className={s.kpis}>
        {kpis.map(x => <div key={x.k} className={s.kpi}><span>{x.k}</span><b>{x.v}</b>{x.nota && <small>{x.nota}</small>}</div>)}
      </div>

      {r.serie && (
        <section className={s.sec}>
          <h2 className={s.secTitulo}>Audiência</h2>
          <div className={s.secCorpo}>
            <Grafico r={r} vals={r.serie.esp} tipo="linha" cor="var(--aud)" unidade="assistindo"
              marcas={r.quedas_t.map(t => ({ t, cor: "var(--redSoft)" }))} />
            <Fama><p>{r.textos.audiencia}</p></Fama>
          </div>
        </section>
      )}

      {c.disponivel && (
        <section className={s.sec}>
          <h2 className={s.secTitulo}>Chat</h2>
          <div className={s.secCorpo}>
            <div className={s.coluna}>
              {r.serie && <Grafico r={r} vals={r.serie.mpm} tipo="barras" cor="var(--msg)" unidade="mensagens" marcas={r.picos_t.map(t => ({ t, cor: "var(--msgMid)" }))} />}
              {c.tom && (
                <div>
                  <div className={s.tom}>
                    <i style={{ width: `${c.tom.positivo}%`, background: "var(--ok)" }} />
                    <i style={{ width: `${c.tom.neutro}%`, background: "var(--line2)" }} />
                    <i style={{ width: `${c.tom.negativo}%`, background: "var(--red)" }} />
                  </div>
                  <div className={s.leg}>
                    <span><i style={{ background: "var(--ok)" }} />positivo {n(c.tom.positivo, 0)}%</span>
                    <span><i style={{ background: "var(--line2)" }} />neutro {n(c.tom.neutro, 0)}%</span>
                    <span><i style={{ background: "var(--red)" }} />negativo {n(c.tom.negativo, 0)}%</span>
                    {c.perguntas_pct != null && <span>{n(c.perguntas_pct, 0)}% foram perguntas</span>}
                  </div>
                </div>
              )}
            </div>
            <Fama>
              <p>{r.textos.chat}</p>
              {c.palavras.length > 0 && <div className={s.chips}>{c.palavras.map(w => <span key={w} className={s.chip}>{w}</span>)}</div>}
            </Fama>
          </div>
        </section>
      )}

      {p.faixas.length > 0 && (
        <section className={s.sec}>
          <h2 className={s.secTitulo}>Público</h2>
          <div className={s.secCorpo}>
            <div className={s.coluna}>
              <div className={s.mini}>
                <div><span>Novos membros</span><b>{n(p.novos_membros)}</b></div>
                <div><span>Apoio pago</span><b>{brl(p.apoio_brl)}</b></div>
              </div>
              <span className={s.rotuloPeq}>Pessoas por quantidade de mensagens</span>
              {p.faixas.map(x => <BarraH key={x.faixa} rotulo={x.faixa} w={`${(x.n / maxFaixa) * 100}%`} valor={n(x.n)} cor="var(--part)" colRotulo={92} colValor={64} />)}
            </div>
            <Fama><p>{r.textos.publico}</p></Fama>
          </div>
        </section>
      )}

      {r.momentos.length > 0 && (
        <section className={s.sec}>
          <h2 className={s.secTitulo}>Momentos para assistir</h2>
          <div className={s.momentos}>
            {r.momentos.map(m => (
              <div key={`${m.tipo}${m.t}`} className={s.momento}>
                <b className="tnum">{m.hora}</b>
                <span>{m.contexto && <b className={s.contexto}>{m.contexto}</b>}{m.texto}</span>
                <a href={m.link} target="_blank" rel="noopener noreferrer" className={s.ver}>Ver no YouTube ↗</a>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={s.sec}>
        <h2 className={s.secTitulo}>Sobre estes dados</h2>
        <div className={s.ressalvas}>{r.ressalvas.map(x => <span key={x}>{x}</span>)}</div>
      </section>

      {comp && (
        <section className={s.sec}>
          <div className={s.secCab}>
            <h2 className={s.secTitulo}>Comparação</h2>
            <span className={s.secSub}>{comp.grupo} · {comp.n} {comp.n === 1 ? "live" : "lives"}</span>
          </div>
          <div className={s.rolar}>
            <table className={s.tabela}>
              <thead><tr><th>Live</th><th>Data</th>{comp.metricas.map(m => <th key={m.chave} className={s.n}>{rotulo(m.chave).replace(" (%)", "")}</th>)}</tr></thead>
              <tbody>
                {comp.linhas.map(l => (
                  <tr key={l.id} className={l.eu ? s.eu : undefined}>
                    <td>{l.eu ? <b>{l.nome}</b> : l.nome}</td><td className="tnum">{l.data}</td>
                    {comp.metricas.map(m => <td key={m.chave} className={s.n}>{valor(m.chave, l[m.chave])}</td>)}
                  </tr>
                ))}
                <tr className={s.mediana}>
                  <td>Mediana do grupo</td><td />
                  {comp.metricas.map(m => <td key={m.chave} className={s.n}>{valor(m.chave, comp.medianas[m.chave])}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <div className={s.compTexto}>
            <Fama><p>{comp.texto}</p></Fama>
            {!publico && <Link to={`/yt/comparar?ids=${encodeURIComponent(comp.ids_comparar.join(","))}`} className={s.ver}>Abrir no Comparar ↗</Link>}
          </div>
        </section>
      )}

      {fim}

      <footer className={s.rodape}>
        <span>Números calculados pela Lively a partir da coleta. Textos escritos pela Fama.</span>
        <span>Nenhuma mensagem nem nome de quem escreveu entra no relatório.</span>
      </footer>
    </article>
  );
}
