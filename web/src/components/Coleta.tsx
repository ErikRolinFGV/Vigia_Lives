// O que ouvir: botão por live e modo do canal. A escolha existe por causa da capacidade: um canal
// como a CazéTV transmite mais lives num dia do que as 10.000 unidades aguentam.
import { useEffect, useState } from "react";
import { usePolegar } from "./Segmentos";
import type { MouseEvent } from "react";
import { api } from "../api/client";
import type { LiveResumo, ModoColeta } from "../api/types";
import { avisarCapacidade } from "./Capacidade";
import { avisar } from "./Avisos";

/** Ouvir / não ouvir uma live agendada; "Ouvir agora" numa live no ar que ninguém marcou. */
export function BotaoColetar({ l, mudou }: { l: { id: string; estado: LiveResumo["estado"] | null; ao_vivo: boolean; coletar: boolean }; mudou: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  // a chave vira no clique; a lista relida confirma (ou o erro desfaz)
  const [pedido, setPedido] = useState<boolean | null>(null);
  useEffect(() => { if (pedido !== null && l.coletar === pedido) setPedido(null); }, [l.coletar, pedido]);
  const ligado = pedido ?? l.coletar;
  const agora = l.estado === "nao_escolhida" && l.ao_vivo;
  if (l.estado !== "agendada" && !agora) return null;

  const trocar = async (e: MouseEvent) => {
    e.stopPropagation();
    if (enviando) return;
    const quer = agora ? true : !ligado;
    setEnviando(true);
    setErro("");
    if (!agora) setPedido(quer);
    try {
      await api(`/lives/${l.id}/coletar`, { method: "PUT", body: JSON.stringify({ coletar: quer }) });
      avisarCapacidade();
      if (agora) avisar("A Lively começa a acompanhar em até 1 minuto.");
      mudou();
    } catch (err) {
      setPedido(null);
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const dica = agora ? "Começa a acompanhar em até 1 minuto."
    : ligado ? "Não acompanhar esta live" : "Acompanhar esta live";

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 3, flex: "0 0 auto" }}>
      {agora ? (
        <button type="button" className="botao-escuro" onClick={trocar} disabled={enviando} title={dica} style={{ padding: "6px 12px", fontSize: 13, whiteSpace: "nowrap" }}>
          {enviando ? "…" : "Acompanhar agora"}
        </button>
      ) : (
        <button type="button" role="switch" aria-checked={ligado} aria-busy={enviando} onClick={trocar} title={dica}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 32, padding: "0 4px", border: 0, background: "transparent", cursor: enviando ? "progress" : "pointer", fontSize: 13, color: "var(--ink2)" }}>
          <span className="chave" aria-hidden />
          Acompanhar
        </button>
      )}
      {erro && <span style={{ fontSize: 11, color: "var(--redInk)", maxWidth: 220 }}>{erro}</span>}
    </span>
  );
}

/** Todas as lives do canal ou só as escolhidas. Em canal compartilhado, só mostra o modo (`pode` falso). */
export function SeletorModo({ canalId, modo: modoSalvo, mudou, pode }: { canalId: string; modo: ModoColeta; mudou: () => void; pode: boolean }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  // como a chave de "Acompanhar": o marcador anda no clique; o canal relido confirma (ou o erro desfaz)
  const [pedido, setPedido] = useState<ModoColeta | null>(null);
  useEffect(() => { if (pedido !== null && modoSalvo === pedido) setPedido(null); }, [modoSalvo, pedido]);
  const modo = pedido ?? modoSalvo;
  const escolher = async (m: ModoColeta) => {
    if (m === modo || enviando) return;
    setEnviando(true);
    setErro("");
    setPedido(m);
    try {
      await api(`/canais/${canalId}/modo`, { method: "PUT", body: JSON.stringify({ modo: m }) });
      avisarCapacidade();
      mudou();
    } catch (err) {
      setPedido(null);
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };
  const seg = usePolegar<HTMLDivElement>('[aria-checked="true"]', [modo]);
  const opcoes: { m: ModoColeta; t: string; d: string }[] = [
    // "Todas as lives" se explica sozinha (25/12/2026)
    { m: "todas", t: "Todas as lives", d: "" },
    { m: "escolhidas", t: "Só as que eu marcar", d: "você marca na Agenda" },
  ];
  return (
    <div>
      <div ref={seg.caixa} role="radiogroup" aria-label="O que acompanhar" style={{ position: "relative", display: "inline-flex", background: "var(--s3)", border: "1px solid var(--line2)", borderRadius: "var(--r1)", padding: 3, gap: 3 }}>
        {seg.polegar}
        {opcoes.map(o => (
          <button key={o.m} type="button" role="radio" aria-checked={o.m === modo} onClick={() => escolher(o.m)} disabled={!pode} aria-busy={enviando || undefined}
            style={{ position: "relative", zIndex: 1, fontSize: 13, fontWeight: 600, borderRadius: "var(--r1)", padding: "7px 13px", border: 0, cursor: !pode ? "default" : enviando ? "progress" : o.m === modo ? "default" : "pointer",
              background: "transparent", color: o.m === modo ? "var(--ink)" : "var(--ink3)", transition: "color var(--t2) ease" }}>
            {o.t}
          </button>
        ))}
      </div>
      {opcoes.find(o => o.m === modo)?.d && <div key={modo} style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 7, animation: "surgir .3s var(--ease) both" }}>{opcoes.find(o => o.m === modo)?.d}</div>}
      {erro && <div style={{ fontSize: 12, color: "var(--redInk)", marginTop: 4 }}>{erro}</div>}
    </div>
  );
}
