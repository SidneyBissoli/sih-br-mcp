/**
 * O Claude Connectors Directory lê o título de exibição de cada ferramenta em
 * `annotations.title` (política 5E) e lista quem declara só o `title` da tool
 * como "Missing title annotation". A peça comum
 * (`@sbissoli/mcp-surface/anotacoes`) repete um no outro; este teste prova,
 * pelo `tools/list` com forma de cliente, que nenhuma das 12 ficou de fora.
 */
import { toolsSemTituloNasAnotacoes } from "@sbissoli/mcp-surface/anotacoes";
import { conectarComoCliente } from "@sbissoli/mcp-surface/cliente";
import { describe, expect, it } from "vitest";

import { createServer } from "../src/server.js";

describe("annotations.title", () => {
  it("toda ferramenta repete o title em annotations.title", async () => {
    const cliente = await conectarComoCliente(createServer());
    try {
      const { tools } = await cliente.listTools();
      expect(tools.length).toBeGreaterThan(0);
      expect(toolsSemTituloNasAnotacoes(tools)).toEqual([]);
    } finally {
      await cliente.close();
    }
  });
});
