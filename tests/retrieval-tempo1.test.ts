/**
 * Tempo 1 do contrato de proveniência 2.0 (04/12/2026): o servidor sobe para
 * as libs da 2.0 (`@sbissoli/mcp-provenance` 0.5.0) SEM mudar o fio. O schema
 * publicado passa a declarar `retrieval` sem exigir — para que, no tempo 2,
 * conector com o schema guardado aceite a resposta sem a chave —, mas a
 * resposta continua levando `retrieval`, porque o servidor segue emitindo a
 * versão de contrato que emitia (1.3).
 *
 * O golden (baselines/golden-tools.json) já prende o fio byte a byte; este
 * teste diz o PORQUÊ em uma asserção legível, para que ligar a 2.0 por
 * engano (ou a lib passar a omitir a chave na 1.x) acenda aqui pelo nome.
 */

import { describe, expect, it } from "vitest";

import { callTool } from "../src/tools.js";

describe("tempo 1 do contrato 2.0: o fio não muda", () => {
  it("a resposta continua com provenance.retrieval e contract 1.x", async () => {
    const r = await callTool("get_available_years", {});
    expect(r.isError).not.toBe(true);
    const sc = r.structuredContent as { provenance: Record<string, unknown> };
    expect(Object.keys(sc.provenance)).toContain("retrieval");
    // Fixture congelada, cache desligado: nenhuma ida ao canal → null ("veio do disco").
    expect(sc.provenance.retrieval).toBeNull();
    // Texto e estrutura seguem iguais: a chave está no texto também.
    const texto = (r.content[0] as { text: string }).text;
    expect(JSON.parse(texto).provenance).toHaveProperty("retrieval");
  });
});
