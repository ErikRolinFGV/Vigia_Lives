// Esqueletos (20/12/2026): enquanto os dados não chegam, a tela já mostra o
// formato que vai ter, com um brilho correndo. Só aparecem depois de um
// instante (.esqueleto), para o carregamento rápido não piscar.
import type { CSSProperties } from "react";
import s from "./Esqueleto.module.css";

/** Um bloco cinza do esqueleto. */
export function Osso({ w = "100%", h = 12, r, style }: { w?: number | string; h?: number; r?: number | string; style?: CSSProperties }) {
  return <span className="esq" style={{ width: w, height: h, borderRadius: r, flex: "none", ...style }} />;
}

const LARGURAS = ["62%", "48%", "71%", "55%", "66%", "44%", "58%", "69%"];

/** Linhas de lista: data à esquerda, título e subtítulo, número à direita. */
export function EsqLinhas({ n = 5, avatar = false, acao = false }: { n?: number; avatar?: boolean; acao?: boolean }) {
  return (
    <div className={s.linhas}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={s.linha} style={{ opacity: 1 - i * (0.5 / n) }}>
          {avatar ? <Osso w={36} h={36} r="50%" /> : <span className={s.col} style={{ width: 72 }}><Osso w={46} h={12} /><Osso w={64} h={10} /></span>}
          <span className={s.col} style={{ flex: 1 }}><Osso w={LARGURAS[i % LARGURAS.length]} h={13} /><Osso w={90} h={10} /></span>
          <Osso w={64} h={12} />
          {acao && <Osso w={88} h={32} r="var(--r1)" />}
        </div>
      ))}
    </div>
  );
}

/** Um cartão com cabeçalho e linhas. */
export function EsqCartao({ n = 3, acao = false, titulo = 140 }: { n?: number; acao?: boolean; titulo?: number }) {
  return (
    <div className={s.cartao}>
      <div className={s.cab}><Osso w={titulo} h={15} /></div>
      <EsqLinhas n={n} acao={acao} />
    </div>
  );
}

/** Rótulo para leitores de tela: o esqueleto em si é só desenho. */
function Lendo({ texto }: { texto: string }) {
  return <span className={s.leitor}>{texto}</span>;
}

/** O Início antes de chegar: saudação, botões e as listas. */
export function EsqInicio() {
  return (
    <div className={`${s.pagina} esqueleto`} role="status" aria-live="polite">
      <Lendo texto="Carregando o início" />
      <Osso w={150} h={12} />
      <Osso w={260} h={30} style={{ marginTop: 6 }} />
      <div className={s.botoes}>{[150, 200, 140, 160].map((w, i) => <Osso key={i} w={w} h={40} r="var(--r1)" />)}</div>
      <EsqCartao n={2} acao />
      <EsqCartao n={3} acao titulo={190} />
    </div>
  );
}

/** A página de uma live antes de chegar: linha de cima, título, história e números. */
export function EsqLive() {
  return (
    <div className="esqueleto" role="status" aria-live="polite" style={{ paddingTop: 28 }}>
      <Lendo texto="Carregando a live" />
      <div className={s.topoLive}><Osso w={220} h={12} /><span style={{ flex: 1 }} /><Osso w={120} h={34} r="var(--r1)" /><Osso w={110} h={34} r="var(--r1)" /></div>
      <Osso w="72%" h={30} style={{ marginTop: 14 }} />
      <Osso w="38%" h={30} style={{ marginTop: 10 }} />
      <div className={s.cartao} style={{ marginTop: 22, padding: 18 }}><Osso w={130} h={14} /><Osso h={22} style={{ marginTop: 18 }} /><Osso w="85%" h={10} style={{ marginTop: 14 }} /></div>
      <EsqFaixa />
    </div>
  );
}

/** A faixa de números do topo da live. */
export function EsqFaixa({ n = 5 }: { n?: number }) {
  return (
    <div className={s.faixa} style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={s.num}><Osso w="70%" h={11} /><Osso w="45%" h={26} /></div>
      ))}
    </div>
  );
}

/** As seções da live (números, gráfico) antes de chegarem. */
export function EsqSecoes() {
  return (
    <div className="esqueleto" role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Lendo texto="Carregando os números da live" />
      <EsqFaixa />
      <div className={s.cartao} style={{ padding: 20 }}>
        <Osso w={120} h={15} />
        <div style={{ display: "flex", gap: 32, marginTop: 18 }}>{[0, 1, 2, 3].map(i => <span key={i} className={s.col}><Osso w={70} h={10} /><Osso w={56} h={16} /></span>)}</div>
        <div className={s.grafico}>{Array.from({ length: 36 }, (_, i) => <span key={i} className="esq" style={{ height: `${22 + 60 * Math.abs(Math.sin(i * 0.55)) * (0.5 + i / 72)}%` }} />)}</div>
      </div>
    </div>
  );
}

/** O canal antes de chegar: foto, nome e a lista das lives. */
export function EsqCanal() {
  return (
    <div className="esqueleto" role="status" aria-live="polite" style={{ paddingTop: 28 }}>
      <Lendo texto="Carregando o canal" />
      <div className={s.topoLive} style={{ gap: 18 }}><Osso w={64} h={64} r="50%" /><span className={s.col} style={{ flex: 1 }}><Osso w={200} h={26} /><Osso w={260} h={11} /></span><Osso w={150} h={36} /></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", gap: 16, marginTop: 24 }}>
        <Osso h={190} r="var(--r2)" /><Osso h={190} r="var(--r2)" />
      </div>
      <div className={s.cartao} style={{ marginTop: 16 }}><EsqLinhas n={6} /></div>
    </div>
  );
}

/** Os cartões dos canais. */
export function EsqCanais({ n = 3 }: { n?: number }) {
  return (
    <div className={`${s.grade} esqueleto`} role="status" aria-live="polite">
      <Lendo texto="Carregando os canais" />
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={s.cartao} style={{ padding: "20px 22px", display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", gap: 14, alignItems: "center" }}><Osso w={60} h={60} r="50%" /><span className={s.col} style={{ flex: 1 }}><Osso w="60%" h={17} /><Osso w="40%" h={11} /></span></div>
          <Osso h={64} r="var(--r2)" />
          <Osso w="50%" h={11} />
        </div>
      ))}
    </div>
  );
}

/** Um documento (relatório) antes de chegar. */
export function EsqDocumento() {
  return (
    <div className="esqueleto" role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 880 }}>
      <Lendo texto="Carregando o relatório" />
      <Osso w={180} h={12} />
      <Osso w="70%" h={28} />
      <div className={s.cartao} style={{ padding: 22, display: "flex", flexDirection: "column", gap: 12, marginTop: 8 }}>
        {["94%", "88%", "91%", "60%", "0", "86%", "92%", "48%"].map((w, i) => w === "0" ? <span key={i} style={{ height: 6 }} /> : <Osso key={i} w={w} h={11} />)}
      </div>
    </div>
  );
}
