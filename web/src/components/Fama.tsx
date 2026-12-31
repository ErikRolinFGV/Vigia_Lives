// Fama: o botão e o painel da assistente de IA (plano Empresarial).
// A Fama só responde com números agregados e indica os momentos; quem não é
// do plano Empresarial vê o aviso do plano no lugar da conversa.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { api, useApi } from "../api/client";
import type { FamaConversa, FamaConversaResumo, FamaEstado, FamaFonte, FamaResposta, Ficha, ListaFichas } from "../api/types";
import { dataCurta, dataHora, nomeLive } from "../lib/format";
import { useSessao } from "../state/sessao";
import { avisarCreditos, Creditos } from "./Creditos";
import s from "./Fama.module.css";
import { semMovimento } from "../lib/movimento";
import { BotaoMagnetico } from "./BotaoMagnetico";

type Vista = "conversa" | "historico" | "creditos";

// a ultima conversa, para voltar a ela ao reabrir (ou recarregar) dentro de 12 h
const CHAVE_ULTIMA = "lively.fama.ultima";
const RETOMAR_MS = 12 * 3600 * 1000;
function lerUltima(): { id: number; em: number } | null {
  try { const v = localStorage.getItem(CHAVE_ULTIMA); return v ? JSON.parse(v) : null; } catch { return null; }
}
function gravarUltima(id: number | null) {
  try { if (id == null) localStorage.removeItem(CHAVE_ULTIMA); else localStorage.setItem(CHAVE_ULTIMA, JSON.stringify({ id, em: Date.now() })); } catch { /* sem storage */ }
}
type Msg = { papel: "pessoa" | "fama"; texto: string; fontes?: FamaFonte[]; erro?: boolean };

// exemplos que passam no campo de digitar (Tab usa o que estiver aparecendo)
const EXEMPLOS_LIVE = ["Como foi a audiência desta live?", "Quantos dos espectadores escreveram no chat?", "Quais momentos vale a pena assistir?", "Estamos melhor que na live parecida anterior?"];
const EXEMPLOS_APP = ["Qual foi a minha live com mais audiência?", "O que é o pico de espectadores?", "Como ouço uma live pelo link?", "Quais lives eu tenho deste canal?"];

// largura do painel: arrastando a borda ou com o botão de ampliar
const CHAVE_LARGURA = "lively.fama.largura";
const LARGURA_PADRAO = 420;
const LARGURA_MIN = 360;
function lerLargura() {
  try { return Math.max(LARGURA_MIN, Number(localStorage.getItem(CHAVE_LARGURA)) || LARGURA_PADRAO); } catch { return LARGURA_PADRAO; }
}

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

function Historico({ abrir, atual }: { abrir: (id: number) => void; atual: number | null }) {
  const { conta } = useSessao();
  const lista = useApi<{ conversas: FamaConversaResumo[]; guarda_dias: number }>("/fama/conversas");
  const [apagando, setApagando] = useState<number | null>(null);
  const apagar = async (id: number) => {
    await api(`/fama/conversas/${id}`, { method: "DELETE" }).catch(() => undefined);
    if (id === lerUltima()?.id) gravarUltima(null);
    setApagando(null);
    lista.recarregar();
  };
  if (!lista.dados) return <div className={s.vazio}>{lista.erro ? lista.erro.message : "…"}</div>;
  return (
    <div className={s.historico}>
      {!lista.dados.conversas.length && <div className={s.vazio}>Nenhuma conversa ainda.</div>}
      {lista.dados.conversas.map(c => (
        <div key={c.id} className={s.hItem} data-atual={c.id === atual}>
          <button type="button" className={s.hAbrir} onClick={() => abrir(c.id)}>
            <span className={s.hTitulo}>{c.titulo}</span>
            <span className={s.hMeta}>{dataHora(c.atualizada_em, conta.tz)} · {c.perguntas} {c.perguntas === 1 ? "pergunta" : "perguntas"}</span>
          </button>
          {apagando === c.id ? (
            <span className={s.hConfirma}>
              <button type="button" onClick={() => apagar(c.id)}>Apagar</button>
              <button type="button" onClick={() => setApagando(null)}>Manter</button>
            </span>
          ) : (
            <button type="button" className={s.hApagar} onClick={() => setApagando(c.id)} aria-label="Apagar conversa" title="Apagar conversa">×</button>
          )}
        </div>
      ))}
      <div className={s.hNota}>As conversas ficam guardadas por {lista.dados.guarda_dias} dias.</div>
    </div>
  );
}

/** Pergunta que uma tela pede para escrever no campo (evento "lively:fama", pages/live/Pilares.tsx), ou a aba a abrir. */
type Pedido = { pergunta: string; lives: string[]; n: number; vista?: Vista };

function Painel({ aberto, fechar, pedido }: { aberto: boolean; fechar: () => void; pedido: Pedido | null }) {
  const { pathname } = useLocation();
  const estado = useApi<FamaEstado>("/fama/estado");
  const liberada = !!estado.dados?.liberada;
  const fichas = useApi<ListaFichas>(liberada ? "/fichas" : null);
  const porId = useMemo(() => new Map((fichas.dados?.fichas ?? []).map(f => [f.id, f])), [fichas.dados]);
  const max = estado.dados?.max_lives ?? 4;

  const [ids, setIds] = useState<string[]>(() => {
    const m = /^\/yt\/lives\/([^/?#]+)/.exec(pathname);
    return m && !pathname.endsWith("/replay") ? [decodeURIComponent(m[1])] : [];
  });
  const [escolhendo, setEscolhendo] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [conversa, setConversa] = useState<number | null>(null);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [vista, setVista] = useState<Vista>("conversa");
  const [usadas, setUsadas] = useState<number | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  const retomou = useRef(false);
  const painel = useRef<HTMLElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const [largura, setLargura] = useState(lerLargura);
  const [ampla, setAmpla] = useState(false);
  const [exemplo, setExemplo] = useState(0);

  const limite = estado.dados?.limite_mes ?? null;
  const usadasMes = usadas ?? estado.dados?.usadas_mes ?? 0;
  const restantes = limite != null ? Math.max(0, limite - usadasMes) : null;

  const abrir = useCallback(async (id: number) => {
    try {
      const c = await api<FamaConversa>(`/fama/conversas/${id}`);
      setMsgs(c.mensagens.map(m => ({ papel: m.papel, texto: m.texto, fontes: m.fontes ?? undefined })));
      setConversa(c.id);
      const ultima = [...c.mensagens].reverse().find(m => m.papel === "pessoa");
      if (ultima?.lives?.length) setIds(ultima.lives);
      gravarUltima(c.id);
    } catch {
      gravarUltima(null);
    }
    setVista("conversa");
  }, []);

  // volta para a conversa de ate 12 h atras (o painel fechado ou a pagina recarregada nao perdem nada)
  useEffect(() => {
    if (!liberada || retomou.current) return;
    retomou.current = true;
    const u = lerUltima();
    if (u && Date.now() - u.em < RETOMAR_MS) abrir(u.id);
  }, [liberada, abrir]);

  useEffect(() => { fim.current?.scrollIntoView({ block: "end" }); }, [msgs, pensando]);
  // a pergunta chega escrita, com as lives dela; quem envia é a pessoa
  useEffect(() => {
    if (!pedido) return;
    if (pedido.vista) { setVista(pedido.vista); return; }
    setIds(pedido.lives.slice(0, max));
    setTexto(pedido.pergunta);
    setVista("conversa");
    window.setTimeout(() => campo.current?.focus(), 50);
  }, [pedido, max]);
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !escolhendo) fechar(); };
    // clique fora do painel fecha (a conversa fica: reabrir volta nela)
    const fora = (e: MouseEvent) => { if (painel.current && !painel.current.contains(e.target as Node)) fechar(); };
    window.addEventListener("keydown", esc);
    document.addEventListener("mousedown", fora);
    return () => { window.removeEventListener("keydown", esc); document.removeEventListener("mousedown", fora); };
  }, [aberto, fechar, escolhendo]);

  // o exemplo do campo de digitar muda a cada 4 s enquanto ele está vazio
  useEffect(() => {
    if (!aberto || texto) return;
    const t = window.setInterval(() => setExemplo(i => i + 1), 4000);
    return () => window.clearInterval(t);
  }, [aberto, texto]);

  const limitar = (x: number) => Math.min(window.innerWidth - 240, Math.max(LARGURA_MIN, x));
  const arrastar = (e: ReactMouseEvent) => {
    e.preventDefault();
    setAmpla(false);
    const mover = (m: MouseEvent) => setLargura(limitar(window.innerWidth - m.clientX));
    const soltar = (m: MouseEvent) => {
      document.removeEventListener("mousemove", mover);
      document.removeEventListener("mouseup", soltar);
      try { localStorage.setItem(CHAVE_LARGURA, String(Math.round(limitar(window.innerWidth - m.clientX)))); } catch { /* sem storage */ }
    };
    document.addEventListener("mousemove", mover);
    document.addEventListener("mouseup", soltar);
  };
  const larguraAtual = ampla ? Math.max(largura, Math.min(960, Math.round(window.innerWidth * 0.7))) : largura;
  const exemplos = ids.length ? [...EXEMPLOS_LIVE, ...EXEMPLOS_APP] : EXEMPLOS_APP;
  const sugestao = exemplos[exemplo % exemplos.length];

  const nome = (id: string) => { const f = porId.get(id); return f ? nomeLive(f.titulo, 1) : id; };

  const enviar = async (pergunta: string) => {
    const p = pergunta.trim();
    if (!p || pensando || restantes === 0) return;
    setMsgs(m => [...m, { papel: "pessoa", texto: p }]);
    setTexto("");
    setPensando(true);
    try {
      const r = await api<FamaResposta>("/fama/perguntar", {
        method: "POST",
        body: JSON.stringify({ pergunta: p, lives: ids, conversa }),
      });
      setConversa(r.conversa);
      gravarUltima(r.conversa);
      setUsadas(usadasMes + 1);
      avisarCreditos();
      setMsgs(m => [...m, { papel: "fama", texto: r.resposta, fontes: r.fontes }]);
    } catch (e) {
      setMsgs(m => [...m, { papel: "fama", texto: (e as Error).message, erro: true }]);
    } finally {
      setPensando(false);
    }
  };
  const submeter = (e: FormEvent) => { e.preventDefault(); enviar(texto); };
  const nova = () => { setMsgs([]); setConversa(null); gravarUltima(null); setVista("conversa"); };

  return (
    <aside ref={painel} className={s.painel} role="dialog" aria-label="Fama" style={{ "--largura": `${larguraAtual}px` } as CSSProperties}>
      <div className={s.alca} onMouseDown={arrastar} aria-hidden title="Arraste para mudar a largura" />
      <div className={s.cab}>
        <img src="/logo.svg" alt="" className={s.cabLogo} />
        <span className={s.cabNome}>Fama</span>
        {liberada && (
          <span className={s.cabAcoes}>
            <button type="button" className={s.cabBotao} data-on={vista === "historico"} onClick={() => setVista(v => (v === "historico" ? "conversa" : "historico"))}>Histórico</button>
            <button type="button" className={s.cabBotao} data-on={vista === "creditos"} onClick={() => setVista(v => (v === "creditos" ? "conversa" : "creditos"))}>Créditos</button>
            {(msgs.length > 0 || vista !== "conversa") && <button type="button" className={s.cabBotao} onClick={nova}>Nova conversa</button>}
          </span>
        )}
        <button type="button" className={s.ampliar} onClick={() => setAmpla(a => !a)} aria-label={ampla ? "Reduzir o painel" : "Ampliar o painel"} title={ampla ? "Reduzir" : "Ampliar"}>{ampla ? "⤡" : "⤢"}</button>
        <button type="button" className={s.fechar} onClick={fechar} aria-label="Fechar">×</button>
      </div>

      {estado.carregando && !estado.dados ? <div className={s.vazio}>…</div> : !liberada ? (
        <div className={s.bloqueio}>
          <img src="/logo.svg" alt="" />
          <b>{estado.dados?.texto ?? estado.erro?.message ?? "A Fama não está disponível."}</b>
        </div>
      ) : vista === "historico" ? (
        <Historico abrir={abrir} atual={conversa} />
      ) : vista === "creditos" ? (
        <Creditos />
      ) : (
        <>
          <div className={s.ctx}>
            <div className={s.chips}>
                {ids.map(id => (
                  <span key={id} className={s.chip}>
                    {nome(id)}
                    <button type="button" onClick={() => setIds(ids.filter(x => x !== id))} aria-label={`Tirar ${nome(id)}`}>×</button>
                  </span>
                ))}
                {ids.length < max && <button type="button" className={s.chipMais} onClick={() => setEscolhendo(true)}>+ Live</button>}
            </div>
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
            <div ref={fim} />
          </div>

          <button type="button" className={s.restam} data-aviso={restantes != null && restantes <= 20} data-zero={restantes === 0} onClick={() => setVista("creditos")}>
            {restantes === 0 ? `Você usou os ${limite} créditos deste mês.`
              : `Cada pergunta usa 1 crédito${restantes != null ? ` · ${restantes === 1 ? "resta 1" : `restam ${restantes}`}` : ""}`}
          </button>
          <form className={s.entrada} onSubmit={submeter}>
            <textarea ref={campo} value={texto} onChange={e => setTexto(e.target.value)} rows={1} maxLength={2000}
              placeholder={`Ex.: ${sugestao}`}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(texto); }
                // Tab no campo vazio usa o exemplo que está aparecendo
                if (e.key === "Tab" && !texto) { e.preventDefault(); setTexto(sugestao); }
              }}
              aria-label="Pergunta para a Fama" />
            <button type="submit" disabled={!texto.trim() || pensando || restantes === 0} aria-label="Enviar">↑</button>
          </form>
        </>
      )}
    </aside>
  );
}

/** Abre o painel da Fama de qualquer tela, sem pergunta pronta. */
export function abrirFama() {
  window.dispatchEvent(new CustomEvent("lively:fama", { detail: null }));
}

/** O botão do canto e o painel. Fica no AppLayout: a conversa sobrevive à troca de página. */
export function Fama() {
  const [aberto, setAberto] = useState(false);
  const [montado, setMontado] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const abrir = () => { setMontado(true); setSaindo(false); setAberto(true); };
  // o painel volta para o botão antes de esconder (a conversa continua montada)
  const fecharPainel = useCallback(() => {
    if (semMovimento()) { setAberto(false); return; }
    setSaindo(true);
    window.setTimeout(() => { setAberto(false); setSaindo(false); }, 220);
  }, []);
  useEffect(() => {
    const ouvir = (e: Event) => {
      const d = (e as CustomEvent<{ pergunta?: string; lives?: string[]; vista?: Vista } | null>).detail;
      // sem pergunta: só abre o painel (atalho do Início); com vista: abre nela (créditos, do menu)
      if (d?.pergunta) setPedido(p => ({ pergunta: d.pergunta!, lives: d.lives ?? [], n: (p?.n ?? 0) + 1 }));
      else if (d?.vista) setPedido(p => ({ pergunta: "", lives: [], n: (p?.n ?? 0) + 1, vista: d.vista }));
      setMontado(true);
      setSaindo(false);
      setAberto(true);
    };
    window.addEventListener("lively:fama", ouvir);
    return () => window.removeEventListener("lively:fama", ouvir);
  }, []);
  return (
    <>
      {!aberto && (
        <BotaoMagnetico className={s.botao} onClick={abrir} data-imprimir="nao" data-tour="fama">
          <span className={s.disco}><img src="/logo-azul.svg" alt="" /></span>
          Perguntar à Fama
        </BotaoMagnetico>
      )}
      {montado && <div hidden={!aberto} data-saindo={saindo || undefined} data-imprimir="nao"><Painel aberto={aberto} fechar={fecharPainel} pedido={pedido} /></div>}
    </>
  );
}
