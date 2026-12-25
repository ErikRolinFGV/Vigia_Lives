import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { CanalDetalhe, LiveResumo } from "../api/types";
import { useCrumbs } from "../components/AppLayout";
import { CanalAvatar, useTrocarFoto } from "../components/CanalFoto";
import { PararModal } from "../components/ModaisCanal";
import { BotaoColetar, SeletorModo } from "../components/Coleta";
import { Dica } from "../components/Dica";
import { definicao } from "../lib/guia";
import { Filtros, grupo, NOMES_GRUPO } from "../components/Filtro";
import type { Grupo } from "../components/Filtro";
import { chipDa } from "../lib/estados";
import { apelido, compacto, dataCurta, dataHora, hora, n, origemTrecho, pct } from "../lib/format";
import { useSessao } from "../state/sessao";
import { rotaLive } from "./Canais";
import s from "./canais.module.css";
import { EsqCanal } from "../components/Esqueleto";
import { Contador } from "../components/Contador";

// Quantas transmissões entram no gráfico de picos: o canal pode ter dezenas
// de agendadas, e barra de "—" não diz nada.
const BARRAS_MAX = 8;

function Barras({ lives, tz }: { lives: LiveResumo[]; tz: string }) {
  // só o que foi ou vai ser ouvido: não marcada não tem pico nem falha a mostrar
  const passadas = lives.filter(l => l.estado !== "agendada" && l.estado !== "nao_escolhida" && l.estado !== "privada" && l.estado !== "fora_do_link" && !l.descartada);
  // as duas próximas pelo horário marcado (a lista vem na ordem do canal, e a agendada atrasada vinha antes, 25/12/2026)
  const proximas = lives.filter(l => l.estado === "agendada" && l.coletar)
    .sort((x, y) => (x.agendada_para ?? "").localeCompare(y.agendada_para ?? "")).slice(0, 2);
  const mostrar = [...passadas.slice(-(BARRAS_MAX - proximas.length)), ...proximas];
  // a escala é a maior barra mostrada: medida pelo recorde do canal, as lives comuns sumiam (20/12/2026)
  const topo = Math.max(1, ...mostrar.filter(l => l.estado === "coletada" || l.estado === "parcial").map(l => l.pico || 0));
  return (
    <div className={s.barras}>
      {mostrar.map((l, i) => {
        const b = l.estado === "coletada" || l.estado === "parcial"
          ? { valor: compacto(l.pico), h: Math.max(14, Math.round(((l.pico || 0) / topo) * 130)), fill: "var(--audLine)", stroke: "var(--aud)", ink: "var(--aud)", nome: apelido(l.titulo) }
          : l.estado === "perdida"
            ? { valor: "perdida", h: 8, fill: "var(--redT)", stroke: "var(--redSoft)", ink: "var(--redInk)", nome: l.outro_link === "coletado" ? "acompanhada em outro link" : apelido(l.titulo) }
            : l.estado === "nao_escolhida"
              ? { valor: "—", h: 6, fill: "transparent", stroke: "var(--line2)", ink: "var(--ink4)", nome: "não marcada" }
            : l.estado === "no_ar"
              ? { valor: "no ar", h: 22, fill: "var(--redT)", stroke: "var(--red)", ink: "var(--redInk)", nome: apelido(l.titulo) }
              : { valor: "—", h: 6, fill: "var(--s3)", stroke: "var(--line2)", ink: "var(--ink4)", nome: apelido(l.titulo) };
        return (
          <div key={l.id} className={s.barraCol} style={{ ["--i" as string]: i }} title={[l.titulo, l.pico != null && `pico de ${n(l.pico)}`, l.trecho && origemTrecho(l.trecho.n, l.link.comecou_como, 60),
            l.outro_link === "coletado" && "o mesmo conteúdo foi acompanhado em outro link do canal",
            l.outro_link === "sem_coleta" && "o mesmo conteúdo também passou em outro link, que não foi acompanhado"].filter(Boolean).join(" · ")}>
            <div className={`tnum ${s.barraValor}`} style={{ color: b.ink }}>{b.valor}</div>
            <div className={s.barra} style={{ height: b.h, background: b.fill, borderColor: b.stroke }} />
            <div className={s.barraNome}>{b.nome}</div>
            <div className="mono" style={{ fontSize: 10.5, color: "var(--ink4)", textAlign: "center" }}>{dataHora(l.inicio || l.agendada_para, tz)}</div>
          </div>
        );
      })}
    </div>
  );
}

export function CanalPagina() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { conta, admin } = useSessao();
  const { dados: c, erro, recarregar: recarregarCanal } = useApi<CanalDetalhe>(`/canais/${id}`);
  const recarregar = recarregarCanal;
  // filtro na URL: sobrevive ao recarregar e ao voltar da página da live
  const [q, setQ] = useSearchParams();
  const filtro = ((q.get("filtro") as Grupo) in NOMES_GRUPO ? q.get("filtro") : "todas") as Grupo;
  const mudarFiltro = (g: Grupo) => setQ(p => { const n = new URLSearchParams(p); if (g === "todas") n.delete("filtro"); else n.set("filtro", g); return n; }, { replace: true });
  const [parar, setParar] = useState(false);
  const { onFoto, erro: erroFoto } = useTrocarFoto(id, recarregar);
  useCrumbs(c ? [{ label: c.nome }] : []);

  if (erro) return <div className={s.pagina}><div className={s.conteudo}><div className={s.erroCaixa}>{erro.message}</div></div></div>;
  if (!c) return <div className={s.pagina}><div className={s.conteudo}><EsqCanal /></div></div>;

  const vazio = c.lives.length === 0;
  // as últimas lives ouvidas do canal, para abrir lado a lado
  const coletadas = c.lives.filter(l => l.estado === "coletada" || l.estado === "parcial")
    .sort((x, y) => (x.inicio ?? "").localeCompare(y.inicio ?? "")).map(l => l.id);
  const chip = c.estado === "no_ar"
    ? { label: "no ar agora", bg: "var(--redT)", border: "var(--redLine)", ink: "var(--redInk)", dot: "var(--red)" }
    : { label: "fora do ar", bg: "var(--s3)", border: "var(--line)", ink: "var(--ink2)", dot: "var(--ink4)" };
  const todas = [...c.lives].sort((a, b) => b.numero - a.numero);
  const lives = filtro === "todas" ? todas.filter(l => !l.descartada) : todas.filter(l => grupo(l) === filtro);

  return (
    // a chave troca o nó do esqueleto pelo da página: ela entra com a animação
    <div key="canal" className={s.pagina}>
      <div className={s.conteudo}>
        <div className={s.cabecalho}>
          {c.pode_gerenciar ? (
            <label className={s.fotoGrande} title={c.foto ? "Trocar a foto do canal" : "Adicionar a foto do canal"}>
              <CanalAvatar id={c.id} nome={c.nome} foto={c.foto} />
              <span className={s.fotoAcao}>{c.foto ? "trocar" : "adicionar"} foto</span>
              <input type="file" accept="image/*" onChange={onFoto} style={{ display: "none" }} />
            </label>
          ) : <div className={s.fotoGrande} style={{ cursor: "default" }}><CanalAvatar id={c.id} nome={c.nome} foto={c.foto} /></div>}
          <div style={{ flex: 1, minWidth: 220 }}>
            <h1 className={s.h1}>{c.nome}</h1>
            <div className="mono" style={{ fontSize: 13, color: "var(--ink3)" }}>
              {c.handle || c.id} · {c.acompanhado ? `acompanhado desde ${dataCurta(c.acompanhado_desde, conta.tz)}` : "não acompanhado"}
            </div>
            {!c.acompanhado && c.lives.some(l => l.avulsa) && (
              <div style={{ fontSize: 13, color: "var(--ink3)", marginTop: 4, textWrap: "pretty" }}>
                Aqui ficam só as lives acompanhadas pelo link. A agenda deste canal não é lida e ele não ocupa lugar no plano.
              </div>
            )}
            {erroFoto && <div style={{ fontSize: 12, color: "var(--redInk)", marginTop: 4 }}>{erroFoto}</div>}
          </div>
          <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", background: chip.bg, border: `1px solid ${chip.border}`, borderRadius: 99, padding: "6px 13px" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: chip.dot }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: chip.ink }}>{chip.label}</span>
            </div>
            {coletadas.length >= 2 && <Link className={s.botaoLinha} to={`/yt/comparar?ids=${encodeURIComponent(coletadas.slice(-4).join(","))}`} title="Abre as últimas lives acompanhadas deste canal lado a lado">Comparar lives</Link>}
            <a className={s.botaoLinha} href={c.url} target="_blank" rel="noopener noreferrer">Abrir no YouTube <span>↗</span></a>
            {c.acompanhado && c.pode_gerenciar && <button type="button" className={`${s.botaoLinha} ${s.botaoPerigo}`} onClick={() => setParar(true)}>Parar de acompanhar</button>}
          </div>
        </div>

        {c.acompanhado && (
          <div style={{ marginBottom: 16 }}>
            <div className={s.resumo} style={{ gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--ink3)" }}>
                O que acompanhar
                <Dica texto={definicao("modo")} guia="canais"><span style={{ fontSize: 13, letterSpacing: 0, cursor: "pointer" }} aria-label="O que é o modo do canal">ⓘ</span></Dica>
              </div>
              <SeletorModo canalId={c.id} modo={c.modo_coleta} mudou={recarregar} pode={c.pode_gerenciar} />
            </div>
          </div>
        )}

        {vazio ? (
          <div className={s.vazioCanal}>
            <span style={{ width: 38, height: 38, borderRadius: "50%", background: "var(--s3)", border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ width: 9, height: 9, borderRadius: "50%", background: "var(--ok)", animation: "pulseDot 2s infinite" }} />
            </span>
            <div style={{ fontFamily: "var(--titulo)", fontSize: 19, fontWeight: 700, letterSpacing: "-.015em" }}>Esperando a primeira live</div>
            <div style={{ fontSize: 14.5, color: "var(--ink2)", maxWidth: "52ch", textWrap: "pretty" }}>
              A Lively já está acompanhando {c.handle || c.nome}. Quando uma live entrar no ar, ela começa a acompanhar e esta tela passa a listar as transmissões.
            </div>
            <div className="mono" style={{ fontSize: 12, color: "var(--ink3)", marginTop: 2 }}>nenhuma transmissão anterior será recuperada</div>
          </div>
        ) : (
          <>
            <div className={admin ? s.dois : undefined}>
              <div className={s.picos}>
                <div style={{ fontSize: 11.5, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--ink3)", marginBottom: 14 }}>Pico de audiência por transmissão</div>
                <Barras lives={c.lives} tz={conta.tz} />
              </div>
              {admin && <div className={s.resumo}>
                <div style={{ fontSize: 11.5, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--ink3)" }}>Resumo do canal</div>
                <div className={s.resumoGrid}>
                  <div><div className={s.kLabel}>Lives acompanhadas</div><div className={s.kValor}><Contador valor={c.n_coletadas} formato={x => n(x)} /></div></div>
                  <div><div className={s.kLabel}>Acompanhada em média</div><div className={s.kValor} style={{ color: "var(--part)" }}><Contador valor={c.cobertura_media} formato={x => pct(x)} /></div></div>
                  <div><div className={s.kLabel}>Maior pico</div><div className={s.kValor} style={{ color: "var(--aud)" }}><Contador valor={c.pico} formato={x => n(x)} /></div></div>
                  <div><div className={s.kLabel}>Lives perdidas</div><div className={s.kValor} style={{ color: c.n_perdidas > 0 ? "var(--redInk)" : "var(--ink)" }}><Contador valor={c.n_perdidas} formato={x => n(x)} /></div></div>
                </div>
              </div>}
            </div>

            <div style={{ display: "flex", alignItems: "baseline", gap: 12, margin: "28px 0 12px", flexWrap: "wrap" }}>
              <h2 className={s.h2}>Transmissões</h2>
            </div>
            <div style={{ marginBottom: 12 }}>
              <Filtros itens={todas} ativo={filtro} mudar={mudarFiltro} grupos={["todas", "coletando", "coletadas", "vao", "nao_escolhidas", "perdidas", "descartadas"]} />
            </div>
            {lives.length === 0 && <div className={s.vazioLista}>Nenhuma transmissão em “{NOMES_GRUPO[filtro]}”.</div>}
            <div className="cascata" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {lives.map(l => {
                const ch = chipDa(l);
                const apagado = l.estado === "perdida" || l.estado === "nao_escolhida" || l.estado === "privada" || l.estado === "fora_do_link" || (l.estado === "agendada" && !l.coletar);
                const ir = () => nav(rotaLive(l));
                // div e nao button: o botao de coletar fica dentro da linha
                return (
                  <div key={l.id} role="link" tabIndex={0} className={s.live} onClick={ir} onKeyDown={e => e.key === "Enter" && ir()}
                    style={{ borderColor: l.estado === "perdida" ? "var(--redLine)" : "var(--line)", borderLeftColor: l.estado === "agendada" && l.coletar ? "var(--ok)" : ch.accent }}>
                    <div className={s.liveNum}>#{l.numero}</div>
                    <div className={s.liveData}>{dataHora(l.inicio || l.agendada_para, conta.tz)}</div>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div className={s.liveTitulo} style={{ color: apagado ? "var(--ink3)" : "var(--ink)" }}>{l.titulo}</div>
                      {l.descartada && <div style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 2 }}>descartada{l.descartada.do_video ? " com o link inteiro" : ""}: {l.descartada.motivo}</div>}
                      {(l.trecho || l.outro_link) && (
                        <div style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 2 }}>
                          {l.trecho && <span title={`O canal reaproveitou o link: trocou o título às ${hora(l.inicio, conta.tz)} e passou a transmitir isto. O link teve ${l.trecho.total} partes.`}>
                            {origemTrecho(l.trecho.n, l.link.comecou_como)}{l.trecho.n > 1 ? `, aberto às ${hora(l.link.inicio, conta.tz)}` : ""}
                          </span>}
                          {l.trecho && l.outro_link && " · "}
                          {l.outro_link === "sem_coleta" && <span style={{ color: "var(--ambInk)" }} title="O canal transmitiu o mesmo conteúdo em outro link, que não foi acompanhado: o chat de lá não está nos números desta transmissão">também passou em outro link, que não foi acompanhado</span>}
                          {l.outro_link === "coletado" && <span title="O mesmo conteúdo foi acompanhado em outro link do canal">acompanhada em outro link do canal</span>}
                        </div>
                      )}
                    </div>
                    <div className={s.liveChip} style={{ background: ch.bg, borderColor: ch.border }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: ".04em", color: ch.ink }}>{ch.label}</span>
                    </div>
                    <div className={s.liveFim}>
                      {(l.estado === "coletada" || l.estado === "parcial") && (
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 10.5, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--ink4)" }}>pico</div>
                          <div className="tnum" style={{ fontFamily: "var(--titulo)", fontSize: 15, fontWeight: 700, color: "var(--aud)" }}>{n(l.pico)}</div>
                        </div>
                      )}
                      <BotaoColetar l={l} mudou={recarregar} />
                      <span className={s.liveSeta} aria-hidden>→</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {parar && <PararModal canal={c} fechar={() => setParar(false)} parado={() => nav("/yt/canais")} />}
    </div>
  );
}
