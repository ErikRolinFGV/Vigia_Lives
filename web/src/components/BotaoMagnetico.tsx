import type { ButtonHTMLAttributes } from "react";
import { useMagnetico } from "../lib/movimento";

/** Um botão com ímã (lib/movimento useMagnetico). Só para a ação principal da tela. */
export function BotaoMagnetico(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  const ref = useMagnetico<HTMLButtonElement>();
  return <button type="button" {...props} ref={ref} />;
}
