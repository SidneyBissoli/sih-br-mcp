/**
 * Catálogo vivo para a avaliação de escolha de ferramenta (`@sbissoli/mcp-evals`, camada 4a).
 *
 * O sih anuncia esquemas JSON escritos à mão (decisão 39), que o `buildCatalog` (zod) não lê; o
 * catálogo sai da lista `tools` de `src/tools.ts` — a MESMA que o `createServer` registra — pelo
 * `catalogFromToolList`, que também exige a partição das áreas: tool sem área ou área de tool que
 * não existe lança com a lista.
 */

import { catalogFromToolList } from "@sbissoli/mcp-evals";
import { tools } from "../src/tools.js";

/** Área de cada tool — uma PARTIÇÃO, exigida pelo `catalogFromToolList`. */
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

export const CATALOG = catalogFromToolList(tools, { areaByTool: AREA_BY_TOOL });
