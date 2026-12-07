// Agenda (07/12/2026): as próximas lives de todos os canais, por dia de
// capacidade, e quanto da capacidade do dia elas usam. É aqui que se marca o
// que ouvir. A capacidade é uma só para todas as contas: as lives das outras
// entram na barra somadas, sem nome.
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApi } from "../api/client";
import type { Agenda as DadosAgenda, CotaDia, ItemAgenda } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { BotaoColetar } from "../components/Coleta";
import { LinkModal } from "../components/ModaisCanal";
import { Dica } from "../components/Dica";
import { Carregando } from "../components/Carregando";
import { BarraCapacidade, diaCapacidade, partes, pctDia, renovaAs, rotuloDia, situacaoDia } from "../components/Capacidade";
import { chipDa } from "../lib/estados";
import { textoDa } from "../lib/guia";
import { falta, hora, n, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import a from "./agenda.module.css";

const noAr = (l: ItemAgenda) => l.estado === "no_ar" || l.ao_vivo;

function dataLocal(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function diaSemana(iso: string, tz: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", timeZone: tz }).replace(".", "");
}

function Painel({ d, hoje, tz, admin }: { d: CotaDia; hoje: string; tz: string; admin: boolean }) {
  const p = partes(d);
  const st = situacaoDia(p);
  return (
    <div>
      <div className={a.topo}>
        <b className={`${a.grande} ${st.passa ? a.passa : ""}`}>{pctDia(p.total, p.limite)}</b>
        <span className={s.sub} style={{ fontSize: 13 }}>da capacidade</span>
        <span className={`${a.status} ${st.passa ? a.passa : ""}`}>{st.texto}</span>
        <span className={s.sub} style={{ fontSize: 13, marginLeft: "auto" }}>{d.dia === hoje ? "renova" : "começa"} às {renovaAs(tz)}</span>
      </div>
      <BarraCapacidade d={d} todas={admin} />
      {st.passa && (
        <div className={a.aviso}>Passa da capacidade do dia. Desligue alguma live antes de ela começar.</div>
      )}
      {admin && (
        <div className={a.unidades}>
          ~{n(p.total)} de {n(p.limite)} unidades · já usadas {n(d.gasto)} · acompanhando agora {n(d.em_curso)} · marcadas {n(d.estimado)} · agenda {n(d.agenda)}
          {d.pico_simultaneas > 1 && d.pico_em ? ` · até ${d.pico_simultaneas} ao mesmo tempo às ${hora(d.pico_em, tz)}` : ""}
        </div>
      )}
    </div>
  );
}

export function Agenda() {
  useCrumbs([]);
  const nav = useNavigate();
  const { conta, admin } = useSessao();
  const agenda = useApi<DadosAgenda>("/agenda");
  const [canal, setCanal] = useState("");
  const [dia, setDia] = useState("");
  const [porLink, setPorLink] = useState(false);

  const hoje = diaCapacidade();
  const dados = agenda.dados;
  const proximas = useMemo(() => dados?.proximas ?? [], [dados]);
  const limite = dados?.limite ?? 10000;
  const canais = useMemo(
    () => [...new Map(proximas.map(l => [l.canal_id, l.canal])).entries()].sort((x, y) => x[1].localeCompare(y[1], "pt-BR")),
    [proximas]);

  // no ar agora primeiro; depois um grupo por dia de capacidade
  const grupos = useMemo(() => {
    const g = new Map<string, ItemAgenda[]>();
    for (const l of proximas) {
      if (canal && l.canal_id !== canal) continue;
      const k = noAr(l) ? "agora" : l.agendada_para ? diaCapacidade(l.agendada_para) : "sem";
      g.set(k, [...(g.get(k) ?? []), l]);
    }
    const peso = (k: string) => (k === "agora" ? "0" : k === "sem" ? "9" : "1" + k);
    return [...g.entries()].sort(([x], [y]) => peso(x).localeCompare(peso(y)));
  }, [proximas, canal]);

  const dias = dados?.cota ?? [];
  const sel = dias.find(d => d.dia === dia) ?? dias.find(d => d.dia === hoje) ?? dias[0];
  const porDia = new Map(dias.map(d => [d.dia, d]));

  return (
    <div className={s.pagina}>
      <div className={s.titulo}>
        <h1>Agenda</h1>
        <div className={s.acoes}>
          {canais.length > 1 && (
            <select className={s.inp} value={canal} onChange={e => setCanal(e.target.value)} aria-label="Canal">
              <option value="">Todos os canais</option>
              {canais.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
          )}
          <button type="button" className="botao-claro" onClick={() => setPorLink(true)}>Acompanhar live pelo link</button>
        </div>
      </div>

      <section className={s.cartao}>
        <div className={s.cab}>
          <h2>Capacidade do dia</h2>
          <Dica texto={textoDa("capacidade")} guia="capacidade"><span className={a.info} aria-label="O que é a capacidade">ⓘ</span></Dica>
          {dias.length > 1 && (
            <div className={a.abas} role="tablist" aria-label="Dia da capacidade">
              {dias.map(d => (
                <button key={d.dia} type="button" role="tab" aria-selected={d.dia === sel?.dia} className={a.aba} onClick={() => setDia(d.dia)}>
                  {rotuloDia(d.dia, hoje)}
                  {d.total > d.limite && <i className={a.pontoVermelho} aria-label="passa da capacidade" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={s.corpo}>
          {sel ? <Painel d={sel} hoje={hoje} tz={conta.tz} admin={admin} /> : agenda.erro ? <span className={s.sub}>Não deu para ler a capacidade.</span> : <Carregando texto="Carregando a capacidade…" />}
        </div>
      </section>

      <section className={s.cartao}>
        {!dados && !agenda.erro ? <Carregando texto="Carregando a agenda…" /> : grupos.length === 0 ? (
          <div className={s.vazio}>
            {canal ? "Nenhuma live deste canal na agenda." : <>Nenhuma live na agenda. As lives dos canais que você acompanha aparecem aqui; acompanhe um em <Link to="/yt/canais">Canais</Link>.</>}
          </div>
        ) : grupos.map(([k, lives]) => {
          const d = porDia.get(k);
          const p = d && partes(d);
          return (
            <div key={k}>
              <div className={a.grupo}>
                <b>{k === "agora" ? "No ar agora" : k === "sem" ? "Sem horário" : rotuloDia(k, hoje)}</b>
                {/^(Hoje|Amanhã)$/.test(rotuloDia(k, hoje)) && <span className={s.sub}>{k.slice(8, 10)}/{k.slice(5, 7)}</span>}
                {p && <span className={`${a.grupoPct} ${p.total > p.limite ? a.passa : ""}`}>{pctDia(p.total, p.limite)} da capacidade</span>}
              </div>
              {lives.map(l => {
                const ch = chipDa(l);
                const agora = noAr(l);
                const apagado = l.estado === "agendada" && !l.coletar;
                const outroDia = !agora && l.agendada_para && k !== "sem" && dataLocal(l.agendada_para, conta.tz) !== k;
                const ir = () => nav(`/yt/lives/${l.id}`);
                return (
                  <div key={l.id} className={`${a.linha} ${apagado ? a.apagado : ""}`} role="link" tabIndex={0}
                    onClick={ir} onKeyDown={e => e.key === "Enter" && ir()}>
                    <div className={a.quando}>
                      <b className="tnum">{agora ? "agora" : `${outroDia ? diaSemana(l.agendada_para!, conta.tz) + " " : ""}${hora(l.agendada_para, conta.tz)}`}</b>
                      {!agora && <span>{falta(l.agendada_para)}</span>}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className={a.titulo}>{nomeLive(l.titulo)}</div>
                      <div className={s.sub}>{l.canal}{l.avulsa && " · pelo link"}</div>
                    </div>
                    <span className={a.selo} style={{ background: ch.bg, borderColor: ch.border, color: ch.ink }}>{ch.label}</span>
                    <span className={a.uso} title="Quanto da capacidade do dia esta live deve usar">{l.custo ? `~${pctDia(l.custo, limite)} do dia` : ""}</span>
                    <div onClick={e => e.stopPropagation()} className={a.acompanhar}><BotaoColetar l={l} mudou={agenda.recarregar} /></div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </section>

      {porLink && <LinkModal fechar={() => setPorLink(false)} marcada={id => { setPorLink(false); nav(`/yt/lives/${id}`); }} />}
    </div>
  );
}
