// Tutorial da Lively: abre sozinho na primeira entrada da conta e, depois,
// pelo "?" do topo. O app fica de fundo, escurecido; cada passo recorta uma
// parte dele e explica em uma ou duas frases. "Próximo" (ou →) avança,
// × (ou Esc) fecha. Os alvos são marcados no app com data-tour="...".
//
// Movimento (20/12/2026): o recorte sai do centro da tela e corre de um alvo
// para o outro; o cartão corre junto enquanto o lado da seta não muda, e só o
// texto troca, entrando pelo lado para onde o tour andou. Ao chegar, um anel
// pisca em volta do alvo. Fechar esmaece tudo antes de sumir.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Tutorial.module.css";
import { semMovimento } from "../lib/movimento";

type Lado = "direita" | "abaixo" | "acima" | "esquerda";
export type Passo = { alvo?: string; lado?: Lado; titulo: string; texto: string; nota?: string };

export function passosDoTutorial(temFama: boolean): Passo[] {
  return [
    {
      titulo: "Boas-vindas à Lively",
      texto: "A Lively acompanha o chat e a audiência das lives do YouTube enquanto elas estão no ar. Veja onde fica cada coisa.",
    },
    {
      alvo: "inicio", lado: "direita", titulo: "Início",
      texto: "O que está no ar, o que acabou de acontecer e as próximas 24 horas. O número em vermelho diz quantas lives a Lively está acompanhando agora.",
    },
    {
      alvo: "canais", lado: "direita", titulo: "Comece pelos canais",
      texto: "Busque um canal pelo nome ou cole o @. A Lively segue a agenda dele e acompanha as lives sozinha, mesmo com o app fechado.",
    },
    {
      alvo: "agenda", lado: "direita", titulo: "Agenda",
      texto: "As próximas lives de todos os canais. Ligue “Acompanhar” nas que interessam e veja quanto da capacidade do dia elas usam.",
    },
    {
      alvo: "capacidade", lado: "direita", titulo: "Capacidade de hoje",
      texto: "Quanto do dia já está usado ou reservado, em todas as páginas. Clique para ver os próximos dias na Agenda.",
    },
    ...(temFama ? [{
      alvo: "creditos", lado: "direita" as Lado, titulo: "Créditos da Fama",
      texto: "O que ainda dá para pedir à Fama este mês: uma pergunta gasta 1 crédito e uma comparação 2. Clique para ver no que os créditos foram gastos.",
    }] : []),
    {
      alvo: "acervo", lado: "direita", titulo: "Acervo",
      texto: "Toda live acompanhada fica guardada aqui. Abra uma para ver o que aconteceu, ou escolha algumas para comparar lado a lado.",
    },
    ...(temFama ? [{
      alvo: "relatorios", lado: "direita" as Lado, titulo: "Relatórios",
      texto: "Na página de uma live, peça um relatório à Fama: o que os números significam e como a live se saiu contra as parecidas. Ele fica guardado aqui, pronto para baixar em PDF ou publicar por link.",
    }] : []),
    temFama ? {
      alvo: "fama", lado: "acima", titulo: "Pergunte à Fama",
      texto: "Pergunte o que quiser sobre suas lives ou sobre o app. Ela responde com os números e indica os momentos para assistir.",
    } : {
      alvo: "fama", lado: "acima", titulo: "Fama",
      texto: "A assistente da Lively responde perguntas sobre suas lives e escreve relatórios. Ela vem no plano Empresarial.",
    },
    {
      alvo: "guia", lado: "direita", titulo: "Guia",
      texto: "O que é a capacidade, o que quer dizer cada situação de uma live e cada número. O ? no topo também abre o Guia, e lá dá para refazer este tour.",
    },
    {
      alvo: "conta", lado: "abaixo", titulo: "Sua conta",
      texto: "Na sua foto ficam o nome da conta, que assina os links que você publicar, o plano e as preferências.",
    },
  ];
}

const FOLGA = 6;    // em volta do recorte
const VAO = 14;     // entre o recorte e o cartão (a seta mora aqui)
const MARGEM = 12;  // do cartão até a borda da tela

type Caixa = { x: number; y: number; w: number; h: number };

function medir(alvo?: string): Caixa | null {
  if (!alvo) return null;
  const el = document.querySelector<HTMLElement>(`[data-tour="${alvo}"]`);
  const r = el?.getBoundingClientRect();
  if (!r || !r.width || !r.height) return null;
  // a folga não passa da borda da tela (o contorno do recorte precisa aparecer inteiro)
  const x = Math.max(3, r.left - FOLGA), y = Math.max(3, r.top - FOLGA);
  const x2 = Math.min(window.innerWidth - 3, r.right + FOLGA), y2 = Math.min(window.innerHeight - 3, r.bottom + FOLGA);
  return { x, y, w: x2 - x, h: y2 - y };
}

const entre = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Onde o cartão cabe: o lado pedido primeiro; se nenhum couber, null (centro da tela). */
function posicionar(b: Caixa, cw: number, ch: number, pedido: Lado) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const cabe: Record<Lado, boolean> = {
    direita: b.x + b.w + VAO + cw <= vw - MARGEM,
    esquerda: b.x - VAO - cw >= MARGEM,
    abaixo: b.y + b.h + VAO + ch <= vh - MARGEM,
    acima: b.y - VAO - ch >= MARGEM,
  };
  const lado = ([pedido, "direita", "abaixo", "acima", "esquerda"] as Lado[]).find(l => cabe[l]);
  if (!lado) return null;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  if (lado === "direita" || lado === "esquerda") {
    const top = entre(cy - ch / 2, MARGEM, vh - ch - MARGEM);
    return { lado, left: lado === "direita" ? b.x + b.w + VAO : b.x - VAO - cw, top, seta: entre(cy - top, 18, ch - 18) };
  }
  const left = entre(cx - cw / 2, MARGEM, vw - cw - MARGEM);
  return { lado, left, top: lado === "abaixo" ? b.y + b.h + VAO : b.y - VAO - ch, seta: entre(cx - left, 18, cw - 18) };
}

export function Tutorial({ passos, fechar: fecharJa }: { passos: Passo[]; fechar: () => void }) {
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);            // 1 = avançou, -1 = voltou
  const [saindo, setSaindo] = useState(false);
  const p = passos[Math.min(i, passos.length - 1)];
  const ultimo = i >= passos.length - 1;
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const [tam, setTam] = useState({ w: 340, h: 180 });
  const cartao = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLButtonElement>(null);

  const fechar = useCallback(() => {
    if (semMovimento()) { fecharJa(); return; }
    setSaindo(true);
    window.setTimeout(fecharJa, 180);
  }, [fecharJa]);
  const proximo = useCallback(() => {
    if (ultimo) { fechar(); return; }
    setDir(1);
    setI(x => x + 1);
  }, [ultimo, fechar]);
  const voltar = useCallback(() => { setDir(-1); setI(x => Math.max(0, x - 1)); }, []);

  // o recorte segue o alvo do passo, inclusive se a janela mudar de tamanho ou rolar
  useLayoutEffect(() => {
    document.querySelector<HTMLElement>(`[data-tour="${p.alvo}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const ler = () => setCaixa(medir(p.alvo));
    ler();
    window.addEventListener("resize", ler);
    window.addEventListener("scroll", ler, true);
    return () => { window.removeEventListener("resize", ler); window.removeEventListener("scroll", ler, true); };
  }, [p.alvo]);

  // o tamanho real do cartão, para caber ao lado do recorte
  useLayoutEffect(() => {
    const c = cartao.current;
    if (!c) return;
    const w = c.offsetWidth, h = c.offsetHeight;
    setTam(t => (t.w === w && t.h === h ? t : { w, h }));
  }, [i, caixa]);

  // teclado: Esc fecha, setas andam
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); fechar(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); proximo(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); voltar(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [fechar, proximo, voltar]);

  // o app de fundo não recebe foco nem clique; ao fechar, o foco volta para onde estava
  useEffect(() => {
    const raiz = document.getElementById("root");
    const antes = document.activeElement as HTMLElement | null;
    raiz?.setAttribute("inert", "");
    return () => { raiz?.removeAttribute("inert"); antes?.focus?.({ preventScroll: true }); };
  }, []);
  useEffect(() => { principal.current?.focus({ preventScroll: true }); }, [i]);

  const pos = caixa ? posicionar(caixa, tam.w, tam.h, p.lado ?? "direita") : null;
  const vertical = pos?.lado === "direita" || pos?.lado === "esquerda";
  // sem alvo, o recorte vira um ponto no meio da tela: o escuro cobre tudo e,
  // no passo seguinte, ele se abre dali até o alvo
  const r = caixa ?? { x: window.innerWidth / 2, y: window.innerHeight / 2, w: 0, h: 0 };

  return createPortal(
    <div className={s.camada} data-imprimir="nao" data-saindo={saindo || undefined}>
      <div className={s.recorte} data-vazio={!caixa || undefined} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
      {caixa && <div key={i} className={s.anel} style={{ left: caixa.x, top: caixa.y, width: caixa.w, height: caixa.h }} aria-hidden />}
      <div key={pos?.lado ?? "centro"} ref={cartao} className={pos ? s.cartao : `${s.cartao} ${s.centro}`} data-lado={pos?.lado}
        style={pos ? { left: pos.left, top: pos.top } : undefined}
        role="dialog" aria-modal="true" aria-labelledby="tutorial-titulo" aria-describedby="tutorial-texto">
        {pos && <span className={s.seta} style={vertical ? { top: pos.seta } : { left: pos.seta }} aria-hidden />}
        <button type="button" className={s.fechar} onClick={fechar} aria-label="Fechar tutorial">×</button>
        <div key={i} className={s.miolo} style={{ ["--dx" as string]: `${dir * 12}px` }}>
          {!p.alvo && i === 0 && <span className={s.logo}><img src="/logo-azul.svg" alt="" /></span>}
          <h2 id="tutorial-titulo" className={s.titulo}>{p.titulo}</h2>
          <p id="tutorial-texto" className={s.texto}>{p.texto}</p>
          {p.nota && <p className={s.nota}>{p.nota}</p>}
        </div>
        <div className={s.rodape}>
          <div className={s.pontos} role="img" aria-label={`Passo ${i + 1} de ${passos.length}`}>
            {passos.map((_, k) => <i key={k} data-on={k === i || undefined} />)}
          </div>
          {i === 0
            ? <button type="button" className={s.secundario} onClick={fechar}>Pular</button>
            : <button type="button" className={s.secundario} onClick={voltar}>Voltar</button>}
          <button ref={principal} type="button" className={s.primario} onClick={proximo}>
            {i === 0 ? "Começar" : ultimo ? "Concluir" : "Próximo"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
