// O relatório do mês (09/12/2026): um por conta, com todos os canais dela,
// sobre o mês que fechou. Chega sozinho no dia 1º (api/relatorio_mes.py).
// Os números são da live típica do mês (a mediana das lives acompanhadas
// inteiras do tipo principal do canal: o jogo, quando há jogos) e só se comparam
// com o mês anterior quando os dois meses têm lives suficientes; a Fama escreve
// o topo e o assunto dos maiores momentos. Relatórios de antes de 30/12/2026 não
// têm tipo, e as acompanhadas em parte vinham só com o nome, em `parciais`.
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { MesCanal, MesLive, RelatorioMes } from "../api/types";
import { DEFINICAO } from "../lib/ficha";
import { n } from "../lib/format";
import { nomeTipo } from "../lib/tipos";
import { Dica } from "./Dica";
import { curto, SETA, tomDe } from "./RelatorioVista";
import s from "./RelatorioVista.module.css";
import m from "./RelatorioMes.module.css";
import { Contador } from "./Contador";
import { useRevelar } from "../lib/movimento";

type Chave = "pico" | "media" | "mpm" | "pessoas" | "views_24h";
const NUMEROS: { k: string; chave: Chave; fmt?: (x: number) => string; def: string }[] = [
  { k: "Pico de espectadores", chave: "pico", def: DEFINICAO.pico },
  { k: "Média de espectadores", chave: "media", def: DEFINICAO.media },
  { k: "Mensagens por minuto", chave: "mpm", fmt: x => n(x, 1), def: DEFINICAO.mpm },
  { k: "Escreveram no chat", chave: "pessoas", def: DEFINICAO.pessoas },
  { k: "Visualizações em 24 h", chave: "views_24h", def: DEFINICAO.views24 },
];
const fmtDe = (c: Chave) => NUMEROS.find(x => x.chave === c)?.fmt ?? curto;
const RANKING = 10;

// a diferença para o mês anterior, com seta e palavra (a cor nunca fala sozinha)
function SetaMes({ dif, ant }: { dif: number; ant: string }) {
  const tom = tomDe(dif);
  const vezes = 1 + dif;
  const texto = tom === "na" ? `igual a ${ant}`
    : vezes >= 2 ? `${n(Math.round(vezes * 10) / 10, 1).replace(/,0$/, "")}× ${ant}`
    : `${n(Math.round(Math.abs(dif) * 100))}% ${tom}`;
  return <span className={s.contra} data-tom={tom}><b>{SETA[tom]} {texto}</b></span>;
}

/** Os cinco números da live típica do canal, cada um contra o mês anterior quando dá para comparar. */
function Numeros({ c, ant }: { c: MesCanal; ant: string }) {
  return (
    <div className={s.kpis}>
      {NUMEROS.map(x => {
        const v = c.medianas[x.chave];
        const dif = c.dif[x.chave];
        const antes = c.anterior?.medianas[x.chave];
        const fmt = x.fmt ?? curto;
        return (
          <Dica key={x.k} bloco texto={x.def} className={`${s.kpi} ${dif != null ? s[`kpi_${tomDe(dif)}`] : ""}`}>
            <span>{x.k}</span>
            <b>{v == null ? "—" : <Contador valor={v} formato={fmt} />}</b>
            {dif != null && <SetaMes dif={dif} ant={ant} />}
            {antes != null && <small>{ant}: {fmt(antes)}</small>}
          </Dica>
        );
      })}
    </div>
  );
}

function Selo({ selo }: { selo: MesCanal["selo"] }) {
  return selo ? <span className={s.selo} data-tom={selo.tom}>{SETA[selo.tom]} {selo.rotulo}</span> : null;
}

function Secao({ titulo, sub, children }: { titulo: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.sec}>
      <div className={s.secCab}><h2 className={s.secTitulo}>{titulo}</h2>{sub && <span className={s.secSub}>{sub}</span>}</div>
      {children}
    </section>
  );
}

// os números que crescem com o tempo acompanhado: numa live acompanhada em parte, são "pelo menos"
const SOMAM: Chave[] = ["pico", "pessoas"];
/** "Pelo menos" arredonda para baixo: 2.960.027 é "2,96 mi", não "3,0 mi". */
function piso(v: number | null): string {
  if (v == null) return "—";
  if (v >= 1e6) return n(Math.floor(v / 1e4) / 100, 2) + " mi";
  if (v >= 1e5) return n(Math.floor(v / 1e3)) + " mil";
  if (v >= 1e4) return n(Math.floor(v / 100) / 10, 1) + " mil";
  return n(Math.floor(v));
}
// "jogo típico", "live típica com som ambiente"
const tipica = (c: MesCanal) => c.tipica ?? "live típica";
const base = (c: MesCanal) => c.n_tipica ?? c.n_inteiras;

function Celula({ l, chave }: { l: MesLive; chave: Chave }) {
  const v = l[chave];
  if (v == null) {
    return chave === "pico" && l.recebeu
      ? <td className={s.n} title={DEFINICAO.recebeu}><small className={m.piso}>recebeu</small>{curto(l.recebeu)}</td>
      : <td className={s.n}>—</td>;
  }
  return l.parcial && SOMAM.includes(chave)
    ? <td className={s.n}><small className={m.piso}>pelo menos</small>{piso(v)}</td>
    : <td className={s.n}>{fmtDe(chave)(v)}</td>;
}

function Lives({ c, publico }: { c: MesCanal; publico: boolean }) {
  const [todas, setTodas] = useState(false);
  const lista = todas ? c.lives : c.lives.slice(0, RANKING);
  return (
    <Secao titulo="As lives do mês" sub="da maior para a menor audiência">
      {c.lives.length > 0 && (
        <div className={s.rolar}>
          <table className={s.tabela}>
            <thead>
              <tr>
                <th className={s.n}>#</th><th>Live</th><th>Data</th>
                {NUMEROS.map(x => <th key={x.chave} className={s.n}>{x.k.replace(" de espectadores", "").replace("Visualizações", "Views")}</th>)}
                {!publico && <th />}
              </tr>
            </thead>
            <tbody>
              {lista.map((l, i) => (
                <tr key={l.id}>
                  <td className={s.n}>{i + 1}</td>
                  <td className={m.live}>
                    {publico ? l.nome : <Link to={`/yt/lives/${encodeURIComponent(l.id)}`}>{l.nome}</Link>}
                    {l.tipo && c.tipo && <small>{nomeTipo(l.tipo)}{l.parcial && l.acompanhada != null && ` · ${n(l.acompanhada)}% acompanhada`}</small>}
                  </td>
                  <td className="tnum">{l.data}</td>
                  {NUMEROS.map(x => <Celula key={x.chave} l={l} chave={x.chave} />)}
                  {!publico && <td>{l.relatorio_id && <Link to={`/yt/relatorios/${l.relatorio_id}`} className={m.rel}>Relatório</Link>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c.lives.length > RANKING && (
        <div className={m.mais} data-imprimir="nao">
          <button type="button" className="botao-claro" onClick={() => setTodas(!todas)}>
            {todas ? `Mostrar só as ${RANKING} maiores` : `Mostrar todas as ${c.lives.length}`}
          </button>
        </div>
      )}
      {c.parciais.length > 0 && (
        <div className={s.ressalvas}>
          <span><b className={m.parcRot}>Acompanhadas em parte:</b> {c.parciais.map(p => `${p.nome} (${p.data})`).join(", ")}</span>
        </div>
      )}
    </Secao>
  );
}

/** A mediana de cada tipo: jogo, reprise e som ambiente não se misturam. */
function PorTipo({ c }: { c: MesCanal }) {
  return (
    <Secao titulo="Por tipo de live" sub="mediana de cada um">
      <div className={s.rolar}>
        <table className={s.tabela}>
          <thead>
            <tr><th>Tipo</th><th className={s.n}>Lives</th>
              {NUMEROS.map(x => <th key={x.chave} className={s.n}>{x.k.replace(" de espectadores", "").replace("Visualizações", "Views")}</th>)}</tr>
          </thead>
          <tbody>
            {c.por_tipo!.map(t => (
              <tr key={t.tipo}>
                <td className={m.comp}><b>{t.nome}</b></td>
                <td className={s.n}>{t.n}</td>
                {NUMEROS.map(x => <td key={x.chave} className={s.n}>{t.medianas[x.chave] == null ? "—" : fmtDe(x.chave)(t.medianas[x.chave]!)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Secao>
  );
}

function Competicoes({ c }: { c: MesCanal }) {
  return (
    <Secao titulo="Por competição" sub="mediana dos jogos de cada uma">
      <div className={s.rolar}>
        <table className={s.tabela}>
          <thead>
            <tr><th>Competição</th><th className={s.n}>Jogos</th><th className={s.n}>Pico</th><th className={s.n}>Mensagens por minuto</th><th className={s.n}>Escreveram no chat</th></tr>
          </thead>
          <tbody>
            {c.competicoes.map(x => (
              <tr key={x.nome}>
                <td className={m.comp}><b>{x.nome}</b><small>{x.lives.join(", ")}</small></td>
                <td className={s.n}>{x.n}</td>
                <td className={s.n}>{x.pelo_menos ? <><small className={m.piso}>pelo menos</small>{piso(x.pico)}</> : curto(x.pico)}</td>
                <td className={s.n}>{x.mpm == null ? "—" : n(x.mpm, 1)}</td>
                <td className={s.n}>{x.pelo_menos ? <><small className={m.piso}>pelo menos</small>{piso(x.pessoas)}</> : curto(x.pessoas)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Secao>
  );
}

function Momentos({ c }: { c: MesCanal }) {
  return (
    <Secao titulo="Maiores momentos do mês" sub="o maior pico de mensagens de cada live">
      <div className={s.momentos}>
        {c.momentos.map(x => (
          <div key={x.video_id} className={`${s.momento} ${m.momento}`}>
            <b className="tnum">{x.data}<small>{x.hora}</small></b>
            <span>
              {x.assunto && <b className={s.contexto}>{x.assunto}</b>}
              {x.live} · {n(x.msgs)} mensagens no minuto{x.vezes ? `, ${n(x.vezes, 1)} vezes o normal da live` : ""}
              {!x.assunto && x.palavras.length > 0 && <>, com {x.palavras.slice(0, 3).map(p => `“${p}”`).join(", ")} entre as palavras</>}.
            </span>
            <a href={x.link} target="_blank" rel="noopener noreferrer" className={s.ver}>Ver no YouTube ↗</a>
          </div>
        ))}
      </div>
    </Secao>
  );
}

function Canal({ c, r, varios, publico }: { c: MesCanal; r: RelatorioMes; varios: boolean; publico: boolean }) {
  return (
    <>
      {varios && (
        <div className={m.canalCab} id={`canal-${c.canal_id}`}>
          <h2>{c.canal}</h2>
          <span>{c.n} {c.n === 1 ? "live" : "lives"} · {n(c.horas, 1)} h no ar{c.tipo ? ` · ${tipica(c)}` : ""}{c.desde ? ` · acompanhado desde ${c.desde}` : ""}</span>
          <Selo selo={c.selo} />
        </div>
      )}
      {varios && c.n_inteiras > 0 && <Numeros c={c} ant={r.anterior_rotulo} />}
      <Lives c={c} publico={publico} />
      {!!c.por_tipo?.length && c.por_tipo.length > 1 && <PorTipo c={c} />}
      {c.competicoes.length > 0 && <Competicoes c={c} />}
      {c.momentos.length > 0 && <Momentos c={c} />}
      {c.palavras.length > 0 && (
        <Secao titulo="Do que o chat mais falou">
          <div className={`${s.chips} ${m.palavras}`}>{c.palavras.map(w => <span key={w.p} className={s.chip}>{w.p}</span>)}</div>
        </Secao>
      )}
    </>
  );
}

export function RelatorioMesVista({ r, topo, publico = false }: { r: RelatorioMes; topo?: ReactNode; publico?: boolean }) {
  const t = r.textos;
  const varios = r.canais.length > 1;
  const um = varios ? null : r.canais[0];
  const ant = r.anterior_rotulo;
  const temFama = !!t.manchete || t.conclusoes.length > 0;
  // o nome do canal na conclusão só quando o topo fala de mais de um
  const canaisNoTopo = new Set(t.conclusoes.map(c => c.canal).filter(Boolean)).size > 1;
  const comparou = r.canais.some(c => c.selo);
  // as seções de baixo aparecem ao rolar até elas, como no relatório de uma live
  const artigo = useRevelar<HTMLElement>([r.id]);

  return (
    <article ref={artigo} className={s.rel}>
      <header className={s.topo}>
        <div className={s.topoTexto}>
          <h1 className={s.nome}>Relatório de {r.rotulo}</h1>
          <div className={s.meta}>
            {r.canais.map(c => c.canal).join(", ")} · {r.n_lives} {r.n_lives === 1 ? "live acompanhada" : "lives acompanhadas"}
            {!publico && <> · Gerado em {new Date(r.criado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às")}</>}
          </div>
        </div>
        {topo}
      </header>

      <section className={s.hero} data-tom={um?.selo?.tom} aria-label="Como foi o mês">
        <div className={s.heroTopo}>
          {um && <Selo selo={um.selo} />}
          <span className={s.heroGrupo}>
            {um
              ? <><b>{um.canal}</b> · {um.tipo ? tipica(um) : "live típica"}: mediana de {base(um)} {base(um) === 1 ? (um.tipo === "jogo" ? "jogo acompanhado inteiro" : "live acompanhada inteira") : um.tipo === "jogo" ? "jogos acompanhados inteiros" : "lives acompanhadas inteiras"}{um.desde ? `, desde ${um.desde}` : ""}</>
              : <><b>{r.canais.length} canais</b> · {r.n_lives} lives acompanhadas</>}
          </span>
          {temFama && <span className={s.porFama}><img src="/logo.svg" alt="" />Análise da Fama</span>}
        </div>
        {t.manchete && <p className={s.manchete}>{t.manchete}</p>}
        {t.conclusoes.length > 0 && (
          <ul className={`${s.conclusoes} cascata`}>
            {t.conclusoes.map(c => (
              <li key={`${c.tema}${c.canal ?? ""}`} className={s.conclusao} data-tom={c.tom} aria-label={`${c.tema}, ${c.tom}: ${c.texto}`}>
                <b>{c.tema}</b><span>{canaisNoTopo && c.canal && <em className={m.canalTag}>{c.canal}</em>}{c.texto}</span>
              </li>
            ))}
          </ul>
        )}
        {um && um.n_inteiras > 0 && <div className={m.heroNumeros} data-junto={t.conclusoes.length > 0}><Numeros c={um} ant={ant} /></div>}
      </section>

      {varios && (
        <Secao titulo="Canais lado a lado" sub={r.canais.some(c => c.tipo) ? "a mediana do tipo principal de cada um" : "a live típica de cada um (mediana)"}>
          <div className={s.rolar}>
            <table className={s.tabela}>
              <thead>
                <tr>
                  <th>Canal</th><th className={s.n}>Lives</th>
                  {NUMEROS.map(x => <th key={x.chave} className={s.n}>{x.k.replace(" de espectadores", "").replace("Visualizações", "Views")}</th>)}
                  {comparou && <th>Contra {ant}</th>}
                </tr>
              </thead>
              <tbody>
                {r.canais.map(c => (
                  <tr key={c.canal_id}>
                    <td className={m.live}><a href={`#canal-${c.canal_id}`}>{c.canal}</a>{c.tipo && <small>{tipica(c)}</small>}</td>
                    <td className={s.n}>{c.n}</td>
                    {NUMEROS.map(x => <td key={x.chave} className={s.n}>{c.medianas[x.chave] == null ? "—" : fmtDe(x.chave)(c.medianas[x.chave]!)}</td>)}
                    {comparou && <td>{c.selo ? <span className={m.seloPeq} data-tom={c.selo.tom}>{SETA[c.selo.tom]} {c.selo.rotulo}</span> : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Secao>
      )}

      {r.canais.map(c => <Canal key={c.canal_id} c={c} r={r} varios={varios} publico={publico} />)}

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
