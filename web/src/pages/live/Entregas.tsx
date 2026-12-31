// Exportar (arquivo para o pesquisador) e Publicar (link para terceiros).
import { useEffect, useState } from "react";
import { api, useApi } from "../../api/client";
import type { EstadoPublicacao, LiveDetalhe, Pilares, Publicacao } from "../../api/types";
import { Modal } from "../../components/Modal";
import { Segurar } from "../../components/Segurar";
import { apelido, dataCurta, n, pct } from "../../lib/format";
import { useSessao } from "../../state/sessao";
import { avisar, copiarComAviso } from "../../components/Avisos";

const caixa = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: "var(--r2)", padding: "16px 18px" } as const;
const rot = { fontSize: 11.5, letterSpacing: ".06em", textTransform: "uppercase" as const, color: "var(--ink3)" };

function Topo({ titulo, sub, fechar }: { titulo: string; sub: string; fechar: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 14, marginBottom: 8 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 4 }}>{titulo}</div>
        <div style={{ fontSize: 13.5, color: "var(--ink3)" }}>{sub}</div>
      </div>
      <button type="button" onClick={fechar} aria-label="Fechar" style={{ width: 30, height: 30, flex: "0 0 30px", borderRadius: "var(--r1)", border: "1px solid var(--modalLine)", background: "none", cursor: "pointer", fontSize: 16, color: "var(--ink2)" }}>×</button>
    </div>
  );
}

const modalEstilo = { background: "var(--modal)", border: "1px solid var(--modalLine)", boxShadow: "0 16px 48px rgba(23,20,15,0.2)" };

// ================================================================ exportar

type Fmt = "csv" | "json";

export function ExportarModal({ live, fechar }: { live: LiveDetalhe; fechar: () => void }) {
  const { conta, admin } = useSessao();
  const [fmt, setFmt] = useState<Fmt>(live.tem_serie ? "csv" : "json");
  const [previa, setPrevia] = useState<{ texto: string; nota: string; nome: string } | null>(null);
  const url = `/api/lives/${live.id}/export.${fmt}`;

  useEffect(() => {
    let vivo = true;
    setPrevia(null);
    fetch(url).then(async r => {
      const nome = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "")?.[1] || `export.${fmt}`;
      const txt = await r.text();
      const linhas = txt.split("\n");
      const corte = fmt === "csv" ? linhas.slice(0, 6) : linhas.slice(0, 14);
      const nota = fmt === "csv" ? `primeiras ${corte.length - 1} de ${linhas.filter(Boolean).length - 1} linhas` : "início";
      if (vivo) setPrevia({ texto: corte.join("\n") + (linhas.length > corte.length ? "\n…" : ""), nota, nome });
    }).catch(() => vivo && setPrevia({ texto: "não consegui gerar a prévia", nota: "", nome: "" }));
    return () => { vivo = false; };
  }, [url, fmt]);

  const formatos: { id: Fmt; ext: string; nome: string; desc: string; bloq?: string }[] = [
    // custo em unidades da API é do sistema: só o arquivo do admin leva (25/12/2026)
    { id: "csv", ext: ".csv", nome: "Série minuto a minuto", desc: `Uma linha por minuto: tempo, espectadores, mensagens e quantos de quem assistia escreveram${admin ? ", mais a capacidade usada (em unidades da API)" : ""}. Para planilha ou BI. Minuto sem leitura sai vazio, nunca estimado.`,
      bloq: live.tem_serie ? undefined : "Esta transmissão não tem série minuto a minuto no banco, então não há o que exportar neste formato." },
    { id: "json", ext: ".json", nome: "Todos os números", desc: `Os números da live, as seções da página e a série minuto a minuto${admin ? ", mais o gasto da API por método" : ""}. Para alimentar outro sistema.` },
  ];

  return (
    <Modal fechar={fechar} largura={760} estilo={modalEstilo}>
      <Topo titulo="Exportar dados da live" sub={`${live.canal.nome} · ${apelido(live.titulo)} · ${dataCurta(live.inicio, conta.tz)}`} fechar={fechar} />
      <div style={{ background: "var(--dosT)", border: "1px solid var(--dosLine)", borderRadius: "var(--r1)", padding: "14px 16px", margin: "16px 0", fontSize: 13.5, color: "var(--ink2)", textWrap: "pretty" }}>
        Em nenhum formato vai texto de chat ou identificador de autor.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 9, marginBottom: 16 }}>
        {formatos.map(f => {
          const sel = f.id === fmt && !f.bloq;
          return (
            <button key={f.id} type="button" disabled={!!f.bloq} onClick={() => setFmt(f.id)}
              style={{ background: f.bloq ? "var(--s3)" : sel ? "var(--surface)" : "var(--s2)", border: `1px solid ${sel ? "var(--marca)" : "var(--line)"}`, borderRadius: "var(--r2)", padding: "15px 17px", cursor: f.bloq ? "default" : "pointer", display: "flex", alignItems: "flex-start", gap: 13, textAlign: "left", color: "inherit", transition: "border-color .18s ease, background .18s ease" }}>
              <span style={{ width: 18, height: 18, flex: "0 0 18px", borderRadius: "50%", border: `2px solid ${f.bloq ? "var(--lineDash)" : sel ? "var(--marca)" : "var(--ink4)"}`, background: sel ? "var(--marca)" : "transparent", marginTop: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 9, flexWrap: "wrap", marginBottom: 3 }}>
                  <span className="mono" style={{ fontSize: 13.5, fontWeight: 500, color: f.bloq ? "var(--ink4)" : "var(--ink)" }}>{f.ext}</span>
                  <span style={{ fontFamily: "var(--titulo)", fontSize: 15, fontWeight: 700, letterSpacing: "-.01em", color: f.bloq ? "var(--ink4)" : "var(--ink)" }}>{f.nome}</span>
                </div>
                <div style={{ fontSize: 13.5, color: "var(--ink3)", textWrap: "pretty" }}>{f.desc}</div>
                {f.bloq && <div style={{ fontSize: 12.5, color: "var(--redInk)", marginTop: 6 }}>{f.bloq}</div>}
              </div>
            </button>
          );
        })}
      </div>
      <div style={{ ...caixa, marginBottom: 18 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 11 }}>
          <div style={rot}>Prévia do {fmt}</div>
          <span className="mono" style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--ink3)" }}>{previa?.nota}</span>
        </div>
        <div className="mono" style={{ background: "var(--s3)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "13px 15px", fontSize: 12.5, lineHeight: 1.75, whiteSpace: "pre", overflowX: "auto", minHeight: 60 }}>
          {previa ? previa.texto : "gerando a prévia…"}
        </div>
      </div>
      <div style={{ display: "flex", gap: 9, justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center" }}>
        <span className="mono" style={{ flex: 1, minWidth: 200, fontSize: 12, color: "var(--ink3)", overflowWrap: "anywhere" }}>{previa?.nome}</span>
        <button type="button" className="botao-claro" onClick={fechar}>Fechar</button>
        <a href={url} download={previa?.nome} className="botao-escuro" style={{ fontSize: 14, padding: "10px 18px", borderRadius: "var(--r1)", textDecoration: "none" }}>Baixar</a>
      </div>
    </Modal>
  );
}

// ================================================================ publicar

export function PublicarModal({ live, fechar }: { live: LiveDetalhe; fechar: () => void }) {
  const { conta, nomeConta } = useSessao();
  const est = useApi<EstadoPublicacao>(`/lives/${live.id}/publicacao`);
  // os números da página (já em cache): o detalhe conta outras coisas, como as mensagens da moderação (25/12/2026)
  const p = useApi<Pilares>(`/lives/${encodeURIComponent(live.id)}/pilares`).dados;
  const [feito, setFeito] = useState<Publicacao | null>(null);
  const [msg, setMsg] = useState("");
  const pub = feito ?? est.dados?.publicada ?? null;
  const caminho = pub?.caminho ?? est.dados?.proposta.caminho ?? "";
  const url = location.origin + caminho;

  const copiar = async (t: string, ok: string) => { setMsg(""); await copiarComAviso(t, ok); };
  const publicar = async () => {
    try {
      const p = await api<Publicacao>(`/lives/${live.id}/publicacao`, { method: "POST" });
      setFeito(p);
      await copiar(location.origin + p.caminho, "Publicado. Link copiado.");
    } catch (e) { setMsg((e as Error).message); }
  };
  const [revogando, setRevogando] = useState(false);
  const revogar = async () => {
    setRevogando(true);
    try {
      await api(`/lives/${live.id}/publicacao`, { method: "DELETE" });
      setFeito(null);
      est.recarregar();
      avisar("Publicação revogada: o link saiu do ar.");
    } catch (e) { setMsg((e as Error).message); }
    setRevogando(false);
  };

  const pico = p ? p.audiencia.pico : live.pico;
  const recebeu = p ? p.audiencia.recebeu : live.recebeu;
  const pessoas = p?.conversa ? p.conversa.pessoas : live.pessoas;
  const mensagens = p?.conversa ? p.conversa.mensagens : live.mensagens_live;
  const momentos = p ? p.momentos.lista.length : live.momentos.length;
  const acomp = pct(live.acompanhada ?? live.cobertura, 0);
  const inclui = [
    pico != null ? `Pico de ${n(pico)} e a curva de audiência minuto a minuto`
      : recebeu != null && `${n(recebeu)} pessoas recebidas da parte anterior e a curva de audiência minuto a minuto`,
    `${n(pessoas)} pessoas escreveram no chat, ${n(mensagens)} mensagens`,
    momentos > 0 && `${momentos === 1 ? "O momento" : `Os ${momentos} momentos`} da live, com link para o instante no vídeo`,
    `Quanto da live foi acompanhado: ${acomp}`,
    `${nomeConta} no rodapé, o nome da sua conta`,
  ].filter(Boolean) as string[];
  // o que o link público não mostra, sem os itens de operação (capacidade, saúde, lives perdidas), que não são do cliente (25/12/2026)
  const exclui = ["Os momentos que você marcou", "As palavras e os emojis mais usados no chat", "Comparação com outras transmissões do canal",
    "Texto do chat e qualquer identificador de autor"];
  const texto = `${live.canal.nome} — ${apelido(live.titulo, 80)}, ${dataCurta(live.inicio, conta.tz)}\n\n${pico != null ? `Pico de ${n(pico)} pessoas assistindo. ` : recebeu != null ? `Começou com ${n(recebeu)} pessoas assistindo. ` : ""}${n(pessoas)} pessoas escreveram no chat, ${n(mensagens)} mensagens.\nAcompanhada: ${acomp} da transmissão.\nRelatório completo: ${url}`;

  return (
    <Modal fechar={fechar} largura={720} estilo={modalEstilo}>
      <Topo titulo="Publicar relatório" sub={`${live.canal.nome} · ${apelido(live.titulo)} · ${dataCurta(live.inicio, conta.tz)}`} fechar={fechar} />
      <div style={{ ...caixa, margin: "20px 0 16px" }}>
        <div style={{ ...rot, marginBottom: 9 }}>{pub ? "Endereço publicado" : "Endereço gerado"}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="mono" style={{ fontSize: 14, background: "var(--s3)", border: "1px solid var(--line)", borderRadius: "var(--r1)", padding: "10px 12px", flex: 1, minWidth: 240, overflowWrap: "anywhere" }}>{url}</span>
          {pub && <button type="button" className="botao-escuro" style={{ fontSize: 13.5, padding: "10px 15px", borderRadius: "var(--r1)" }} onClick={() => copiar(url, "Link copiado.")}>Copiar</button>}
        </div>
        <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 9, textWrap: "pretty" }}>
          {pub ? `Publicado em ${dataCurta(pub.emitido_em, conta.tz)}. ` : "Só passa a responder depois de publicar. "}
          Abre sem login para quem tiver o link; revogar tira do ar na hora.
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,280px),1fr))", gap: 12, marginBottom: 16 }}>
        <div style={{ ...caixa, borderColor: "var(--okLine)" }}>
          <div style={{ ...rot, color: "var(--okInk)", marginBottom: 11 }}>Vai no link público</div>
          {inclui.map(i => <div key={i} style={{ display: "flex", gap: 9, fontSize: 13.5, marginBottom: 7 }}><span style={{ color: "var(--ok)" }}>✓</span><span style={{ color: "var(--ink2)" }}>{i}</span></div>)}
        </div>
        <div style={caixa}>
          <div style={{ ...rot, marginBottom: 11 }}>Fica só aqui na Lively</div>
          {exclui.map(i => <div key={i} style={{ display: "flex", gap: 9, fontSize: 13.5, marginBottom: 7 }}><span style={{ color: "var(--ink4)" }}>—</span><span style={{ color: "var(--ink3)" }}>{i}</span></div>)}
        </div>
      </div>
      <div style={{ ...caixa, borderColor: "var(--dosLine)", marginBottom: 18 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 11 }}>
          <div style={rot}>Texto pronto para enviar</div>
          <button type="button" onClick={() => copiar(texto, "Texto copiado.")} style={{ marginLeft: "auto", fontSize: 13, fontWeight: 600, background: "none", border: 0, cursor: "pointer", color: "var(--ink)" }}>Copiar texto</button>
        </div>
        <div style={{ background: "var(--dosT)", border: "1px solid var(--dosLine)", borderRadius: "var(--r1)", padding: "15px 16px", fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-line" }}>{texto}</div>
      </div>
      {msg && <div role="alert" style={{ fontSize: 13, color: "var(--redInk)", marginBottom: 12 }}>{msg}</div>}
      <div style={{ display: "flex", gap: 9, justifyContent: "flex-end", flexWrap: "wrap" }}>
        {pub && <Segurar rotulo="Segure para revogar" fazendo="Revogando…" ocupado={revogando} aoConfirmar={revogar} />}
        {pub && <a className="botao-claro" href={caminho} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>Abrir link ↗</a>}
        <button type="button" className="botao-claro" onClick={fechar}>Fechar</button>
        {!pub && <button type="button" className="botao-escuro" style={{ fontSize: 14, padding: "10px 18px", borderRadius: "var(--r1)" }} onClick={publicar} disabled={!est.dados}>Publicar e copiar link</button>}
      </div>
    </Modal>
  );
}
