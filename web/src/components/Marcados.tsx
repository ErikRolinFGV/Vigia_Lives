// Momentos marcados pela própria conta (20/12/2026): "Entrada do anúncio",
// "Intervalo", com nome, descrição e, se quiser, até que horas. Marca-se ao
// vivo (o agora, ou uns minutos antes, e "Acabou" depois) ou na página da live
// (um clique no gráfico, ou arrastar para o intervalo). Só a conta vê; a Fama
// lê os marcados da conta (api/marcados.py) e responde sobre eles.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api, useApi } from "../api/client";
import type { MomentoMarcado } from "../api/types";
import type { Geo } from "../lib/chart";
import { duracao, hhmm, n } from "../lib/format";
import { useSessao } from "../state/sessao";
import { avisar } from "./Avisos";
import { Erro } from "./basicos";
import { Modal, btnAcao, btnCancelar } from "./Modal";
import { usePolegar } from "./Segmentos";
import { Segurar } from "./Segurar";
import s from "./Marcados.module.css";

export type CorpoMarcado = {
  nome?: string; descricao?: string | null; ini?: number; fim?: number | null;
  agora?: boolean; ha?: number; aberto?: boolean; acabou_agora?: boolean;
};

const ordenar = (xs: MomentoMarcado[]) => [...xs].sort((a, b) => a.ini - b.ini || a.id - b.id);

/** A lista da conta numa live, com criar, mudar e apagar já refletidos na tela. */
export function useMarcados(liveId: string, ativo = true) {
  const base = `/lives/${encodeURIComponent(liveId)}/marcados`;
  const r = useApi<{ marcados: MomentoMarcado[] }>(ativo ? base : null);
  // o que a tela já mudou antes da próxima leitura chegar
  const [local, setLocal] = useState<MomentoMarcado[] | null>(null);
  useEffect(() => { setLocal(null); }, [r.dados]);
  const atual = () => local ?? r.dados?.marcados ?? [];
  const criar = async (corpo: CorpoMarcado) => {
    const m = await api<MomentoMarcado>(base, { method: "POST", body: JSON.stringify(corpo) });
    setLocal(ordenar([...atual(), m]));
    r.recarregar();
    return m;
  };
  const mudar = async (id: number, corpo: CorpoMarcado) => {
    const m = await api<MomentoMarcado>(`${base}/${id}`, { method: "PATCH", body: JSON.stringify(corpo) });
    setLocal(ordenar(atual().map(x => (x.id === id ? m : x))));
    r.recarregar();
    return m;
  };
  const apagar = async (id: number) => {
    await api(`${base}/${id}`, { method: "DELETE" });
    setLocal(atual().filter(x => x.id !== id));
    r.recarregar();
  };
  return { lista: local ?? r.dados?.marcados ?? [], carregou: !!r.dados, criar, mudar, apagar };
}
export type Marcados = ReturnType<typeof useMarcados>;

/** A pergunta que o "Perguntar à Fama" de um momento marcado deixa escrita. */
export function perguntaMarcado(m: MomentoMarcado, relogio: (t: number) => string) {
  const quando = m.fim != null ? `das ${relogio(m.ini)} às ${relogio(m.fim)}` : `às ${relogio(m.ini)}`;
  return `No momento que marquei, “${m.nome}” (${quando}): o que aconteceu com a audiência e com o chat?`;
}

const SUGESTOES = ["Anúncio", "Intervalo", "Gol", "Entrevista"];
const NOME_MAX = 60, DESC_MAX = 500;

function Sugestoes({ usar }: { usar: (t: string) => void }) {
  return (
    <div className={s.sugestoes} aria-label="Sugestões de nome">
      {SUGESTOES.map(t => <button key={t} type="button" onClick={() => usar(t)}>{t}</button>)}
    </div>
  );
}

function Textos({ nome, setNome, desc, setDesc, foco }: {
  nome: string; setNome: (t: string) => void; desc: string; setDesc: (t: string) => void; foco?: boolean;
}) {
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => { if (foco) campo.current?.focus(); }, [foco]);
  return (
    <>
      <label className={s.campo}>
        <span>Nome</span>
        <input ref={campo} className={s.inp} value={nome} maxLength={NOME_MAX} onChange={e => setNome(e.target.value)}
          placeholder="Ex.: Entrada do anúncio" />
      </label>
      {!nome.trim() && <Sugestoes usar={setNome} />}
      <label className={s.campo}>
        <span>Descrição</span>
        <textarea className={s.inp} value={desc} maxLength={DESC_MAX} rows={2} onChange={e => setDesc(e.target.value)}
          placeholder="O que aconteceu, para lembrar depois" />
      </label>
    </>
  );
}

// ---------------------------------------------------------------- marcar na página da live

function hms(txt: string): number | null {
  const m = txt.trim().match(/^(\d{1,2})[:h](\d{2})(?::(\d{2}))?$/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) : null;
}

const W = 1000, H = 140;

/**
 * A janela de marcar ou editar um momento numa live que já tem curva: um
 * clique no gráfico marca o começo; arrastar marca o intervalo. As horas
 * também podem ser digitadas (HH:MM ou HH:MM:SS, no relógio da conta).
 */
export function MarcarMomento({ inicio, serie, fimLive, editar, salvar, apagar, fechar }: {
  inicio: string; serie: { t: number[]; esp: (number | null)[] } | null; fimLive: number;
  editar?: MomentoMarcado; salvar: (c: CorpoMarcado) => Promise<unknown>; apagar?: () => Promise<unknown>; fechar: () => void;
}) {
  const { conta } = useSessao();
  const t0 = Date.parse(inicio);
  const fim = Math.max(60, fimLive);
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: conta.tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const relogio = (t: number) => fmt.format(new Date(t0 + t * 1000));
  const curto = (t: number) => relogio(t).slice(0, 5);

  const [ini, setIni] = useState<number | null>(editar?.ini ?? null);
  const [ate, setAte] = useState<number | null>(editar?.fim ?? null);
  const [txtIni, setTxtIni] = useState(editar ? relogio(editar.ini) : "");
  const [txtAte, setTxtAte] = useState(editar?.fim != null ? relogio(editar.fim) : "");
  const [comFim, setComFim] = useState(editar?.fim != null);
  const [nome, setNome] = useState(editar?.nome ?? "");
  const [desc, setDesc] = useState(editar?.descricao ?? "");
  const [hover, setHover] = useState<number | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const arrasto = useRef<number | null>(null);

  const x = (t: number) => (t / fim) * W;
  const esp = serie?.esp ?? [];
  const max = Math.max(1, ...esp.map(v => v ?? 0));
  const y = (v: number) => H - 6 - (v / max) * (H - 18);
  const pts = serie ? serie.t.map((t, i) => (esp[i] == null ? null : `${x(t).toFixed(1)},${y(esp[i]!).toFixed(1)}`)) : [];
  const caminho = pts.reduce((acc, p, i) => (p == null ? acc : `${acc}${i === 0 || pts[i - 1] == null ? "M" : "L"}${p}`), "");
  const valorEm = (t: number) => {
    if (!serie) return null;
    const i = serie.t.findIndex(u => u >= t);
    return i < 0 ? null : esp[i];
  };
  const tDoMouse = (ev: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    // no minuto cheio do relógio, não do início da live
    const s0 = Math.floor(t0 / 1000) % 60;
    return Math.min(fim, Math.max(0, Math.round((f * fim + s0) / 60) * 60 - s0));
  };
  const definir = (a: number, b: number | null) => {
    setIni(a); setTxtIni(relogio(a));
    setAte(b); setTxtAte(b != null ? relogio(b) : "");
    setComFim(b != null);
    setErro("");
  };
  const apertar = (ev: React.PointerEvent) => {
    const t = tDoMouse(ev);
    arrasto.current = t;
    definir(t, null);
    svg.current!.setPointerCapture(ev.pointerId);
  };
  const mover = (ev: React.PointerEvent) => {
    const t = tDoMouse(ev);
    setHover(t);
    const a = arrasto.current;
    if (a == null) return;
    if (Math.abs(t - a) >= 60) definir(Math.min(a, t), Math.max(a, t));
    else definir(a, null);
  };

  const lerHora = (txt: string): number | null | "erro" => {
    if (!txt.trim()) return null;
    const h = hms(txt), h0 = hms(relogio(0));
    if (h == null || h0 == null) return "erro";
    return (h - h0 + 86400) % 86400;
  };
  const confirmarIni = () => {
    const t = lerHora(txtIni);
    if (t === "erro") { setErro(`Hora inválida: “${txtIni}”. Use HH:MM ou HH:MM:SS.`); return; }
    if (t != null) { setIni(t); setTxtIni(relogio(t)); setErro(""); }
  };
  const confirmarAte = () => {
    const t = lerHora(txtAte);
    if (t === "erro") { setErro(`Hora inválida: “${txtAte}”. Use HH:MM ou HH:MM:SS.`); return; }
    setAte(t); setErro("");
    if (t != null) setTxtAte(relogio(t));
  };

  const enviar = async () => {
    if (ini == null) { setErro("Escolha a hora: clique no gráfico ou digite."); return; }
    if (ini < 0 || ini > fim) { setErro(`A hora fica fora da live (${curto(0)} às ${curto(fim)}).`); return; }
    const b = comFim ? ate : null;
    if (b != null && b <= ini) { setErro("O fim precisa vir depois do começo."); return; }
    if (!nome.trim()) { setErro("Dê um nome ao momento."); return; }
    setEnviando(true); setErro("");
    try {
      await salvar({ nome: nome.trim(), descricao: desc.trim() || null, ini, fim: b });
      avisar(editar ? "Momento atualizado." : "Momento marcado.");
      fechar();
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };
  const [apagando, setApagando] = useState(false);
  const tirar = async () => {
    if (!apagar) return;
    setApagando(true);
    try {
      await apagar();
      avisar("Momento apagado.");
      fechar();
    } catch (e) {
      setErro((e as Error).message);
      setApagando(false);
    }
  };

  const leitura = hover ?? ini;
  const vLeitura = leitura != null ? valorEm(leitura) : null;
  const b = comFim ? ate : null;

  return (
    <Modal fechar={fechar} largura={680}>
      <div className={s.janela}>
        <h2 className={s.titulo}>{editar ? "Editar momento" : "Marcar momento"}</h2>
        <div className={s.leitura} aria-live="polite">
          {leitura != null ? <><b>{curto(leitura)}</b>{vLeitura != null && <> · {n(vLeitura)} assistindo</>}</> : " "}
        </div>
        <div className={s.grafico}>
          <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.svg} role="img" aria-label="Audiência da live"
            onPointerDown={apertar} onPointerMove={mover} onPointerUp={() => { arrasto.current = null; }} onPointerLeave={() => setHover(null)}>
            {ini != null && b != null && <rect className={s.faixa} x={x(ini)} y={0} width={Math.max(0, x(b) - x(ini))} height={H} />}
            {caminho && <path d={caminho} className={s.curva} vectorEffect="non-scaling-stroke" />}
            {hover != null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className={s.guia} vectorEffect="non-scaling-stroke" />}
            {ini != null && <line x1={x(ini)} x2={x(ini)} y1={0} y2={H} className={s.marco} vectorEffect="non-scaling-stroke" />}
            {ini != null && b != null && <line x1={x(b)} x2={x(b)} y1={0} y2={H} className={s.marco} vectorEffect="non-scaling-stroke" />}
          </svg>
        </div>
        <div className={s.eixo}><span>{curto(0)}</span><span>{curto(fim)}</span></div>

        <div className={s.horas}>
          <label className={s.campo}>
            <span>Começa</span>
            <input className={`${s.inp} ${s.inpHora}`} value={txtIni} placeholder={curto(0)} onChange={e => setTxtIni(e.target.value)}
              onBlur={confirmarIni} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); confirmarIni(); } }} />
          </label>
          {comFim ? (
            <>
              <label className={s.campo}>
                <span>Acaba</span>
                <input className={`${s.inp} ${s.inpHora}`} value={txtAte} onChange={e => setTxtAte(e.target.value)} autoFocus={!editar && ate == null}
                  onBlur={confirmarAte} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); confirmarAte(); } }} />
              </label>
              {ini != null && b != null && b > ini && <span className={s.dur}>{duracao(b - ini)}</span>}
              <button type="button" className={s.linkFim} onClick={() => { setComFim(false); setAte(null); setTxtAte(""); }}>Sem fim</button>
            </>
          ) : (
            <button type="button" className={s.linkFim} onClick={() => setComFim(true)}>+ Até que horas</button>
          )}
        </div>

        <Textos nome={nome} setNome={setNome} desc={desc} setDesc={setDesc} />

        {erro && <Erro texto={erro} />}
        <div className={s.acoes}>
          {apagar && <Segurar discreto rotulo="Segure para apagar" fazendo="Apagando…" ocupado={apagando} aoConfirmar={tirar} />}
          <span style={{ flex: 1 }} />
          <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
          <button type="button" aria-busy={enviando || undefined} disabled={enviando} style={btnAcao(!enviando)} onClick={enviar}>
            {enviando ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- marcar ao vivo

const HA = [{ s: 0, r: "Agora" }, { s: 60, r: "1 min antes" }, { s: 120, r: "2 min antes" }, { s: 300, r: "5 min antes" }];

/** Ao vivo: o momento começa agora (o relógio da Lively) ou uns minutos antes; "Ainda acontecendo" deixa o fim para o "Acabou". */
export function MarcarAgora({ salvar, fechar }: { salvar: (c: CorpoMarcado) => Promise<unknown>; fechar: () => void }) {
  const [nome, setNome] = useState("");
  const [desc, setDesc] = useState("");
  const [ha, setHa] = useState(0);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const seg = usePolegar<HTMLDivElement>('[aria-checked="true"]', [ha], "seg");
  const enviar = async () => {
    if (!nome.trim()) { setErro("Dê um nome ao momento."); return; }
    setEnviando(true); setErro("");
    try {
      await salvar({ nome: nome.trim(), descricao: desc.trim() || null, agora: true, ha, aberto });
      avisar("Momento marcado.");
      fechar();
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };
  return (
    <Modal fechar={fechar} largura={500}>
      <form className={s.janela} onSubmit={e => { e.preventDefault(); enviar(); }}>
        <h2 className={s.titulo}>Marcar momento</h2>
        <div ref={seg.caixa} className={s.quando} role="radiogroup" aria-label="Quando começou">
          {seg.polegar}
          {HA.map(h => <button key={h.s} type="button" role="radio" aria-checked={ha === h.s} onClick={() => setHa(h.s)}>{h.r}</button>)}
        </div>
        <Textos nome={nome} setNome={setNome} desc={desc} setDesc={setDesc} foco />
        <button type="button" role="switch" aria-checked={aberto} className={s.aberto} onClick={() => setAberto(a => !a)}>
          <span className="chave" />Ainda está acontecendo
        </button>
        {erro && <Erro texto={erro} />}
        <div className={s.acoes}>
          <span style={{ flex: 1 }} />
          <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
          <button type="submit" aria-busy={enviando || undefined} disabled={enviando} style={btnAcao(!enviando)}>{enviando ? "Marcando…" : "Marcar"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- lista

const ICONE_BANDEIRA = <svg viewBox="0 0 12 12" aria-hidden><path d="M3 1.5v9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M3.6 2h6l-1.6 2.3 1.6 2.3h-6z" fill="currentColor" /></svg>;

/** Os momentos marcados, um por linha, com Assistir, Perguntar à Fama, Editar e, no que ainda acontece, Acabou. */
export function ListaMarcados({ lista, relogio, editar, acabou, perguntar }: {
  lista: MomentoMarcado[]; relogio: (t: number) => string;
  editar?: (m: MomentoMarcado) => void; acabou?: (m: MomentoMarcado) => Promise<unknown>; perguntar?: (m: MomentoMarcado) => void;
}) {
  const [fechando, setFechando] = useState<number | null>(null);
  return (
    <ol className={s.lista}>
      {lista.map(m => (
        <li key={m.id} id={`marcado-${m.id}`} className={s.item} data-aberto={m.aberto || undefined}>
          <span className={s.bandeira}>{ICONE_BANDEIRA}</span>
          <span className={s.hora}>
            {relogio(m.ini)}{m.fim != null && <> – {relogio(m.fim)}</>}
            <small>{m.fim != null ? duracao(m.fim - m.ini) : `${hhmm(m.ini)} de live`}</small>
          </span>
          <div className={s.corpo}>
            <b>{m.nome}</b>
            {m.aberto && <span className={s.agora}><i />acontecendo agora</span>}
            {m.descricao && <span className={s.desc}>{m.descricao}</span>}
          </div>
          <div className={s.itemAcoes}>
            {m.aberto && acabou && (
              <button type="button" className={s.acabou} aria-busy={fechando === m.id || undefined} disabled={fechando === m.id}
                onClick={async () => { setFechando(m.id); try { await acabou(m); } finally { setFechando(null); } }}>Acabou</button>
            )}
            <a href={m.link} target="_blank" rel="noopener noreferrer">Assistir ↗</a>
            {perguntar && <button type="button" onClick={() => perguntar(m)}>Perguntar à Fama</button>}
            {editar && <button type="button" onClick={() => editar(m)}>Editar</button>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- nos gráficos

/**
 * A faixa do intervalo e a bandeira no começo de cada momento marcado, por
 * cima de um gráfico de série (o `extra` do SerieChart). `x` leva segundos ao
 * eixo do gráfico; `ateAgora` é onde termina o que ainda acontece.
 */
export function MarcasMarcados({ lista, g, x, relogio, ateAgora, clicar }: {
  lista: MomentoMarcado[]; g: Geo; x: (t: number) => number; relogio: (t: number) => string;
  ateAgora?: number; clicar?: (m: MomentoMarcado) => void;
}): ReactNode {
  return (
    <g>
      {lista.map(m => {
        const a = x(m.ini);
        const fim = m.fim ?? (m.aberto ? ateAgora ?? null : null);
        const b = fim != null ? x(fim) : null;
        const topo = g.top - 2;
        return (
          <g key={m.id} className={s.marca} onClick={() => clicar?.(m)}>
            <title>{`${m.nome} · ${relogio(m.ini)}${m.fim != null ? `–${relogio(m.fim)}` : ""}`}</title>
            {b != null && b > a && <rect className={s.faixaG} x={a} y={topo} width={b - a} height={g.bot - topo} />}
            <line className={s.hasteG} x1={a} x2={a} y1={topo} y2={g.bot} />
            <path className={s.flamulaG} d={`M${a + 1},${topo} h22 l-6,8 l6,8 h-22 z`} />
          </g>
        );
      })}
    </g>
  );
}
