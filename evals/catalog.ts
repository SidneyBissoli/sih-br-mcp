/**
 * Catálogo vivo para a avaliação de escolha de ferramenta (`@sbissoli/mcp-evals`, camada 4a).
 *
 * Os irmãos extraem o catálogo rodando o `registerAll` num servidor que só grava registros — o
 * extrator converte esquemas ZOD. O sih anuncia esquemas JSON escritos à mão (decisão 39), que o
 * extrator não lê; por isso o catálogo sai direto da lista `tools` de `src/tools.ts`, a MESMA que o
 * `createServer` registra, com o `inputSchema` exatamente como `tools/list` o publica.
 */

import type { Catalog, CatalogTool } from "@sbissoli/mcp-evals";
import { tools } from "../src/tools.js";

/** Área de cada tool — uma PARTIÇÃO (o teste offline exige que cubra todas, sem sobra). */
export const AREA_BY_TOOL: Record<string, string> = {
  get_hospitalizations: "internacoes",
  get_hospitalization_trends: "internacoes",
  compare_regions: "internacoes",
  get_hospitalization_rates: "taxas",
  get_icsap: "icsap",
  get_icsap_indicators: "icsap",
  rank_csap_groups: "icsap",
  compare_icsap_trends: "icsap",
  classify_as_csap: "referencia",
  list_csap_groups: "referencia",
  list_cid_chapters: "referencia",
  get_available_years: "metadados",
};

const lista: CatalogTool[] = tools.map((t) => ({
  name: t.name,
  description: t.description ?? "",
  area: AREA_BY_TOOL[t.name] ?? "sih",
  inputSchema: {
    type: "object",
    properties: (t.inputSchema.properties ?? {}) as Record<string, unknown>,
    required: (t.inputSchema.required ?? []) as string[],
    additionalProperties: false,
  },
}));

export const CATALOG: Catalog = {
  tools: lista,
  toolNames: new Set(lista.map((t) => t.name)),
  areaByName: new Map(lista.map((t) => [t.name, t.area])),
};
