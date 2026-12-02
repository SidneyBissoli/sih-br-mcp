/**
 * Sinal offline da avaliação de escolha de ferramenta (4a): as consultas validadas contra o catálogo
 * VIVO (a mesma lista `tools` que o `createServer` registra) e a partição de áreas completa. Renomear
 * ou remover uma tool quebra aqui na hora — sem rede, sem modelo.
 */

import { describe, expect, it } from "vitest";
import { validateFixtures } from "@sbissoli/mcp-evals";
import { AREA_BY_TOOL, CATALOG } from "../../evals/catalog.js";
import { FIXTURES } from "../../evals/fixtures/queries.js";

describe("catálogo da avaliação", () => {
  it("a partição de áreas cobre toda tool, sem sobra", () => {
    expect(Object.keys(AREA_BY_TOOL).sort()).toEqual([...CATALOG.toolNames].sort());
  });

  it("toda tool tem descrição (o único sinal do modelo para escolher)", () => {
    for (const t of CATALOG.tools) expect(t.description.length, t.name).toBeGreaterThan(40);
  });
});

describe("consultas de escolha", () => {
  it("valem contra o catálogo vivo", () => {
    expect(validateFixtures(FIXTURES, CATALOG, { minFixtures: 20, maxFixtures: 40, minAreas: 5 })).toEqual([]);
  });

  it("o prefixo do id é a área da primeira tool esperada", () => {
    const prefixo: Record<string, string> = { int: "internacoes", tax: "taxas", icsap: "icsap", ref: "referencia", meta: "metadados" };
    for (const f of FIXTURES) {
      expect(f.id, f.id).toMatch(/^(int|tax|icsap|ref|meta)-\d{2}$/);
      expect(AREA_BY_TOOL[f.expectedTools[0]], f.id).toBe(prefixo[f.id.split("-")[0]]);
    }
  });
});
