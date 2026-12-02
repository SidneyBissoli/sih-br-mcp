/**
 * Camada 1 das quatro: toda tool que o servidor anuncia em `tools/list` está em todas as camadas —
 * um caso com conteúdo conferido (camadas 2 e 3), uma consulta de escolha de ferramenta (4a) e uma
 * pergunta de resposta (4b) — e nada cita tool que não existe mais. Derivada do `tools/list` vivo:
 * tool nova fica vermelha aqui até ser coberta. A guarda é a do `@sbissoli/mcp-tool-tests`
 * (`problemasDeCobertura`); aqui só se diz quais tabelas.
 *
 * Sem `problemasDeGravacao`: a reprodução do sih roda sobre a fixture de cubos versionada
 * (`tests/fixtures/sih`), não sobre respostas de API gravadas por caso.
 */

import { afterAll, expect, it } from "vitest";
import { problemasDeCobertura } from "@sbissoli/mcp-tool-tests";
import { ANSWER_QUESTIONS } from "../evals/answers.js";
import { FIXTURES } from "../evals/fixtures/queries.js";
import { fecharCliente, nomesDasTools } from "./support/chamar-tool.js";
import { TOOL_CASES } from "./support/tool-cases.js";

afterAll(async () => {
  await fecharCliente();
});

it("Camada 1 — toda tool é coberta por todas as camadas", async () => {
  const problemas = problemasDeCobertura(
    await nomesDasTools(),
    [
      { onde: "tests/support/tool-cases.ts", cobre: TOOL_CASES.map((c) => c.tool), ids: TOOL_CASES.map((c) => c.id) },
      { onde: "evals/fixtures/queries.ts", cobre: FIXTURES.flatMap((f) => f.expectedTools), ids: FIXTURES.map((f) => f.id) },
      {
        onde: "evals/answers.ts",
        cobre: ANSWER_QUESTIONS.map((q) => q.tool),
        cita: ANSWER_QUESTIONS.flatMap((q) => [q.tool, ...(q.alsoOk ?? [])]),
        ids: ANSWER_QUESTIONS.map((q) => q.id),
      },
    ],
    { minimoDeTools: 12 },
  );
  expect(problemas).toEqual([]);
});
