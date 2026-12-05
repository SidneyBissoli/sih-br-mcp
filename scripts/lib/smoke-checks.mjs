// Verificações comuns aos smokes de transporte (stdio e HTTP): a superfície
// medida no tools/list contra a trava, e as três chamadas de ponta a ponta. Um
// único lugar, para que os dois transportes sejam medidos pela MESMA régua — é
// o que prova que trocar o transporte não muda o que o cliente vê (PLAN-004).
//
// A régua da superfície é a TRAVA (`surface.lock.json`, seção `declarada`,
// `conteudo.tools`): o registro único da superfície, regravado só por
// `npm run surface:lock` e conferido contra o ar no deploy. O smoke não guarda
// cópia própria; mede o que o transporte serve e compara com ela.
import { readFileSync } from "node:fs";
import { compararUnidades, resumoDoQueMudou, serializarCanonico } from "@sbissoli/mcp-surface";

/** As tools do tools/list na ordem da trava (nome, por unidade UTF-16). */
export function surfaceOf(tools) {
  if (!Array.isArray(tools) || tools.length === 0) throw new Error("tools/list vazio");
  for (const t of tools) {
    if (!t.inputSchema || t.inputSchema.type !== "object")
      throw new Error(`ferramenta ${t.name} sem inputSchema de objeto`);
  }
  return [...tools].sort((a, b) => compararUnidades(a.name, b.name));
}

/**
 * Compara as tools servidas com `declarada.conteudo.tools` da trava, na forma
 * canônica do `@sbissoli/mcp-surface` (a mesma do sha da trava). Lança com o
 * caminho do que mudou.
 */
export function checkSurface(tools, { lock }) {
  if (!lock) throw new Error("falta --lock <surface.lock.json>");
  const travadas = JSON.parse(readFileSync(lock, "utf8"))?.declarada?.conteudo?.tools;
  if (!Array.isArray(travadas)) throw new Error(`${lock} sem declarada.conteudo.tools`);
  if (serializarCanonico(travadas) !== serializarCanonico(tools)) {
    throw new Error(
      `superfície servida difere da trava ${lock} (${travadas.length} travadas, ${tools.length} servidas): ` +
        resumoDoQueMudou({ tools: travadas }, { tools }).trim() +
        " — mudança deliberada: subir a versão e `npm run surface:lock`",
    );
  }
  console.log(`superfície == ${lock} (${tools.length} ferramentas)`);
}

/**
 * Anotações exigidas pelo review de conectores do claude.ai (08/09/2026):
 * toda ferramenta com `title` e `readOnlyHint: true`. Também estão na trava;
 * aqui são gate próprio, com mensagem que nomeia a tool.
 */
export function checkAnnotations(tools) {
  const sem = tools.filter((t) => !t.title || t.annotations?.readOnlyHint !== true).map((t) => t.name);
  if (sem.length) throw new Error(`sem title/readOnlyHint: ${sem.join(", ")}`);
  console.log(`anotações: ${tools.length} ferramentas com title e readOnlyHint`);
}

/** As três chamadas de ponta a ponta: metadados, anos e um ranking pelo DuckDB. */
export async function threeCalls(client) {
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    if (res.isError) throw new Error(`${name} devolveu isError: ${JSON.stringify(res.content).slice(0, 300)}`);
    const text = (res.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (!text.trim()) throw new Error(`${name} devolveu conteúdo vazio`);
    console.log(`${name}: ok (${text.length} chars)`);
    return text;
  };

  const csap = await call("list_csap_groups");
  if (!/g01/i.test(csap)) throw new Error("list_csap_groups não menciona g01");

  const yearsText = await call("get_available_years");
  // Lê o campo estrutural `years`; o texto inteiro não serve porque o bloco de
  // proveniência traz outros anos (safra, citação) e o regex pegaria o maior.
  let yearsJson = null;
  try { yearsJson = JSON.parse(yearsText); } catch { /* texto não JSON: cai no regex */ }
  const years = Array.isArray(yearsJson?.years)
    ? yearsJson.years.map(Number).filter(Number.isInteger)
    : [...yearsText.matchAll(/(19|20)\d{2}/g)].map((m) => Number(m[0]));
  if (years.length === 0) throw new Error("get_available_years não devolveu nenhum ano");
  const year = Math.max(...years);

  const rank = await call("rank_csap_groups", { year: [year], limit: 3 });
  if (!/g\d{2}/i.test(rank)) throw new Error(`rank_csap_groups(${year}) não devolveu grupo nenhum`);
  return year;
}
