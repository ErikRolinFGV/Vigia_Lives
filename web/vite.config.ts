import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Nome final de cada classe e @keyframes dos .module.css.
 *
 * Uma animação de global.css usada dentro de um módulo (`animation: surgir …`)
 * também passa por aqui, e o padrão a trocava por `_surgir_x1y2z`, um nome que
 * não existe: a animação nunca rodava, sem erro nenhum (20/12/2026). Regra: se
 * o nome não é classe nem @keyframes do próprio arquivo, ele aponta para uma
 * animação global e fica como está. O resto ganha o sufixo de sempre.
 */
function nomeLocal(nome: string, arquivo: string, css: string): string {
  const n = nome.replace(/-/g, "\\-");
  const doArquivo = new RegExp(`\\.${n}(?![\\w-])|@keyframes\\s+${n}(?![\\w-])`).test(css);
  if (!doArquivo) return nome;
  const chave = arquivo.replace(/\\/g, "/").replace(/^.*\/src\//, "") + ":" + nome;
  let h = 5381;
  for (let i = 0; i < chave.length; i++) h = ((h << 5) + h + chave.charCodeAt(i)) >>> 0;
  return `_${nome}_${h.toString(36).slice(0, 5)}`;
}

// Em desenvolvimento o front roda no Vite e a API no uvicorn (porta 8000).
// O proxy deixa o front chamar /api sem CORS. Em produção a própria API
// serve o build de web/dist.
export default defineConfig({
  plugins: [react()],
  css: { modules: { generateScopedName: nomeLocal } },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
