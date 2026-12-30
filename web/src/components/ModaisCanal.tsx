import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api/client";
import type { Canal, LinkLido } from "../api/types";
import { apelido, dataHora, falta, ha, n, nomeLive } from "../lib/format";
import { definirSaude, recarregarSaude } from "../state/saude";
import type { Saude } from "../state/saude";
import { usePlano } from "../state/plano";
import { useSessao } from "../state/sessao";
import { Erro } from "./basicos";
import { Modal, btnAcao, btnCancelar } from "./Modal";
import u from "./ui.module.css";
import { avisarCapacidade, pctDia } from "./Capacidade";
import { avisar } from "./Avisos";

function Marca({ m, tom }: { m: string; tom: "ok" | "red" | "neutro" }) {
  const c = tom === "ok" ? ["var(--okT)", "var(--okLine)", "var(--okInk)"]
    : tom === "red" ? ["var(--redT)", "var(--redLine)", "var(--redInk)"]
      : ["var(--s3)", "var(--line)", "var(--ink3)"];
  return (
    <span style={{ width: 22, height: 22, flex: "0 0 22px", borderRadius: "var(--r1)", background: c[0], border: `1px solid ${c[1]}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: c[2] }}>{m}</span>
  );
}

export function Item({ m, tom, children }: { m: string; tom: "ok" | "red" | "neutro"; children: string }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
      <Marca m={m} tom={tom} />
      <div style={{ flex: 1, minWidth: 0, fontSize: 14, color: "var(--ink2)", textWrap: "pretty" }}>{children}</div>
    </div>
  );
}

export function PararModal({ canal, fechar, parado }: { canal: Canal; fechar: () => void; parado: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const noAr = canal.estado === "no_ar";

  const confirmar = async () => {
    setEnviando(true);
    try {
      await api(`/canais/${canal.id}`, { method: "DELETE" });
      avisarCapacidade();
      avisar(`${canal.nome} saiu dos canais acompanhados.`);
      parado();
    } catch (err) {
      setErro((err as Error).message);
      setEnviando(false);
    }
  };

  return (
    <Modal fechar={fechar} largura={500} estilo={{ boxShadow: "var(--cardShadow)" }}>
      <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 4 }}>Parar de acompanhar {canal.nome}?</div>
      <div className="mono" style={{ fontSize: 12.5, color: "var(--ink3)", marginBottom: 18 }}>{canal.handle}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
        <Item m="✓" tom="ok">O lugar no plano fica livre na hora, para acompanhar outro canal.</Item>
        <Item m="✓" tom="ok">As lives acompanhadas e os relatórios continuam disponíveis, inclusive os links publicados.</Item>
        {noAr && <Item m="×" tom="red">A Lively para de acompanhar a live no ar agora. O que já foi acompanhado fica salvo; o resto da transmissão não.</Item>}
        <Item m="×" tom="red">As próximas lives do canal não serão acompanhadas.</Item>
        {canal.conexao && canal.conexao.estado !== "nenhuma" && <Item m="×" tom="red">O canal é desconectado do YouTube.</Item>}
      </div>
      {erro && <div style={{ marginBottom: 14 }}><Erro texto={erro} /></div>}
      <div style={{ display: "flex", gap: 9, justifyContent: "flex-end" }}>
        <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
        <button aria-busy={enviando || undefined} type="button" disabled={enviando} style={{ ...btnAcao(true, "var(--red)"), color: "#FFFFFF" }} onClick={confirmar}>
          {enviando ? "Parando…" : "Parar de acompanhar"}
        </button>
      </div>
    </Modal>
  );
}

/** Parar de acompanhar uma live no meio (antes era o confirm() do navegador). */
export function PararLiveModal({ liveId, fechar, parado }: { liveId: string; fechar: () => void; parado: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  const confirmar = async () => {
    setEnviando(true);
    setErro("");
    try {
      await api(`/lives/${liveId}/encerrar`, { method: "POST" });
      avisar("A Lively para de acompanhar esta live em instantes.");
      parado();
    } catch (err) {
      setErro((err as Error).message);
      setEnviando(false);
    }
  };

  return (
    <Modal fechar={fechar} largura={480}>
      <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 16 }}>Parar de acompanhar esta live?</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
        <Item m="✓" tom="ok">O que já foi acompanhado fica salvo.</Item>
        <Item m="×" tom="red">O resto da transmissão fica de fora.</Item>
      </div>
      {erro && <div style={{ marginBottom: 14 }}><Erro texto={erro} /></div>}
      <div style={{ display: "flex", gap: 9, justifyContent: "flex-end" }}>
        <button type="button" style={btnCancelar} onClick={fechar}>Continuar acompanhando</button>
        <button aria-busy={enviando || undefined} type="button" disabled={enviando} style={{ ...btnAcao(!enviando, "var(--red)"), color: "#FFFFFF" }} onClick={confirmar}>
          {enviando ? "Parando…" : "Parar agora"}
        </button>
      </div>
    </Modal>
  );
}

/** Liga ou pausa a Lively (o serviço que ouve as lives). */
export function ServicoModal({ saude, fechar }: { saude: Saude | null; fechar: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const { emUso } = usePlano();
  const dePe = !!saude?.servico.de_pe;
  const ativas = saude?.coletas_ativas ?? 0;

  const confirmar = async () => {
    setEnviando(true);
    setErro("");
    try {
      definirSaude(await api<Saude>(`/operacao/servico/${dePe ? "desligar" : "ligar"}`, { method: "POST" }));
      fechar();
    } catch (err) {
      setErro((err as Error).message);
      recarregarSaude();
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal fechar={fechar} largura={500} estilo={{ boxShadow: "var(--cardShadow)" }}>
      <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 4 }}>{dePe ? "Pausar a Lively?" : "Ligar a Lively"}</div>
      <div style={{ fontSize: 13.5, color: "var(--ink3)", marginBottom: 18 }}>
        {dePe
          ? `Rodando ${ha(saude?.servico.desde ?? null)}.`
          : "A Lively segue a agenda dos canais e começa a acompanhar sozinha quando uma live entra no ar."}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
        {dePe ? (
          <>
            <Item m="×" tom="red">Lives que começarem com a Lively em pausa não serão acompanhadas. O chat ao vivo não pode ser recuperado depois.</Item>
            {ativas > 0
              ? <Item m="✓" tom="ok">{`${ativas === 1 ? "A live sendo acompanhada continua" : `As ${ativas} lives sendo acompanhadas continuam`} até o fim. Para parar antes, use "Parar de acompanhar esta live" na página dela.`}</Item>
              : <Item m="·" tom="neutro">Nenhuma live sendo acompanhada agora.</Item>}
            <Item m="✓" tom="ok">Lives acompanhadas, relatórios e links publicados continuam disponíveis.</Item>
          </>
        ) : (
          <>
            <Item m="✓" tom="ok">{`Lê a agenda ${emUso === 1 ? "do canal acompanhado" : `dos ${emUso} canais acompanhados`} a cada 5 minutos, com pouco da capacidade do dia.`}</Item>
            <Item m="✓" tom="ok">Quando uma live marcada entra no ar, a Lively começa a acompanhar. Cada hora de live usa de 3% a 9% da capacidade do dia.</Item>
            <Item m="·" tom="neutro">Só acompanha enquanto este computador e a API estiverem ligados.</Item>
          </>
        )}
      </div>
      {!!saude?.coletas?.length && (
        <div style={{ background: "var(--s2)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "12px 14px", marginBottom: 16 }}>
          <div style={{ fontSize: 11.5, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--ink3)", marginBottom: 8 }}>
            Acompanhando agora
          </div>
          {saude.coletas.map(c => (
            <a key={c.id} href={`/yt/lives/${c.id}`} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "6px 0", borderTop: "1px solid var(--div)", color: "inherit", textDecoration: "none" }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{apelido(c.titulo, 44)}</span>
              <span className="mono tnum" style={{ fontSize: 12, color: "var(--ink3)", whiteSpace: "nowrap" }} title={`${n(c.unidades)} unidades · ${n(c.ultima_hora)} na última hora`}>
                {pctDia(c.unidades, 10000)} do dia · {pctDia(c.ultima_hora, 10000)}/h
              </span>
            </a>
          ))}
        </div>
      )}
      {erro && <div style={{ marginBottom: 14 }}><Erro texto={erro} /></div>}
      <div style={{ display: "flex", gap: 9, justifyContent: "flex-end" }}>
        <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
        <button aria-busy={enviando || undefined} type="button" disabled={enviando} onClick={confirmar}
          style={dePe ? { ...btnAcao(!enviando, "var(--red)"), color: "#FFFFFF" } : { ...btnAcao(!enviando, "var(--ok)"), color: "#FFFFFF" }}>
          {enviando ? (dePe ? "Pausando…" : "Ligando…") : (dePe ? "Pausar a Lively" : "Ligar a Lively")}
        </button>
      </div>
    </Modal>
  );
}

/** Cola o link de uma live e acompanha só ela, sem seguir o canal nem ocupar lugar no plano. */
export function LinkModal({ fechar, marcada }: { fechar: () => void; marcada: (id: string) => void }) {
  const { conta } = useSessao();
  const [link, setLink] = useState("");
  const [lido, setLido] = useState<LinkLido | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const ok = link.trim().length > 0 && !enviando;

  const ler = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    setEnviando(true);
    setErro("");
    try {
      setLido(await api<LinkLido>("/lives/link/ler", { method: "POST", body: JSON.stringify({ link: link.trim() }) }));
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const confirmar = async () => {
    setEnviando(true);
    setErro("");
    try {
      const r = await api<{ id: string }>("/lives/link", { method: "POST", body: JSON.stringify({ link: link.trim() }) });
      avisarCapacidade();
      marcada(r.id);
    } catch (err) {
      setErro((err as Error).message);
      setEnviando(false);
    }
  };

  if (lido) {
    const quando = lido.no_ar ? "no ar agora" : lido.agendada_para ? `${dataHora(lido.agendada_para, conta.tz)} · ${falta(lido.agendada_para)}` : "sem horário marcado";
    return (
      <Modal fechar={fechar}>
        <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 14 }}>Acompanhar esta live?</div>
        <div style={{ background: "var(--s2)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "14px 16px", marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)", textWrap: "pretty" }}>{nomeLive(lido.titulo)}</div>
          <div className="mono" style={{ fontSize: 12, color: "var(--ink3)", marginTop: 5 }}>{lido.canal} · {quando}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 6 }}>
          {lido.canal_acompanhado
            ? <Item m="✓" tom="ok">Este canal já é acompanhado: a live fica marcada, como na Agenda.</Item>
            : <Item m="✓" tom="ok">A Lively acompanha só esta live. O canal não passa a ser acompanhado e não ocupa lugar no plano.</Item>}
          <Item m="✓" tom="ok">{lido.no_ar ? "Ela já está no ar: a Lively começa a acompanhar em até 1 minuto." : "A Lively fica de olho no horário e começa a acompanhar quando a live entrar no ar."}</Item>
          {lido.ja_marcada && <Item m="·" tom="neutro">Ela já estava marcada.</Item>}
        </div>
        {erro && <div style={{ marginTop: 12 }}><Erro texto={erro} /></div>}
        <div style={{ display: "flex", gap: 9, justifyContent: "flex-end", marginTop: 22 }}>
          <button type="button" style={btnCancelar} onClick={() => { setLido(null); setErro(""); }}>Outro link</button>
          <button aria-busy={enviando || undefined} type="button" disabled={enviando} style={{ ...btnAcao(!enviando, "var(--red)"), color: "#FFFFFF" }} onClick={confirmar}>
            {enviando ? "Marcando…" : "Acompanhar esta live"}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal fechar={fechar}>
      <form onSubmit={ler}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 14, marginBottom: 20 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 4 }}>Acompanhar uma live pelo link</div>
            <div style={{ fontSize: 13.5, color: "var(--ink3)", textWrap: "pretty" }}>Para uma live de um canal que não está na lista, ou que a agenda não mostrou.</div>
          </div>
          <button type="button" className={u.closeBtn} style={{ width: 30, height: 30, borderRadius: "var(--r1)", fontSize: 16 }} onClick={fechar} aria-label="Fechar">×</button>
        </div>
        <label htmlFor="link" style={{ display: "block", fontSize: 12, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--ink3)", marginBottom: 8 }}>Link da live</label>
        <input id="link" autoFocus value={link} onChange={e => { setLink(e.target.value); setErro(""); }} placeholder="https://www.youtube.com/watch?v=…"
          className={u.input} style={{ background: "var(--surface)", borderRadius: "var(--r1)", padding: "13px 15px" }} />
        <div className="mono" style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 8 }}>agendada ou já no ar</div>
        {erro && <div style={{ marginTop: 12 }}><Erro texto={erro} /></div>}
        <div style={{ display: "flex", gap: 9, justifyContent: "flex-end", marginTop: 22 }}>
          <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
          <button aria-busy={enviando || undefined} type="submit" disabled={!ok} style={{ ...btnAcao(ok, "var(--red)"), color: "#FFFFFF" }}>
            {enviando ? "Lendo o link…" : "Ler o link"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
