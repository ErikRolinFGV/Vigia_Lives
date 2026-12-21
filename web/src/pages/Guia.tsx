// Guia da Lively (07/12/2026). O texto mora em lib/guia.json, o mesmo que as
// dicas dos números e a Fama leem: mude só lá. Cada conta lê o Guia do próprio
// plano; o admin escolhe de qual plano quer ver. O índice leva a cada seção.
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useApi } from "../api/client";
import type { ListaCanais, Plano } from "../api/types";
import { useCrumbs, useShell } from "../components/AppLayout";
import { CANAIS_DO_PLANO, NOME_PLANO, guiaPara } from "../lib/guia";
import type { BlocoGuia, PlanoGuia } from "../lib/guia";
import { SELO } from "../lib/estados";
import { dataCurta } from "../lib/format";
import { useSessao } from "../state/sessao";
import s from "./v2.module.css";
import g from "./guia.module.css";
import { usePolegar } from "../components/Segmentos";
import { useRevelar } from "../lib/movimento";

function Bloco({ b }: { b: BlocoGuia }) {
  if (b.tipo === "texto") return <p className={g.texto}>{b.texto}</p>;
  if (b.tipo === "passos") {
    return (
      <ol className={g.passos}>
        {b.itens.map((p, i) => (
          <li key={i}><span className={g.num}>{i + 1}</span><b>{p.titulo}</b><span>{p.texto}</span></li>
        ))}
      </ol>
    );
  }
  if (b.tipo === "numeros") {
    return (
      <div className={g.numeros}>
        {b.itens.map((x, i) => <div key={i}><b>{x.valor}</b><span>{x.texto}</span></div>)}
      </div>
    );
  }
  if (b.tipo === "cartoes") {
    return (
      <div className={g.cartoes}>
        {b.itens.map((x, i) => <div key={i} className={x.largo ? g.largo : ""}><b>{x.titulo}</b><span>{x.texto}</span></div>)}
      </div>
    );
  }
  return (
    <dl className={g.termos}>
      {b.itens.map((t, i) => {
        const ch = t.selo ? SELO[t.selo] : null;
        return (
          <div key={i}>
            <dt>{ch ? <span className={g.selo} style={{ background: ch.bg, borderColor: ch.border, color: ch.ink }}>{ch.label}</span> : t.termo}</dt>
            <dd>{t.texto}</dd>
          </div>
        );
      })}
    </dl>
  );
}

const PLANOS = Object.keys(NOME_PLANO) as PlanoGuia[];
const TOPO = 48;   // a barra azul do topo (.topo em layout.module.css)

export function Guia() {
  useCrumbs([]);
  const { abrirTutorial } = useShell();
  const { acesso, admin, conta } = useSessao();
  const plano = useApi<Plano>("/plano");
  const lista = useApi<ListaCanais>("/canais");
  const [verComo, setVerComo] = useState<PlanoGuia>("empresarial");
  const { hash } = useLocation();
  const nav = useNavigate();

  // o leitor: a própria conta ou, para o admin, o plano escolhido em "Ver como"
  const p: PlanoGuia = admin ? verComo : acesso?.papel === "visitante" ? "visitante" : acesso?.plano ?? "gratuito";
  const canais = admin ? CANAIS_DO_PLANO[p] : plano.dados?.limite_slots ?? CANAIS_DO_PLANO[p];
  const expira = admin ? new Date(Date.now() + 7 * 864e5).toISOString() : acesso?.expira_em;
  const secoes = guiaPara({
    plano: p,
    // a prévia do admin mostra o caso comum: conta sem canal compartilhado
    compartilhado: !admin && !!lista.dados?.canais.some(c => c.compartilhado),
    valores: {
      plano: NOME_PLANO[p],
      canais: canais === 1 ? "1 canal" : `${canais} canais`,
      expira: dataCurta(expira, conta.tz),
      creditos: String(plano.dados?.fama?.limite ?? 300),
    },
  });
  const ids = secoes.map(x => x.id).join(",");

  // o índice fica preso logo abaixo da barra azul: a seção para logo abaixo dele
  const [ativa, setAtiva] = useState("");
  // o realce azul desliza de um item do índice para o outro
  const chips = usePolegar<HTMLElement>('[aria-current="location"]', [ativa, ids], "cheio");
  const indice = chips.caixa;
  const pagina = useRevelar<HTMLDivElement>([ids]);
  const clicou = useRef(false);   // rolando por um clique: o botão aceso fica o do clique
  const folga = () => TOPO + (indice.current?.offsetHeight ?? 0) + 12;
  const ir = (id: string, suave = true) => {
    const el = document.getElementById(id);
    if (!el) return;
    clicou.current = true;
    setAtiva(id);
    nav({ hash: id }, { replace: true });
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - folga(), behavior: suave ? "smooth" : "auto" });
  };

  // link direto para uma seção (as dicas levam a /yt/guia#numeros)
  useEffect(() => {
    const id = hash.slice(1);
    if (id && document.getElementById(id)) ir(id, false);
    else window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // o botão aceso acompanha a rolagem; depois de um clique, volta a acompanhar quando a pessoa rola
  useEffect(() => {
    const lista = ids.split(",");
    const soltar = () => { clicou.current = false; };
    const rolar = () => {
      if (clicou.current) return;
      const fim = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let atual = lista[0];
      for (const id of lista) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= folga() + 8) atual = id;
      }
      setAtiva(fim ? lista[lista.length - 1] : atual);
    };
    const manual = ["wheel", "touchmove", "keydown", "mousedown"] as const;
    window.addEventListener("scroll", rolar, { passive: true });
    manual.forEach(ev => window.addEventListener(ev, soltar, { passive: true }));
    rolar();
    return () => {
      window.removeEventListener("scroll", rolar);
      manual.forEach(ev => window.removeEventListener(ev, soltar));
    };
  }, [ids]);

  return (
    <div className={s.pagina} ref={pagina}>
      <div className={s.titulo}>
        <h1>Guia</h1>
        <div className={s.acoes}>
          {admin && (
            <label className={g.verComo}>
              Ver como
              <select className={s.inp} value={verComo} onChange={e => setVerComo(e.target.value as PlanoGuia)}>
                {PLANOS.map(x => <option key={x} value={x}>{NOME_PLANO[x]}</option>)}
              </select>
            </label>
          )}
          <button type="button" className="botao-claro" onClick={abrirTutorial}>Refazer o tour</button>
        </div>
      </div>
      <nav ref={indice} className={g.indice} aria-label="Seções do Guia">
        {chips.polegar}
        {secoes.map(x => (
          <a key={x.id} href={`#${x.id}`} aria-current={x.id === ativa ? "location" : undefined}
            className={x.destaque ? g.destaqueChip : ""} onClick={e => { e.preventDefault(); ir(x.id); }}>
            {x.titulo}
          </a>
        ))}
      </nav>
      {secoes.map(x => (
        <section key={x.id} id={x.id} className={`${s.cartao} ${g.secao} ${x.destaque ? g.destaque : ""}`}>
          <div className={s.cab}><h2>{x.titulo}</h2></div>
          <div className={g.corpo}>{x.blocos.map((b, i) => <Bloco key={i} b={b} />)}</div>
        </section>
      ))}
    </div>
  );
}
