// A janela "Quando a live mudou": marcar ou ajustar a hora em que o link
// passou a transmitir outra coisa (o pós-jogo depois do jogo, um compacto),
// mesmo sem o canal trocar o título, e dar nome a cada parte (07/12/2026).
// A hora sai de um clique (ou arrasto) no gráfico de audiência do link
// inteiro, ou digitada. Só quem adicionou o canal, e o admin, vê o botão
// (api/escopo.py). Nenhum dado muda: cada parte só lê a sua janela de tempo.
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { Divisao, LiveDetalhe } from "../api/types";
import { apelido, duracao, n, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import { Erro } from "./basicos";
import { Carregando } from "./Carregando";
import { Modal, btnAcao, btnCancelar } from "./Modal";
import s from "./MarcarMudanca.module.css";

type Parte = { k: number; ini: number; nome: string; txt: string };

/** O clique no gráfico cai no minuto cheio; digitada, a hora pode ter segundos. */
const PASSO = 60;
const W = 1000, H = 150;

function hms(txt: string): number | null {
  const m = txt.trim().match(/^(\d{1,2})[:h](\d{2})(?::(\d{2}))?$/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) : null;
}

export function MarcarMudanca({ live, fechar }: { live: LiveDetalhe; fechar: () => void }) {
  const pai = live.id.split("~")[0];
  const d = useApi<Divisao>(`/lives/${encodeURIComponent(pai)}/divisao`);
  return (
    <Modal fechar={fechar} largura={760}>
      {d.erro ? <Erro texto={d.erro.message} />
        // o editor começa do que está gravado agora, não do que ficou guardado da última vez
        : !d.dados || d.carregando ? <Carregando texto="Carregando a live…" />
        : !d.dados.inicio ? <Erro texto="Esta live ainda não começou." />
        : <Editor d={d.dados} live={live} fechar={fechar} />}
    </Modal>
  );
}

function Editor({ d, live, fechar }: { d: Divisao; live: LiveDetalhe; fechar: () => void }) {
  const { conta } = useSessao();
  const nav = useNavigate();
  const t0 = Date.parse(d.inicio!);
  const fim = Math.max(d.duracao_s ?? d.serie?.t.at(-1) ?? 0, PASSO);
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: conta.tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const relogio = (t: number) => fmt.format(new Date(t0 + t * 1000));
  const curto = (t: number) => relogio(t).slice(0, 5);

  const chave = useRef(0);
  const nova = (ini: number, nome = ""): Parte => ({ k: chave.current++, ini, nome, txt: relogio(ini) });
  const [partes, setPartes] = useState<Parte[]>(() => d.partes.map(p => nova(p.ini, p.nome ?? "")));
  // a troca que o gráfico move; sem nenhuma, o clique cria uma
  const [sel, setSel] = useState<number | null>(() => (d.partes.length === 2 ? partes[1]?.k ?? null : null));
  const [hover, setHover] = useState<number | null>(null);
  const arrasto = useRef<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  const ordenar = (ps: Parte[]) => [ps[0], ...ps.slice(1).sort((a, b) => a.ini - b.ini)];
  const mover = (k: number, ini: number) =>
    setPartes(ps => ordenar(ps.map(p => (p.k === k ? { ...p, ini, txt: relogio(ini) } : p))));

  // o título que o link tinha naquela hora: o nome sugerido da parte
  const tituloEm = (t: number) => {
    let atual = d.partes[0].titulo;
    for (const x of d.titulos) if (x.t <= t + 90) atual = x.titulo;
    return atual;
  };

  // ---- gráfico
  const x = (t: number) => (t / fim) * W;
  const esp = d.serie?.esp ?? [];
  const max = Math.max(1, ...esp.map(v => v ?? 0));
  const y = (v: number) => H - 6 - (v / max) * (H - 18);
  const linha = d.serie ? d.serie.t.map((t, i) => (esp[i] == null ? null : `${x(t).toFixed(1)},${y(esp[i]!).toFixed(1)}`)) : [];
  const caminho = linha.reduce((acc, p, i) => (p == null ? acc : `${acc}${i === 0 || linha[i - 1] == null ? "M" : "L"}${p}`), "");
  const valorEm = (t: number) => {
    if (!d.serie) return null;
    const i = d.serie.t.findIndex(u => u >= t);
    return i < 0 ? null : esp[i];
  };
  const tDoMouse = (ev: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    // no minuto cheio do relógio (18:51:00), não do início da live
    const s0 = Math.floor(t0 / 1000) % PASSO;
    return Math.min(fim - PASSO, Math.max(PASSO, Math.round((f * fim + s0) / PASSO) * PASSO - s0));
  };
  const apertar = (ev: React.PointerEvent) => {
    const t = tDoMouse(ev);
    const r = svg.current!.getBoundingClientRect();
    // perto de uma troca já marcada: pega ela
    const perto = partes.slice(1).find(p => Math.abs(((p.ini / fim) * r.width) - (ev.clientX - r.left)) < 10);
    let k = perto?.k ?? sel;
    if (k == null) {
      const p = nova(t, "");
      setPartes(ps => ordenar([...ps, p]));
      k = p.k;
    } else if (!perto) mover(k, t);
    setSel(k);
    setErro("");
    arrasto.current = k;
    svg.current!.setPointerCapture(ev.pointerId);
  };

  // ---- linhas
  const digitar = (k: number, txt: string) => setPartes(ps => ps.map(p => (p.k === k ? { ...p, txt } : p)));
  const confirmar = (p: Parte) => {
    const h = hms(p.txt), h0 = hms(relogio(0));
    if (h == null || h0 == null) { setErro(`Hora inválida: “${p.txt}”. Use HH:MM ou HH:MM:SS.`); return; }
    const ini = (h - h0 + 86400) % 86400;
    if (ini <= 0 || ini >= fim) { setErro(`${p.txt} fica fora da live (${curto(0)} às ${curto(fim)}).`); return; }
    setErro("");
    mover(p.k, ini);
  };
  const remover = (k: number) => {
    setPartes(ps => ps.filter(p => p.k !== k));
    if (sel === k) setSel(null);
  };
  const outra = () => {
    // no meio da parte mais longa, para a pessoa levar até a hora certa
    const lims = [...partes.map(p => p.ini), fim];
    let melhor = 0;
    for (let i = 1; i < lims.length - 1; i++) if (lims[i + 1] - lims[i] > lims[melhor + 1] - lims[melhor]) melhor = i;
    const s0 = Math.floor(t0 / 1000) % PASSO;
    const t = Math.round(((lims[melhor] + lims[melhor + 1]) / 2 + s0) / PASSO) * PASSO - s0;
    const p = nova(t);
    setPartes(ps => ordenar([...ps, p]));
    setSel(p.k);
  };

  const ate = (i: number) => (i + 1 < partes.length ? partes[i + 1].ini : fim);
  const curta = partes.findIndex((p, i) => ate(i) - p.ini < d.parte_min_s);

  const enviar = async (corpo: { cortes: number[] | null; nomes?: (string | null)[] }) => {
    setEnviando(true); setErro("");
    try {
      const r = await api<{ trechos: { id: string }[] }>(`/lives/${encodeURIComponent(d.video_id)}/divisao`, { method: "PUT", body: JSON.stringify(corpo) });
      // a parte desta página pode ter deixado de existir: volta ao link
      const fica = r.trechos.some(t => t.id === live.id) || live.id === d.video_id;
      fechar();
      if (!fica) nav(`/yt/lives/${encodeURIComponent(d.video_id)}`);
      window.location.reload();
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };
  const salvar = () => {
    // nada mudou: fecha sem gravar (gravar tiraria o link da divisão automática)
    const igual = partes.length === d.partes.length && partes.every((p, i) => p.ini === d.partes[i].ini && (p.nome.trim() || null) === (d.partes[i].nome ?? null));
    if (igual) { fechar(); return; }
    if (curta >= 0) { setErro(`Cada parte precisa ter pelo menos ${d.parte_min_s / 60} minutos.`); return; }
    enviar({ cortes: partes.slice(1).map(p => p.ini), nomes: partes.map(p => p.nome.trim() || null) });
  };

  const selecionada = partes.find(p => p.k === sel);
  const leitura = hover ?? selecionada?.ini ?? null;
  const vLeitura = leitura != null ? valorEm(leitura) : null;

  return (
    <div className={s.janela}>
      <div className={s.cab}>
        <h2 className={s.titulo}>Quando a live mudou</h2>
        <p className={s.sub}>Clique no gráfico na hora em que a transmissão mudou, ou digite a hora. Nenhum dado é apagado.</p>
      </div>

      <div className={s.leitura} aria-live="polite">
        {leitura != null ? <><b className="tnum">{curto(leitura)}</b>{vLeitura != null && <> · {n(vLeitura)} assistindo</>}</> : " "}
      </div>
      <div className={s.grafico}>
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.svg}
          onPointerDown={apertar}
          onPointerMove={ev => { const t = tDoMouse(ev); setHover(t); if (arrasto.current != null) mover(arrasto.current, t); }}
          onPointerUp={() => { arrasto.current = null; }}
          onPointerLeave={() => setHover(null)}
          role="img" aria-label="Audiência do link inteiro">
          {partes.map((p, i) => i % 2 === 1 && (
            <rect key={p.k} x={x(p.ini)} y={0} width={Math.max(0, x(ate(i)) - x(p.ini))} height={H} className={s.faixaParte} />
          ))}
          {caminho && <path d={caminho} className={s.curva} vectorEffect="non-scaling-stroke" />}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className={s.guia} vectorEffect="non-scaling-stroke" />}
          {partes.slice(1).map(p => (
            <line key={p.k} x1={x(p.ini)} x2={x(p.ini)} y1={0} y2={H} className={s.troca} data-sel={p.k === sel || undefined} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {/* onde o título do link mudou: a troca automática cai ali */}
        {d.titulos.slice(1).map(t => (
          <span key={t.t} className={s.marcaTitulo} style={{ left: `${(t.t / fim) * 100}%` }} title={`${curto(t.t)} · o título mudou para “${nomeLive(t.titulo, 1)}”`} />
        ))}
        {partes.map((p, i) => (
          <span key={p.k} className={s.rotuloParte} style={{ left: `${(p.ini / fim) * 100}%` }} data-sel={p.k === sel || undefined}>{i + 1}</span>
        ))}
      </div>
      <div className={s.eixo}><span className="tnum">{curto(0)}</span><span className="tnum">{curto(fim)}</span></div>
      {!d.serie && <div className={s.semSerie}>Sem curva de audiência: digite a hora.</div>}

      <div className={s.partes}>
        {partes.map((p, i) => (
          <div key={p.k} className={s.parte} data-sel={(i > 0 && p.k === sel) || undefined} data-curta={i === curta || undefined}
            onClick={() => i > 0 && setSel(p.k)}>
            <span className={s.num}>{i + 1}ª</span>
            {i === 0 ? <span className={`${s.hora} tnum`}>{curto(0)}</span> : (
              <input className={`${s.inp} ${s.inpHora} mono`} value={p.txt} aria-label={`Hora em que começa a ${i + 1}ª parte`}
                onFocus={() => setSel(p.k)} onChange={e => digitar(p.k, e.target.value)}
                onBlur={() => confirmar(p)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); confirmar(p); } }} />
            )}
            <input className={`${s.inp} ${s.inpNome}`} value={p.nome} maxLength={80} aria-label={`Nome da ${i + 1}ª parte`}
              placeholder={apelido(nomeLive(tituloEm(p.ini), 1), 48)} onChange={e => setPartes(ps => ps.map(q => (q.k === p.k ? { ...q, nome: e.target.value } : q)))} />
            <span className={`${s.dur} tnum`}>{duracao(ate(i) - p.ini)}</span>
            {i > 0
              ? <button type="button" className={s.tirar} onClick={e => { e.stopPropagation(); remover(p.k); }} aria-label={`Tirar a troca das ${curto(p.ini)}`} title="Tirar esta troca">×</button>
              : <span />}
          </div>
        ))}
        <button type="button" className={s.outra} onClick={outra}>+ Outra mudança</button>
      </div>

      {erro && <div className={s.erro}><Erro texto={erro} /></div>}
      <div className={s.acoes}>
        {!d.automatico && (
          <button type="button" style={btnCancelar} disabled={enviando} onClick={() => enviar({ cortes: null })}
            title="Divide só onde o canal trocou o título do link">Voltar ao automático</button>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
        <button aria-busy={enviando || undefined} type="button" style={btnAcao(!enviando)} disabled={enviando} onClick={salvar}>{enviando ? "Salvando…" : "Salvar"}</button>
      </div>
    </div>
  );
}
