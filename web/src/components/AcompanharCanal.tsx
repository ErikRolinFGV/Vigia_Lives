// Acompanhar um canal, em três telas:
// 1. busca: a pessoa digita o nome (ou cola o @ / link) e escolhe entre as
//    sugestões do YouTube, sem sair da Lively;
// 2. confirmação: "É este o canal?", com foto, @, inscritos e o link para
//    abrir o canal no YouTube;
// 3. pronto: a agenda já lida.
// A busca e a prévia usam as páginas públicas do YouTube: não gastam cota.
import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type { CanalDetalhe, CanalSugestao } from "../api/types";
import { apelido } from "../lib/format";
import { Erro } from "./basicos";
import { avisarCapacidade } from "./Capacidade";
import { CanalAvatar } from "./CanalFoto";
import { ConectarModal } from "./ConectarCanal";
import { Item } from "./ModaisCanal";
import { Modal, btnAcao, btnCancelar } from "./Modal";
import u from "./ui.module.css";
import s from "./AcompanharCanal.module.css";

// @handle, id UC… ou link: vai direto para a confirmação, sem lista
const DIRETO = /^@|^UC[\w-]{22}$|youtube\.com|youtu\.be/i;
const ESPERA_MS = 300;

function Verificado() {
  return (
    <svg className={s.verificado} width="14" height="14" viewBox="0 0 14 14" role="img" aria-label="verificado">
      <circle cx="7" cy="7" r="6.5" fill="currentColor" />
      <path d="M4.2 7.2l1.9 1.8 3.7-3.9" fill="none" stroke="var(--surface)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Fechar({ fechar }: { fechar: () => void }) {
  return <button type="button" className={u.closeBtn} style={{ width: 30, height: 30, borderRadius: "var(--r1)", fontSize: 16 }} onClick={fechar} aria-label="Fechar">×</button>;
}

function meta(c: CanalSugestao) {
  return [c.handle, c.inscritos].filter(Boolean).join(" · ");
}

export function AcompanharModal({ fechar, adicionado }: { fechar: () => void; adicionado: () => void }) {
  const nav = useNavigate();
  const [etapa, setEtapa] = useState<"buscar" | "confirmar" | "pronto">("buscar");
  const [texto, setTexto] = useState("");
  const [lista, setLista] = useState<{ q: string; itens: CanalSugestao[]; falhou?: boolean } | null>(null);
  const [ativo, setAtivo] = useState(0);
  const [escolhido, setEscolhido] = useState<CanalSugestao | null>(null);
  const [lendo, setLendo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [canal, setCanal] = useState<CanalDetalhe | null>(null);
  const [conectando, setConectando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const pedido = useRef("");

  const q = texto.trim();
  const direto = DIRETO.test(q);
  const buscando = !direto && q.length >= 2 && lista?.q !== q;
  const itens = !direto && lista?.q === q ? lista.itens : [];

  // sugestões: espera a pessoa parar de digitar; resposta velha não sobrescreve a nova
  useEffect(() => {
    if (direto || q.length < 2) { setLista(null); return; }
    const t = window.setTimeout(() => {
      pedido.current = q;
      api<{ itens: CanalSugestao[]; falhou?: boolean }>(`/canais/sugestoes?q=${encodeURIComponent(q)}`)
        .then(r => { if (pedido.current === q) { setLista({ q, ...r }); setAtivo(0); } })
        .catch(() => { if (pedido.current === q) setLista({ q, itens: [], falhou: true }); });
    }, ESPERA_MS);
    return () => window.clearTimeout(t);
  }, [q, direto]);

  const escolher = (c: CanalSugestao) => { setEscolhido(c); setErro(""); setEtapa("confirmar"); };

  // @, id ou link colado (ou um nome sem sugestão): a Lively lê a página do canal
  const lerDireto = async () => {
    if (!q || lendo) return;
    setLendo(true); setErro("");
    try {
      escolher(await api<CanalSugestao>(`/canais/previa?entrada=${encodeURIComponent(q)}`));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLendo(false);
    }
  };

  const continuar = (e?: FormEvent) => {
    e?.preventDefault();
    if (buscando) return;   // a lista chega em instantes; Enter antes dela não chuta um @
    if (!direto && itens.length) escolher(itens[Math.min(ativo, itens.length - 1)]);
    else lerDireto();
  };

  const teclas = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!itens.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setAtivo(a => (a + 1) % itens.length); }
    if (e.key === "ArrowUp") { e.preventDefault(); setAtivo(a => (a - 1 + itens.length) % itens.length); }
  };

  const acompanhar = async () => {
    if (!escolhido || enviando) return;
    setEnviando(true); setErro("");
    try {
      setCanal(await api<CanalDetalhe>("/canais", { method: "POST", body: JSON.stringify({ handle: escolhido.id }) }));
      avisarCapacidade();
      adicionado();
      setEtapa("pronto");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  // ------------------------------------------------------------ 3. pronto
  if (etapa === "pronto" && canal && conectando) return <ConectarModal canal={canal} fechar={fechar} />;
  if (etapa === "pronto" && canal) {
    const prox = canal.proxima;
    const nAg = canal.lives.filter(l => l.estado === "agendada").length;
    return (
      <Modal fechar={fechar}>
        <div className={s.topo}>
          <CanalAvatar id={canal.id} nome={canal.nome} foto={canal.foto} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className={s.titulo}>Acompanhando {canal.nome}</div>
            <div className={s.sub}>{canal.handle}</div>
          </div>
          <Fechar fechar={fechar} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 20 }}>
          <Item m="✓" tom="ok">A Lively lê a agenda do canal a cada poucos minutos, com cerca de 1% da capacidade do dia.</Item>
          <Item m="✓" tom="ok">Quando uma live começar, a Lively acompanha sozinha. Não precisa deixar o app aberto.</Item>
        </div>
        <div className={s.caixa}>
          {prox
            ? `${nAg} ${nAg === 1 ? "live marcada" : "lives marcadas"}. A próxima é ${apelido(prox.titulo, 60)}.`
            : "Nenhuma live marcada por enquanto. A Lively continua olhando a agenda."}
        </div>
        {canal.conexao?.estado === "nenhuma" && (
          <div className={s.seuCanal}>
            <span><b>Este canal é seu?</b> Conecte para liberar os dados que só o dono vê.</span>
            <button type="button" className="botao-claro" onClick={() => setConectando(true)}>Conectar canal</button>
          </div>
        )}
        <div className={s.botoes}>
          <button type="button" style={btnCancelar} onClick={() => { fechar(); nav(`/yt/canais/${canal.id}`); }}>Abrir canal</button>
          <button type="button" style={btnAcao(true)} onClick={fechar}>Entendi</button>
        </div>
      </Modal>
    );
  }

  // ------------------------------------------------------------ 2. confirmação
  if (etapa === "confirmar" && escolhido) {
    const c = escolhido;
    const pode = !c.situacao && !enviando;
    return (
      <Modal fechar={fechar}>
        <div className={s.topo}>
          <div style={{ flex: 1, minWidth: 0 }}><div className={s.titulo}>É este o canal?</div></div>
          <Fechar fechar={fechar} />
        </div>
        <div className={s.cartao}>
          <CanalAvatar id={c.id} nome={c.nome} foto={c.foto} size={64} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className={s.nome}>{c.nome}{c.verificado && <Verificado />}</div>
            {meta(c) && <div className={s.meta}>{meta(c)}</div>}
            <a href={c.url} target="_blank" rel="noopener noreferrer" className={s.link}>Ver no YouTube ↗</a>
          </div>
        </div>
        {c.situacao === "acompanha" && <div className={s.aviso}>Você já acompanha este canal.</div>}
        {c.situacao === "outra_conta" && <div className={s.aviso}>Outra conta já acompanha este canal. Peça ao administrador para compartilhá-lo com você.</div>}
        {!c.situacao && <div className={s.nota}>A Lively começa a acompanhar na próxima live.</div>}
        {erro && <div style={{ marginTop: 14 }}><Erro texto={erro} /></div>}
        <div className={s.botoes}>
          <button type="button" style={btnCancelar} onClick={() => { setEtapa("buscar"); setErro(""); setTimeout(() => campo.current?.focus(), 0); }}>Voltar</button>
          {c.situacao === "acompanha"
            ? <button type="button" style={btnAcao(true)} onClick={() => { fechar(); nav(`/yt/canais/${c.id}`); }}>Abrir canal</button>
            : <button aria-busy={enviando || undefined} type="button" disabled={!pode} style={btnAcao(pode)} onClick={acompanhar}>{enviando ? "Lendo a agenda…" : "Sim, acompanhar"}</button>}
        </div>
      </Modal>
    );
  }

  // ------------------------------------------------------------ 1. busca
  const mostrarLista = !direto && q.length >= 2;
  return (
    <Modal fechar={fechar}>
      <form onSubmit={continuar}>
        <div className={s.topo}>
          <div style={{ flex: 1, minWidth: 0 }}><div className={s.titulo}>Acompanhar um canal</div></div>
          <Fechar fechar={fechar} />
        </div>
        <input ref={campo} autoFocus value={texto} onChange={e => { setTexto(e.target.value); setErro(""); }} onKeyDown={teclas}
          placeholder="Nome do canal, @handle ou link" aria-label="Canal do YouTube" autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={itens.length > 0} aria-controls="sugestoes-canal" aria-autocomplete="list"
          aria-activedescendant={itens.length ? `sugestao-${Math.min(ativo, itens.length - 1)}` : undefined}
          className={u.input} style={{ background: "var(--surface)", borderRadius: "var(--r1)", padding: "13px 15px" }} />

        {mostrarLista && (
          <div className={s.lista} id="sugestoes-canal" role="listbox" aria-label="Canais encontrados" aria-busy={buscando}>
            {itens.map((c, i) => (
              <button type="button" key={c.id} id={`sugestao-${i}`} role="option" aria-selected={i === ativo}
                className={s.opcao} data-ativo={i === ativo || undefined}
                onMouseEnter={() => setAtivo(i)} onClick={() => escolher(c)}>
                <CanalAvatar id={c.id} nome={c.nome} foto={c.foto} size={36} />
                <span className={s.opcaoTexto}>
                  <span className={s.opcaoNome}>{c.nome}{c.verificado && <Verificado />}</span>
                  {meta(c) && <span className={s.meta}>{meta(c)}</span>}
                </span>
                {c.situacao === "acompanha" && <span className={s.selo}>Você já acompanha</span>}
              </button>
            ))}
            {buscando && !itens.length && <div className={s.vazio}>Buscando…</div>}
            {!buscando && !itens.length && (
              <div className={s.vazio}>{lista?.falhou ? "A busca do YouTube não respondeu agora. Cole o @ ou o link do canal." : "Nenhum canal com esse nome. Tente o @ ou o link do canal."}</div>
            )}
          </div>
        )}
        {erro && <div style={{ marginTop: 12 }}><Erro texto={erro} /></div>}

        <div className={s.botoes}>
          <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
          <button aria-busy={lendo || undefined} type="submit" disabled={!q || lendo} style={btnAcao(!!q && !lendo)}>{lendo ? "Procurando o canal…" : "Continuar"}</button>
        </div>
      </form>
    </Modal>
  );
}
