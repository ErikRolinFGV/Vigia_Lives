// A capacidade do dia, em % para todas as contas (07/12/2026). O limite do
// YouTube é um só para todas as contas e renova à meia-noite do Pacífico; as
// lives de outras contas entram somadas, sem nome.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { CotaDia } from "../api/types";
import s from "./Capacidade.module.css";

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

type Chave = "usado" | "suas" | "outras" | "agenda";
export type Partes = Record<Chave, number> & { total: number; limite: number };

export function partes(d: CotaDia): Partes {
  // as lives de outras contas chegam sem id
  const suas = d.lives.filter(l => l.id).reduce((t, l) => t + l.custo, 0);
  return { usado: d.gasto + d.em_curso, suas, outras: d.estimado - suas, agenda: d.agenda, total: d.total, limite: d.limite };
}

export function situacaoDia(p: Partes): { texto: string; passa: boolean } {
  if (p.total > p.limite) return { texto: "Passa da capacidade", passa: true };
  return { texto: p.total / p.limite >= 0.85 ? "Cabe, no limite" : "Cabe com folga", passa: false };
}

const ORDEM: Chave[] = ["usado", "suas", "outras", "agenda"];

export function BarraCapacidade({ d, legenda = true, todas = false }: { d: CotaDia; legenda?: boolean; todas?: boolean }) {
  const p = partes(d);
  const nome: Record<Chave, string> = {
    usado: "Já usado e acompanhando agora",
    suas: todas ? "Lives marcadas" : "Suas lives marcadas",
    outras: "Outras contas",
    agenda: "Leitura da agenda",
  };
  const escala = Math.max(p.total, p.limite);
  const itens = ORDEM.filter(k => p[k] > 0);
  const resumo = itens.map(k => `${nome[k]} ${pctDia(p[k], p.limite)}`).join(", ");
  return (
    <div className={s.capacidade}>
      <div className={s.barra} role="img" aria-label={`Capacidade do dia: ${pctDia(p.total, p.limite)}. ${resumo}`}>
        {itens.map(k => (
          <i key={k} className={s[k]} style={{ width: `${(p[k] / escala) * 100}%` }} title={`${nome[k]}: ${pctDia(p[k], p.limite)}`} />
        ))}
        {p.total > p.limite && <b className={s.limite} style={{ left: `${(p.limite / escala) * 100}%` }} title="Fim da capacidade do dia" />}
      </div>
      {legenda && (
        <div className={s.legenda}>
          {itens.map(k => <span key={k}><i className={s[k]} />{nome[k]} <b>{pctDia(p[k], p.limite)}</b></span>)}
        </div>
      )}
    </div>
  );
}

const MUDOU = "lively:capacidade";
const RELER_MS = 60_000;

/** Avisa o menu que a capacidade mudou: live marcada, modo do canal, canal novo ou parado. */
export function avisarCapacidade() {
  window.dispatchEvent(new Event(MUDOU));
}

/** A capacidade de hoje no pé do menu, em todas as páginas; leva à Agenda. */
export function CapacidadeMenu({ todas }: { todas: boolean }) {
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
  const outro = dias.find(d => d.dia !== hoje.dia && d.total > d.limite);
  return (
    <Link to="/yt/agenda" className={s.menu} data-tour="capacidade">
      <span className={s.menuTopo}>
        Capacidade de hoje
        <b className={hoje.total > hoje.limite ? s.passa : undefined}>{pctDia(hoje.total, hoje.limite)}</b>
      </span>
      <span className={s.menuBarra}><BarraCapacidade d={hoje} legenda={false} todas={todas} /></span>
      {outro && <span className={s.passa}>{rotuloDia(outro.dia)} passa da capacidade</span>}
    </Link>
  );
}
