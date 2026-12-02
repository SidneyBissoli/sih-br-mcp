/**
 * Camada 1 das quatro: toda tool que o servidor anuncia em `tools/list` está em todas as camadas —
 * um caso com conteúdo conferido (camadas 2 e 3, `tests/support/tool-cases.ts`), uma consulta de
 * escolha de ferramenta (4a, `evals/fixtures/queries.ts`) e uma pergunta de resposta (4b,
 * `evals/answers.ts`) — e nada cita tool que não existe mais. Derivada do `tools/list` vivo: tool nova
 * fica vermelha aqui até ser coberta.
 *
 * Sem a checagem de GRAVAÇÃO dos irmãos: a reprodução do sih roda sobre a fixture de cubos
 * versionada (`tests/fixtures/sih`), não sobre respostas de API gravadas por caso.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANSWER_QUESTIONS } from "../evals/answers.js";
import { FIXTURES } from "../evals/fixtures/queries.js";
import { fecharCliente, nomesDasTools } from "./support/chamar-tool.js";
import { TOOL_CASES } from "./support/tool-cases.js";

let tools: string[] = [];

beforeAll(async () => {
  tools = await nomesDasTools();
});

afterAll(async () => {
  await fecharCliente();
});

const faltando = (cobertas: Iterable<string>): string[] => {
  const set = new Set(cobertas);
  return tools.filter((t) => !set.has(t));
};
const inexistentes = (citadas: Iterable<string>): string[] => [...new Set(citadas)].filter((n) => !tools.includes(n));

describe("Camada 1 — toda tool é coberta por todas as camadas", () => {
  it("o registro não está vazio (a guarda passaria no vazio)", () => {
    expect(tools.length).toBeGreaterThanOrEqual(12);
  });

  it("camadas 2+3: toda tool tem um caso com conteúdo conferido; ids únicos", () => {
    expect(faltando(TOOL_CASES.map((c) => c.tool)), "tools sem caso em tests/support/tool-cases.ts").toEqual([]);
    expect(inexistentes(TOOL_CASES.map((c) => c.tool))).toEqual([]);
    const ids = TOOL_CASES.map((c) => c.id);
    expect(ids.length).toBe(new Set(ids).size);
  });

  it("4a: toda tool tem consulta de escolha (evals/fixtures/queries.ts)", () => {
    const citadas = FIXTURES.flatMap((f) => f.expectedTools);
    expect(faltando(citadas), "tools sem consulta de escolha").toEqual([]);
    expect(inexistentes(citadas)).toEqual([]);
  });

  it("4b: toda tool tem pergunta de resposta (evals/answers.ts); ids únicos", () => {
    expect(faltando(ANSWER_QUESTIONS.map((q) => q.tool)), "tools sem pergunta em evals/answers.ts").toEqual([]);
    expect(inexistentes(ANSWER_QUESTIONS.flatMap((q) => [q.tool, ...(q.alsoOk ?? [])]))).toEqual([]);
    const ids = ANSWER_QUESTIONS.map((q) => q.id);
    expect(ids.length).toBe(new Set(ids).size);
  });
});
