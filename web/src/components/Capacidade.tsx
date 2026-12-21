// A capacidade do dia, em % para todas as contas (07/12/2026). O limite do
// YouTube é um só para todas as contas e renova à meia-noite do Pacífico; as
// lives de outras contas entram somadas, sem nome.
// 20/12/2026: a barra marca o limite do dia, e o que passa dele fica riscado
// de vermelho; o painel diz quando a capacidade acabou ou deve acabar e quais
// lives ficam de fora. Antes, com 123%, a barra cheia parecia caber tudo.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Cabe, CotaDia } from "../api/types";
import { hora, n } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./Capacidade.module.css";
import { Contador } from "./Contador";

const PACIFICO = "America/Los_Angeles";
const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: PACIFICO, year: "numeric", month: "2-digit", day: "2-digit" });

/** O dia de capacidade de um instante: a data no Pacífico ("2026-12-07"). */
export function diaCapacidade(quando: string | number | Date = Date.now()): string {
  return fmtDia.format(new Date(quando));
}

function somaDias(dia: string, k: number) {
  const d = new Date(dia + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + k);
  return d.toISOString().slice(0, 10);
}

/** A hora em que a capacidade renova, no fuso da conta: "5h" (ou "4h" no horário de verão dos EUA). */
export function renovaAs(tz: string): string {
  const amanha = somaDias(diaCapacidade(), 1);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: PACIFICO, timeZoneName: "shortOffset" })
    .formatToParts(new Date(amanha + "T12:00:00Z")).find(p => p.type === "timeZoneName")?.value ?? "GMT-8";
  const h = Number(/GMT([+-]\d+)/.exec(off)?.[1] ?? -8);
  const meiaNoite = Date.UTC(+amanha.slice(0, 4), +amanha.slice(5, 7) - 1, +amanha.slice(8, 10), -h);
  return `${Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: tz }).format(meiaNoite))}h`;
}

/** "Hoje", "Amanhã", "Qua, 09/12". */
export function rotuloDia(dia: string, hoje = diaCapacidade()): string {
  if (dia === hoje) return "Hoje";
  if (dia === somaDias(hoje, 1)) return "Amanhã";
  const t = new Date(dia + "T12:00:00Z").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Parte da capacidade do dia, em %: "<1%" quando é pouco mas não zero. */
export function pctDia(unidades: number, limite: number): string {
  if (unidades <= 0) return "0%";
  const p = (unidades / limite) * 100;
  return p < 1 ? "<1%" : `${Math.round(p)}%`;
}

/** A hora prevista, arredondada a 5 min: é estimativa, não relógio. */
export function horaAprox(iso: string, tz: string): string {
  const t = Math.round(new Date(iso).getTime() / 300_000) * 300_000;
  return hora(new Date(t).toISOString(), tz);
}

type Chave = "usado" | "agora" | "suas" | "outras" | "agenda";
export type Partes = Record<Chave, number> & { total: number; limite: number };

export function partes(d: CotaDia): Partes {
  // as lives de outras contas chegam sem id
  const suas = d.lives.filter(l => l.id).reduce((t, l) => t + l.custo, 0);
  return { usado: d.gasto, agora: d.em_curso, suas, outras: d.estimado - suas, agenda: d.agenda, total: d.total, limite: d.limite };
}

/**
 * acabou: a capacidade de hoje já acabou (quando: a hora); passa: as marcadas
 * não cabem (quando: a hora prevista em que ela acaba, se dá para prever).
 */
export type Situacao = { tipo: "folga" | "limite" | "passa" | "acabou"; quando: string | null };

export function situacaoDia(d: CotaDia): Situacao {
  if (d.esgotou_em) return { tipo: "acabou", quando: d.esgotou_em };
  if (d.total > d.limite) return { tipo: "passa", quando: d.acaba_em ?? null };
  return { tipo: d.total / d.limite >= 0.85 ? "limite" : "folga", quando: null };
}

const ORDEM: Chave[] = ["usado", "agora", "suas", "outras", "agenda"];

function nomes(todas: boolean): Record<Chave, string> {
  return {
    usado: "Já usado",
    agora: "Acompanhando agora, até o fim",
    suas: todas ? "Lives marcadas" : "Suas lives marcadas",
    outras: "Outras contas",
    agenda: "Leitura da agenda",
  };
}

/**
 * A barra vai até o maior entre o total e o limite. O traço vermelho é o fim
 * da capacidade do dia; o que vem depois dele (riscado) não cabe.
 */
export function BarraCapacidade({ d, legenda = true, todas = false }: { d: CotaDia; legenda?: boolean; todas?: boolean }) {
  const p = partes(d);
  const nome = nomes(todas);
  const escala = Math.max(p.total, p.limite);
  const itens = ORDEM.filter(k => p[k] > 0);
  const sobra = p.total - p.limite;
  const resumo = itens.map(k => `${nome[k]} ${pctDia(p[k], p.limite)}`).join(", ") + (sobra > 0 ? `. Não cabe: ${pctDia(sobra, p.limite)}` : "");
  return (
    <div className={s.capacidade}>
      <div className={s.barra} role="img" aria-label={`Capacidade do dia: ${pctDia(p.total, p.limite)}. ${resumo}`}>
        {itens.map(k => (
          <i key={k} className={s[k]} style={{ width: `${(p[k] / escala) * 100}%` }} title={`${nome[k]}: ${pctDia(p[k], p.limite)}`} />
        ))}
        {sobra > 0 && <b className={s.fora} style={{ left: `${(p.limite / escala) * 100}%` }} title={`Não cabe: ${pctDia(sobra, p.limite)}`} />}
      </div>
      {legenda && (
        <div className={s.legenda}>
          {itens.map(k => <span key={k}><i className={s[k]} />{nome[k]} <b>{pctDia(p[k], p.limite)}</b></span>)}
          {sobra > 0 && <span className={s.foraLegenda}><i />Não cabe <b>{pctDia(sobra, p.limite)}</b></span>}
        </div>
      )}
    </div>
  );
}

/** O que a situação pede de quem marca as lives; nada quando cabe. */
function aviso(d: CotaDia, st: Situacao, tz: string): string | null {
  const p = partes(d);
  if (st.tipo === "acabou") return p.suas + p.outras > 0 ? `Até as ${renovaAs(tz)}, as lives marcadas ficam de fora.` : null;
  if (st.tipo !== "passa") return null;
  return st.quando
    ? `Pelo previsto, as lives depois das ${horaAprox(st.quando, tz)} ficam de fora. Para caberem, desligue alguma antes de ela começar.`
    : "As lives marcadas passam da capacidade do dia. Desligue alguma antes de ela começar.";
}

/** A capacidade de um dia: quanto, se cabe, a barra e o que fazer. Na Agenda e na live marcada. */
export function PainelCapacidade({ d, tz, admin }: { d: CotaDia; tz: string; admin: boolean }) {
  const p = partes(d);
  const st = situacaoDia(d);
  const vermelho = st.tipo === "acabou" || st.tipo === "passa";
  const msg = aviso(d, st, tz);
  return (
    <div>
      <div className={s.topo}>
        {st.tipo === "acabou" ? <>
          <b className={`${s.grande} ${s.vermelho}`}>Acabou às {hora(st.quando, tz)}</b>
          <span className={s.sub}>volta às {renovaAs(tz)}</span>
        </> : <>
          <b className={`${s.grande} ${vermelho ? s.vermelho : ""}`}><Contador valor={p.total} formato={u => pctDia(u, p.limite)} /></b>
          <span className={s.sub}>da capacidade</span>
          <span className={`${s.status} ${vermelho ? s.vermelho : ""}`}>
            {st.tipo === "passa" ? (st.quando ? `Não cabe: acaba por volta das ${horaAprox(st.quando, tz)}` : "Não cabe") : st.tipo === "limite" ? "Cabe, no limite" : "Cabe com folga"}
          </span>
          <span className={s.sub} style={{ marginLeft: "auto" }}>{d.dia === diaCapacidade() ? "renova" : "começa"} às {renovaAs(tz)}</span>
        </>}
      </div>
      <BarraCapacidade d={d} todas={admin} />
      {msg && <div className={s.aviso}>{msg}</div>}
      {admin && (
        <div className={s.unidades}>
          ~{n(p.total)} de {n(p.limite)} unidades · já usadas {n(d.gasto)} · acompanhando agora {n(d.em_curso)} · marcadas {n(d.estimado)} · agenda {n(d.agenda)}
          {d.pico_simultaneas > 1 && d.pico_em ? ` · até ${d.pico_simultaneas} ao mesmo tempo às ${hora(d.pico_em, tz)}` : ""}
        </div>
      )}
    </div>
  );
}

/** O que a lista mostra ao lado de uma live marcada: quanto usa, ou que não cabe. */
export function usoDaLive(custo: number | undefined, cabe: Cabe | undefined, limite: number): { texto: string; tom: "fora" | "parte" | null; dica: string } {
  if (cabe === "nao") return { texto: "fica de fora", tom: "fora", dica: "Não cabe na capacidade do dia" };
  if (cabe === "parte") return { texto: "só em parte", tom: "parte", dica: "A capacidade do dia deve acabar no meio desta live" };
  return { texto: custo ? `~${pctDia(custo, limite)} do dia` : "", tom: null, dica: "Quanto da capacidade do dia esta live deve usar" };
}

const MUDOU = "lively:capacidade";
const RELER_MS = 60_000;

/** Avisa o menu que a capacidade mudou: live marcada, modo do canal, canal novo ou parado. */
export function avisarCapacidade() {
  window.dispatchEvent(new Event(MUDOU));
}

/** A capacidade de hoje no pé do menu, em todas as páginas; leva à Agenda. */
export function CapacidadeMenu({ todas }: { todas: boolean }) {
  const { conta } = useSessao();
  const [dias, setDias] = useState<CotaDia[] | null>(null);
  useEffect(() => {
    const ler = () => api<{ dias: CotaDia[] }>("/cota/previsao").then(r => setDias(r.dias), () => {});
    ler();
    const t = window.setInterval(ler, RELER_MS);
    window.addEventListener(MUDOU, ler);
    return () => { window.clearInterval(t); window.removeEventListener(MUDOU, ler); };
  }, []);
  const hoje = dias?.find(d => d.dia === diaCapacidade());
  if (!dias || !hoje) return null;
  const st = situacaoDia(hoje);
  const vermelho = st.tipo === "acabou" || st.tipo === "passa";
  const outro = dias.find(d => d.dia !== hoje.dia && d.total > d.limite);
  return (
    <Link to="/yt/agenda" className={s.menu} data-tour="capacidade">
      <span className={s.menuTopo}>
        Capacidade de hoje
        <b className={vermelho ? s.passa : undefined}>{st.tipo === "acabou" ? "Acabou" : pctDia(hoje.total, hoje.limite)}</b>
      </span>
      <span className={s.menuBarra}><BarraCapacidade d={hoje} legenda={false} todas={todas} /></span>
      {st.tipo === "acabou" ? <span className={s.passa}>Volta às {renovaAs(conta.tz)}</span>
        : st.tipo === "passa" ? <span className={s.passa}>{st.quando ? `Acaba por volta das ${horaAprox(st.quando, conta.tz)}` : "Não cabe tudo"}</span>
        : outro && <span className={s.passa}>{rotuloDia(outro.dia)} passa da capacidade</span>}
    </Link>
  );
}
