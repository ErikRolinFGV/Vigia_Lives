// A história da live (20/12/2026): o que esta página é, os links em volta
// numa linha do tempo e o que aconteceu, em ordem. O canal pode reaproveitar
// um link (trocar o que passa no mesmo vídeo), passar o mesmo conteúdo em dois
// links ao mesmo tempo (dois chats) e ter outras lives no ar; a Lively pode
// parar de acompanhar no meio. Antes era uma caixa de links com legenda de
// cores ("mesma cor = mesmo conteúdo · tracejado = …") que nem o Erik lia.
import type React from "react";
import { Link } from "react-router-dom";
import type { LinkMapa, LiveDetalhe } from "../api/types";
import { apelido, duracao, hora, nomeLink, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import h from "./Historia.module.css";

const pilula = {
  fontSize: 13, fontWeight: 600, color: "var(--ink2)", border: "1px solid var(--line2)", borderRadius: 4,
  padding: "6px 12px", background: "var(--surface)", textDecoration: "none", whiteSpace: "nowrap" as const,
};

/** Abre a live (no minuto do trecho, se for um) em outra aba. */
export function BotaoYouTube({ url }: { url: string }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" style={pilula} title="Abre o vídeo no YouTube em outra aba">Assistir no YouTube ↗</a>;
}

type Trecho = LinkMapa["trechos"][number];
type Papel = "este" | "mesmo" | "outra";
type Evento = { t: number; tipo: "link" | "parte" | "lively" | "pausa" | "mesmo" | "outra" | "fim"; texto: React.ReactNode; agora?: boolean; ordem: number };

const SEM_COLETA = ["perdida", "nao_escolhida", "privada"];
const MIN = 60_000;

const ms = (iso: string | null | undefined, padrao: number) => (iso ? new Date(iso).getTime() : padrao);
const conteudo = (t: Trecho) => t.conteudo || t.nucleo || t.id;

/** Como o link foi acompanhado, em palavras (vale para "link" e para "live"). */
function situacao(trechos: Trecho[]): string {
  const est = trechos.map(t => t.estado);
  if (est.includes("no_ar")) return "acompanhando agora";
  if (est.every(e => e === "privada")) return "no privado: só o canal via";
  if (est.every(e => e === "coletada")) return "a Lively acompanhou tudo";
  if (est.some(e => e === "coletada" || e === "parcial")) return "a Lively acompanhou uma parte";
  return "sem acompanhar";
}

/** Os intervalos em que a Lively acompanhou o link, juntando as partes. */
function cobertura(trechos: Trecho[]): [number, number][] {
  const iv = trechos.flatMap(t => (t.coletado ?? []).map(([a, b]) => [ms(a, 0), ms(b, 0)] as [number, number])).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of iv) {
    const u = out[out.length - 1];
    if (u && a - u[1] <= MIN) u[1] = Math.max(u[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function HistoriaLive({ live, ajustar }: { live: LiveDetalhe; ajustar?: () => void }) {
  const { conta } = useSessao();
  const tz = conta.tz;
  const links = live.links ?? [];
  if (!links.length) return null;
  const agora = Date.now();
  const proprio = links[0];
  const varios = proprio.trechos.length > 1;
  const inteiro = varios && !live.trecho;
  const meu = proprio.trechos.find(t => t.id === live.id);
  const ini = ms(proprio.inicio, agora);
  const fim = proprio.fim ? ms(proprio.fim, agora) : null;
  const fimRef = fim ?? agora;
  const quando = (t: number) => hora(new Date(t).toISOString(), tz);

  // o conteúdo desta página: a parte dela ou, no link inteiro, todas
  const meus = new Set((inteiro || !meu ? proprio.trechos : [meu]).map(conteudo));
  const doLink = new Set(proprio.trechos.map(conteudo));
  const outros = links.slice(1);
  const mesmos = outros.filter(l => l.trechos.some(t => doLink.has(conteudo(t))));
  const outras = outros.filter(l => !mesmos.includes(l));

  // o que a Lively acompanhou deste link, e onde parou
  const cob = cobertura(proprio.trechos);
  const lacunas: [number, number | null][] = [];
  cob.forEach((c, i) => { if (i < cob.length - 1) lacunas.push([c[1], cob[i + 1][0]]); });
  if (cob.length && !proprio.trechos.some(t => t.estado === "no_ar") && fimRef - cob[cob.length - 1][1] > 2 * MIN)
    lacunas.push([cob[cob.length - 1][1], null]);
  const tem = varios || outros.length > 0 || lacunas.length > 0 || (cob.length > 0 && cob[0][0] - ini > 2 * MIN);
  if (!tem) return null;

  const capacidade = (live.sem_capacidade ?? []).map(x => ms(x, 0));
  const motivo = (de: number) => (capacidade.some(c => c >= de - 5 * MIN && c <= de + 15 * MIN) ? ": a capacidade do dia acabou" : "");

  // ---- o que aconteceu, em ordem
  const eventos: Evento[] = [];
  const ev = (t: number, tipo: Evento["tipo"], texto: React.ReactNode, extra: Partial<Evento> = {}) =>
    eventos.push({ t, tipo, texto, ordem: eventos.length, ...extra });
  const comecouJunto = cob.length > 0 && cob[0][0] - ini <= 2 * MIN;
  ev(ini, "link", <>{varios ? "O link entrou" : "Entrou"} no ar como <b>{nomeLink(proprio.comecou_como, 48)}</b>{comecouJunto ? ", e a Lively começou a acompanhar." : "."}</>);
  if (cob.length && !comecouJunto) ev(cob[0][0], "lively", "A Lively começou a acompanhar.");
  for (const t of proprio.trechos) {
    if (!t.n || t.n < 2) continue;
    ev(ms(t.inicio, agora), "parte", <>A live mudou: começa a {t.n}ª parte, <b>“{apelido(nomeLive(t.titulo, 1), 48)}”</b>.
      {t.id === live.id ? " É esta página." : <Link className={h.abrir} to={`/yt/lives/${encodeURIComponent(t.id)}`}>Abrir</Link>}</>);
  }
  if (lacunas.length <= 3) {
    for (const [de, ate] of lacunas) {
      ev(de, "pausa", <>A Lively parou de acompanhar{motivo(de)}.</>);
      if (ate != null) ev(ate, "lively", "A Lively voltou a acompanhar.");
    }
  } else {
    const soma = lacunas.reduce((s, [de, ate]) => s + ((ate ?? fimRef) - de), 0);
    ev(lacunas[0][0], "pausa", <>A Lively ficou sem acompanhar em {lacunas.length} momentos, somando {duracao(soma / 1000)}.</>);
  }
  for (const l of mesmos) {
    const a = ms(l.inicio, agora), b = l.fim ? ms(l.fim, agora) : agora;
    const junto = Math.min(b, fimRef) - Math.max(a, ini) > MIN;
    const privado = l.trechos.every(t => t.estado === "privada");
    const sem = l.trechos.every(t => SEM_COLETA.includes(t.estado));
    const abrir = <Link className={h.abrir} to={`/yt/lives/${encodeURIComponent(l.trechos[0].id)}`}>Abrir</Link>;
    ev(a, "mesmo", privado
      ? <>O mesmo conteúdo foi aberto também em outro link, no privado: só o canal via, sem chat do público.{abrir}</>
      : junto
        ? <>O mesmo conteúdo entrou no ar também em outro link, {sem ? "que não foi acompanhado" : "também acompanhado"}: <b>dois chats ao mesmo tempo</b>, cada um com o próprio público.{abrir}</>
        : <>O mesmo conteúdo passou também em outro link, {a < ini ? "antes" : "depois"}.{abrir}</>);
  }
  for (const l of outras) {
    const a = ms(l.inicio, agora);
    if (a > ini && a < fimRef) ev(a, "outra", <>Outra live do canal entrou no ar: {nomeLink(l.comecou_como, 44)}.</>);
  }
  if (fim) ev(fim, "fim", "Saiu do ar.");
  else ev(agora, "fim", "Continua no ar.", { agora: true });
  eventos.sort((x, y) => x.t - y.t || x.ordem - y.ordem);

  // ---- o que esta página é
  let frase: React.ReactNode = null;
  if (live.trecho && meu) {
    frase = <>Esta página é a <b>{live.trecho.n}ª de {proprio.trechos.length} partes</b> do link {nomeLink(proprio.comecou_como)}: os números contam só {meu.fim ? `das ${hora(meu.inicio, tz)} às ${hora(meu.fim, tz)}` : `a partir das ${hora(meu.inicio, tz)}`}.</>;
  } else if (inteiro) {
    frase = <>Esta página é o <b>link inteiro</b>, com {proprio.trechos.length} partes; cada parte tem números e relatório próprios.</>;
  }
  const simultaneas = outras.length
    ? <>{frase ? " " : ""}Ao mesmo tempo, o canal tinha {outras.length === 1 ? "mais 1 live" : `mais ${outras.length} lives`} no ar.</> : null;
  const fora = mesmos.some(l => l.trechos.some(t => t.estado === "perdida" || t.estado === "nao_escolhida")
    && Math.min(l.fim ? ms(l.fim, agora) : agora, fimRef) - Math.max(ms(l.inicio, agora), ini) > MIN);

  // ---- a linha do tempo
  const linhas: { l: LinkMapa; papel: Papel }[] = [
    { l: proprio, papel: "este" }, ...mesmos.map(l => ({ l, papel: "mesmo" as const })), ...outras.map(l => ({ l, papel: "outra" as const })),
  ];
  const todos = links.flatMap(l => l.trechos);
  const t0 = Math.min(...todos.map(t => ms(t.inicio, agora)));
  const t1 = Math.max(...todos.map(t => ms(t.fim, agora)));
  const span = Math.max(t1 - t0, MIN);
  const x = (v: number) => ((v - t0) / span) * 100;
  const passo = (span > 10 * 3600e3 ? 3 : span > 5 * 3600e3 ? 2 : 1) * 3600e3;
  const marcas: number[] = [];
  for (let t = Math.ceil(t0 / passo) * passo; t <= t1; t += passo) marcas.push(t);
  const algumNoAr = todos.some(t => !t.fim);
  const papelNome: Record<Papel, string> = { este: varios ? "Este link" : "Esta live", mesmo: "Outro link · mesmo conteúdo", outra: "Outra live do canal" };

  return (
    <section className={h.caixa} aria-label="História da live">
      <div className={h.cab}>
        <h2>História da live</h2>
        <div className={h.cabAcoes}>
          {live.trecho && <Link to={`/yt/lives/${encodeURIComponent(proprio.video_id)}`} className={h.pilula}>Link inteiro</Link>}
          {varios && ajustar && <button type="button" onClick={ajustar} className={h.pilula}>Ajustar quando a live mudou</button>}
        </div>
      </div>

      {(frase || simultaneas) && <p className={h.resumo}>{frase}{simultaneas}</p>}
      {fora && (
        <div className={h.alerta}>
          <b>Parte do público pode estar fora destes números.</b> O mesmo conteúdo passou, ao mesmo tempo, em outro link que não foi acompanhado: quem assistiu e escreveu por lá não entra nesta página.
        </div>
      )}

      <div className={h.faixas}>
        {linhas.map(({ l, papel }) => (
          <div key={l.video_id} className={`${h.linha} ${papel === "outra" ? h.outra : ""}`}>
            <div className={h.rotulo}>
              <div className={h.papel} data-este={papel === "este" || undefined}>{papelNome[papel]}</div>
              <div className={h.sit} title={l.comecou_como ?? ""}>
                {papel === "outra" ? apelido(nomeLive(l.comecou_como, 1), 30) : `${papel === "este" && varios ? `${l.trechos.length} partes · ` : ""}${situacao(l.trechos)}`}
              </div>
            </div>
            <div className={h.trilho}>
              {algumNoAr && <i className={h.agora} style={{ left: `${x(agora)}%` }} title="agora" />}
              {l.trechos.map(t => <Bloco key={t.id} t={t} live={live} papel={papel} inteiro={inteiro} meus={meus} x={x} agora={agora} tz={tz} />)}
            </div>
          </div>
        ))}
        <div className={h.linha}>
          <div />
          <div className={h.eixo}>
            {marcas.map(t => <span key={t} style={{ left: `${x(t)}%` }}>{quando(t)}</span>)}
          </div>
        </div>
      </div>

      <ol className={h.eventos} aria-label="O que aconteceu">
        {eventos.map((e, i) => (
          <li key={i} data-tipo={e.tipo}>
            <time>{e.agora ? "agora" : quando(e.t)}</time>
            <i className={h.ponto} aria-hidden />
            <span>{e.texto}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Uma parte de um link na linha do tempo: cheia onde a Lively acompanhou, riscada onde não. */
function Bloco({ t, live, papel, inteiro, meus, x, agora, tz }: {
  t: Trecho; live: LiveDetalhe; papel: Papel; inteiro: boolean; meus: Set<string>; x: (v: number) => number; agora: number; tz: string;
}) {
  const a0 = ms(t.inicio, agora), a1 = ms(t.fim, agora);
  const esq = x(a0), larg = Math.max(x(a1) - esq, 0.8);
  const dur = Math.max(a1 - a0, 1);
  const semColeta = SEM_COLETA.includes(t.estado);
  const partes = !semColeta && t.coletado?.length ? t.coletado.map(([i, f]) => [ms(i, agora), ms(f, agora)] as [number, number]) : null;
  const atual = t.id === live.id || (inteiro && papel === "este");
  const quando = `${hora(t.inicio, tz)}–${t.fim ? hora(t.fim, tz) : "agora"}`;
  const nome = apelido(nomeLive(t.titulo, 1), 40);
  // o maior pedaço sem acompanhar, para escrever isso nele quando cabe
  let maior: [number, number] | null = null;
  if (papel === "este" && !semColeta) {
    let c = a0;
    for (const [i, f] of [...(partes ?? []), [a1, a1] as [number, number]]) {
      if (i - c > (maior ? maior[1] - maior[0] : 0)) maior = [c, i];
      c = Math.max(c, f);
    }
  }
  // escrito só quando o pedaço é largo o bastante na linha do tempo. O nome da parte vem
  // sempre primeiro: se o pedaço começa depois dele, o nome para antes e o aviso vai no
  // começo do pedaço; se começa junto com a parte, o aviso vai no fim do pedaço.
  const largSem = maior ? ((maior[1] - maior[0]) / dur) * larg : 0;
  const ini = maior ? ((maior[0] - a0) / dur) * 100 : 0;
  const noComeco = ini <= 12;
  const corte = maior && !noComeco && largSem >= 10 ? ini : null;
  const noFim = maior && noComeco && largSem >= 18 ? ((a1 - maior[1]) / dur) * 100 : null;
  const acompanhou = partes ? ` · acompanhada ${partes.map(([i, f]) => `${hora(new Date(i).toISOString(), tz)}–${hora(new Date(f).toISOString(), tz)}`).join(", ")}` : "";
  return (
    <Link to={`/yt/lives/${encodeURIComponent(t.id)}`} className={h.bloco}
      data-meu={meus.has(conteudo(t)) || undefined} data-atual={atual || undefined} data-sem={semColeta || !!partes || undefined}
      style={{ left: `${esq}%`, width: `${larg}%` }}
      aria-label={`${t.n ? `${t.n}ª parte, ` : ""}${nome}, ${quando}${semColeta ? ", sem acompanhar" : ""}`}
      title={`${t.n ? `${t.n}ª parte · ` : ""}${nome} · ${quando}${semColeta ? (t.estado === "privada" ? " · no privado" : " · sem acompanhar") : acompanhou}`}>
      {partes?.map(([i, f]) => (
        <span key={i} aria-hidden className={h.coberto} style={{ left: `${((i - a0) / dur) * 100}%`, width: `${((f - i) / dur) * 100}%` }} />
      ))}
      {larg > 9 && (
        <span className={h.nome} style={corte != null ? { maxWidth: `calc(${corte}% - 10px)` } : undefined}>{t.n && papel === "este" ? `${t.n}ª · ` : ""}{nome}</span>
      )}
      {corte != null && <span aria-hidden className={h.semRotulo} style={{ left: `calc(${corte}% + 6px)` }}>sem acompanhar</span>}
      {noFim != null && <span aria-hidden className={h.semRotulo} style={{ right: `calc(${noFim}% + 6px)` }}>sem acompanhar</span>}
    </Link>
  );
}
