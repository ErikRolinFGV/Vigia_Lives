// Os relatórios da Fama de uma live (plano Empresarial), para os botões que
// abrem ou geram um: o do topo da página, o menu das partes no link inteiro
// e o da seção "Quando a live mudou".
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, useApi } from "../../api/client";
import type { Plano } from "../../api/types";
import { avisarCreditos } from "../../components/Creditos";
import { mostrarPronto, type Fase } from "../../components/BotaoProgresso";

/** "mudou": a versão já tem a seção "Quando a live mudou" (relatórios de antes de 07/12/2026 não têm). */
export type VersaoRelatorio = { id: number; versao: number; criado_em: string; mudou: boolean };

export function useTemFama() {
  const plano = useApi<Plano>("/plano");
  return !!plano.dados?.fama?.incluida;
}

/** id null: não busca (plano sem Fama, menu fechado). */
export function useRelatorio(id: string | null) {
  const nav = useNavigate();
  const rels = useApi<{ versoes: VersaoRelatorio[] }>(id ? `/lives/${encodeURIComponent(id)}/relatorios` : null);
  const [fase, setFase] = useState<Fase>("parado");
  const [erro, setErro] = useState("");
  /** Gera uma versão nova (não gasta créditos) e abre; ancora = "#mudou" leva direto à seção. */
  const gerar = async (ancora = "") => {
    if (!id) return;
    setFase("fazendo"); setErro("");
    try {
      const r = await api<{ id: number }>(`/lives/${encodeURIComponent(id)}/relatorios`, { method: "POST" });
      avisarCreditos();
      setFase("pronto");
      await mostrarPronto();
      nav(`/yt/relatorios/${r.id}${ancora}`);
    } catch (e) { setErro((e as Error).message); setFase("parado"); }
  };
  return { pronto: !!rels.dados, ultima: rels.dados?.versoes[0] ?? null, gerar, fase, erro };
}
