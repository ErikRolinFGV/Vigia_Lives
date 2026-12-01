// Fama: o botão e o painel da assistente de IA (plano Empresarial).
// A Fama só responde com números agregados e indica os momentos; quem não é
// do plano Empresarial vê o aviso do plano no lugar da conversa.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { FamaEstado, FamaFonte, FamaResposta, Ficha, ListaFichas } from "../api/types";
import { dataCurta, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./Fama.module.css";

type Modo = "lives" | "ajuda";
type Msg = { papel: "pessoa" | "fama"; texto: string; fontes?: FamaFonte[]; erro?: boolean };

const SUGESTOES: Record<Modo, string[]> = {
  lives: ["Como foi a audiência?", "Quando o chat mais participou?", "Estamos melhor que na live parecida anterior?"],
  ajuda: ["O que é participação?", "Como ouço uma live pelo link?", "O que muda em cada plano?"],
};

// ---------------------------------------------------------------- texto

/** Negrito, links (soltos ou [texto](url)) e o resto como texto. */
function linha(t: string, k: string): ReactNode[] {
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)]+[^\s).,;:!?])/g;
  const out: ReactNode[] = [];
  let ult = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(t))) {
    if (m.index > ult) out.push(t.slice(ult, m.index));
    if (m[1]) out.push(<b key={`${k}b${i++}`}>{m[1]}</b>);
    else {
      const url = m[3] || m[4];
      out.push(<a key={`${k}a${i++}`} href={url} target="_blank" rel="noopener noreferrer">{m[2] || (url.includes("youtube.com") ? "Ver no YouTube ↗" : url)}</a>);
    }
    ult = re.lastIndex;
  }
  if (ult < t.length) out.push(t.slice(ult));
  return out;
}

function Texto({ texto }: { texto: string }) {
  const blocos = texto.split(/\n{2,}/);
  return (
    <>
      {blocos.map((b, i) => {
        const ls = b.split("\n").filter(Boolean);
        if (ls.length && ls.every(l => /^\s*[-•*]\s+/.test(l))) {
          return <ul key={i}>{ls.map((l, j) => <li key={j}>{linha(l.replace(/^\s*[-•*]\s+/, ""), `${i}.${j}`)}</li>)}</ul>;
        }
        return <p key={i}>{ls.map((l, j) => <span key={j}>{j > 0 && <br />}{linha(l, `${i}.${j}`)}</span>)}</p>;
      })}
    </>
  );
}

// ---------------------------------------------------------------- painel

function Escolher({ fichas, ids, max, mudar, fechar }: { fichas: Ficha[]; ids: string[]; max: number; mudar: (ids: string[]) => void; fechar: () => void }) {
  const { conta } = useSessao();
  const [q, setQ] = useState("");
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...fichas]
      .sort((a, b) => (b.inicio || "").localeCompare(a.inicio || ""))
      .filter(f => !t || (f.titulo || "").toLowerCase().includes(t) || f.canal.toLowerCase().includes(t))
      .slice(0, 40);
  }, [fichas, q]);
  return (
    <div className={s.escolher}>
      <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar live" aria-label="Buscar live" />
      <div className={s.escolherLista}>
        {lista.map(f => {
          const sel = ids.includes(f.id);
          return (
            <button key={f.id} type="button" disabled={!sel && ids.length >= max} data-sel={sel}
              onClick={() => mudar(sel ? ids.filter(x => x !== f.id) : [...ids, f.id])}>
              <span className={s.escolherNome}>{nomeLive(f.titulo, 2)}</span>
              <span className={s.escolherMeta}>{f.canal} · {dataCurta(f.inicio, conta.tz)}</span>
            </button>
          );
        })}
        {!lista.length && <div className={s.vazio}>Nenhuma live encontrada.</div>}
      </div>
      <button type="button" className={s.pronto} onClick={fechar}>Pronto</button>
    </div>
  );
}

function Painel({ fechar }: { fechar: () => void }) {
  const { pathname } = useLocation();
  const estado = useApi<FamaEstado>("/fama/estado");
  const liberada = !!estado.dados?.liberada;
  const fichas = useApi<ListaFichas>(liberada ? "/fichas" : null);
  const porId = useMemo(() => new Map((fichas.dados?.fichas ?? []).map(f => [f.id, f])), [fichas.dados]);
  const max = estado.dados?.max_lives ?? 4;

  const [modo, setModo] = useState<Modo>("lives");
  const [ids, setIds] = useState<string[]>(() => {
    const m = /^\/yt\/lives\/([^/?#]+)/.exec(pathname);
    return m && !pathname.endsWith("/replay") ? [decodeURIComponent(m[1])] : [];
  });
  const [escolhendo, setEscolhendo] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [conversa, setConversa] = useState<number | null>(null);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => { fim.current?.scrollIntoView({ block: "end" }); }, [msgs, pensando]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !escolhendo) fechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [fechar, escolhendo]);

  const nome = (id: string) => { const f = porId.get(id); return f ? nomeLive(f.titulo, 1) : id; };

  const enviar = async (pergunta: string) => {
    const p = pergunta.trim();
    if (!p || pensando) return;
    setMsgs(m => [...m, { papel: "pessoa", texto: p }]);
    setTexto("");
    setPensando(true);
    try {
      const r = await api<FamaResposta>("/fama/perguntar", {
        method: "POST",
        body: JSON.stringify({ pergunta: p, lives: modo === "lives" ? ids : [], conversa }),
      });
      setConversa(r.conversa);
      setMsgs(m => [...m, { papel: "fama", texto: r.resposta, fontes: r.fontes }]);
    } catch (e) {
      setMsgs(m => [...m, { papel: "fama", texto: (e as Error).message, erro: true }]);
    } finally {
      setPensando(false);
    }
  };
  const submeter = (e: FormEvent) => { e.preventDefault(); enviar(texto); };
  const nova = () => { setMsgs([]); setConversa(null); };

  return (
    <aside className={s.painel} role="dialog" aria-label="Fama">
      <div className={s.cab}>
        <img src="/logo.svg" alt="" className={s.cabLogo} />
        <span className={s.cabNome}>Fama</span>
        {msgs.length > 0 && <button type="button" className={s.cabNova} onClick={nova}>Nova conversa</button>}
        <button type="button" className={s.fechar} onClick={fechar} aria-label="Fechar">×</button>
      </div>

      {estado.carregando && !estado.dados ? <div className={s.vazio}>…</div> : !liberada ? (
        <div className={s.bloqueio}>
          <img src="/logo.svg" alt="" />
          <b>{estado.dados?.texto ?? estado.erro?.message ?? "A Fama não está disponível."}</b>
        </div>
      ) : (
        <>
          <div className={s.ctx}>
            <div className={s.seg} role="tablist">
              <button type="button" role="tab" aria-selected={modo === "lives"} data-on={modo === "lives"} onClick={() => setModo("lives")}>Minhas lives</button>
              <button type="button" role="tab" aria-selected={modo === "ajuda"} data-on={modo === "ajuda"} onClick={() => setModo("ajuda")}>Como usar a Lively</button>
            </div>
            {modo === "lives" && (
              <div className={s.chips}>
                {ids.map(id => (
                  <span key={id} className={s.chip}>
                    {nome(id)}
                    <button type="button" onClick={() => setIds(ids.filter(x => x !== id))} aria-label={`Tirar ${nome(id)}`}>×</button>
                  </span>
                ))}
                {ids.length < max && <button type="button" className={s.chipMais} onClick={() => setEscolhendo(true)}>+ Live</button>}
              </div>
            )}
            {escolhendo && fichas.dados && (
              <Escolher fichas={fichas.dados.fichas} ids={ids} max={max} mudar={setIds} fechar={() => setEscolhendo(false)} />
            )}
          </div>

          <div className={s.conversa}>
            {msgs.map((m, i) => m.papel === "pessoa" ? (
              <div key={i} className={s.eu}>{m.texto}</div>
            ) : (
              <div key={i} className={m.erro ? `${s.ela} ${s.erro}` : s.ela}>
                <Texto texto={m.texto} />
                {!!m.fontes?.length && (
                  <div className={s.fontes}>
                    <span>Fontes</span>
                    {m.fontes.map((f, j) => (
                      <span key={j} className={s.fonte}>{f.rotulo}{f.live ? ` · ${f.live.split(",").map(nome).join(", ")}` : ""}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {pensando && <div className={s.pensando}><i /><i /><i /> Consultando os números…</div>}
            {!msgs.length && !pensando && (
              <div className={s.sugestoes}>
                {SUGESTOES[modo].map(q => (
                  <button key={q} type="button" disabled={modo === "lives" && !ids.length} onClick={() => enviar(q)}>{q}</button>
                ))}
              </div>
            )}
            <div ref={fim} />
          </div>

          <form className={s.entrada} onSubmit={submeter}>
            <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={1} maxLength={2000}
              placeholder={modo === "ajuda" ? "Pergunte sobre a Lively" : ids.length ? "Pergunte sobre estas lives" : "Pergunte sobre as suas lives"}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(texto); } }}
              aria-label="Pergunta para a Fama" />
            <button type="submit" disabled={!texto.trim() || pensando} aria-label="Enviar">↑</button>
          </form>
        </>
      )}
    </aside>
  );
}

/** O botão do canto e o painel. Fica no AppLayout: a conversa sobrevive à troca de página. */
export function Fama() {
  const [aberto, setAberto] = useState(false);
  const [montado, setMontado] = useState(false);
  const abrir = () => { setMontado(true); setAberto(true); };
  return (
    <>
      {!aberto && (
        <button type="button" className={s.botao} onClick={abrir}>
          <span className={s.disco}><img src="/logo-azul.svg" alt="" /></span>
          Perguntar à Fama
        </button>
      )}
      {montado && <div hidden={!aberto}><Painel fechar={() => setAberto(false)} /></div>}
    </>
  );
}
