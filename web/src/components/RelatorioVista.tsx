// O relatório da Fama, do jeito que se lê: no app (com ações) e no link
// público. É "o que significa": resumo, como a live se saiu contra lives
// parecidas e o assunto de cada momento; "Ver na live" leva cada seção ao
// mesmo lugar da página da live, que é "o que aconteceu" (07/12/2026).
// Números e gráficos vêm calculados pela Lively; os textos marcados "Fama"
// são os que ela escreveu.
import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Relatorio, TextoSecao } from "../api/types";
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

// a conclusão da seção em destaque e o que ela significa; os relatórios antigos têm só o parágrafo
function TextoFama({ v }: { v: TextoSecao }) {
  if (typeof v === "string") return <p>{v}</p>;
  return <>{v.leitura && <p className={s.conclusaoSecao}>{v.leitura}</p>}<p>{v.texto}</p></>;
}

const temTexto = (v?: TextoSecao) => !!v && (typeof v === "string" ? !!v.trim() : !!(v.leitura || v.texto));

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
 * Um número contra a mediana do grupo (08/12/2026): verde acima, vermelho
 * abaixo, sempre com seta e palavra (a cor nunca fala sozinha). Até 5% de
 * diferença para qualquer lado conta como "na mediana" (a mesma faixa do
 * veredito, em api/relatorios.py).
 */
const FAIXA_MEDIANA = 0.05;
type Tom = "acima" | "abaixo" | "na";
const tomDe = (dif: number): Tom => (dif >= FAIXA_MEDIANA ? "acima" : dif <= -FAIXA_MEDIANA ? "abaixo" : "na");
const SETA: Record<string, string> = { acima: "▲", abaixo: "▼", na: "=", misto: "◆" };

// a mesma escrita que a Fama recebe: de 2 vezes a mediana para cima, "10× a mediana"
function Seta({ dif }: { dif: number }) {
  const tom = tomDe(dif);
  const vezes = 1 + dif;
  const texto = tom === "na" ? "na mediana"
    : vezes >= 2 ? `${vezes >= 10 ? n(Math.round(vezes)) : n(Math.round(vezes * 10) / 10, 1).replace(/,0$/, "")}× a mediana`
    : `${n(Math.round(Math.abs(dif) * 100))}% ${tom}`;
  return (
    <span className={s.contra} data-tom={tom}>
      <b>{SETA[tom]} {texto}</b>
    </span>
  );
}

export function RelatorioVista({ r, publico = false, topo, comparar }: { r: Relatorio; publico?: boolean; topo?: ReactNode; comparar?: ReactNode }) {
  const k = r.kpis, c = r.chat, p = r.publico, comp = r.comparacao, t = r.textos, vd = r.veredito;
  const maxFaixa = Math.max(1, ...p.faixas.map(x => x.n));
  const eu = comp?.linhas.find(l => l.eu);
  // relatórios de antes de 08/12/2026 só têm as visualizações na comparação
  const views = k.views_24h ?? (typeof eu?.views_24h === "number" ? eu.views_24h : null);
  // os números que provam o veredito, cada um contra a mediana do grupo; a
  // definição aparece ao passar o mouse (no PDF ficam só os nomes)
  const kpis: { k: string; chave?: string; v: number | null; fmt?: (x: number) => string; def: string }[] = [
    { k: "Pico de espectadores", chave: "pico", v: k.pico, def: DEFINICAO.pico },
    { k: "Média de espectadores", chave: "media", v: k.media, def: DEFINICAO.media },
    { k: "Mensagens por minuto", chave: "mpm", v: k.mpm, fmt: x => n(x, 1), def: DEFINICAO.mpm },
    { k: "Escreveram no chat", chave: "pessoas", v: k.pessoas, def: DEFINICAO.pessoas },
    views != null
      ? { k: "Visualizações em 24 h", chave: "views_24h", v: views, def: DEFINICAO.views24 }
      : { k: "Live acompanhada", v: k.acompanhada, fmt: x => pct(x, 0), def: DEFINICAO.ouvida },
  ];
  const posPico = comp?.posicoes.pico;
  const ctx = comp?.contexto ?? [];
  const maxCtx = Math.max(1, ...ctx.flatMap(x => [x.pico, x.pico_iguais, x.pico_outros]));
  // quem está no grupo, para quem lê julgar se a comparação é justa; os relatórios antigos só guardaram as 8 mais recentes
  const nomes = comp ? (comp.nomes ?? comp.linhas.filter(l => !l.eu).map(l => ({ nome: l.nome, data: l.data }))) : [];
  const mostrados = nomes.slice(0, 8);
  const nomesGrupo = mostrados.map(x => `${x.nome}${x.data ? ` (${x.data})` : ""}`).join(", ")
    + (comp && comp.n > mostrados.length ? ` e mais ${comp.n - mostrados.length}` : "");
  // do relatório para o mesmo lugar da página da live; some no PDF e no link público
  const naLive = (secao: string) => publico ? null : (
    <Link to={`/yt/lives/${encodeURIComponent(r.video_id)}#${secao}`} className={s.naLive} data-imprimir="nao">Ver na live</Link>
  );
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

      {/* o topo executivo (08/12/2026): veredito da conta, manchete e pontos da Fama, e os números que provam */}
      <section className={s.hero} data-tom={vd?.tom} aria-label="Como a live se saiu">
        <div className={s.heroTopo}>
          {vd && <span className={s.selo} data-tom={vd.tom}>{SETA[vd.tom]} {vd.rotulo}</span>}
          {comp && (
            <span className={s.heroGrupo}>
              {posPico && <b>{posPico[0]}º de {posPico[1]} em pico</b>} contra {comp.grupo} · {comp.n} {comp.n === 1 ? "live" : "lives"}
            </span>
          )}
          <span className={s.porFama}><img src="/logo.svg" alt="" />Análise da Fama</span>
        </div>

        {t.manchete ? <p className={s.manchete}>{t.manchete}</p>
          : !!t.resumo?.length && <ul className={s.resumoAntigo}>{t.resumo.map((x, i) => <li key={i}>{x}</li>)}</ul>}

        {!!t.conclusoes?.length && (
          <ul className={s.conclusoes}>
            {t.conclusoes.map(c => (
              <li key={c.tema} className={s.conclusao} data-tom={c.tom} aria-label={`${c.tema}, ${c.tom}: ${c.texto}`}>
                <b>{c.tema}</b><span>{c.texto}</span>
              </li>
            ))}
          </ul>
        )}

        <div className={s.kpis}>
          {kpis.map(x => {
            const med = x.chave && comp ? comp.medianas[x.chave] : null;
            const dif = typeof x.v === "number" && med ? x.v / med - 1 : null;
            const pos = x.chave && comp ? comp.posicoes[x.chave] : null;
            const fmt = x.fmt ?? curto;
            return (
              <Dica key={x.k} bloco texto={x.def} className={`${s.kpi} ${dif != null ? s[`kpi_${tomDe(dif)}`] : ""}`}>
                <span>{x.k}</span>
                <b>{x.v == null ? "—" : fmt(x.v)}</b>
                {dif != null && <Seta dif={dif} />}
                {med != null && <small>{pos ? `${pos[0]}º de ${pos[1]} · ` : ""}mediana {fmt(med)}</small>}
              </Dica>
            );
          })}
        </div>

        {(comp || (!publico && comparar)) && (
          <div className={s.heroAcoes}>
            {comp && <p className={s.grupoNomes}><b>Comparada com</b> {nomesGrupo}</p>}
            {!publico && (
              <div className={s.heroBotoes} data-imprimir="nao">
                {comp && <Link to={`/yt/comparar?ids=${encodeURIComponent(comp.ids_comparar.join(","))}`} className={s.ver}>Abrir no Comparar ↗</Link>}
                {comparar}
              </div>
            )}
          </div>
        )}
      </section>

      {/* o que pode ter pesado (08/12/2026): a conta é da Lively, a leitura da Fama; associação, não causa */}
      {!!ctx.length && (
        <section className={s.sec}>
          <div className={s.secCab}><h2 className={s.secTitulo}>Contexto do resultado</h2></div>
          <div className={s.secCorpo}>
            <div className={s.coluna}>
              <span className={s.rotuloPeq}>Pico de espectadores; nos grupos, a mediana</span>
              {ctx.map(x => (
                <div key={x.fator} className={s.fator}>
                  <div className={s.fatorCab}>
                    <b>{x.fator}</b><span>{x.esta_live}</span>
                    <small>{x.posicao[0]}º de {x.posicao[1]} entre os iguais</small>
                  </div>
                  <BarraH rotulo="Esta live" w={`${(x.pico / maxCtx) * 100}%`} valor={curto(x.pico)} cor="var(--aud)" colRotulo={196} colValor={64} />
                  <BarraH rotulo={`${x.iguais} (${x.n_iguais})`} w={`${(x.pico_iguais / maxCtx) * 100}%`} valor={curto(x.pico_iguais)} cor="var(--audLine)" colRotulo={196} colValor={64} />
                  <BarraH rotulo={`${x.outros} (${x.n_outros})`} w={`${(x.pico_outros / maxCtx) * 100}%`} valor={curto(x.pico_outros)} cor="var(--ink4)" colRotulo={196} colValor={64} />
                </div>
              ))}
            </div>
            {temTexto(t.contexto) && <Fama><TextoFama v={t.contexto!} /></Fama>}
          </div>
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
            <Fama><TextoFama v={r.textos.audiencia} /></Fama>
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
              <TextoFama v={r.textos.chat} />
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
            <Fama><TextoFama v={r.textos.publico} /></Fama>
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
