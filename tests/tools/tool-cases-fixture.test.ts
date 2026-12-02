/**
 * Camada 3 das quatro: todo caso de `tests/support/tool-cases.ts` dentro do `npm test`, contra a
 * fixture CONGELADA `tests/fixtures/sih` (o `vitest.config.ts` fixa `SIH_DATA_DIR` nela e desliga o
 * cache) — o papel que a gravação de `fetch` tem nos irmãos, porque o sih lê Parquet, não API.
 *
 * Vermelho aqui = o NOSSO código mudou o que a tool responde sobre os mesmos bytes. A camada ao vivo
 * (`tests/live/tools-live.live.test.ts`) roda os mesmos checks contra o canal real de cubos.
 *
 * Também a régua de TAMANHO: nenhuma resposta passa do que o cliente recebe
 * (`LIMITE_RESPOSTA_CARACTERES`, ~80 mil caracteres).
 */

import { afterAll, describe, expect, it } from "vitest";
import { LIMITE_RESPOSTA_CARACTERES } from "@sbissoli/mcp-tool-tests";

import { chamarTool, fecharCliente } from "../support/chamar-tool.js";
import { TOOL_CASES } from "../support/tool-cases.js";

afterAll(async () => {
  await fecharCliente();
});

describe("Camada 3 — toda tool contra a fixture congelada, com conteúdo conferido", () => {
  for (const c of TOOL_CASES) {
    it(`${c.tool} — ${c.protege}`, async () => {
      const r = await chamarTool(c.tool, c.args);
      c.check(r.estruturado, r.texto);
      expect(r.texto.length, "resposta maior do que o cliente recebe").toBeLessThan(LIMITE_RESPOSTA_CARACTERES);
    });
  }
});
