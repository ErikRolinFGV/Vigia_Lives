// Lives sem nada ouvido: perdida, não marcada e agendada.
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../../api/client";
import { BotaoColetar } from "../../components/Coleta";
import { BotaoYouTube } from "../../components/Ligacoes";
import type { LiveDetalhe, Previsao } from "../../api/types";
import { dataCurta, dataHora, duracao, ha, hora, n, nomeLink, nomeLive } from "../../lib/format";
import { useSaude } from "../../state/saude";
import { useSessao } from "../../state/sessao";
import { PainelCapacidade, pctDia } from "../../components/Capacidade";
import st from "./live.module.css";

function Selo({ texto, bg, bd, ink, dot }: { texto: string; bg: string; bd: string; ink: string; dot?: string }) {
  return (
    <div className={st.selo} style={{ background: bg, borderColor: bd }}>
      {dot && <span style={{ width: 8, height: 8, borderRadius: "50%", background: dot, animation: "pulseDot 1.4s infinite" }} />}
      <span className={st.seloTxt} style={{ color: ink }}>{texto}</span>
    </div>
  );
}

export function Perdida({ live, reler }: { live: LiveDetalhe; reler: () => void }) {
  // o diagnóstico da falha (motivo, janelas vazias) é do admin; quem usa vê só o que foi ao ar (07/12/2026)
  const { conta, admin } = useSessao();
  const agora = live.ao_vivo;
  const dePe = !!useSaude()?.servico.de_pe;
  // foi ao ar privada (a página do vídeo pedia login): não é falha
  const privada = live.estado === "privada";
  // no ar, marcada e com a Lively ligada: ela começa a ouvir no próximo ciclo
  const subindo = agora && dePe && live.coletar;
  useEffect(() => {
    if (!agora) return;
    const t = window.setInterval(reler, 20_000);
    return () => window.clearInterval(t);
  }, [agora, reler]);
  const dur = live.duracao_s ?? (live.inicio ? Math.max(0, (Date.now() - new Date(live.inicio).getTime()) / 1000) : null);
  const janelas = dur ? Math.max(1, Math.round(dur / 60)) : 0;
  const janela = live.inicio
    ? `${dataHora(live.inicio, conta.tz)} → ${agora ? "agora" : dataHora(live.fim, conta.tz).slice(6)} · ${duracao(dur)}`
    : "—";

  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.estreito}>
        <div style={{ padding: "36px 0 22px" }}>
          {privada
            ? <Selo texto="FOI AO AR PRIVADA" bg="transparent" bd="var(--line2)" ink="var(--ink3)" />
            : agora
            ? <Selo texto="NO AR, SEM ACOMPANHAR" bg="var(--redT)" bd="var(--redLine)" ink="var(--redInk)" dot="var(--red)" />
            : <Selo texto="PERDIDA" bg="var(--redT)" bd="var(--redLine)" ink="var(--redInk)" />}
          <div style={{ marginBottom: 12 }}><BotaoYouTube url={live.url} /></div>
          <h1 className={st.h1} style={{ fontSize: "clamp(24px,3vw,32px)" }}>
            {privada ? "Esta transmissão foi ao ar privada." : agora ? "Esta transmissão está no ar e não está sendo acompanhada." : "Esta transmissão aconteceu e não foi acompanhada."}
          </h1>
          <p style={{ margin: 0, fontSize: 16.5, color: "var(--ink2)", maxWidth: "56ch", textWrap: "pretty" }}>
            {privada
              ? "Enquanto esteve no ar, a página do vídeo pedia login: só o canal via. Sem público, não havia chat nem audiência para acompanhar. Nada foi perdido; o canal publicou o vídeo depois."
              : agora
              ? subindo
                ? "A Lively começa a acompanhar em até 1 minuto. Esta tela atualiza sozinha."
                : "A Lively está em pausa."
              : "Não há chat, curva de audiência nem relatório desta live."}
          </p>
        </div>

        <div className={st.cartao} style={privada ? { borderLeft: "3px solid var(--line2)" } : { borderColor: "var(--redLine)", borderLeft: "3px solid var(--red)" }}>
          <div className={st.rotulo} style={{ marginBottom: 16 }}>O que se sabe</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            <div className={st.kv}><span>Canal</span><b>{live.canal.nome}</b></div>
            <div className={st.kv}><span>Transmissão</span><b style={{ textAlign: "right", maxWidth: "60%" }}>{nomeLive(live.titulo, 2)}</b></div>
            <div className={st.kv}><span>{agora ? "No ar desde" : privada ? "No ar, privada" : admin ? "Janela perdida" : "No ar"}</span><b className={st.kvMono}>{janela}</b></div>
            {admin && <>
            <div className={st.kv}><span>Motivo</span><b>{privada ? `privada: a Lively viu a página pedir login${live.sumida ? ` (${hora(live.sumida.desde, conta.tz)} a ${hora(live.sumida.visto_em, conta.tz)})` : ""}` : subindo ? "a Lively está começando a acompanhar" : "a Lively não estava acompanhando"}</b></div>
            <div className={st.kv}><span>Detectada em</span><b className={st.kvMono}>{dataHora(live.detectada_em, conta.tz)}, na aba de transmissões</b></div>
            <div className={st.kv}><span>Capacidade usada</span><b className={st.kvMono} style={{ color: "var(--ink3)" }}>nenhuma: nada foi acompanhado</b></div>
            </>}
          </div>
        </div>

        {admin && !privada && <div className={st.cartao}>
          <div className={st.rotulo} style={{ marginBottom: 14 }}>O que não existe desta transmissão</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 16 }}>
            {[["Curva de audiência", "não existe"], ["Mensagens do chat", "não existem"], ["Momentos de reação", "não existem"]].map(([k, v]) => (
              <div key={k}>
                <div style={{ fontSize: 12.5, color: "var(--ink3)", marginBottom: 3 }}>{k}</div>
                <div className="mono" style={{ fontSize: 14, color: "var(--ink3)" }}>{v}</div>
              </div>
            ))}
          </div>
          {janelas > 0 && (
            <>
              <div style={{ display: "flex", gap: 1.5, alignItems: "stretch", height: 30, marginTop: 16 }}>
                {Array.from({ length: janelas }, (_, i) => <div key={i} style={{ flex: 1, minWidth: 0, background: "var(--div)", borderRadius: 1.5 }} />)}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 10, textWrap: "pretty" }}>
                {agora
                  ? `As ${n(janelas)} janelas de 60 segundos desde o início, todas vazias. A faixa continua crescendo enquanto a live estiver no ar.`
                  : `As ${n(janelas)} janelas de 60 segundos que a transmissão durou, todas vazias. Nenhuma delas será preenchida depois.`}
              </div>
            </>
          )}
        </div>}

        {admin && !privada && <div className={st.cartao} style={{ background: "var(--s3)" }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 7, textWrap: "pretty" }}>Por que esta linha continua na lista</div>
          <div style={{ fontSize: 14, color: "var(--ink2)", textWrap: "pretty" }}>
            Sumir com ela deixaria o histórico do canal parecendo completo. A falha fica à vista porque é exatamente ela que justifica manter alguém de pé — e é a pergunta que um cliente deve poder fazer.
          </div>
        </div>}
      </div>
    </div>
  );
}

const SUMIDA: Record<string, string> = {
  privada: "O YouTube tornou esta live privada",
  indisponivel: "Este vídeo não está mais disponível no YouTube",
  fora_do_ar: "O YouTube parou de devolver esta live",
  no_ar: "O YouTube parou de devolver esta live",
  sem_resposta: "O YouTube parou de devolver esta live",
};

/**
 * Agendada que não vai subir neste link: o YouTube a tirou do ar (privada,
 * removida) ou o canal passou o conteúdo em outro link. Em 21/10 a CazéTV
 * pôs o link reservado do Palmeiras × Fluminense no privado e abriu o jogo
 * em outro; a tela dizia "coletor a postos".
 */
function ForaDoLink({ live }: { live: LiveDetalhe }) {
  const { conta } = useSessao();
  const s = live.sumida;
  const outros = live.mesmo_jogo.filter(m => m.estado && m.estado !== "agendada" && m.estado !== "fora_do_link");
  // a Lively ja desistiu deste link (FORA_APOS na API): a tela conta o que houve, nao o que vai acontecer
  const fim = live.estado === "fora_do_link";
  const semColeta = outros.some(o => o.estado === "perdida" || o.estado === "nao_escolhida");
  const titulo = s ? SUMIDA[s.motivo] : "O conteúdo desta live foi para outro link";
  return (
    <div className={st.cartao} style={{ borderLeft: "3px solid var(--amb)", borderColor: "var(--ambLine)" }}>
      <div style={{ fontFamily: "var(--titulo)", fontSize: 16.5, fontWeight: 700, letterSpacing: "-.01em", marginBottom: 5 }}>{titulo}</div>
      <div style={{ fontSize: 14, color: "var(--ink2)", textWrap: "pretty", marginBottom: outros.length ? 14 : 0 }}>
        {s?.motivo === "privada" && <>A página do vídeo pede login: só o canal consegue ver. </>}
        {s && (fim
          ? <>A Lively percebeu às {hora(s.desde, conta.tz)} e conferiu até {hora(s.visto_em, conta.tz)}; o link não voltou. </>
          : <>A Lively percebeu às {hora(s.desde, conta.tz)} e confere de novo a cada ciclo; se o canal reabrir este link, a Lively começa a acompanhar sozinha. </>)}
        {outros.length
          ? <>O conteúdo desta live {outros.some(o => o.estado === "no_ar") ? "está passando" : "passou"} em outro link do canal{semColeta ? ", que não foi acompanhado" : ""}.{fim ? "" : " Esta live não reserva capacidade."}</>
          : fim ? <>Não apareceu outro link do canal com este conteúdo no horário.</> : s ? <>Enquanto isso, ela não reserva capacidade.</> : null}
      </div>
      {outros.map(o => (
        <Link key={o.id} to={`/yt/lives/${o.id}`} className={st.kv}
          style={{ fontSize: 14, textDecoration: "none", color: "inherit", borderTop: "1px solid var(--div)", paddingTop: 11 }}>
          <span>{nomeLink(o.link?.comecou_como ?? o.titulo, 48)}</span>
          <b style={{ whiteSpace: "nowrap" }}>
            {o.inicio ? `${o.estado === "no_ar" ? "no ar desde" : "abriu às"} ${hora(o.inicio, conta.tz)} · ` : ""}
            {o.estado === "no_ar" ? "acompanhando" : o.estado === "perdida" ? "perdida" : o.estado === "nao_escolhida" ? "não marcada" : o.estado === "privada" ? "privada" : "acompanhada"} →
          </b>
        </Link>
      ))}
    </div>
  );
}

export function Agendada({ live, reler }: { live: LiveDetalhe; reler: () => void }) {
  const { conta, admin } = useSessao();
  // custo e cota são do sistema: só o admin vê (04/12/2026)
  const { dados: p } = useApi<Previsao>(admin ? `/lives/${live.id}/previsao` : null);
  const dePe = !!useSaude()?.servico.de_pe;
  const custoPct = p ? (p.custo / p.cota_dia) * 100 : 0;
  const dia = p?.dia_cota ? dataCurta(p.dia_cota + "T12:00:00Z", "UTC").slice(0, 5) : "—";
  const fora = live.estado === "fora_do_link";

  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.medio}>
        <div style={{ padding: "36px 0 22px" }}>
          {fora
            ? <Selo texto="FORA DO LINK" bg="transparent" bd="var(--ambLine)" ink="var(--ambInk)" />
            : live.coletar
              ? <Selo texto="MARCADA" bg="var(--marcaT)" bd="var(--marca)" ink="var(--marcaInk)" />
              : <Selo texto="NÃO MARCADA" bg="transparent" bd="var(--line2)" ink="var(--ink3)" />}
          <div style={{ marginBottom: 12 }}><BotaoYouTube url={live.url} /></div>
          <h1 className={st.h1} style={{ fontSize: "clamp(23px,2.8vw,30px)", lineHeight: 1.18, marginBottom: 10, maxWidth: "56ch" }}>{nomeLive(live.titulo, 3)}</h1>
          <p className="mono" style={{ margin: 0, fontSize: 13, color: "var(--ink3)" }}>
            {live.canal.nome} · início previsto {dataHora(live.agendada_para, conta.tz)}
            {!fora && live.agendada_para && new Date(live.agendada_para).getTime() < Date.now() ? ` · atrasada ${ha(live.agendada_para).replace("há ", "")}` : ""}
          </p>
        </div>

        {fora || (live.coletar && (p?.fora || (live.sumida && live.sumida.motivo !== "no_ar"))) ? (
          <ForaDoLink live={live} />
        ) : !live.coletar ? (
          <div className={st.cartao} style={{ borderLeft: "3px solid var(--line2)", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontFamily: "var(--titulo)", fontSize: 16.5, fontWeight: 700, letterSpacing: "-.01em", marginBottom: 3 }}>Esta live não vai ser acompanhada</div>
              <div style={{ fontSize: 14, color: "var(--ink2)", textWrap: "pretty" }}>
                {live.coletar_escolha === false
                  ? "Você desmarcou esta live. Ela não usa a capacidade e, quando acabar, aparece como não marcada, não como perdida."
                  : "O canal está no modo “Só as que eu marcar” e esta live não foi marcada. Ela não usa a capacidade."}
              </div>
            </div>
            <BotaoColetar l={live} mudou={reler} />
          </div>
        ) : (
        <div className={st.cartao} style={{ borderLeft: `3px solid ${dePe ? "var(--ok)" : "var(--amb)"}`, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <span style={{ width: 34, height: 34, flex: "0 0 34px", borderRadius: "50%", background: dePe ? "var(--okT)" : "var(--ambT)", border: `1px solid ${dePe ? "var(--okLine)" : "var(--ambLine)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: dePe ? "var(--ok)" : "var(--amb)", animation: dePe ? "pulseDot 2s infinite" : "none" }} />
          </span>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 16.5, fontWeight: 700, letterSpacing: "-.01em", marginBottom: 3 }}>{dePe ? "A Lively vai acompanhar" : "A Lively está em pausa"}</div>
            <div style={{ fontSize: 14, color: "var(--ink2)", textWrap: "pretty" }}>
              {dePe
                ? "Quando a live entrar no ar, a Lively começa a acompanhar."
                : "A Lively volta a acompanhar quando sair da pausa."}
            </div>
          </div>
          <BotaoColetar l={live} mudou={reler} />
        </div>
        )}

        {p && !fora && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 16, marginBottom: 16 }}>
            <div className={st.cartao} style={{ marginBottom: 0, padding: "20px 22px" }}>
              <div className={st.rotulo} style={{ marginBottom: 12 }}>{p.escolhida ? "Quanto esta live deve usar" : "Quanto ela usaria"}</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 9, marginBottom: 12 }}
                title={`${n(p.custo)} unidades · ${n(p.unidades_hora)} un./h ${p.unidades_hora_medida ? "medidas nas lives acompanhadas do canal" : "estimadas"}`}>
                <span className={st.grande}>~{pctDia(p.custo, p.cota_dia)}</span><span style={{ fontSize: 13, color: "var(--ink3)" }}>da capacidade do dia</span>
              </div>
              <div className={st.trilho} style={{ marginBottom: 9 }}><div style={{ width: Math.min(100, custoPct) + "%", height: "100%", background: "var(--aud)" }} /></div>
              <div style={{ fontSize: 12.5, color: "var(--ink3)", textWrap: "pretty" }}>
                Para {duracao(p.duracao_estimada_s)} estimadas de transmissão
                {p.duracao_do_canal ? " (mediana das lives anteriores do canal)." : " (sem duração de referência no histórico do canal)."}
                {" "}Um chat mais movimentado usa mais: o consumo acompanha o volume de mensagens, não a duração.
              </div>
            </div>

            <div className={st.cartao} style={{ marginBottom: 0, padding: "20px 22px", display: "flex", flexDirection: "column", gap: 13 }}>
              <div className={st.rotulo}>Capacidade de {dia}</div>
              {p.dia ? <PainelCapacidade d={p.dia} tz={conta.tz} admin={false} /> : null}
              <div className={st.kv} style={{ fontSize: 13.5, borderTop: "1px solid var(--div)", paddingTop: 12 }}>
                <span>Esta live</span>
                <b className="mono tnum" style={{ fontSize: 13, color: !p.escolhida || p.fora ? "var(--ink4)" : p.cabe === "nao" ? "var(--redInk)" : p.cabe === "parte" ? "var(--ambInk)" : undefined }}>
                  {!p.escolhida ? "não marcada" : p.fora ? "não reserva" : p.cabe === "nao" ? "fica de fora" : p.cabe === "parte" ? "só em parte" : `cabe · ~${pctDia(p.custo, p.cota_dia)}`}
                </b>
              </div>
              <div style={{ marginTop: "auto", fontSize: 12.5, color: "var(--ink3)", textWrap: "pretty" }}>
                A capacidade é uma só para todas as contas.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Sem estado na API: a live que a Lively só conheceu depois de acabar, ou a
 * agendada que passou do horário e nunca foi ao ar. Não estão na lista do
 * canal, mas a busca e os links antigos chegam nelas; antes caíam na página
 * de live acompanhada, vazia (25/12/2026).
 */
export function NaoAcompanhada({ live }: { live: LiveDetalhe }) {
  const { conta } = useSessao();
  const foi = !!live.inicio;
  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.estreito}>
        <div style={{ padding: "36px 0 22px" }}>
          <Selo texto={foi ? "NÃO ACOMPANHADA" : "NÃO FOI AO AR"} bg="transparent" bd="var(--line2)" ink="var(--ink3)" />
          <div style={{ marginBottom: 12 }}><BotaoYouTube url={live.url} /></div>
          <h1 className={st.h1} style={{ fontSize: "clamp(23px,2.8vw,30px)", lineHeight: 1.18, marginBottom: 10, maxWidth: "56ch" }}>{nomeLive(live.titulo, 3)}</h1>
          <p style={{ margin: 0, fontSize: 16, color: "var(--ink2)", maxWidth: "58ch", textWrap: "pretty" }}>
            {foi ? "Esta live não foi acompanhada, então não há chat, curva de audiência nem relatório." : "Esta live foi marcada no YouTube e não foi ao ar neste link."}
          </p>
        </div>
        <div className={st.cartao} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          <div className={st.kv}><span>Canal</span><b>{live.canal.nome}</b></div>
          <div className={st.kv}><span>{foi ? "Transmitida em" : "Início previsto"}</span><b className={st.kvMono}>{dataHora(live.inicio || live.agendada_para, conta.tz)}{foi && live.duracao_s ? ` · ${duracao(live.duracao_s)}` : ""}</b></div>
        </div>
      </div>
    </div>
  );
}

/** No ar ou encerrada sem ser ouvida porque ninguém marcou: decisão, não falha. */
export function NaoEscolhida({ live, reler }: { live: LiveDetalhe; reler: () => void }) {
  const { conta } = useSessao();
  const agora = live.ao_vivo;
  const dePe = !!useSaude()?.servico.de_pe;
  return (
    <div className={`${st.pagina} view-in`}>
      <div className={st.estreito}>
        <div style={{ padding: "36px 0 22px" }}>
          {agora
            ? <Selo texto="NO AR, SEM ACOMPANHAR" bg="transparent" bd="var(--redLine)" ink="var(--redInk)" />
            : <Selo texto="NÃO MARCADA" bg="transparent" bd="var(--line2)" ink="var(--ink3)" />}
          <div style={{ marginBottom: 12 }}><BotaoYouTube url={live.url} /></div>
          <h1 className={st.h1} style={{ fontSize: "clamp(23px,2.8vw,30px)", lineHeight: 1.18, marginBottom: 10, maxWidth: "56ch" }}>{nomeLive(live.titulo, 3)}</h1>
          <p style={{ margin: 0, fontSize: 16, color: "var(--ink2)", maxWidth: "58ch", textWrap: "pretty" }}>
            {agora
              ? "Esta live está no ar e não foi marcada. Ainda dá para acompanhar daqui em diante."
              : "Esta live não foi marcada, então não há chat, curva de audiência nem relatório. Não é uma falha: foi uma escolha, e ela não usou a capacidade."}
          </p>
        </div>
        <div className={st.cartao} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          <div className={st.kv}><span>Canal</span><b>{live.canal.nome}</b></div>
          <div className={st.kv}><span>{agora ? "No ar desde" : "Transmitida em"}</span><b className={st.kvMono}>{dataHora(live.inicio || live.agendada_para, conta.tz)}{!agora && live.duracao_s ? ` · ${duracao(live.duracao_s)}` : ""}</b></div>
          <div className={st.kv}><span>Por quê</span><b>{live.coletar_escolha === false ? "desmarcada" : "o canal acompanha só as marcadas"}</b></div>
        </div>
        {agora && (
          <div className={st.cartao} style={{ borderLeft: "3px solid var(--red)", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 220, fontSize: 14, color: "var(--ink2)", textWrap: "pretty" }}>
              {dePe
                ? "A Lively começa a acompanhar em até 1 minuto. A capacidade do dia é usada a partir daí."
                : "A Lively está em pausa: ligue-a no menu lateral para ela começar a acompanhar."}
            </div>
            <BotaoColetar l={live} mudou={reler} />
          </div>
        )}
      </div>
    </div>
  );
}
