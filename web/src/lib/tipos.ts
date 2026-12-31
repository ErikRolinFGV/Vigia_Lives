// O tipo de cada live, que a API lê do título (api/tipos.py): os nomes e a ordem em que as telas mostram.
import type { TipoLive } from "../api/types";

export const TIPOS: { tipo: TipoLive; um: string; varios: string }[] = [
  { tipo: "jogo", um: "Jogo", varios: "Jogos" },
  { tipo: "esporte", um: "Outro esporte", varios: "Outros esportes" },
  { tipo: "programa", um: "Programa", varios: "Programas e outras" },
  { tipo: "reprise", um: "Reprise", varios: "Reprises e compactos" },
  { tipo: "som_ambiente", um: "Som ambiente", varios: "Som ambiente" },
];

export const nomeTipo = (t: TipoLive) => TIPOS.find(x => x.tipo === t)?.um ?? "";
