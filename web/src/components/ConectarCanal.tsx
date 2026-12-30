// Conectar o canal (29/12/2026): o dono autoriza a Lively a ler o YouTube
// Analytics dele. A tela pede o endereço do Google à API e leva a pessoa até lá;
// a volta cai na página do canal com ?conexao=... (api/routers/conexao.py).
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { Canal } from "../api/types";
import { avisar } from "./Avisos";
import { Erro } from "./basicos";
import { Item } from "./ModaisCanal";
import { Modal, btnAcao, btnCancelar } from "./Modal";

type CanalConectavel = Pick<Canal, "id" | "nome">;

const titulo = { fontFamily: "var(--titulo)", fontSize: 20, fontWeight: 700, letterSpacing: "-.02em", marginBottom: 16 } as const;
const lista = { display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 } as const;
const botoes = { display: "flex", gap: 9, justifyContent: "flex-end" } as const;

const FALHOU = "Não foi possível conectar agora. Tente de novo.";

/** O que a volta do Google quer dizer, para quem vai tentar de novo. */
function textoDoErro(codigo: string, nome: string) {
  if (codigo === "outro_canal") return `A conta escolhida não é a dona de ${nome}. Escolha a conta dona do canal.`;
  if (codigo === "sem_canal") return "Essa conta Google não tem canal no YouTube. Escolha a conta dona do canal.";
  if (codigo === "sem_permissao") return "Faltou uma permissão. Na tela do Google, marque as duas.";
  return FALHOU;
}

export function ConectarModal({ canal, fechar, falha }: { canal: CanalConectavel; fechar: () => void; falha?: string }) {
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState(falha ? textoDoErro(falha, canal.nome) : "");

  // "voltar" do navegador na tela do Google devolve esta página como estava: o botão destrava
  useEffect(() => {
    const voltou = (e: PageTransitionEvent) => { if (e.persisted) setIndo(false); };
    window.addEventListener("pageshow", voltou);
    return () => window.removeEventListener("pageshow", voltou);
  }, []);

  const ir = async () => {
    setIndo(true);
    setErro("");
    try {
      const { url } = await api<{ url: string }>(`/canais/${canal.id}/conexao`, { method: "POST" });
      window.location.assign(url);
    } catch (e) {
      setErro((e as Error).message);
      setIndo(false);
    }
  };

  return (
    <Modal fechar={fechar} largura={500}>
      <div style={titulo}>Conectar {canal.nome}</div>
      <div style={lista}>
        <Item m="✓" tom="ok">Libera o que o YouTube só mostra ao dono: de onde veio o público, aparelhos, país e idade.</Item>
        <Item m="✓" tom="ok">A Lively só lê. Não publica, não muda e não apaga nada no canal.</Item>
        <Item m="·" tom="neutro">Entre com a conta Google dona do canal. Gerente e editor não conseguem conectar.</Item>
      </div>
      {erro && <div style={{ marginBottom: 14 }}><Erro texto={erro} /></div>}
      <div style={botoes}>
        <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
        <button type="button" aria-busy={indo || undefined} disabled={indo} style={btnAcao(!indo)} onClick={ir}>
          {indo ? "Abrindo o Google…" : "Continuar com o Google"}
        </button>
      </div>
    </Modal>
  );
}

export function DesconectarModal({ canal, fechar, desconectado }: { canal: CanalConectavel; fechar: () => void; desconectado: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  const confirmar = async () => {
    setEnviando(true);
    setErro("");
    try {
      await api(`/canais/${canal.id}/conexao`, { method: "DELETE" });
      avisar(`${canal.nome} foi desconectado.`);
      desconectado();
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };

  return (
    <Modal fechar={fechar} largura={480}>
      <div style={titulo}>Desconectar {canal.nome}?</div>
      <div style={lista}>
        <Item m="✓" tom="ok">A Lively continua acompanhando as lives do canal.</Item>
        <Item m="×" tom="red">Ela deixa de ter acesso aos dados que só o dono vê.</Item>
      </div>
      {erro && <div style={{ marginBottom: 14 }}><Erro texto={erro} /></div>}
      <div style={botoes}>
        <button type="button" style={btnCancelar} onClick={fechar}>Cancelar</button>
        <button type="button" aria-busy={enviando || undefined} disabled={enviando} style={btnAcao(!enviando, "var(--red)")} onClick={confirmar}>
          {enviando ? "Desconectando…" : "Desconectar"}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Lê o ?conexao= da volta do Google e o tira da URL, para recarregar a página
 * não repetir o aviso. Sucesso vira aviso rápido; falha é devolvida, para a
 * página do canal reabrir o modal com o motivo. `nome` nulo: canal carregando.
 */
export function useVoltaDoGoogle(nome: string | null) {
  const [q, setQ] = useSearchParams();
  const [falha, setFalha] = useState<string | null>(null);
  const codigo = q.get("conexao");
  useEffect(() => {
    if (!codigo || nome === null) return;
    if (codigo === "ok") avisar(`${nome} está conectado ao YouTube.`);
    else setFalha(codigo);
    setQ(p => { const x = new URLSearchParams(p); x.delete("conexao"); return x; }, { replace: true });
  }, [codigo, nome, setQ]);
  return { falha, limpar: () => setFalha(null) };
}

/** Na lista de canais não há de qual canal reabrir o modal: só o aviso. */
export function useAvisoDaVolta() {
  const { falha } = useVoltaDoGoogle("");
  useEffect(() => { if (falha) avisar(FALHOU, "erro"); }, [falha]);
}
