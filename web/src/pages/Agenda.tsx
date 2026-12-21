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
import { PainelCapacidade, diaCapacidade, pctDia, rotuloDia, situacaoDia, usoDaLive } from "../components/Capacidade";
import { chipDa } from "../lib/estados";
import { textoDa } from "../lib/guia";
import { falta, hora, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import a from "./agenda.module.css";
import { usePolegar } from "../components/Segmentos";
import { EsqLinhas, Osso } from "../components/Esqueleto";
import { Vazio } from "../components/Vazio";

const noAr = (l: ItemAgenda) => l.estado === "no_ar" || l.ao_vivo;

function dataLocal(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function diaSemana(iso: string, tz: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", timeZone: tz }).replace(".", "");
}

/** O que o cabeçalho de um dia da lista diz da capacidade dele. */
function capacidadeDoGrupo(d: CotaDia, tz: string): { texto: string; vermelho: boolean } {
  const st = situacaoDia(d);
  if (st.tipo === "acabou") return { texto: `a capacidade acabou às ${hora(st.quando, tz)}`, vermelho: true };
  return { texto: `${pctDia(d.total, d.limite)} da capacidade${st.tipo === "passa" ? " · não cabe" : ""}`, vermelho: st.tipo === "passa" };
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
  // a capacidade de hoje acabou: nada de hoje cabe mais, marcada ou não
  const deHoje = porDia.get(hoje);
  const acabouHoje = !!deHoje && situacaoDia(deHoje).tipo === "acabou";
  const abas = usePolegar<HTMLDivElement>('[aria-selected="true"]', [sel?.dia, dias.length]);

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
            <div className={a.abas} ref={abas.caixa} role="tablist" aria-label="Dia da capacidade">
              {abas.polegar}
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
          {sel ? <PainelCapacidade d={sel} tz={conta.tz} admin={admin} /> : agenda.erro ? <span className={s.sub}>Não deu para ler a capacidade.</span> : <div className="esqueleto" style={{ display: "flex", flexDirection: "column", gap: 10 }}><Osso w={220} h={14} /><Osso h={12} /><Osso w="60%" h={11} /></div>}
        </div>
      </section>

      <section className={s.cartao}>
        {!dados && !agenda.erro ? <EsqLinhas n={5} acao /> : grupos.length === 0 ? (
          <Vazio icone="agenda">
            {canal ? "Nenhuma live deste canal na agenda." : <>Nenhuma live na agenda. As lives dos canais que você acompanha aparecem aqui; acompanhe um em <Link to="/yt/canais">Canais</Link>.</>}
          </Vazio>
        ) : grupos.map(([k, lives]) => {
          const d = porDia.get(k);
          const cap = d && capacidadeDoGrupo(d, conta.tz);
          return (
            <div key={k}>
              <div className={a.grupo}>
                <b>{k === "agora" ? "No ar agora" : k === "sem" ? "Sem horário" : rotuloDia(k, hoje)}</b>
                {/^(Hoje|Amanhã)$/.test(rotuloDia(k, hoje)) && <span className={s.sub}>{k.slice(8, 10)}/{k.slice(5, 7)}</span>}
                {cap && <span className={`${a.grupoPct} ${cap.vermelho ? a.passa : ""}`}>{cap.texto}</span>}
              </div>
              {lives.map(l => {
                const ch = chipDa(l);
                const agora = noAr(l);
                const apagado = l.estado === "agendada" && !l.coletar;
                const outroDia = !agora && l.agendada_para && k !== "sem" && dataLocal(l.agendada_para, conta.tz) !== k;
                const ir = () => nav(`/yt/lives/${l.id}`);
                const uso = usoDaLive(l.custo, acabouHoje && (k === "agora" || k === hoje) ? "nao" : apagado ? undefined : l.cabe, limite);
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
                    <span className={`${a.uso} ${uso.tom ? a[uso.tom] : ""}`} title={uso.dica}>{uso.texto}</span>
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
