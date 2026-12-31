// Início (07/12/2026, v3): a lista das lives da conta pela ordem do tempo:
// no ar agora, as que acabaram de acontecer e as próximas 24 h, com atalhos
// para o que mais se faz no app. Absorveu o antigo "Ao vivo": relê sozinho.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { Agenda, Canal, ItemAgenda, ListaCanais, MesItem, Plano, RelatorioItem } from "../api/types";
import { useCrumbs, useShell } from "../components/AppLayout";
import { BotaoColetar } from "../components/Coleta";
import { LinkModal } from "../components/ModaisCanal";
import { AcompanharModal } from "../components/AcompanharCanal";
import { ConectarModal } from "../components/ConectarCanal";
import { diaCapacidade, horaAprox, pctDia, renovaAs, rotuloDia, situacaoDia, usoDaLive } from "../components/Capacidade";
import { avisarCreditos } from "../components/Creditos";
import { Pico } from "../components/Pico";
import { CHIP, chipDa } from "../lib/estados";
import type { Chip } from "../lib/estados";
import { compacto, duracao, falta, ha, hora, n, nomeLive } from "../lib/format";
import { abrirFama } from "../components/Fama";
import { useSessao } from "../state/sessao";
import { useSaude } from "../state/saude";
import s from "./v2.module.css";
import h from "./inicio.module.css";
import { EsqInicio } from "../components/Esqueleto";
import { BotaoMagnetico } from "../components/BotaoMagnetico";
import { BotaoProgresso, mostrarPronto, type Fase } from "../components/BotaoProgresso";

const RELER_MS = 30_000;
const DIA_MS = 86_400_000;
const MAX_PROXIMAS = 8;

function saudacao(tz: string) {
  const hr = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date()));
  return hr < 12 ? "Bom dia" : hr < 18 ? "Boa tarde" : "Boa noite";
}

function hoje(tz: string) {
  const t = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function dataLocal(quando: string | number, tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(quando));
}

/** "Hoje", "Ontem" ou "sáb 05/12", no fuso da conta. */
function diaDe(iso: string, tz: string) {
  const d = dataLocal(iso, tz);
  if (d === dataLocal(Date.now(), tz)) return "Hoje";
  if (d === dataLocal(Date.now() - DIA_MS, tz)) return "Ontem";
  return new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: tz }).replace(".", "").replace(",", "");
}

/** "21:00" hoje; "ter 00:00" em outro dia. */
function quandoComeca(iso: string, tz: string) {
  const outroDia = dataLocal(iso, tz) !== dataLocal(Date.now(), tz);
  const dia = new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", timeZone: tz }).replace(".", "");
  return `${outroDia ? dia + " " : ""}${hora(iso, tz)}`;
}

function Selo({ ch, vivo }: { ch: Chip; vivo?: boolean }) {
  return (
    <span className={h.selo} style={{ background: ch.bg, borderColor: ch.border, color: ch.ink }}>
      {vivo && <i style={{ background: ch.accent }} />}{ch.label}
    </span>
  );
}

/** Uma linha das três listas: quando, qual live, a situação, os números e o que fazer. */
function Linha({ id, quando, sub, titulo, canal, selo, meta, children }: {
  id: string; quando: string; sub?: string; titulo: string | null; canal: string; selo: ReactNode; meta: ReactNode; children?: ReactNode;
}) {
  const nav = useNavigate();
  const ir = () => nav(`/yt/lives/${id}`);
  return (
    <div className={h.linha} role="link" tabIndex={0} onClick={ir} onKeyDown={e => e.key === "Enter" && e.target === e.currentTarget && ir()}>
      <div className={h.quando}><b className="tnum">{quando}</b>{sub && <span>{sub}</span>}</div>
      <div className={h.tit}><b>{nomeLive(titulo)}</b><span>{canal}</span></div>
      <div className={h.seloCol}>{selo}</div>
      <div className={h.meta}>{meta}</div>
      <div className={h.acao} onClick={e => e.stopPropagation()}>{children}</div>
    </div>
  );
}

function Passo({ n: num, feito, atual, titulo, texto }: { n: number; feito: boolean; atual: boolean; titulo: string; texto: string }) {
  return (
    <li className={`${h.passo} ${feito ? h.feito : ""} ${atual ? h.atual : ""}`}>
      <span className={h.passoNum} aria-label={feito ? "feito" : undefined}>{feito ? "✓" : num}</span>
      <div className={h.passoCorpo}><b>{titulo}</b><span>{texto}</span></div>
    </li>
  );
}

const ICONES = {
  mais: <path d="M9 3.5v11M3.5 9h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  link: <path d="M7.5 10.5l3-3M6.2 8.3L4.8 9.7a2.5 2.5 0 0 0 3.5 3.5l1.4-1.4M11.8 9.7l1.4-1.4a2.5 2.5 0 0 0-3.5-3.5L8.3 6.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
  comparar: <path d="M4 14.5V9M9 14.5V4M14 14.5v-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  fama: <path d="M3 4h12v7.5H9l-3.5 3v-3H3z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />,
};
const Icone = ({ i }: { i: keyof typeof ICONES }) => <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden>{ICONES[i]}</svg>;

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
  // o relatório do mês chega sozinho no dia 1º: avisa até a conta abrir
  const meses = useApi<{ relatorios: MesItem[] }>(temFama ? "/relatorios-mes" : null);
  const mesNovo = meses.dados?.relatorios.find(x => !x.visto);
  const [add, setAdd] = useState(false);
  const [reconectar, setReconectar] = useState<Canal | null>(null);
  const [porLink, setPorLink] = useState(false);
  const [gerando, setGerando] = useState("");
  const [fase, setFase] = useState<Fase>("parado");
  const [erroRel, setErroRel] = useState<{ id: string; msg: string } | null>(null);
  const { recarregar: reler } = agenda;
  useEffect(() => {
    const t = window.setInterval(reler, RELER_MS);
    return () => window.clearInterval(t);
  }, [reler]);
  const recarregar = () => { agenda.recarregar(); lista.recarregar(); plano.recarregar(); };

  const tz = conta.tz;
  const dados = agenda.dados;
  const proximas = dados?.proximas ?? [];
  const limite = dados?.limite ?? 10000;
  const coletas = saude?.coletas ?? [];
  const porId = new Map(coletas.map(c => [c.id, c]));

  // no ar: as acompanhadas primeiro, depois as que estão no ar sem acompanhar
  const noAr = proximas.filter(l => l.estado === "no_ar" || l.ao_vivo);
  const acompanhando = (l: ItemAgenda) => l.estado === "no_ar" || porId.has(l.id);
  const doAr = [...noAr.filter(acompanhando), ...noAr.filter(l => !acompanhando(l))];
  // coleta de pé de live que a agenda não lista
  const soNoServico = coletas.filter(c => !noAr.some(l => l.id === c.id));

  const acabaram = (dados?.recentes ?? []).slice(0, 3);
  const relDe = new Map((rels.dados?.relatorios ?? []).map(r => [r.video_id, r]));

  const ate = Date.now() + DIA_MS;
  const em24h = proximas.filter(l => !(l.estado === "no_ar" || l.ao_vivo) && l.agendada_para && new Date(l.agendada_para).getTime() <= ate);
  const passa = (dados?.cota ?? []).find(d => d.total > d.limite);
  // a capacidade de hoje acabou: nada de hoje cabe mais, marcada ou não
  const acabouHoje = !!passa && situacaoDia(passa).tipo === "acabou";
  const cabeNoDia = (l: ItemAgenda) =>
    acabouHoje && l.agendada_para && diaCapacidade(l.agendada_para) === passa!.dia ? "nao" as const : l.coletar ? l.cabe : undefined;

  const canais = lista.dados?.canais ?? [];
  const pausa = !!saude && !saude.servico.de_pe && !saude.servico.ligando;
  const nome = acesso?.usuario ? acesso.usuario.charAt(0).toUpperCase() + acesso.usuario.slice(1) : "";
  const novo = !!dados && dados.ouvidas === 0;
  const passos = [canais.length > 0, proximas.some(l => l.coletar || l.estado === "no_ar"), false];
  const atual = passos.indexOf(false);

  const gerar = async (id: string) => {
    setGerando(id); setFase("fazendo"); setErroRel(null);
    try {
      const r = await api<{ id: number }>(`/lives/${encodeURIComponent(id)}/relatorios`, { method: "POST" });
      avisarCreditos();
      setFase("pronto");
      await mostrarPronto();
      nav(`/yt/relatorios/${r.id}`);
    } catch (e) { setErroRel({ id, msg: (e as Error).message }); setGerando(""); }
  };

  if (!dados && !agenda.erro) return <EsqInicio />;

  return (
    <div className={`${s.pagina} ${h.pagina} cascata`}>
      <div className={h.ola}>
        <span>{hoje(tz)}</span>
        <h1>{novo ? "Boas-vindas à Lively" : `${saudacao(tz)}${nome ? `, ${nome}` : ""}`}</h1>
      </div>

      <div className={h.rapido} role="group" aria-label="Atalhos">
        <BotaoMagnetico className="botao-escuro" onClick={() => setAdd(true)}><Icone i="mais" />Acompanhar canal</BotaoMagnetico>
        <button type="button" className="botao-claro" onClick={() => setPorLink(true)}><Icone i="link" />Acompanhar live pelo link</button>
        <button type="button" className="botao-claro" onClick={() => nav("/yt/comparar")} disabled={(dados?.ouvidas ?? 0) < 2}><Icone i="comparar" />Comparar lives</button>
        {temFama && <button type="button" className="botao-claro" onClick={abrirFama}><Icone i="fama" />Perguntar à Fama</button>}
      </div>

      {pausa && (
        <section className={`${s.cartao} ${h.pausa}`}>
          <i className={h.pontoAmb} />
          <span><b>A Lively está em pausa.</b> Nenhuma live é acompanhada até ela voltar.</span>
          {admin && <button type="button" className="botao-escuro" onClick={abrirServico}>Ligar</button>}
        </section>
      )}

      {canais.filter(c => c.conexao?.estado === "vencida").map(c => (
        <section key={c.id} className={`${s.cartao} ${h.pausa}`}>
          <i className={h.pontoAmb} />
          <span><b>A conexão de {c.nome} com o YouTube venceu.</b></span>
          <button type="button" className="botao-escuro" onClick={() => setReconectar(c)}>Conectar de novo</button>
        </section>
      ))}

      {mesNovo && (
        <section className={`${s.cartao} ${h.pausa}`} aria-label="Relatório do mês">
          <span><b>O relatório de {mesNovo.rotulo} chegou.</b> {mesNovo.lives} {mesNovo.lives === 1 ? "live" : "lives"} de {mesNovo.canais.join(", ")}.</span>
          <Link to={`/yt/relatorios/mes/${mesNovo.mes}`} className="botao-escuro">Abrir</Link>
        </section>
      )}

      {novo && (
        <section className={s.cartao} aria-label="Primeiros passos">
          <div className={h.cab}><h2>Primeiros passos</h2><span className={h.dir}>{passos.filter(Boolean).length} de 3</span></div>
          <ol className={h.passos}>
            <Passo n={1} feito={passos[0]} atual={atual === 0} titulo="Acompanhe um canal" texto="Busque pelo nome ou cole o @. A Lively passa a seguir a agenda dele." />
            <Passo n={2} feito={passos[1]} atual={atual === 1} titulo="Marque as lives que quer acompanhar" texto="Ligue “Acompanhar” nas próximas lives, aqui embaixo ou na Agenda." />
            <Passo n={3} feito={passos[2]} atual={atual === 2} titulo="Abra a primeira live acompanhada" texto="Quando ela acabar, aparece em Acabaram de acontecer, com os números dela." />
          </ol>
        </section>
      )}

      {(doAr.length > 0 || soNoServico.length > 0) && (
        <section className={s.cartao} aria-label="No ar agora">
          <div className={h.cab}>
            <i className={h.pontoVermelho} />
            <h2>No ar agora</h2>
            <span className={h.sub}>{doAr.length + soNoServico.length} {doAr.length + soNoServico.length === 1 ? "live" : "lives"}</span>
          </div>
          {doAr.map(l => {
            const c = porId.get(l.id);
            const desde = c?.desde || l.coleta_inicio || l.inicio || l.detectada_em;
            const sim = acompanhando(l);
            return (
              <Linha key={l.id} id={l.id} quando={ha(desde)} sub={desde ? `desde ${hora(desde, tz)}` : undefined}
                titulo={l.titulo} canal={l.canal + (l.avulsa ? " · pelo link" : "")}
                selo={<Selo ch={sim ? CHIP.no_ar : chipDa(l)} vivo={sim} />}
                meta={sim
                  ? <><Pico l={l} formato={compacto} agora /><br />{n(l.mensagens)} {l.mensagens === 1 ? "mensagem" : "mensagens"}</>
                  : usoDaLive(l.custo, acabouHoje ? "nao" : undefined, limite).texto || null}>
                {sim
                  ? <Link to={`/yt/lives/${l.id}`} className="botao-claro">Abrir</Link>
                  : <BotaoColetar l={l} mudou={agenda.recarregar} />}
              </Linha>
            );
          })}
          {soNoServico.map(c => (
            <Linha key={c.id} id={c.id} quando={ha(c.desde)} sub={`desde ${hora(c.desde, tz)}`} titulo={c.titulo} canal={c.canal}
              selo={<Selo ch={CHIP.no_ar} vivo />} meta={null}>
              <Link to={`/yt/lives/${c.id}`} className="botao-claro">Abrir</Link>
            </Linha>
          ))}
        </section>
      )}

      <section className={s.cartao} aria-label="Acabaram de acontecer">
        <div className={h.cab}>
          <h2>Acabaram de acontecer</h2>
          {acabaram.length > 0 && <div className={h.dir}><Link to="/yt/acervo" className={h.mais}>Ver todas no Acervo →</Link></div>}
        </div>
        {acabaram.length === 0 ? <div className={h.vazio}>Nenhuma live acompanhada ainda.</div> : acabaram.map(l => {
          const ini = l.inicio || l.agendada_para;
          const rel = relDe.get(l.id);
          return (
            <Linha key={l.id} id={l.id} quando={ini ? diaDe(ini, tz) : "—"}
              sub={ini ? `${hora(ini, tz)}${l.duracao_s ? ` · ${duracao(l.duracao_s)}` : ""}` : undefined}
              titulo={l.titulo} canal={l.canal + (l.avulsa ? " · pelo link" : "")}
              selo={<Selo ch={chipDa(l)} />}
              meta={<><Pico l={l} formato={compacto} /><br />{n(l.mensagens)} {l.mensagens === 1 ? "mensagem" : "mensagens"}</>}>
              {erroRel?.id === l.id && <span className={h.erro}>{erroRel.msg}</span>}
              {temFama && rels.dados && (rel
                ? <Link to={`/yt/relatorios/${rel.id}`} className="botao-claro">Ver relatório</Link>
                : <BotaoProgresso fase={gerando === l.id ? fase : "parado"} className="botao-claro" onClick={() => gerar(l.id)} disabled={!!gerando}>Gerar relatório</BotaoProgresso>)}
              <Link to={`/yt/lives/${l.id}`} className="botao-claro">Abrir</Link>
            </Linha>
          );
        })}
      </section>

      <section className={s.cartao} aria-label="Próximas 24 horas">
        <div className={h.cab}>
          <h2>Próximas 24 h</h2>
          <div className={h.dir}>
            <Link to="/yt/agenda" className={h.mais}>Ver a agenda inteira →</Link>
          </div>
        </div>
        {passa && (() => {
          const st = situacaoDia(passa);
          return (
            <div className={h.aviso}>
              {st.tipo === "acabou"
                ? `A capacidade de hoje acabou às ${hora(st.quando, tz)}. Até as ${renovaAs(tz)}, as lives marcadas ficam de fora.`
                : `${rotuloDia(passa.dia)}: ${pctDia(passa.total, passa.limite)} da capacidade, não cabe${st.quando ? `. Pelo previsto, as lives depois das ${horaAprox(st.quando, tz)} ficam de fora` : ""}. Desligue alguma antes de ela começar.`}
            </div>
          );
        })()}
        {em24h.length === 0
          ? <div className={h.vazio}>{canais.length === 0 ? "Nenhum canal acompanhado ainda." : "Nenhuma live nas próximas 24 h."}</div>
          : em24h.slice(0, MAX_PROXIMAS).map(l => (
            <Linha key={l.id} id={l.id} quando={quandoComeca(l.agendada_para!, tz)} sub={falta(l.agendada_para)}
              titulo={l.titulo} canal={l.canal + (l.avulsa ? " · pelo link" : "")}
              selo={<Selo ch={chipDa(l)} />}
              meta={usoDaLive(l.custo, cabeNoDia(l), limite).texto || null}>
              <BotaoColetar l={l} mudou={agenda.recarregar} />
            </Linha>
          ))}
        {em24h.length > MAX_PROXIMAS && (
          <Link to="/yt/agenda" className={h.resto}>Mais {em24h.length - MAX_PROXIMAS} nas próximas 24 h, na Agenda →</Link>
        )}
      </section>

      {porLink && <LinkModal fechar={() => setPorLink(false)} marcada={id => { setPorLink(false); nav(`/yt/lives/${id}`); }} />}
      {add && <AcompanharModal fechar={() => setAdd(false)} adicionado={recarregar} />}
      {reconectar && <ConectarModal canal={reconectar} fechar={() => setReconectar(null)} />}
    </div>
  );
}
