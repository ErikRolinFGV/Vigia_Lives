// Página do canal (repaginada em 25/12/2026, pedido do Erik): o canal num
// relance (no ar, a próxima live ou a última), a live típica dele com as
// maiores audiências e as lives por mês, PAGINA de cada vez. O gráfico de
// picos por transmissão saiu: a lista já traz o pico de cada live.
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { CanalDetalhe, LiveResumo, TipoLive } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { CanalAvatar, useTrocarFoto } from "../components/CanalFoto";
import { ConectarModal, DesconectarModal, useVoltaDoGoogle } from "../components/ConectarCanal";
import { PararModal } from "../components/ModaisCanal";
import { BotaoColetar, SeletorModo } from "../components/Coleta";
import { Contador } from "../components/Contador";
import { Dica } from "../components/Dica";
import { EsqCanal } from "../components/Esqueleto";
import { Filtros, grupo, NOMES_GRUPO } from "../components/Filtro";
import type { Grupo } from "../components/Filtro";
import { Pico } from "../components/Pico";
import { curto } from "../components/RelatorioVista";
import { usePolegar } from "../components/Segmentos";
import { CHIP, chipDa } from "../lib/estados";
import type { Chip } from "../lib/estados";
import { DEFINICAO } from "../lib/ficha";
import { definicao } from "../lib/guia";
import { apelido, dataCurta, duracao, falta, ha, hora, n, nomeLive, origemTrecho, pct } from "../lib/format";
import { TIPOS } from "../lib/tipos";
import { useSessao } from "../state/sessao";
import { rotaLive } from "./Canais";
import s from "./canais.module.css";

const PAGINA = 20;  // lives na lista antes do primeiro "Mostrar mais"
const MAIS = 40;    // quantas cada "Mostrar mais" traz
const DEPOIS = 2;   // as próximas que o cartão do topo lista embaixo da próxima
const MAIORES = 3;
const COMPARAR = 4;
// marcada que passou disso da hora e não entrou no ar sai do cartão do topo (continua na lista, "atrasada")
const ATRASO_MAX_MS = 60 * 60_000;

type Chave = keyof NonNullable<CanalDetalhe["tipica"]>["medianas"];
// os números da live típica, com as palavras do relatório do mês
const NUMEROS: { k: string; chave: Chave; fmt: (x: number) => string; def?: string }[] = [
  { k: "Pico de espectadores", chave: "pico", fmt: curto, def: DEFINICAO.pico },
  { k: "Média de espectadores", chave: "media", fmt: curto, def: DEFINICAO.media },
  { k: "Escreveram no chat", chave: "pessoas", fmt: curto, def: DEFINICAO.pessoas },
  { k: "Mensagens por minuto", chave: "mpm", fmt: x => n(x, 1), def: DEFINICAO.mpm },
  { k: "Duração", chave: "duracao", fmt: duracao },
];

const ouvida = (l: LiveResumo) => (l.estado === "coletada" || l.estado === "parcial") && !l.descartada;
const quando = (l: LiveResumo) => l.inicio || l.agendada_para;
const mensagens = (x: number) => `${n(x)} ${x === 1 ? "mensagem" : "mensagens"}`;

/** "qua 23/12", no fuso da conta. */
function diaCurto(iso: string, tz: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: tz })
    .replace(".", "").replace(",", "");
}

/** "quarta, 24 de junho" */
function diaLongo(iso: string, tz: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: tz })
    .replace("-feira", "");
}

/** "2026-12" e "Dezembro de 2026", para agrupar a lista. */
function mesDe(iso: string, tz: string) {
  const chave = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).format(new Date(iso));
  const t = new Date(iso).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: tz });
  return { chave, rotulo: t.charAt(0).toUpperCase() + t.slice(1) };
}

function Selo({ ch, vivo }: { ch: Chip; vivo?: boolean }) {
  return (
    <span className={s.selo} style={{ background: ch.bg, borderColor: ch.border, color: ch.ink }}>
      {vivo && <i style={{ background: ch.accent }} />}{ch.label}
    </span>
  );
}

function Topo({ c, recarregar, parar, conectar, desconectar }: {
  c: CanalDetalhe; recarregar: () => void; parar: () => void; conectar: () => void; desconectar: () => void;
}) {
  const { conta } = useSessao();
  const { onFoto, erro } = useTrocarFoto(c.id, recarregar);
  const [menu, setMenu] = useState(false);
  const foto = <CanalAvatar id={c.id} nome={c.nome} foto={c.foto} size={64} />;
  const trocar = c.foto ? "Trocar a foto" : "Adicionar a foto";
  return (
    <header className={s.topo}>
      {c.pode_gerenciar ? (
        <label className={s.foto} title={`${trocar} do canal`}>
          {foto}<span className={s.fotoAcao} aria-hidden>{c.foto ? "trocar" : "foto"}</span>
          <input type="file" accept="image/*" onChange={onFoto} hidden />
        </label>
      ) : <div className={s.foto}>{foto}</div>}

      <div className={s.topoTexto}>
        <h1 className={s.h1}>
          {c.nome}
          {c.estado === "no_ar" && <span className={s.aoVivo}><i />no ar</span>}
        </h1>
        <div className={s.topoMeta}>
          {c.handle || c.id}{c.acompanhado && ` · acompanhado desde ${dataCurta(c.acompanhado_desde, conta.tz)}`}
          {c.conexao?.estado === "ativa" && <span title={`desde ${dataCurta(c.conexao.desde, conta.tz)}`}> · conectado ao YouTube</span>}
        </div>
        {c.conexao?.estado === "vencida" && (
          <div className={s.vencida}>
            A conexão com o YouTube venceu.
            <button type="button" onClick={conectar}>Conectar de novo</button>
          </div>
        )}
        {c.acompanhado && (
          <div className={s.modo}>
            <span className={s.modoRotulo}>
              Acompanhar
              <Dica texto={definicao("modo")} guia="canais"><span style={{ cursor: "pointer" }} aria-label="O que é o modo do canal">ⓘ</span></Dica>
            </span>
            <SeletorModo canalId={c.id} modo={c.modo_coleta} mudou={recarregar} pode={c.pode_gerenciar} />
          </div>
        )}
        {!c.acompanhado && c.lives.some(l => l.avulsa) && (
          <div className={s.nota}>Aqui ficam só as lives acompanhadas pelo link. A agenda deste canal não é lida e ele não ocupa lugar no plano.</div>
        )}
        {erro && <div className={s.erroFoto}>{erro}</div>}
      </div>

      <div className={s.topoAcoes}>
        {c.conexao?.estado === "nenhuma" && <button type="button" className="botao-claro" onClick={conectar}>Conectar canal</button>}
        <a className="botao-claro" href={c.url} target="_blank" rel="noopener noreferrer">Abrir no YouTube <span aria-hidden>↗</span></a>
        {c.pode_gerenciar && (
          <div className={s.menuWrap} onKeyDown={e => { if (e.key === "Escape") setMenu(false); }}>
            <button type="button" className={`botao-claro ${s.botaoMais}`} aria-haspopup="menu" aria-expanded={menu} aria-label="Mais ações"
              onClick={() => setMenu(m => !m)}>⋯</button>
            {menu && (
              <>
                <div className={s.menuFundo} onClick={() => setMenu(false)} />
                <div className={s.menu} role="menu">
                  <label role="menuitem">
                    {trocar}
                    <input type="file" accept="image/*" hidden onChange={e => { setMenu(false); onFoto(e); }} />
                  </label>
                  {c.conexao && c.conexao.estado !== "nenhuma" && (
                    <button type="button" role="menuitem" onClick={() => { setMenu(false); desconectar(); }}>Desconectar do YouTube</button>
                  )}
                  {c.acompanhado && (
                    <button type="button" role="menuitem" className={s.menuPerigo} onClick={() => { setMenu(false); parar(); }}>Parar de acompanhar</button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

/** O topo do canal num relance: a live no ar, senão a próxima, senão a última; e as que vêm depois. */
function Agora({ c, recarregar }: { c: CanalDetalhe; recarregar: () => void }) {
  const { conta } = useSessao();
  const tz = conta.tz;
  // a agenda de canal que deixou de ser acompanhado não é mais lida: as marcadas dele são de antes
  const desde = Date.now() - ATRASO_MAX_MS;
  const proximas = c.lives.filter(l => l.estado === "agendada" && !l.descartada && (c.acompanhado || l.avulsa)
      && l.agendada_para && new Date(l.agendada_para).getTime() >= desde)
    .sort((x, y) => (x.agendada_para ?? "").localeCompare(y.agendada_para ?? ""));
  const l = c.no_ar ?? proximas[0] ?? c.ultima;
  if (!l) return null;
  const tipo = c.no_ar ? "no_ar" : proximas[0] ? "proxima" : "ultima";
  const depois = c.no_ar ? proximas : proximas.slice(1);
  const acompanhando = l.estado === "no_ar";
  const ini = quando(l);

  return (
    <section className={`${s.cartao} ${s.agora}`} aria-label={tipo === "no_ar" ? "No ar agora" : tipo === "proxima" ? "Próxima live" : "Última live"}>
      <div className={s.rotulo}>
        {tipo === "no_ar" && <i className={s.pontoVermelho} />}
        {tipo === "no_ar" ? "No ar agora" : tipo === "proxima" ? "Próxima live" : "Última live"}
      </div>
      <Link to={rotaLive(l)} className={s.agoraTitulo}>{nomeLive(l.titulo)}</Link>
      <div className={s.agoraQuando}>
        {tipo === "no_ar" ? <>desde {hora(ini, tz)} · {ha(ini)}</>
          : tipo === "proxima" && l.agendada_para ? <>{diaLongo(l.agendada_para, tz)}, {hora(l.agendada_para, tz)} · {falta(l.agendada_para)}</>
          : ini ? <>{diaLongo(ini, tz)}, {hora(ini, tz)}{l.duracao_s ? ` · ${duracao(l.duracao_s)}` : ""}</> : null}
      </div>
      <div className={s.agoraFim}>
        <Selo ch={acompanhando ? CHIP.no_ar : chipDa(l)} vivo={acompanhando} />
        {(acompanhando || ouvida(l)) && (
          <span className={s.agoraNum}><Pico l={l} agora={acompanhando} /> · <span className="tnum">{mensagens(l.mensagens)}</span></span>
        )}
        <span className={s.agoraAcao}>
          {tipo === "proxima" || (tipo === "no_ar" && !acompanhando)
            ? <BotaoColetar l={l} mudou={recarregar} />
            : <Link to={rotaLive(l)} className="botao-claro">Abrir</Link>}
        </span>
      </div>
      {depois.length > 0 && (
        <div className={s.depois}>
          <div className={s.rotuloPeq}>Depois</div>
          {depois.slice(0, DEPOIS).map(x => (
            <div key={x.id} className={s.depoisLinha}>
              <span>{x.agendada_para ? `${diaCurto(x.agendada_para, tz)} ${hora(x.agendada_para, tz)}` : "—"}</span>
              <Link to={rotaLive(x)} title={nomeLive(x.titulo)}>{nomeLive(x.titulo, 1)}</Link>
              <BotaoColetar l={x} mudou={recarregar} />
            </div>
          ))}
          {depois.length > DEPOIS && (
            <Link to="/yt/agenda" className={s.verAgenda}>Mais {depois.length - DEPOIS} na Agenda →</Link>
          )}
        </div>
      )}
    </section>
  );
}

/** A live típica do canal, uma por tipo (mediana das acompanhadas inteiras), e as maiores audiências dele. */
function Numeros({ c }: { c: CanalDetalhe }) {
  const { conta, admin } = useSessao();
  const [tipo, setTipo] = useState<TipoLive | null>(null);
  const pilulas = usePolegar<HTMLDivElement>('[aria-checked="true"]', [tipo, c.tipica?.tipos.length], "pilula");
  const maiores = c.lives.filter(l => ouvida(l) && l.pico).sort((a, b) => (b.pico ?? 0) - (a.pico ?? 0)).slice(0, MAIORES);
  // o tipo escolhido; sem escolha, o principal do canal (o jogo, quando há jogos)
  const t = c.tipica?.tipos.find(x => x.tipo === tipo) ?? c.tipica;
  const tipos = c.tipica?.tipos ?? [];
  if (!t && maiores.length === 0) return null;
  return (
    <section className={`${s.cartao} ${s.numeros}`} aria-label="Números do canal">
      {t && (
        <>
          <div className={s.rotulo}>
            <Dica texto={DEFINICAO.tipica}>Numa live típica</Dica>
            {tipos.length < 2 && <small>· {n(t.n)} lives acompanhadas inteiras</small>}
          </div>
          {tipos.length > 1 && (
            <div ref={pilulas.caixa} role="radiogroup" aria-label="Tipo de live" className={s.tipos}>
              {pilulas.polegar}
              {tipos.map(x => (
                <button key={x.tipo} type="button" role="radio" aria-checked={x.tipo === t.tipo} onClick={() => setTipo(x.tipo)}>
                  {TIPOS.find(y => y.tipo === x.tipo)?.varios} <span className="tnum">{n(x.n)}</span>
                </button>
              ))}
            </div>
          )}
          {/* o tipo em que a maioria começa com o público da live anterior não tem pico típico: fica sem o cartão */}
          <div className={s.kpis} style={{ ["--n" as string]: NUMEROS.filter(x => t.medianas[x.chave] != null).length }}>
            {NUMEROS.filter(x => t.medianas[x.chave] != null).map(x => {
              const v = t.medianas[x.chave];
              const corpo = <><span>{x.k}</span><b>{v == null ? "—" : <Contador valor={v} formato={x.fmt} />}</b></>;
              return x.def
                ? <Dica key={x.chave} bloco texto={x.def} className={s.kpi}>{corpo}</Dica>
                : <div key={x.chave} className={s.kpi}>{corpo}</div>;
            })}
          </div>
        </>
      )}
      {maiores.length > 0 && (
        <div className={s.maiores}>
          <div className={s.rotuloPeq}>Maiores audiências</div>
          {maiores.map((l, i) => (
            <Link key={l.id} to={rotaLive(l)} className={s.maior}>
              <span className={s.maiorPos}>{i + 1}</span>
              <b>{apelido(l.titulo, 70)}</b>
              <span className={s.maiorData}>{dataCurta(l.inicio, conta.tz)}</span>
              <span className={s.maiorPico}>{curto(l.pico)}</span>
            </Link>
          ))}
        </div>
      )}
      {admin && c.cobertura_media != null && <div className={s.adm}>Acompanhada em média: {pct(c.cobertura_media)}</div>}
    </section>
  );
}

/** Uma live da lista: quando, qual, a situação, os números e a chave de acompanhar. */
function Linha({ l, recarregar }: { l: LiveResumo; recarregar: () => void }) {
  const nav = useNavigate();
  const { conta } = useSessao();
  const tz = conta.tz;
  const ir = () => nav(rotaLive(l));
  const ini = quando(l);
  const apagado = l.estado === "perdida" || l.estado === "nao_escolhida" || l.estado === "privada" || l.estado === "fora_do_link" || (l.estado === "agendada" && !l.coletar);
  const notas = [
    l.descartada && <span key="d">descartada{l.descartada.do_video ? " com o link inteiro" : ""}: {l.descartada.motivo}</span>,
    l.trecho && (
      <span key="t" title={`O canal reaproveitou o link: trocou o título às ${hora(l.inicio, tz)} e passou a transmitir isto. O link teve ${l.trecho.total} partes.`}>
        {origemTrecho(l.trecho.n, l.link.comecou_como)}{l.trecho.n > 1 ? `, aberto às ${hora(l.link.inicio, tz)}` : ""}
      </span>
    ),
    l.outro_link === "sem_coleta" && (
      <span key="o" style={{ color: "var(--ambInk)" }} title="O canal transmitiu o mesmo conteúdo em outro link, que não foi acompanhado: o chat de lá não está nos números desta live">
        também passou em outro link, que não foi acompanhado
      </span>
    ),
    l.outro_link === "coletado" && <span key="c" title="O mesmo conteúdo foi acompanhado em outro link do canal">acompanhada em outro link do canal</span>,
  ].filter(Boolean);
  const vivo = l.estado === "no_ar";
  return (
    <div className={s.linha} role="link" tabIndex={0} onClick={ir} onKeyDown={e => e.key === "Enter" && e.target === e.currentTarget && ir()}>
      <div className={s.quando}>
        <b className="tnum">{ini ? diaCurto(ini, tz) : "—"}</b>
        <span>{ini ? hora(ini, tz) : ""}{l.estado !== "agendada" && l.duracao_s ? ` · ${duracao(l.duracao_s)}` : ""}</span>
      </div>
      <div className={s.tit} data-apagado={apagado || undefined}>
        <b>{nomeLive(l.titulo)}</b>
        <span>#{l.numero}{notas.map((x, i) => <span key={i}> · {x}</span>)}</span>
      </div>
      <div className={s.seloCol}><Selo ch={vivo ? CHIP.no_ar : chipDa(l)} vivo={vivo} /></div>
      <div className={s.meta}>
        {(ouvida(l) || vivo) && <><Pico l={l} /><br />{mensagens(l.mensagens)}</>}
        {l.estado === "agendada" && falta(l.agendada_para)}
      </div>
      <div className={s.acao} onClick={e => e.stopPropagation()}><BotaoColetar l={l} mudou={recarregar} /></div>
    </div>
  );
}

function Lista({ c, recarregar }: { c: CanalDetalhe; recarregar: () => void }) {
  const { conta } = useSessao();
  // filtro e quantas aparecem na URL: sobrevivem ao recarregar e ao voltar da página da live
  const [q, setQ] = useSearchParams();
  const filtro = ((q.get("filtro") as Grupo) in NOMES_GRUPO ? q.get("filtro") : "todas") as Grupo;
  const ver = Math.max(PAGINA, Number(q.get("ver")) || 0);
  const mudar = (f: (p: URLSearchParams) => void) => setQ(p => { const x = new URLSearchParams(p); f(x); return x; }, { replace: true });
  const mudarFiltro = (g: Grupo) => mudar(x => { if (g === "todas") x.delete("filtro"); else x.set("filtro", g); x.delete("ver"); });

  // da mais nova para a mais antiga; as marcadas para depois ficam no topo
  const todas = [...c.lives].sort((a, b) => (quando(b) ?? "").localeCompare(quando(a) ?? "") || b.numero - a.numero);
  const lista = filtro === "todas" ? todas.filter(l => !l.descartada) : todas.filter(l => grupo(l) === filtro);
  const meses = new Map<string, { rotulo: string; total: number; lives: LiveResumo[] }>();
  lista.forEach((l, i) => {
    const ini = quando(l);
    const m = ini ? mesDe(ini, conta.tz) : { chave: "", rotulo: "Sem data" };
    const g = meses.get(m.chave) ?? meses.set(m.chave, { rotulo: m.rotulo, total: 0, lives: [] }).get(m.chave)!;
    g.total++;
    if (i < ver) g.lives.push(l);
  });
  const restam = lista.length - ver;
  // as últimas acompanhadas, para abrir lado a lado
  const ultimas = c.lives.filter(ouvida).sort((x, y) => (x.inicio ?? "").localeCompare(y.inicio ?? "")).slice(-COMPARAR).map(l => l.id);

  return (
    <section className={`${s.cartao} ${s.lives}`} aria-label="Lives do canal">
      <div className={s.livesCab}>
        <h2>Lives</h2>
        {ultimas.length >= 2 && (
          <Link to={`/yt/comparar?ids=${encodeURIComponent(ultimas.join(","))}`} title="Abre as últimas lives acompanhadas deste canal lado a lado">
            Comparar as últimas {ultimas.length} →
          </Link>
        )}
      </div>
      <div className={s.filtros}>
        <Filtros itens={todas} ativo={filtro} mudar={mudarFiltro} grupos={["todas", "coletando", "coletadas", "vao", "nao_escolhidas", "perdidas", "descartadas"]} />
      </div>
      {lista.length === 0
        ? <div className={s.vazioLista} style={{ padding: "16px 20px" }}>Nenhuma live em “{NOMES_GRUPO[filtro]}”.</div>
        : (
          <div className={s.corpo}>
            {[...meses.entries()].filter(([, g]) => g.lives.length > 0).map(([k, g]) => (
              <div key={k} className={s.grupoMes}>
                <div className={s.mes}><span>{g.rotulo}</span><span className="tnum">{n(g.total)} {g.total === 1 ? "live" : "lives"}</span></div>
                {g.lives.map(l => <Linha key={l.id} l={l} recarregar={recarregar} />)}
              </div>
            ))}
          </div>
        )}
      {restam > 0 && (
        <button type="button" className={s.mostrar} onClick={() => mudar(x => x.set("ver", String(ver + MAIS)))}>
          Mostrar mais <span className="tnum">{n(restam)}</span>
        </button>
      )}
    </section>
  );
}

export function CanalPagina() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { dados: c, erro, recarregar } = useApi<CanalDetalhe>(`/canais/${id}`);
  const [parar, setParar] = useState(false);
  const [conexao, setConexao] = useState<"conectar" | "desconectar" | null>(null);
  const volta = useVoltaDoGoogle(c?.nome ?? null);
  useCrumbs(c ? [{ label: c.nome }] : []);

  if (erro) return <div className={s.pagina}><div className={s.conteudo}><div className={s.erroCaixa}>{erro.message}</div></div></div>;
  if (!c) return <div className={s.pagina}><div className={s.conteudo}><EsqCanal /></div></div>;

  return (
    // a chave troca o nó do esqueleto pelo da página: ela entra com a animação
    <div key="canal" className={s.pagina}>
      <div className={`${s.conteudo} cascata`}>
        <Topo c={c} recarregar={recarregar} parar={() => setParar(true)}
          conectar={() => setConexao("conectar")} desconectar={() => setConexao("desconectar")} />
        {c.lives.length === 0 ? (
          <div className={s.vazioCanal}>
            <span style={{ width: 38, height: 38, borderRadius: "50%", background: "var(--s3)", border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ width: 9, height: 9, borderRadius: "50%", background: "var(--ok)", animation: "pulseDot 2s infinite" }} />
            </span>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 19, fontWeight: 700, letterSpacing: "-.015em" }}>Esperando a primeira live</div>
            <div style={{ fontSize: 14.5, color: "var(--ink2)", maxWidth: "52ch", textWrap: "pretty" }}>
              A Lively já está acompanhando {c.handle || c.nome}. Quando uma live entrar no ar, ela começa a acompanhar e esta tela passa a listar as lives.
            </div>
            <div className="mono" style={{ fontSize: 12, color: "var(--ink3)", marginTop: 2 }}>as lives anteriores não entram</div>
          </div>
        ) : (
          <>
            <div className={s.resumoCanal}>
              <Agora c={c} recarregar={recarregar} />
              <Numeros c={c} />
            </div>
            <Lista c={c} recarregar={recarregar} />
          </>
        )}
      </div>
      {parar && <PararModal canal={c} fechar={() => setParar(false)} parado={() => nav("/yt/canais")} />}
      {(conexao === "conectar" || volta.falha) && (
        <ConectarModal key={volta.falha} canal={c} falha={volta.falha ?? undefined} fechar={() => { setConexao(null); volta.limpar(); }} />
      )}
      {conexao === "desconectar" && (
        <DesconectarModal canal={c} fechar={() => setConexao(null)} desconectado={() => { setConexao(null); recarregar(); }} />
      )}
    </div>
  );
}
