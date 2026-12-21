// Filtro de lives por situação: o que está sendo ouvido, o que já foi, o que
// vai ser e o que ficou de fora.
import type { LiveResumo } from "../api/types";
import { usePolegar } from "./Segmentos";

export type Grupo = "todas" | "coletando" | "coletadas" | "vao" | "nao_escolhidas" | "perdidas" | "descartadas";

export const NOMES_GRUPO: Record<Grupo, string> = {
  todas: "Todas",
  coletando: "Acompanhando agora",
  coletadas: "Acompanhadas",
  vao: "Marcadas",
  nao_escolhidas: "Não marcadas",
  perdidas: "Perdidas",
  descartadas: "Descartadas",
};

type Item = Pick<LiveResumo, "estado" | "coletar"> & { descartada?: LiveResumo["descartada"] };

export function grupo(l: Item): Exclude<Grupo, "todas"> {
  if (l.descartada) return "descartadas";
  if (l.estado === "no_ar") return "coletando";
  if (l.estado === "coletada" || l.estado === "parcial") return "coletadas";
  if (l.estado === "perdida") return "perdidas";
  if (l.estado === "agendada") return l.coletar ? "vao" : "nao_escolhidas";
  return "nao_escolhidas";
}

/** Chips com contagem; grupos vazios somem (menos "Todas" e o ativo). */
export function Filtros({ itens, ativo, mudar, grupos }: {
  itens: Item[]; ativo: Grupo; mudar: (g: Grupo) => void; grupos: Grupo[];
}) {
  // descartadas ficam fora de "Todas": só aparecem no filtro delas
  const conta = (g: Grupo) => (g === "todas" ? itens.filter(l => !l.descartada).length : itens.filter(l => grupo(l) === g).length);
  const visiveis = grupos.filter(g => g === "todas" || g === ativo || conta(g) > 0);
  const chips = usePolegar<HTMLDivElement>('[aria-checked="true"]', [ativo, visiveis.join()], "pilula");
  return (
    <div ref={chips.caixa} role="radiogroup" aria-label="Filtrar lives" style={{ position: "relative", display: "flex", gap: 6, flexWrap: "wrap" }}>
      {chips.polegar}
      {visiveis.map(g => {
        const sel = g === ativo;
        return (
          <button key={g} type="button" role="radio" aria-checked={sel} onClick={() => mudar(g)}
            style={{ position: "relative", zIndex: 1, fontSize: 12.5, fontWeight: 600, borderRadius: 99, padding: "5px 11px", cursor: "pointer",
              border: `1px solid ${sel ? "transparent" : "var(--line2)"}`, background: "transparent",
              color: sel ? "var(--ink)" : "var(--ink3)", transition: "color var(--t2) ease, border-color var(--t2) ease" }}>
            {NOMES_GRUPO[g]} <span className="tnum" style={{ color: "var(--ink4)", marginLeft: 3 }}>{conta(g)}</span>
          </button>
        );
      })}
    </div>
  );
}
