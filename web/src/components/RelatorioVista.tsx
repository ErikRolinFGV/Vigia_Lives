// O relatório da Fama, do jeito que se lê: no app (com ações) e no link
// público. É "o que significa": resumo, como a live se saiu contra lives
// parecidas e o assunto de cada momento; "Ver na live" leva cada seção ao
// mesmo lugar da página da live, que é "o que aconteceu" (07/12/2026).
// Números e gráficos vêm calculados pela Lively; os textos marcados "Fama"
// são os que ela escreveu.
import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Relatorio } from "../api/types";
import { SerieChart, type Marca } from "./charts";
import { BarraH, useHoverSync } from "./blocos";
import { passoTicks, px } from "../lib/chart";
import { DEFINICAO } from "../lib/ficha";
import { Dica } from "./Dica";
import { brl, duracao, hhmm, n, pct } from "../lib/format";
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

/**
 * Nome e definição das métricas da comparação pela chave: relatórios antigos
 * guardaram os nomes de antes. Métrica fora daqui não aparece (a participação,
 * que relatórios antigos ainda trazem, saiu em 07/12/2026).
 */
const COMP: Record<string, [string, string]> = {
  pico: ["Pico de espectadores", DEFINICAO.pico],
  media: ["Média de espectadores", DEFINICAO.media],
  mpm: ["Mensagens por minuto", DEFINICAO.mpm],
  views_24h: ["Visualizações em 24 h", DEFINICAO.views24],
};

export function RelatorioVista({ r, publico = false, topo, comparar }: { r: Relatorio; publico?: boolean; topo?: ReactNode; comparar?: ReactNode }) {
  const k = r.kpis, c = r.chat, p = r.publico, comp = r.comparacao;
  const maxFaixa = Math.max(1, ...p.faixas.map(x => x.n));
  // mesmas palavras da página da live; a definição aparece ao passar o mouse (no PDF ficam só os nomes)
  const kpis: { k: string; v: ReactNode; nota?: string; def: string }[] = [
    { k: "Pico de espectadores", v: curto(k.pico), def: DEFINICAO.pico },
    { k: "Média de espectadores", v: curto(k.media), def: DEFINICAO.media },
    { k: "Mensagens no chat", v: curto(k.mensagens), nota: k.mpm != null ? `${n(k.mpm, 1)} por minuto` : undefined, def: DEFINICAO.mensagens },
    { k: "Escreveram no chat", v: curto(k.pessoas), nota: k.uma_vez_pct != null ? `${n(k.uma_vez_pct, 1)}% só uma vez` : undefined, def: DEFINICAO.pessoas },
    { k: "Live acompanhada", v: pct(k.acompanhada, 0), nota: k.sem_leitura_min ? `${k.sem_leitura_min} min sem dado de audiência` : undefined,
      def: `${DEFINICAO.ouvida}${k.sem_leitura_min ? " Nos minutos sem dado, o YouTube não informou quantas pessoas assistiam." : ""}` },
  ];
  const valor = (ch: string, x: unknown) => {
    if (typeof x !== "number") return "—";
    return ch === "mpm" ? n(x, 1) : curto(x);
  };
  // do relatório para o mesmo lugar da página da live; some no PDF e no link público
  const naLive = (secao: string) => publico ? null : (
    <Link to={`/yt/lives/${encodeURIComponent(r.video_id)}#${secao}`} className={s.naLive} data-imprimir="nao">Ver na live</Link>
  );
  const eu = comp?.linhas.find(l => l.eu);
  const mu = r.mudou;
  // "Ver no relatório" da página da live chega com #mudou
  const { hash } = useLocation();
  useEffect(() => {
    const el = hash ? document.getElementById(hash.slice(1)) : null;
    el?.scrollIntoView({ block: "start" });
  }, [hash]);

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
        {kpis.map(x => <Dica key={x.k} bloco texto={x.def} className={s.kpi}><span>{x.k}</span><b>{x.v}</b>{x.nota && <small>{x.nota}</small>}</Dica>)}
      </div>

      {(comp || comparar) && (
        <section className={s.sec}>
          <div className={s.secCab}>
            <h2 className={s.secTitulo}>Como ela se saiu</h2>
            {comp && <span className={s.secSub}>contra {comp.grupo} · {comp.n} {comp.n === 1 ? "live" : "lives"}</span>}
          </div>
          {comp && eu && (
            <div className={s.rolar}>
              <table className={s.tabela}>
                <thead><tr><th>Métrica</th><th className={s.n}>Esta live</th><th className={s.n}>Mediana do grupo</th><th className={s.n}>× a mediana</th><th className={s.n}>Posição</th></tr></thead>
                <tbody>
                  {comp.metricas.filter(m => COMP[m.chave]).map(m => {
                    const v = eu[m.chave], med = comp.medianas[m.chave], pos = comp.posicoes[m.chave];
                    const x = typeof v === "number" && med ? v / med : null;
                    return (
                      <tr key={m.chave}>
                        <td><Dica sublinhar texto={COMP[m.chave][1]}>{COMP[m.chave][0]}</Dica></td>
                        <td className={s.n}><b>{valor(m.chave, v)}</b></td>
                        <td className={s.n}>{valor(m.chave, med)}</td>
                        <td className={s.n} style={{ color: x == null ? undefined : x >= 1 ? "var(--okInk)" : "var(--redInk)", fontWeight: 600 }}>{x == null ? "—" : `${n(x, 1)}×`}</td>
                        <td className={s.n}>{pos ? `${pos[0]}º de ${pos[1]}` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {(comp?.texto || comparar) && (
            <div className={s.compTexto}>
              {comp?.texto && <Fama><p>{comp.texto}</p></Fama>}
              {comp && !publico && <Link to={`/yt/comparar?ids=${encodeURIComponent(comp.ids_comparar.join(","))}`} className={s.ver} data-imprimir="nao">Abrir no Comparar ↗</Link>}
              {comparar}
            </div>
          )}
        </section>
      )}

      {mu && (
        <section id="mudou" className={s.sec}>
          <div className={s.secCab}>
            <h2 className={s.secTitulo}>Quando a live mudou</h2>
            <span className={s.secSub}>{mu.parte}ª de {mu.partes.length} partes do mesmo link</span>
            {naLive("mudou")}
          </div>
          <div className={s.momentos}>
            {mu.trocas.map(x => (
              <div key={x.hora + x.lado} className={s.momento}>
                <b className="tnum">{x.hora}</b>
                <span>
                  <b className={s.contexto}>{x.de} → {x.para}</b>
                  {curto(x.antes)} assistindo nos 5 min antes · {curto(x.depois)} nos 5 min depois
                  {x.depois_pct != null && <> ({n(x.depois_pct)}% de antes)</>}
                </span>
              </div>
            ))}
          </div>
          <div className={s.rolar}>
            <table className={s.tabela}>
              <thead>
                <tr>
                  <th>Parte</th><th>Horário</th><th className={s.n}>Duração</th>
                  <th className={s.n}><Dica sublinhar texto={DEFINICAO.pico}>Pico</Dica></th>
                  <th className={s.n}><Dica sublinhar texto={DEFINICAO.media}>Média</Dica></th>
                  <th className={s.n}><Dica sublinhar texto={DEFINICAO.mpm}>Msg. por minuto</Dica></th>
                  <th className={s.n}><Dica sublinhar texto={DEFINICAO.pessoas}>Escreveram no chat</Dica></th>
                </tr>
              </thead>
              <tbody>
                {mu.partes.map(x => (
                  <tr key={x.n} className={x.atual ? s.eu : undefined}>
                    <td>{x.n}ª · {x.nome}{x.atual && <span className={s.secSub}> · este relatório</span>}</td>
                    <td className="tnum">{x.inicio}–{x.fim ?? "fim"}</td>
                    <td className={s.n}>{x.duracao_s != null ? duracao(x.duracao_s) : "—"}</td>
                    <td className={s.n}>{curto(x.pico)}</td>
                    <td className={s.n}>{curto(x.media)}</td>
                    <td className={s.n}>{x.mpm != null ? n(x.mpm, 1) : "—"}</td>
                    <td className={s.n}>{curto(x.pessoas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.textos.mudanca && <div className={s.compTexto}><Fama><p>{r.textos.mudanca}</p></Fama></div>}
        </section>
      )}

      {r.momentos.length > 0 && (
        <section className={s.sec}>
          <div className={s.secCab}><h2 className={s.secTitulo}>Momentos para assistir</h2>{naLive("momentos")}</div>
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

      {r.serie && (
        <section className={s.sec}>
          <div className={s.secCab}><h2 className={s.secTitulo}>Audiência</h2>{naLive("audiencia")}</div>
          <div className={s.secCorpo}>
            <Grafico r={r} vals={r.serie.esp} tipo="linha" cor="var(--aud)" unidade="assistindo"
              marcas={r.quedas_t.map(t => ({ t, cor: "var(--redSoft)" }))} />
            <Fama><p>{r.textos.audiencia}</p></Fama>
          </div>
        </section>
      )}

      {c.disponivel && (
        <section className={s.sec}>
          <div className={s.secCab}><h2 className={s.secTitulo}>Chat</h2>{naLive("conversa")}</div>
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
          <div className={s.secCab}><h2 className={s.secTitulo}>Público</h2>{naLive("publico")}</div>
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

      <section className={s.sec}>
        <h2 className={s.secTitulo}>Sobre estes dados</h2>
        <div className={s.ressalvas}>{r.ressalvas.map(x => <span key={x}>{x}</span>)}</div>
      </section>

      <footer className={s.rodape}>
        <span>Números calculados pela Lively a partir do que ela acompanhou. Textos escritos pela Fama.</span>
        <span>Nenhuma mensagem nem nome de quem escreveu entra no relatório.</span>
      </footer>
    </article>
  );
}
