// Créditos da Fama (08/12/2026): o saldo no pé do menu, como a capacidade, e a
// aba "Créditos" do painel da Fama, com quanto custa cada coisa e no que os
// créditos do mês foram gastos. Quem gasta avisa (avisarCreditos) e a barra relê.
import { useEffect, useState } from "react";
import { api, useApi } from "../api/client";
import type { FamaCreditos, FamaEstado } from "../api/types";
import { dataHora, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./Creditos.module.css";

const MUDOU = "lively:creditos";

/** Avisa a barra do menu que créditos foram gastos (pergunta, relatório ou comparação). */
export function avisarCreditos() {
  window.dispatchEvent(new Event(MUDOU));
}

/** Abre o painel da Fama na aba Créditos. */
export function abrirCreditos() {
  window.dispatchEvent(new CustomEvent("lively:fama", { detail: { vista: "creditos" } }));
}

const fmt = (x: number) => x.toLocaleString("pt-BR");

function cor(usadas: number, limite: number | null) {
  const fr = limite ? usadas / limite : 0;
  return fr >= 0.9 ? s.vermelho : fr >= 0.7 ? s.ambar : undefined;
}

function Barra({ usadas, limite }: { usadas: number; limite: number }) {
  const fr = Math.min(1, usadas / limite);
  return (
    <span className={`${s.barra} ${cor(usadas, limite) ?? ""}`} role="img" aria-label={`${fmt(usadas)} de ${fmt(limite)} créditos usados`}>
      <i style={{ width: `${fr * 100}%` }} />
    </span>
  );
}

/** O saldo do mês no pé do menu, para quem tem a Fama; abre a aba Créditos. */
export function CreditosMenu() {
  const [e, setE] = useState<FamaEstado | null>(null);
  useEffect(() => {
    const ler = () => api<FamaEstado>("/fama/estado").then(setE, () => {});
    ler();
    window.addEventListener(MUDOU, ler);
    return () => window.removeEventListener(MUDOU, ler);
  }, []);
  if (!e?.liberada) return null;
  const usadas = e.usadas_mes ?? 0, limite = e.limite_mes ?? null;
  const restam = limite != null ? Math.max(0, limite - usadas) : null;
  return (
    <button type="button" className={s.menu} onClick={abrirCreditos} data-tour="creditos">
      <span className={s.menuTopo}>
        Créditos da Fama
        <b className={cor(usadas, limite)}>{restam != null ? `restam ${fmt(restam)}` : `${fmt(usadas)} usados`}</b>
      </span>
      {limite != null && <Barra usadas={usadas} limite={limite} />}
    </button>
  );
}

const ROTULO: Record<string, string> = { pergunta: "Pergunta à Fama", relatorio: "Relatório de uma live", comparacao: "Comparar com outro grupo" };

/** A aba Créditos do painel da Fama. */
export function Creditos() {
  const { conta } = useSessao();
  const c = useApi<FamaCreditos>("/fama/creditos");
  if (!c.dados) return <div className={s.vazio}>{c.erro ? c.erro.message : "…"}</div>;
  const d = c.dados;
  const restam = d.limite != null ? Math.max(0, d.limite - d.usadas) : null;
  const renova = new Date(d.renova_em + "T12:00:00Z").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
  return (
    <div className={s.aba}>
      <section className={s.saldo}>
        {restam != null ? (
          <>
            <div className={s.saldoNum}><b className={cor(d.usadas, d.limite)}>{fmt(restam)}</b> {restam === 1 ? "crédito restante" : "créditos restantes"}</div>
            <Barra usadas={d.usadas} limite={d.limite!} />
            <div className={s.saldoSub}>{fmt(d.usadas)} de {fmt(d.limite!)} usados este mês · renovam em {renova}</div>
          </>
        ) : (
          <>
            <div className={s.saldoNum}><b>{fmt(d.usadas)}</b> créditos usados este mês</div>
            {d.gasto_mes_usd != null && <div className={s.saldoSub}>Gasto no mês: US$ {d.gasto_mes_usd.toFixed(2).replace(".", ",")}</div>}
          </>
        )}
      </section>

      <section className={s.bloco}>
        <span className={s.rotulo}>Quanto gasta</span>
        {(["pergunta", "relatorio", "comparacao"] as const).map(k => (
          <div key={k} className={s.custo}><span>{ROTULO[k]}</span><b>{d.custos[k]}</b></div>
        ))}
      </section>

      <section className={s.bloco}>
        <span className={s.rotulo}>Este mês</span>
        {!d.extrato.length && <div className={s.mudo}>Nenhum crédito usado ainda.</div>}
        {d.extrato.map((x, i) => (
          <div key={i} className={s.item}>
            <span className={s.itemQuando}>{dataHora(x.em, conta.tz)}</span>
            <span className={s.itemO}>
              <b>{x.tipo === "pergunta" ? (x.n === 1 ? "1 pergunta" : `${x.n} perguntas`) : x.tipo === "relatorio" ? "Relatório" : "Comparação"}</b>
              {x.titulo && <span>{x.tipo === "pergunta" ? `“${x.titulo}”` : nomeLive(x.titulo, 2)}</span>}
            </span>
            <span className={s.itemCr}>−{x.creditos}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
