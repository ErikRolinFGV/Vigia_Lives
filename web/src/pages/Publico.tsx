// Relatório público: /r/:canal/:slug, sem login. Só lê a projeção pública
// da API (agregados); cota, custo, autores e texto de chat não chegam aqui.
// Mostra as mesmas seções da página da live (pages/live/Pilares.tsx), sem as
// palavras e os emojis do chat e sem a Fama.
import { useParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { RelatorioPublico } from "../api/types";
import { CanalAvatar } from "../components/CanalFoto";
import { Logo, ThemeToggle } from "../components/basicos";
import { dataCurta, dataLonga, duracao, nomeLive, pct } from "../lib/format";
import { useSessao } from "../state/sessao";
import { Carregando } from "../components/Carregando";
import { RelatorioVista } from "../components/RelatorioVista";
import { SecoesLive } from "./live/Pilares";

const card = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 6, padding: "20px 22px" } as const;

export function Publico() {
  const { canal = "", slug = "" } = useParams();
  const { conta } = useSessao();
  const { dados: r, erro } = useApi<RelatorioPublico>(`/r/${canal}/${slug}`);

  const casca = (filho: React.ReactNode) => (
    <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", justifyContent: "center", padding: "0 24px 72px" }}>
      <div style={{ width: "100%", maxWidth: 1080 }}>
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "18px 0 0" }}><ThemeToggle /></div>
        {filho}
      </div>
    </div>
  );
  if (erro) return casca(<div style={{ ...card, marginTop: 40, textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Relatório indisponível</div><div style={{ color: "var(--ink3)" }}>{erro.message}</div></div>);
  if (!r) return casca(<Carregando texto="Carregando o relatório…" />);

  const tz = conta.tz;
  const p = r.pilares;
  const serie = r.serie ? { ...r.serie, part: [], cota: [] } : null;
  const parcial = p.coleta.parcial;

  return casca(
    <div className="view-in" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "18px 0 6px" }}>
        <CanalAvatar id={r.canal.handle || r.canal.nome} nome={r.canal.nome} foto={r.canal.foto} size={56} />
        <div>
          <div style={{ fontFamily: "var(--fonte)", fontSize: 22, fontWeight: 600, letterSpacing: "-.02em" }}>{r.canal.nome}</div>
          <div className="mono" style={{ fontSize: 12.5, color: "var(--ink3)" }}>{r.canal.handle} · relatório de transmissão</div>
        </div>
      </div>

      {r.relatorio ? <RelatorioVista r={r.relatorio} publico /> : (
        <>
          <div>
            <h1 style={{ fontFamily: "var(--fonte)", fontSize: "clamp(24px,3vw,32px)", lineHeight: 1.18, fontWeight: 600, letterSpacing: "-.025em", margin: "0 0 10px", textWrap: "pretty" }}>{nomeLive(r.titulo, 3)}</h1>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <span className="mono" style={{ fontSize: 12.5, color: "var(--ink3)" }}>{dataLonga(r.inicio, tz)}{r.duracao_s ? ` · ${duracao(r.duracao_s)} no ar` : ""}</span>
              {r.acompanhada != null && (
                <span style={{ fontSize: 12, fontWeight: 600, borderRadius: 99, padding: "4px 11px",
                  color: parcial ? "var(--ambInk)" : "var(--ink3)", background: parcial ? "var(--ambT)" : "transparent", border: `1px solid ${parcial ? "var(--ambLine)" : "var(--line2)"}` }}>
                  {parcial ? `Acompanhada em parte · ${pct(r.acompanhada, 0)}` : `${pct(r.acompanhada, 0)} acompanhada`}
                </span>
              )}
              <a href={r.url_video} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, fontWeight: 600 }}>Ver no YouTube ↗</a>
            </div>
            {r.outro_link_sem_coleta && (
              <div style={{ fontSize: 13.5, color: "var(--ink2)", marginTop: 12, borderLeft: "3px solid var(--amb)", paddingLeft: 11, textWrap: "pretty" }}>
                O canal transmitiu o mesmo conteúdo, ao mesmo tempo, em outro link que não foi acompanhado. A audiência e o chat daquele link não estão neste relatório: os números aqui são só deste link.
              </div>
            )}
          </div>

          {/* sem a barra azul do app: o menu das seções gruda no topo */}
          <div style={{ ["--topoFixo" as string]: "0px" }}>
            <SecoesLive p={p} serie={serie} comFama={false} />
          </div>
        </>
      )}

      <div style={{ borderTop: "1px solid var(--line)", paddingTop: 16, marginTop: 8, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 12.5, color: "var(--ink3)" }}>
        <span style={{ flex: 1, minWidth: 260, textWrap: "pretty" }}>
          {r.publicado.autor_nome ? `Publicado por ${r.publicado.autor_nome}` : "Publicado"}
          {r.publicado.instituicao ? ` · ${r.publicado.instituicao}` : ""}
          {r.publicado.orcid ? <> · ORCID <a href={`https://orcid.org/${r.publicado.orcid}`} target="_blank" rel="noopener noreferrer">{r.publicado.orcid}</a></> : ""}
          {` em ${dataCurta(r.publicado.em, tz)}. Nada neste relatório é estimado; nenhum autor é identificado.`}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 7 }}><Logo size={18} /> gerado com Lively</span>
      </div>
    </div>,
  );
}
