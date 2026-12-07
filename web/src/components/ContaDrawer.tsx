// Sua conta: quem você é, o plano com o que já usou dele, a assinatura dos
// relatórios públicos e as preferências. Só o que funciona de verdade: o
// faturamento, os avisos por e-mail e a exclusão de conta do protótipo saíram.
import { useEffect, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "../api/client";
import type { Plano } from "../api/types";
import { useSessao } from "../state/sessao";
import { Avatar } from "./basicos";
import u from "./ui.module.css";
import s from "./Conta.module.css";

const FUSOS: [string, string][] = [
  ["America/Noronha", "Fernando de Noronha (UTC−2)"],
  ["America/Sao_Paulo", "Brasília (UTC−3)"],
  ["America/Manaus", "Manaus (UTC−4)"],
  ["America/Rio_Branco", "Rio Branco (UTC−5)"],
  ["Europe/Lisbon", "Lisboa (UTC+0/+1)"],
  ["UTC", "UTC"],
];

export function useEsc(fechar: () => void) {
  useEffect(() => {
    const h = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [fechar]);
}

function lerFoto(e: ChangeEvent<HTMLInputElement>, fim: (url: string) => void) {
  const f = e.target.files?.[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => fim(String(r.result));
  r.readAsDataURL(f);
  e.target.value = "";
}

/** Uma linha do plano: o que é, quanto usou e a barra. Sem limite, só o número. */
function Medidor({ rotulo, usado, limite, nota }: { rotulo: string; usado: number; limite: number | null; nota?: string }) {
  const fr = limite ? Math.min(1, usado / limite) : 0;
  const cor = fr >= 0.9 ? "var(--red)" : fr >= 0.7 ? "var(--amb)" : "var(--marca)";
  return (
    <div className={s.medidor}>
      <div className={s.medidorLinha}>
        <span>{rotulo}</span>
        <b className="tnum">{limite == null ? usado.toLocaleString("pt-BR") : `${usado.toLocaleString("pt-BR")} de ${limite.toLocaleString("pt-BR")}`}</b>
      </div>
      {limite != null && <div className={s.barra}><i style={{ width: `${fr * 100}%`, background: cor }} /></div>}
      {nota && <div className={s.nota}>{nota}</div>}
    </div>
  );
}

function diaMes(iso: string | null | undefined, tz: string, comHora = false) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso);
  return d.toLocaleString("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit", ...(comHora ? { hour: "2-digit", minute: "2-digit" } : {}) });
}

export function ContaDrawer({ fechar }: { fechar: () => void }) {
  const { conta, nomeConta, atualizar, tema, setTema, sair, acesso } = useSessao();
  const plano = useApi<Plano>("/plano");
  const nav = useNavigate();
  useEsc(fechar);

  const [editNome, setEditNome] = useState(false);
  const [nomeDraft, setNomeDraft] = useState(nomeConta);
  const salvarNome = () => { atualizar({ nome: nomeDraft.trim() || null }); setEditNome(false); };
  const onNomeKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") salvarNome();
    if (e.key === "Escape") { e.stopPropagation(); setEditNome(false); }
  };

  const orc = conta.orcid.trim();
  const orcOk = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orc);
  const sairDaConta = () => { fechar(); sair(); nav("/login"); };

  const p = plano.dados;
  const admin = acesso?.papel === "admin";
  const f = p?.fama;

  return (
    <div className={u.overlay} style={{ zIndex: 45 }} onClick={fechar}>
      <aside className={s.painel} onClick={e => e.stopPropagation()} aria-label="Sua conta">
        <div className={s.topo}>
          <span className={s.titulo}>Sua conta</span>
          <button type="button" className={u.closeBtn} onClick={fechar} aria-label="Fechar">×</button>
        </div>

        <div className={s.corpo}>
          <section className={s.quem}>
            <label className={s.foto} title="Trocar foto">
              <Avatar size={56} fs={20} />
              <input type="file" accept="image/*" hidden onChange={e => lerFoto(e, foto => atualizar({ foto }))} />
            </label>
            <div className={s.quemTexto}>
              {!editNome ? (
                <div className={s.nomeLinha}>
                  <span className={s.nome}>{nomeConta}</span>
                  <button type="button" className={s.link} onClick={() => { setNomeDraft(nomeConta); setEditNome(true); }}>Editar</button>
                </div>
              ) : (
                <div className={s.nomeEdit}>
                  <input className={s.campo} value={nomeDraft} autoFocus onChange={e => setNomeDraft(e.target.value)} onKeyDown={onNomeKey} aria-label="Nome" />
                  <button type="button" className={s.botaoPri} onClick={salvarNome}>Salvar</button>
                </div>
              )}
              <span className={s.sub}>{acesso?.email || acesso?.usuario}</span>
              {conta.foto && <button type="button" className={s.link} onClick={() => atualizar({ foto: null })}>Remover foto</button>}
            </div>
          </section>

          <section className={s.cartao} aria-label="Seu plano">
            <div className={s.planoTopo}>
              <span className={s.rotulo}>Plano</span>
              <span className={s.planoNome}>{p?.nome ?? "…"}</span>
            </div>
            {p && (
              <>
                <Medidor rotulo={admin ? "Canais acompanhados na Lively" : "Canais próprios"} usado={p.em_uso} limite={p.limite_slots} />
                {f && (f.incluida ? (
                  <Medidor rotulo="Créditos da Fama este mês" usado={f.usadas} limite={f.limite}
                    nota={[
                      f.custos && `Pergunta ${f.custos.pergunta} · relatório ${f.custos.relatorio} · comparação ${f.custos.comparacao}.`,
                      f.limite != null ? `Renovam em ${diaMes(f.renova_em, conta.tz)}.` : f.gasto_mes_usd != null ? `Gasto no mês: US$ ${f.gasto_mes_usd.toFixed(2).replace(".", ",")}.` : "",
                    ].filter(Boolean).join(" ")} />
                ) : (
                  <div className={s.medidorLinha}><span>Fama</span><span className={s.mudo}>no plano Empresarial</span></div>
                ))}
                {p.expira_em && <div className={s.medidorLinha}><span>Acesso até</span><b className="tnum">{diaMes(p.expira_em, conta.tz, true)}</b></div>}
                {!admin && <div className={s.nota}>Para mudar de plano, fale com a equipe da Lively.</div>}
              </>
            )}
          </section>

          <section className={s.grupo} aria-label="Relatórios públicos">
            <span className={s.rotulo}>Relatórios públicos</span>
            <label className={s.campoRot}>Instituição
              <input className={s.campo} value={conta.inst} placeholder="Universidade, empresa ou grupo" onChange={e => atualizar({ inst: e.target.value })} />
            </label>
            <label className={s.campoRot}>ORCID
              <input className={`${s.campo} tnum`} value={conta.orcid} placeholder="0000-0000-0000-0000" onChange={e => atualizar({ orcid: e.target.value.toUpperCase() })} />
              {orc && !orcOk && <span className={s.erro}>Formato: 0000-0000-0000-0000</span>}
            </label>
            <div className={s.nota}>Aparecem no rodapé dos links que você publicar.</div>
          </section>

          <section className={s.grupo} aria-label="Preferências">
            <span className={s.rotulo}>Preferências</span>
            <div className={s.linhaCampo}>
              <span>Aparência</span>
              <div className={s.seg} role="radiogroup" aria-label="Aparência">
                {(["claro", "escuro"] as const).map(k => (
                  <button type="button" key={k} role="radio" aria-checked={tema === k} data-on={tema === k} onClick={() => setTema(k)}>{k === "claro" ? "Claro" : "Escuro"}</button>
                ))}
              </div>
            </div>
            <label className={s.linhaCampo}>
              <span>Fuso horário</span>
              <select className={s.campo} value={conta.tz} onChange={e => atualizar({ tz: e.target.value })}>
                {FUSOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </section>
        </div>

        <div className={s.rodape}>
          <button type="button" className={s.sair} onClick={sairDaConta}>Sair da conta</button>
        </div>
      </aside>
    </div>
  );
}
