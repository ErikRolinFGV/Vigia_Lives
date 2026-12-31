// O pico de uma live nas listas. A parte que começou com o público do que
// passava antes no mesmo link, e não passou disso, não tem pico: diz quanto
// recebeu (30/12/2026: o pós-jogo levava o pico do jogo).
import { DEFINICAO } from "../lib/ficha";
import { n } from "../lib/format";

export function Pico({ l, formato = n, agora = false }: {
  l: { pico: number | null; recebeu: number | null }; formato?: (v: number | null) => string; agora?: boolean;
}) {
  if (l.pico == null && l.recebeu) return <span title={DEFINICAO.recebeu}>recebeu <b className="tnum">{formato(l.recebeu)}</b></span>;
  return <>pico <b className="tnum">{formato(l.pico)}</b>{agora && " até agora"}</>;
}
