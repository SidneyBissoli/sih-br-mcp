
/**
 * SIH-BR-MCP: MCP Server para análise de dados do SIH-SUS
 * Foco em Internações por Condições Sensíveis à Atenção Primária (ICSAP)
 */

import type { CallToolResult, JsonSchemaType, Tool } from "@modelcontextprotocol/server";

import {
  getAvailableYears,
  getDataDirectory,
  getPopulationYearRange,
  getPopulationCoverage,
  aggregatedAgeGroupsFor,
  populationSourceFor,
  queryCausas,
  queryIcsap,
  querySeries,
  querySeriesYearly,
  SERIES_GROUP_COLS,
  CAUSAS_RESUMO_GROUP_COLS,
  CAUSAS_ESTRATOS_GROUP_COLS,
  rankCsapGroups,
  calculateIcsapIndicators,
  hasPopulationData,
  configuredDataDirectory,
  getPopulationDir,
  resetPopulationCoverageCache,
  POPULATION_MISSING_MESSAGE,
  getPopulation,
  getPopulationByUf,
  CausasFilters,
  IcsapFilters,
  type IcsapUniverse,
} from "./db/duckdb.js";

// Importa dados de referência
import csapGroups from "./data/csap-groups.json" with { type: "json" };
import cidChapters from "./data/cid-chapters.json" with { type: "json" };
import brazilRegions from "./data/brazil-regions.json" with { type: "json" };
import {
  SERVER_VERSION,
  eraNotes,
  resetSidecars,
  loadSidecars,
  provenanceFor,
  raceNotes,
  withProvenance,
  yearsCid9,
  yearsUfArquivo,
  yearsWithoutRace,
  type EraAspects,
} from "./provenance.js";
import { getFreshness } from "./freshness.js";
import { outputSchemaFor } from "./output-schemas.js";
import { CLASSE_DO_ERRO_META, classeDaExcecao, withUpstreamCall } from "./upstream.js";
import { FalhaDaFonte, type ClasseDoErro } from "./erros.js";
import { medirChamada } from "./obtencao.js";
import { CUBES_BASE_URL, CUBES_CACHE_ENABLED, cachedCubesManifest, causasSummaryState, cubesCacheDir, ensureCausasEstratosYears, ensureCausasSummary, ensureEstratosYears, ensureIcsapSummary, ensurePopulation, ensureSidecars, ensureYears, icsapSummaryState, loadCubesManifest, populationPresent, publishedYears, yearsFromArgs } from "./cache.js";
import type { CubeKind } from "./cache.js";

// =============================================================================
// DEFINIÇÃO DAS FERRAMENTAS
// =============================================================================

const definicoes: Tool[] = [
  // --- Metadados ---
  {
    name: "list_csap_groups",
    title: "Grupos CSAP (Portaria 221/2008)",
    description:
      "Lista os 19 grupos de Condições Sensíveis à Atenção Primária (CSAP) " +
      "conforme Portaria MS/SAS 221/2008. Retorna código, nome e códigos CID-10 de cada grupo.",
    inputSchema: {
      type: "object",
      properties: {
        group_code: {
          type: "string",
          description: "Código do grupo específico (ex: 'g01'). Se omitido, retorna todos.",
        },
        include_cid_codes: {
          type: "boolean",
          description: "Se true, inclui lista de códigos CID-10 (default: false)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_cid_chapters",
    title: "Capítulos da CID-10",
    description:
      "Lista os 22 capítulos da CID-10 com seus códigos e faixas de diagnóstico. " +
      "Os cubos de 1992–1997 (diagnóstico em CID-9) trazem `cid_chapter` como o capítulo CID-10 equivalente (mapa por categoria em src/data/cid9-chapters.json).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_available_years",
    title: "Anos disponíveis e frescor dos cubos",
    description:
      "Retorna os anos que as ferramentas respondem (todos os publicados no canal de cubos, baixados sob demanda) e o frescor dos cubos em relação ao " +
      "espelho healthbr-data (`freshness.status`: current, stale, unknown, pending ou disabled; " +
      "quando stale, lista por ano as partições reeditadas pelo MS, regeneradas, retiradas ou novas na janela). " +
      "Por ano, o que muda entre as eras do SIH: `race_available` (raça/cor só de 2008), `cid_revision` (9 = CID-9 de 6 dígitos em 1992–1997, 10 = CID-10; 1997 tem as duas), " +
      "`icsap_list_revision` (cid9-derivada, não oficial, em 1992–1997), `uf_basis` (arquivo em 1992–1997, residencia de 1998), `municipality_available`, `currency` e `records_date_imputed`.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },

  // --- Internações Gerais ---
  {
    name: "get_hospitalizations",
    title: "Internações do SUS com filtros",
    description:
      "Consulta dados de internações hospitalares do SUS com filtros flexíveis. " +
      "Permite agregar por múltiplas dimensões (UF, CID, sexo, idade, raça, ano/mês). " +
      "Raça/cor só existe de 2008 em diante: em 1998–2007 `race` é nulo (ver get_available_years.race_available). " +
      "Série desde 1992: em 1992–1997 o diagnóstico é CID-9 decodificado por tabela (`cid_group` = categoria de 3 dígitos, `cid_chapter` = capítulo CID-10 equivalente; agrupar por `cid_revision` separa 9 e 10 — 1997 tem os dois), " +
      "onde `uf` é a UF do ARQUIVO (estabelecimento). De 1998 em diante `uf` é a UF de RESIDÊNCIA do paciente (o 'local de residência' do TabNet, não o 'local de internação'): quem mora numa UF e foi internado em outra conta na UF onde mora. `value` é nominal na moeda da época em toda a série — ver get_available_years (uf_basis, currency) e as `notes` da resposta. " +
      "`exclusion` (agrupável) marca as internações fora do universo do % ICSAP do csapAIH (procedimento_obstetrico, parto, longa_permanencia; nula = dentro).",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para consultar (ex: [2023, 2024]); série de 1992 em diante",
        },
        month: {
          type: "array",
          items: { type: "integer" },
          description: "Meses (1-12). Se omitido, todos.",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de RESIDÊNCIA do paciente (do estabelecimento em 1992–1997), ex: ['SP', 'RJ']. Se omitido, todas.",
        },
        cid_chapter: {
          type: "array",
          items: { type: "integer" },
          description: "Capítulos CID-10 (1-22). Se omitido, todos.",
        },
        sex: {
          type: "string",
          enum: ["M", "F"],
          description: "Filtrar por sexo",
        },
        age_min: {
          type: "integer",
          description: "Idade mínima em anos",
        },
        age_max: {
          type: "integer",
          description: "Idade máxima em anos",
        },
        race: {
          type: "array",
          items: { type: "string" },
          description: "Raça/cor (branca, preta, parda, amarela, indigena, ignorado). Só existe de 2008 em diante: em 1998–2007 race é nulo e o filtro não alcança esses anos.",
        },
        is_csap: {
          type: "boolean",
          description: "Filtrar apenas CSAP (true) ou não-CSAP (false)",
        },
        group_by: {
          type: "array",
          items: {
            type: "string",
            enum: ["year", "month", "uf", "cid_chapter", "cid_revision", "cid_group", "sex", "age", "race", "exclusion", "is_csap", "csap_group"],
          },
          description: "Dimensões para agrupamento",
        },
        limit: {
          type: "integer",
          description: "Quantas linhas devolver, das maiores em internações; o `summary` soma o recorte inteiro, não só as linhas devolvidas",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_hospitalization_trends",
    title: "Séries temporais de internações",
    description:
      "Retorna séries temporais de internações (mensal ou anual). " +
      "Útil para análise de tendências e sazonalidade. O ano e o mês são os da INTERNAÇÃO (DT_INTER), não a " +
      "competência de faturamento; o ano mais recente cresce até a janela dele fechar (AIH faturada com atraso), " +
      "e o DATASUS reedita arquivos de competências passadas — cada número é a versão do download do espelho. Série desde 1992; em 1992–1997 `uf` é a UF do arquivo (estabelecimento) " +
      "e as internações sem data na fonte (1992-01..04 e 1993-01) entram no mês de faturamento — ver get_available_years e as `notes`.",
    inputSchema: {
      type: "object",
      properties: {
        year_start: {
          type: "integer",
          description: "Ano inicial",
        },
        year_end: {
          type: "integer",
          description: "Ano final",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de residência do paciente (do estabelecimento em 1992–1997)",
        },
        cid_chapter: {
          type: "integer",
          description: "Capítulo CID-10 específico",
        },
        granularity: {
          type: "string",
          enum: ["monthly", "yearly"],
          description: "Granularidade temporal (default: yearly)",
        },
      },
      required: ["year_start", "year_end"],
      additionalProperties: false,
    },
  },
  {
    name: "compare_regions",
    title: "Comparação entre UFs e regiões",
    description:
      "Compara internações entre UFs ou regiões do Brasil. " +
      "Gera rankings e identifica variações regionais. `uf` é a UF de RESIDÊNCIA do paciente de 1998 em diante (não a do hospital); em 1992–1997, a UF do arquivo (estabelecimento) — ver get_available_years.uf_basis e as `notes`.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para consultar",
        },
        compare_by: {
          type: "string",
          enum: ["uf", "region"],
          description: "Comparar por UF ou região (default: uf)",
        },
        cid_chapter: {
          type: "integer",
          description: "Capítulo CID-10 específico",
        },
        is_csap: {
          type: "boolean",
          description: "Filtrar apenas CSAP",
        },
        metric: {
          type: "string",
          enum: ["n", "deaths"],
          description: "Métrica para ranking (default: n)",
        },
        limit: {
          type: "integer",
          description: "Número de resultados (default: 10)",
        },
      },
      additionalProperties: false,
    },
  },

  // --- ICSAP ---
  {
    name: "get_icsap",
    title: "Internações por condições sensíveis (ICSAP)",
    description:
      "Consulta internações por Condições Sensíveis à Atenção Primária (ICSAP). " +
      "Permite filtros por grupo CSAP, UF, município, sexo, idade e raça. " +
      "Raça/cor só existe de 2008 em diante: em 1998–2007 `race` é nulo (ver get_available_years.race_available). " +
      "Série desde 1992: em 1992–1997 a ICSAP vem de lista CID-9 DERIVADA e não oficial (g03 e g05 não comparáveis com 1998+), " +
      "`uf` é a UF do arquivo (estabelecimento) e `municipality_code` é nulo; de 1998 em diante, `uf` e `municipality_code` são os de RESIDÊNCIA do paciente — ver get_available_years (icsap_list_revision, uf_basis) e as `notes`. " +
      "Percentual no universo do pacote R csapAIH por padrão (`universe`): fora do numerador e do denominador as internações por procedimento obstétrico, parto e longa permanência.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para consultar",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de residência do paciente (do estabelecimento em 1992–1997)",
        },
        municipality_code: {
          type: "string",
          description: "Código IBGE do município (6 dígitos)",
        },
        csap_group: {
          type: "array",
          items: { type: "string" },
          description: "Grupos CSAP (ex: ['g01', 'g05'])",
        },
        sex: {
          type: "string",
          enum: ["M", "F"],
          description: "Filtrar por sexo",
        },
        age_min: {
          type: "integer",
          description: "Idade mínima",
        },
        age_max: {
          type: "integer",
          description: "Idade máxima",
        },
        race: {
          type: "array",
          items: { type: "string" },
          description: "Raça/cor (branca, preta, parda, amarela, indigena, ignorado). Só existe de 2008 em diante: em 1998–2007 race é nulo e o filtro não alcança esses anos.",
        },
        group_by: {
          type: "array",
          items: {
            type: "string",
            enum: ["year", "uf", "municipality_code", "cid_revision", "csap_group", "sex", "age", "race"],
          },
          description: "Dimensões para agrupamento",
        },
        universe: {
          type: "string",
          enum: ["csapaih", "all"],
          description: "Universo do % ICSAP: 'csapaih' (padrão) tira do numerador e do denominador as internações por procedimento obstétrico, com diagnóstico de parto (O80-O84) e as AIH de longa permanência, como o pacote R csapAIH (Nedel); 'all' conta todas as internações.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_icsap_indicators",
    title: "Indicadores de ICSAP",
    description:
      "Calcula indicadores de ICSAP: percentual (ICSAP/Total×100). " +
      "Métricas-chave para avaliar a Atenção Primária. " +
      "Agrupar por raça só faz sentido de 2008 em diante: em 1998–2007 `race` é nulo (ver get_available_years.race_available). " +
      "Em 1992–1997 a ICSAP vem de lista CID-9 DERIVADA e não oficial (g03 e g05 não comparáveis com 1998+) e `uf` é a UF do arquivo — ver as `notes`. " +
      "Percentual no universo do pacote R csapAIH por padrão (`universe`): fora do numerador e do denominador as internações por procedimento obstétrico, parto e longa permanência.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para calcular",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de residência do paciente (do estabelecimento em 1992–1997)",
        },
        municipality_code: {
          type: "string",
          description: "Código IBGE do município",
        },
        sex: {
          type: "string",
          enum: ["M", "F"],
          description: "Filtrar por sexo",
        },
        age_min: {
          type: "integer",
          description: "Idade mínima",
        },
        age_max: {
          type: "integer",
          description: "Idade máxima",
        },
        group_by: {
          type: "array",
          items: {
            type: "string",
            enum: ["year", "uf", "cid_revision", "sex", "race"],
          },
          description: "Dimensões para agrupamento",
        },
        universe: {
          type: "string",
          enum: ["csapaih", "all"],
          description: "Universo do % ICSAP: 'csapaih' (padrão) tira do numerador e do denominador as internações por procedimento obstétrico, com diagnóstico de parto (O80-O84) e as AIH de longa permanência, como o pacote R csapAIH (Nedel); 'all' conta todas as internações.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "rank_csap_groups",
    title: "Ranking dos grupos CSAP",
    description:
      "Gera ranking dos 19 grupos CSAP por número de internações, " +
      "dias de internação ou valor. Identifica principais causas evitáveis. " +
      "Em 1992–1997 a ICSAP vem de lista CID-9 DERIVADA e não oficial (g03 e g05 não comparáveis com 1998+) e `value` é nominal na moeda da época — ver as `notes`. " +
      "Universo do pacote R csapAIH por padrão (`universe`): fora as internações por procedimento obstétrico, parto e longa permanência.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para consultar",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de residência do paciente (do estabelecimento em 1992–1997)",
        },
        sex: {
          type: "string",
          enum: ["M", "F"],
          description: "Filtrar por sexo",
        },
        age_min: {
          type: "integer",
          description: "Idade mínima",
        },
        age_max: {
          type: "integer",
          description: "Idade máxima",
        },
        metric: {
          type: "string",
          enum: ["n", "days", "value", "deaths"],
          description: "Métrica para ranking (default: n)",
        },
        universe: {
          type: "string",
          enum: ["csapaih", "all"],
          description: "Universo do % ICSAP: 'csapaih' (padrão) tira do numerador e do denominador as internações por procedimento obstétrico, com diagnóstico de parto (O80-O84) e as AIH de longa permanência, como o pacote R csapAIH (Nedel); 'all' conta todas as internações.",
        },
        limit: {
          type: "integer",
          description: "Número de grupos no ranking (default: 19)",
          minimum: 1,
          maximum: 19,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "classify_as_csap",
    title: "Classificar CID-10 como CSAP",
    description:
      "Classifica um ou mais códigos CID-10 como CSAP ou não. " +
      "Retorna o grupo CSAP correspondente se aplicável. Aceita as duas notações do mesmo código — `J18.1` (OMS) e " +
      "`J181` (SIH) — com a mesma resposta. Código que NÃO é CID-10 não é classificado: volta com `is_csap: null` e " +
      "`error` próprio, nunca `false` (que afirmaria que a condição existe e não é sensível). " +
      "Só CID-10: os códigos CID-9 de 6 dígitos do SIH de 1992–1997 " +
      "são classificados no build pela lista derivada (src/data/csap-groups-cid9.json), não por esta ferramenta.",
    inputSchema: {
      type: "object",
      properties: {
        cid_codes: {
          type: "array",
          items: { type: "string" },
          description: "Códigos CID-10 para classificar (ex: ['J18', 'A09', 'K35'])",
        },
      },
      required: ["cid_codes"],
      additionalProperties: false,
    },
  },

  // --- Ferramentas que dependem de dados populacionais ---
  {
    name: "get_hospitalization_rates",
    title: "Taxas de internação por população",
    description:
      "Calcula taxas de internação por população. A taxa sai em `rate`, na base declarada em `rate_per` (1000, 10000 ou 100000; default 100000). " +
      "Denominador lido de dois arquivos, informados em get_available_years.population_years: projeções do IBGE por idade simples de 2000 em diante (pop_uf.parquet) e, de 1991 a 1999, população por faixa etária quinquenal somada dos municípios (pop_uf_agregado.parquet) — " +
      "antes de 2000 o recorte por idade só vale nos limites das faixas (age_min múltiplo de 5, age_max terminado em 4 ou 9, ou 80+). A resposta diz qual arquivo serviu a cada ano (population_source) e avisa quando mistura os dois.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "array",
          items: { type: "integer" },
          description: "Anos para calcular",
        },
        rate_type: {
          type: "string",
          enum: ["crude", "specific"],
          description: "Tipo de taxa: crude (bruta) ou specific (específica por filtro)",
        },
        rate_per: {
          type: "integer",
          enum: [1000, 10000, 100000],
          description: "Taxa por X habitantes (default: 100000)",
        },
        uf: {
          type: "array",
          items: { type: "string" },
          description: "UFs de residência do paciente (do estabelecimento em 1992–1997)",
        },
        cid_chapter: {
          type: "array",
          items: { type: "integer" },
          description: "Capítulos CID-10 (1-22)",
        },
        sex: {
          type: "string",
          enum: ["M", "F"],
          description: "Filtrar por sexo",
        },
        age_min: {
          type: "integer",
          description: "Idade mínima",
        },
        age_max: {
          type: "integer",
          description: "Idade máxima",
        },
        is_csap: {
          type: "boolean",
          description: "Filtrar apenas CSAP",
        },
        group_by: {
          type: "array",
          items: {
            type: "string",
            enum: ["year", "uf", "sex"],
          },
          description: "Dimensões para agrupamento",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "compare_icsap_trends",
    title: "Tendências comparativas de ICSAP",
    description:
      "Análise temporal comparativa de ICSAP entre UFs ou grupos CSAP. " +
      "Calcula tendências, variação anual e identifica melhores/piores desempenhos. Para `percentage` e `count` valem todos os anos do SIH (desde 1992); " +
      "`rate_per_10k` exige população e aceita só os anos de get_available_years.population_years. " +
      "Em 1992–1997 a ICSAP vem de lista CID-9 DERIVADA e não oficial (g03 e g05 não comparáveis com 1998+) e `uf` é a UF do arquivo — ver as `notes`. " +
      "Percentual no universo do pacote R csapAIH por padrão (`universe`): fora do numerador e do denominador as internações por procedimento obstétrico, parto e longa permanência.",
    inputSchema: {
      type: "object",
      properties: {
        start_year: {
          type: "integer",
          description: "Ano inicial",
        },
        end_year: {
          type: "integer",
          description: "Ano final",
        },
        compare_by: {
          type: "string",
          enum: ["uf", "csap_group"],
          description: "Comparar por UF ou grupo CSAP",
        },
        compare_values: {
          type: "array",
          items: { type: "string" },
          description: "Valores específicos para comparar (UFs ou grupos CSAP)",
        },
        indicator: {
          type: "string",
          enum: ["percentage", "count", "rate_per_10k"],
          description: "Indicador: percentage (% ICSAP), count (número), rate_per_10k (taxa)",
        },
        include_trend_line: {
          type: "boolean",
          description: "Incluir análise de tendência linear (default: true)",
        },
        universe: {
          type: "string",
          enum: ["csapaih", "all"],
          description: "Universo do % ICSAP: 'csapaih' (padrão) tira do numerador e do denominador as internações por procedimento obstétrico, com diagnóstico de parto (O80-O84) e as AIH de longa permanência, como o pacote R csapAIH (Nedel); 'all' conta todas as internações.",
        },
      },
      required: ["start_year", "end_year"],
      additionalProperties: false,
    },
  },
];

/**
 * As doze como o `tools/list` as publica: cada definição acima mais o seu
 * `outputSchema` (src/output-schemas.ts, 0.16.0), escrito à mão e servido
 * verbatim como o `inputSchema`. Ferramenta nova sem esquema de saída derruba
 * a carga do módulo — antes de chegar a qualquer gate.
 */
export const tools: Tool[] = definicoes.map((t) => ({
  ...t,
  outputSchema: outputSchemaFor(t.name, t.inputSchema as JsonSchemaType),
}));

// =============================================================================
// HANDLERS DAS FERRAMENTAS
// =============================================================================

/**
 * Campo `notes` da era antiga (1992–1997) já no formato de spread: vazio
 * quando a consulta não alcança nenhum ano da era (a fixture 2023 do golden
 * nunca o produz). `extra` são notas de outra origem (raça/cor).
 */
function notesField(years: number[] | undefined, aspects: EraAspects = {}, extra: string[] = []): { notes?: string[] } {
  const notes = [...extra, ...eraNotes(years, getAvailableYears(), aspects)];
  return notes.length > 0 ? { notes } : {};
}

/**
 * Nota do universo do % ICSAP (0.10.0): qual universo a resposta usou. Sempre
 * presente nas quatro ferramentas ICSAP, para o leitor saber que o número é o
 * da literatura (csapAIH) e como obter o outro.
 */
/**
 * Notas do denominador populacional (sih:taxas-1992-1999): qual arquivo serviu
 * a cada ano e o aviso quando a consulta mistura os dois (idade simples de
 * 2000 em diante; faixa etária quinquenal, somada dos municípios, antes).
 */
function populationNotes(sources: Record<number, "detailed" | "aggregated" | null>): string[] {
  const years = Object.keys(sources).map(Number).sort((a, b) => a - b);
  const agg = years.filter((y) => sources[y] === "aggregated");
  const det = years.filter((y) => sources[y] === "detailed");
  const notes: string[] = [];
  if (agg.length > 0) {
    notes.push(
      `Denominador de ${agg.join(", ")}: pop_uf_agregado.parquet — população por UF, sexo e FAIXA ETÁRIA quinquenal (0-4 … 75-79, 80 e +), somada dos municípios (IBGE via DATASUS/POPBR; a idade ignorada da fonte entra no total e fica fora de qualquer recorte etário). Recorte por idade só nos limites das faixas.`,
    );
  }
  if (agg.length > 0 && det.length > 0) {
    notes.push(
      `A consulta mistura dois denominadores: faixa etária somada dos municípios até 1999 (${agg.join(", ")}) e projeções do IBGE por idade simples de 2000 em diante (${det.join(", ")}). Taxas brutas são comparáveis; taxas por idade só se o recorte cair nas faixas quinquenais.`,
    );
  }
  return notes;
}

/** Arquivo de população por ano, para populationNotes(). */
async function popSourcesFor(years: number[]): Promise<Record<number, "detailed" | "aggregated" | null>> {
  const out: Record<number, "detailed" | "aggregated" | null> = {};
  for (const y of years) out[y] = await populationSourceFor(y);
  return out;
}

function universeNote(universe: IcsapUniverse | undefined): string {
  return (universe ?? "csapaih") === "csapaih"
    ? "Universo do % ICSAP como o pacote R csapAIH (Nedel): numerador e denominador SEM as internações por procedimento obstétrico, com diagnóstico de parto (O80-O84; CID-9 650 e 669.5-669.7) e as AIH de longa permanência (IDENT = 5) — coluna `exclusion` dos cubos. A lista de diagnósticos CSAP é a da Portaria 221/2008 sem alteração. Para contar todas as internações, `universe: \"all\"`."
    : "Universo `all`: todas as internações no numerador e no denominador, inclusive partos, procedimentos obstétricos e AIH de longa permanência. O percentual da literatura brasileira (csapAIH) é o de `universe: \"csapaih\"` (padrão).";
}

// --- Metadados ---

async function handleListCsapGroups(args: { group_code?: string; include_cid_codes?: boolean }) {
  const { group_code, include_cid_codes } = args;

  if (group_code) {
    const group = csapGroups.groups.find(
      (g) => g.code.toLowerCase() === group_code.toLowerCase()
    );
    if (!group) {
      return { error: `Grupo CSAP '${group_code}' não encontrado` };
    }
    return {
      group: {
        id: group.id,
        code: group.code,
        name_pt: group.name_pt,
        name_en: group.name_en,
        diagnoses: group.diagnoses,
        cid_codes: include_cid_codes ? group.cid10_all : undefined,
      },
    };
  }

  return {
    total_groups: csapGroups.groups.length,
    source: csapGroups.metadata.source,
    groups: csapGroups.groups.map((g) => ({
      code: g.code,
      name: g.name_pt,
      cid_count: g.cid10_all.length,
      cid_codes: include_cid_codes ? g.cid10_all : undefined,
    })),
  };
}

async function handleListCidChapters() {
  return {
    total_chapters: cidChapters.chapters.length,
    chapters: cidChapters.chapters,
  };
}

async function describeCubesChannel() {
  if (!CUBES_CACHE_ENABLED) {
    return { enabled: false, base_url: CUBES_BASE_URL, published_years: [] as number[], cache_dir: null as string | null, manifest_source: "disabled" };
  }
  const { manifest, source } = await loadCubesManifest();
  return {
    enabled: true,
    base_url: CUBES_BASE_URL,
    published_years: publishedYears(manifest),
    manifest_generated_at: manifest?.generated_at ?? null,
    manifest_source: source,
    cache_dir: cubesCacheDir(),
    note: "Ferramentas que leem cubo baixam sob demanda, do canal para o cache, os anos que a chamada pede (SHA-256 conferido); sem ano na chamada, a série publicada inteira.",
  };
}

async function handleGetAvailableYears() {
  // `years` = os anos que as ferramentas RESPONDEM (1.9.0). Até a 1.8.4 eram só
  // os cubos já presentes no cache local: o contêiner que tinha baixado 2010
  // respondia `years: [2010]` e `data_range` 2010–2010, e um modelo concluía
  // que o SIH só tem 2010 (medido em produção em 02/12/2026). O que está em
  // disco é detalhe do cache e foi para `cubes_channel.cached_years`. Os
  // sidecars (0,3 MB por ano) trazem o que cada ano carrega; sem eles os
  // campos por ano sairiam só dos anos em cache.
  if (CUBES_CACHE_ENABLED) {
    const { downloaded } = await ensureSidecars(getDataDirectory(), null, (m) => console.error(`[cache] ${m}`));
    if (downloaded.length) resetSidecars();
  }
  const cachedYears = getAvailableYears();
  const channel = await describeCubesChannel();
  const years = [...new Set([...cachedYears, ...channel.published_years])].sort((a, b) => a - b);
  const noRace = yearsWithoutRace();
  // Sidecars dos anos carregados (builder >= 2.5.0 traz os campos da era
  // antiga; um sidecar anterior cai nos valores de 1998+).
  const sidecars = loadSidecars().filter((s) => years.includes(s.cube_year));
  const byYear = <T,>(f: (s: (typeof sidecars)[number]) => T): Record<string, T> =>
    Object.fromEntries(sidecars.map((s) => [String(s.cube_year), f(s)]));
  return {
    years,
    data_range: {
      first_year: years[0],
      last_year: years[years.length - 1],
      total_years: years.length,
    },
    note: "Anos que as ferramentas respondem: os publicados no canal de cubos, baixados sob demanda, mais os já em cache (cubes_channel.cached_years).",
    // Raça/cor por ano (sidecar `columns_missing`, builder >= 2.4.0): RACA_COR
    // só entra no leiaute da AIH em 2008; em 1998–2007 `race` é nulo.
    race_available: Object.fromEntries(years.map((y) => [String(y), !noRace.includes(y)])),
    years_without_race: noRace,
    // Era antiga 1992–1997 (sidecar do builder >= 2.5.0; docs/analise-002 e
    // analise-003): revisão da CID por ano (internações por revisão; 1997 tem
    // as duas), lista ICSAP por revisão, base do eixo `uf`, município,
    // moeda de `value` e internações sem data na fonte.
    cid_revision: byYear((s) => s.cid_revision ?? { "10": s.totals?.records_in_cube ?? null }),
    years_cid9: yearsCid9(),
    icsap_available: byYear(() => true),
    icsap_list_revision: byYear((s) => s.icsap_list_revision ?? { "10": "portaria-221-2008" }),
    uf_basis: byYear((s) => s.uf_basis ?? "residencia"),
    years_uf_arquivo: yearsUfArquivo(),
    municipality_available: byYear((s) => s.municipality_available ?? true),
    currency: byYear((s) => s.currency ?? null),
    records_date_imputed: byYear((s) => s.records_date_imputed ?? 0),
    // Universo do % ICSAP (builder >= 2.6.0, csapAIH): internações dentro do
    // universo e fora dele por motivo; null em cubo anterior a 2.6.0.
    csap_universe: byYear((s) =>
      s.csap_universe
        ? { method: s.csap_universe.method, records_in_universe: s.csap_universe.records_in_universe, excluded: s.csap_universe.excluded }
        : null,
    ),
    // Cobertura dos arquivos de população, lida deles: é o que as ferramentas
    // de taxa aceitam — `detailed` (idade simples, 2000+) e `aggregated`
    // (faixa etária quinquenal, 1991–1999; sih:taxas-1992-1999).
    population_years: await getPopulationCoverage(),
    // Canal público dos cubos (src/cache.ts): o que existe para baixar e onde
    // o cache local vive. `published_years` vem do manifest.json do canal
    // (timeout curto; cópia em disco quando a rede falha); `years` acima são
    // os cubos já presentes localmente (`cached_years`).
    cubes_channel: { ...channel, cached_years: cachedYears },
    // Frescor dos cubos frente ao espelho healthbr-data (src/freshness.ts):
    // checado em segundo plano na inicialização, sem bloquear.
    freshness: getFreshness(),
  };
}

/**
 * Forma de um código CID-10: letra + 2 dígitos, com um 4º caractere opcional
 * (subcategoria, com ou sem ponto — o SIH grava `J180`, a OMS escreve `J18.0`).
 */
const FORMATO_CID10 = /^[A-Z]\d{2}(\.?\d)?$/;

/**
 * O código PERTENCE à CID-10? Não basta a forma: `A99` tem forma de CID e não
 * existe capítulo que o contenha. O universo vem da tabela de capítulos que
 * este servidor já carrega (`cid-chapters.json`, CID-10 2019 da OMS/CBCD), e
 * não de uma lista escrita à mão — que envelheceria calada.
 *
 * Existe para separar duas perguntas que `is_csap: false` respondia junto:
 * "esta doença não é sensível à atenção primária" e "isto não é uma doença".
 * Medido em 24/09/2026: `classify_as_csap(["ZZZZ"])` devolvia `is_csap: false`,
 * uma afirmação clínica sobre um código que não é CID nenhum.
 *
 * A comparação é lexicográfica de propósito: os extremos dos 22 capítulos são
 * todos de 3 caracteres com dígitos zero-preenchidos (`A00-B99`, `V01-Y98`),
 * então a ordem das strings É a ordem da classificação.
 */
export function ehCodigoCid10(codigo: string): boolean {
  const limpo = codigo.toUpperCase().trim();
  if (!FORMATO_CID10.test(limpo)) return false;
  const raiz = limpo.substring(0, 3);
  return cidChapters.chapters.some((cap) => {
    const [inicio, fim] = cap.range.split("-");
    return inicio !== undefined && fim !== undefined && raiz >= inicio && raiz <= fim;
  });
}

async function handleClassifyAsCsap(args: { cid_codes: string[] }) {
  const { cid_codes } = args;
  const results = [];

  for (const cid of cid_codes) {
    const cidUpper = cid.toUpperCase().trim();
    // Ausência antes da classificação: código que não é CID-10 não recebe
    // resposta clínica nenhuma. `is_csap: null` — nunca `false` —, porque
    // `false` afirma que a condição existe e não é sensível.
    if (!ehCodigoCid10(cidUpper)) {
      results.push({
        cid: cid,
        is_csap: null,
        csap_group: null,
        csap_name: null,
        error: `"${cid}" não é um código CID-10 válido — não foi classificado. Esperado: letra + 2 dígitos, com subcategoria opcional (ex.: J18, J18.0, J180), dentro dos capítulos da CID-10.`,
      });
      continue;
    }
    // O ponto é NOTAÇÃO, não dado: `J18.1` (forma da OMS) e `J181` (forma do
    // SIH) são o mesmo código. Até 24/09/2026 o ponto era removido só do lado
    // da LISTA, e a entrada dotada nunca casava com um código de 4 caracteres:
    // `J18.1` saía `is_csap: false` e `J181` saía `is_csap: true`, para a
    // mesma pneumonia do grupo g06. Falso negativo clínico, e plausível — pior
    // que o `ZZZZ`, porque não parece errado. Agora os dois lados são limpos.
    const cidLimpo = cidUpper.replace(".", "");
    const cid3 = cidLimpo.substring(0, 3);
    const cid4 = cidLimpo.substring(0, 4);
    let found = false;

    for (const group of csapGroups.groups) {
      for (const groupCid of group.cid10_all) {
        // Remove ponto do CID da lista para comparar
        const groupCidClean = groupCid.replace(".", "");

        // Verifica match
        if (
          cidLimpo === groupCidClean ||
          cid3 === groupCidClean ||
          cid4 === groupCidClean ||
          cidLimpo.startsWith(groupCidClean)
        ) {
          results.push({
            cid: cid,
            is_csap: true,
            csap_group: group.code,
            csap_name: group.name_pt,
          });
          found = true;
          break;
        }
      }
      if (found) break;
    }

    if (!found) {
      results.push({
        cid: cid,
        is_csap: false,
        csap_group: null,
        csap_name: null,
      });
    }
  }

  // `non_csap` conta só o que FOI classificado: somar os não-CID ali diria que
  // eles são condições não sensíveis, que é o mesmo erro no atacado.
  const csapCount = results.filter((r) => r.is_csap === true).length;
  const naoClassificados = results.filter((r) => r.is_csap === null).length;
  return {
    classifications: results,
    summary: {
      total: results.length,
      csap: csapCount,
      non_csap: results.length - csapCount - naoClassificados,
      ...(naoClassificados > 0 ? { not_classified: naoClassificados } : {}),
    },
    ...(naoClassificados > 0
      ? {
          error: `${naoClassificados} de ${results.length} código(s) não são CID-10 e não foram classificados; veja \`error\` em cada entrada.`,
        }
      : {}),
  };
}

// --- Internações Gerais ---

interface GetHospitalizationsArgs {
  year?: number[];
  month?: number[];
  uf?: string[];
  cid_chapter?: number[];
  sex?: string;
  age_min?: number;
  age_max?: number;
  race?: string[];
  is_csap?: boolean;
  group_by?: string[];
  limit?: number;
}

async function handleGetHospitalizations(args: GetHospitalizationsArgs) {
  const filters: CausasFilters = {
    years: args.year,
    months: args.month,
    ufs: args.uf,
    cidChapters: args.cid_chapter,
    sex: args.sex,
    ageMin: args.age_min,
    ageMax: args.age_max,
    races: args.race,
    isCsap: args.is_csap,
  };

  // Com `limit` (1.9.0): as MAIORES linhas, e o resumo do recorte inteiro.
  // Até a 1.8.4 a ordem seguia a primeira dimensão (UF em ordem alfabética) e o
  // resumo somava só as linhas devolvidas: `group_by: ["uf"], limit: 5` em 2023
  // devolvia AC, AL, AM, AP e BA e um "total" de 1,40 milhão de internações
  // (medido em produção em 02/12/2026) — o schema sempre disse "recorte inteiro".
  const metrics: ("n" | "days" | "value" | "deaths")[] = ["n", "days", "value", "deaths"];
  const data = await queryCausas({
    filters,
    groupBy: args.group_by,
    metrics,
    orderBy: args.limit
      ? "n_hospitalizations DESC"
      : args.group_by?.includes("year")
        ? "year"
        : args.group_by?.[0] || "n_hospitalizations DESC",
    limit: args.limit,
  });
  const totalRows = args.limit && data.length >= args.limit
    ? await queryCausas({ filters, metrics })
    : data;

  // Calcula totais
  type HospTotals = { n: number; days: number; value: number; deaths: number };
  const totals = totalRows.reduce<HospTotals>(
    (acc, row: Record<string, unknown>) => ({
      n: acc.n + (Number(row.n_hospitalizations) || 0),
      days: acc.days + (Number(row.total_days) || 0),
      value: acc.value + (Number(row.total_value) || 0),
      deaths: acc.deaths + (Number(row.deaths) || 0),
    }),
    { n: 0, days: 0, value: 0, deaths: 0 }
  );

  const raceN = args.race?.length || args.group_by?.includes("race") ? raceNotes(args.year, causasYearsAvailable()) : [];
  return {
    data,
    ...notesField(args.year, { value: true, month: !!args.month?.length || !!args.group_by?.includes("month") }, raceN),
    summary: {
      total_hospitalizations: totals.n,
      total_days: totals.days,
      total_value: Math.round(totals.value * 100) / 100,
      deaths: totals.deaths,
      hospital_mortality_rate:
        totals.n > 0 ? Math.round((totals.deaths / totals.n) * 10000) / 100 : 0,
      records_returned: data.length,
    },
    filters_applied: args,
  };
}

interface GetTrendsArgs {
  year_start: number;
  year_end: number;
  uf?: string[];
  cid_chapter?: number;
  granularity?: "monthly" | "yearly";
}

async function handleGetHospitalizationTrends(args: GetTrendsArgs) {
  const { year_start, year_end, uf, cid_chapter, granularity = "yearly" } = args;

  if (granularity === "monthly") {
    // Usa cubo de séries temporais
    const data = await querySeries({
      filters: {
        yearMonthStart: `${year_start}-01`,
        yearMonthEnd: `${year_end}-12`,
        ufs: uf,
        cidChapters: cid_chapter ? [cid_chapter] : undefined,
      },
      groupBy: ["year_month"],
      orderBy: "year_month",
    });

    return {
      granularity: "monthly",
      series: data,
      period: { start: `${year_start}-01`, end: `${year_end}-12` },
      ...notesField(yearsFromArgs(args) ?? undefined, { month: true }),
    };
  } else {
    // Agregação anual do CUBO DE SÉRIES (0.14.1; era do de causas): mesma
    // resposta, provada grupo a grupo — e o cache baixa ~40 KB/ano em vez
    // dos três cubos (~70 MB/ano). Foi a pergunta "total do Brasil desde
    // 1992" levando 4 min no chat que expôs a diferença.
    const years = [];
    for (let y = year_start; y <= year_end; y++) {
      years.push(y);
    }

    const data = await querySeriesYearly({
      years,
      ufs: uf,
      cidChapters: cid_chapter ? [cid_chapter] : undefined,
    });

    return {
      granularity: "yearly",
      series: data,
      period: { start: year_start, end: year_end },
      ...notesField(yearsFromArgs(args) ?? undefined, { month: args.granularity === "monthly" }),
    };
  }
}

interface CompareRegionsArgs {
  year?: number[];
  compare_by?: "uf" | "region";
  cid_chapter?: number;
  is_csap?: boolean;
  metric?: "n" | "deaths";
  limit?: number;
}

async function handleCompareRegions(args: CompareRegionsArgs) {
  const { year, compare_by = "uf", cid_chapter, is_csap, metric = "n", limit = 10 } = args;
  const porRegiao = compare_by === "region";

  // Cubo LEVE quando o recorte cabe nele (0.14.2): esta ferramenta devolve só
  // contagem e óbitos, que as séries têm — 1,2 MB nos 34 anos contra 1.253 MB.
  // Por região (1.9.0) a consulta traz as 27 UFs sem limite e a soma por
  // região é feita aqui: até a 1.8.4 `compare_by: "region"` agrupava por UF
  // (um TODO no código) e devolvia o ranking das UFs como se fosse o pedido.
  const orderBy = metric === "n" ? "n_hospitalizations DESC" : "deaths DESC";
  const sqlLimit = porRegiao ? undefined : limit;
  const data = seriesFitsCall("compare_regions", args)
    ? await querySeriesYearly({
        years: year ?? [],
        cidChapters: cid_chapter ? [cid_chapter] : undefined,
        groupBy: ["uf"],
        orderBy,
        limit: sqlLimit,
      })
    : await queryCausas({
        filters: {
          years: year,
          cidChapters: cid_chapter ? [cid_chapter] : undefined,
          isCsap: is_csap,
        },
        groupBy: ["uf"],
        metrics: ["n", "deaths"],
        orderBy,
        limit: sqlLimit,
      });

  type Linha = { uf: string; region?: string; region_name?: string; n: number; deaths: number };
  let linhas: Linha[] = data.map((row: Record<string, unknown>) => ({
    uf: String(row.uf),
    n: Number(row.n_hospitalizations) || 0,
    deaths: Number(row.deaths) || 0,
  }));
  if (porRegiao) {
    const principal = (l: Linha) => (metric === "n" ? l.n : l.deaths);
    const desempate = (l: Linha) => (metric === "n" ? l.deaths : l.n);
    linhas = brazilRegions.regions
      .map((r) => {
        const membros = linhas.filter((l) => r.ufs.includes(l.uf));
        return {
          uf: r.ufs.join(","),
          region: r.code,
          region_name: r.name_pt,
          n: membros.reduce((acc, l) => acc + l.n, 0),
          deaths: membros.reduce((acc, l) => acc + l.deaths, 0),
        };
      })
      .filter((l) => l.n > 0 || l.deaths > 0)
      .sort((x, y) => principal(y) - principal(x) || desempate(y) - desempate(x) || x.uf.localeCompare(y.uf))
      .slice(0, limit);
  }

  const ranking = linhas.map((l, index) => ({
    rank: index + 1,
    uf: l.uf,
    ...(l.region ? { region: l.region, region_name: l.region_name } : {}),
    n_hospitalizations: l.n,
    deaths: l.deaths,
    mortality_rate: l.n > 0 ? Math.round((l.deaths / l.n) * 10000) / 100 : 0,
  }));

  return {
    compare_by,
    metric,
    ranking,
    total_locations: ranking.length,
    ...notesField(args.year, {}),
  };
}

// --- ICSAP ---

interface GetIcsapArgs {
  year?: number[];
  uf?: string[];
  municipality_code?: string;
  csap_group?: string[];
  sex?: string;
  age_min?: number;
  age_max?: number;
  race?: string[];
  group_by?: string[];
  universe?: IcsapUniverse;
}

async function handleGetIcsap(args: GetIcsapArgs) {
  const filters: IcsapFilters = {
    years: args.year,
    ufs: args.uf,
    municipalityCodes: args.municipality_code ? [args.municipality_code] : undefined,
    csapGroups: args.csap_group,
    sex: args.sex,
    ageMin: args.age_min,
    ageMax: args.age_max,
    races: args.race,
  };

  const data = await queryIcsap({
    filters,
    groupBy: args.group_by,
    metrics: ["n", "n_total", "days", "value", "deaths"],
    universe: args.universe,
    orderBy: args.group_by?.includes("year")
      ? "year"
      : args.group_by?.[0] || "n_icsap DESC",
  });

  // Totais do filtro inteiro, numa consulta sem agrupamento (0.9.0): somar
  // as linhas de `data` repetiria n_total sempre que o agrupamento divide o
  // estrato (por grupo CSAP) — o denominador vem dos estratos distintos.
  const [whole] = await calculateIcsapIndicators<Record<string, unknown>>({ filters, groupBy: [], universe: args.universe });
  const totals = {
    icsap: Number(whole?.n_icsap) || 0,
    total: Number(whole?.n_total) || 0,
    days: Number(whole?.total_days) || 0,
    value: Number(whole?.total_value) || 0,
    deaths: Number(whole?.deaths) || 0,
  };

  const raceN = args.race?.length || args.group_by?.includes("race") ? raceNotes(args.year, getAvailableYears()) : [];
  return {
    data,
    ...notesField(
      args.year,
      { icsap: true, value: true, municipality: !!args.municipality_code || !!args.group_by?.includes("municipality_code") },
      [...raceN, universeNote(args.universe)],
    ),
    summary: {
      total_icsap: totals.icsap,
      total_hospitalizations: totals.total,
      icsap_percentage:
        totals.total > 0
          ? Math.round((totals.icsap / totals.total) * 10000) / 100
          : 0,
      total_days: totals.days,
      total_value: Math.round(totals.value * 100) / 100,
      deaths: totals.deaths,
      records_returned: data.length,
    },
    filters_applied: args,
  };
}

interface GetIcsapIndicatorsArgs {
  year?: number[];
  uf?: string[];
  municipality_code?: string;
  sex?: string;
  age_min?: number;
  age_max?: number;
  group_by?: string[];
  universe?: IcsapUniverse;
}

async function handleGetIcsapIndicators(args: GetIcsapIndicatorsArgs) {
  const filters: IcsapFilters = {
    years: args.year,
    ufs: args.uf,
    municipalityCodes: args.municipality_code ? [args.municipality_code] : undefined,
    sex: args.sex,
    ageMin: args.age_min,
    ageMax: args.age_max,
  };

  const data = await calculateIcsapIndicators({
    filters,
    groupBy: args.group_by,
    universe: args.universe,
  });

  const raceN = args.group_by?.includes("race") ? raceNotes(args.year, getAvailableYears()) : [];
  return {
    data,
    ...notesField(args.year, { icsap: true, value: true }, [...raceN, universeNote(args.universe)]),
    indicators_calculated: ["icsap_percentage"],
    note: "icsap_percentage = (n_icsap / n_total) * 100",
  };
}

interface RankCsapGroupsArgs {
  year?: number[];
  uf?: string[];
  sex?: string;
  age_min?: number;
  age_max?: number;
  metric?: "n" | "days" | "value" | "deaths";
  limit?: number;
  universe?: IcsapUniverse;
}

async function handleRankCsapGroups(args: RankCsapGroupsArgs) {
  const filters: IcsapFilters = {
    years: args.year,
    ufs: args.uf,
    sex: args.sex,
    ageMin: args.age_min,
    ageMax: args.age_max,
  };

  const data = await rankCsapGroups({
    filters,
    metric: args.metric || "n",
    limit: 19,
    universe: args.universe,
  });
  // Os 19 grupos sempre (1.9.0): percentual e concentração são sobre o total
  // de ICSAP, e o `limit` só corta o que se mostra. Até a 1.8.4 a soma era só
  // das linhas devolvidas — com `limit: 5` os cinco grupos somavam 100% e
  // `top_5_percentage` dizia 100 (medido em produção em 02/12/2026).
  const limit = args.limit || 19;

  // Adiciona nomes dos grupos e calcula percentuais
  const totalMetric = data.reduce(
    (acc, row: Record<string, unknown>) => acc + (Number(row.metric_value) || 0),
    0
  );

  const ranking = data.map((row: Record<string, unknown>, index: number) => {
    const group = csapGroups.groups.find((g) => g.code === row.csap_group);
    return {
      rank: index + 1,
      csap_group: row.csap_group,
      csap_name: group?.name_pt || "Desconhecido",
      metric_value: row.metric_value,
      pct_of_total: totalMetric > 0
        ? Math.round((Number(row.metric_value) / totalMetric) * 10000) / 100
        : 0,
      n_hospitalizations: row.n_hospitalizations,
      total_days: row.total_days,
      total_value: row.total_value,
      deaths: row.deaths,
    };
  });

  // Concentração nos top 3 e top 5
  const top3Pct = ranking.slice(0, 3).reduce((acc, r) => acc + r.pct_of_total, 0);
  const top5Pct = ranking.slice(0, 5).reduce((acc, r) => acc + r.pct_of_total, 0);
  const mostrados = ranking.slice(0, limit);

  return {
    metric: args.metric || "n",
    ranking: mostrados,
    ...notesField(args.year, { icsap: true, value: true }, [universeNote(args.universe)]),
    concentration: {
      top_3_percentage: Math.round(top3Pct * 100) / 100,
      top_5_percentage: Math.round(top5Pct * 100) / 100,
    },
    total_groups: mostrados.length,
  };
}

// --- Ferramentas com dados populacionais ---

interface GetHospitalizationRatesArgs {
  year?: number[];
  rate_type?: "crude" | "specific";
  rate_per?: number;
  uf?: string[];
  cid_chapter?: number[];
  sex?: string;
  age_min?: number;
  age_max?: number;
  is_csap?: boolean;
  group_by?: string[];
}

/**
 * Arredondamento das taxas por população (1.8.0, ROADMAP :225): no mínimo 3
 * algarismos significativos e nunca menos de duas casas. Até a 1.7.1 era
 * `Math.round(x * 100) / 100`, e taxa abaixo de 0,005 na base pedida saía 0 —
 * zero calado, que se lê como "nenhuma internação" (SP com 2 internações para
 * 45,8 M de habitantes, medido em 30/09/2026). Taxa ≥ 1 sai como antes.
 * População 0 ainda sai como taxa 0 (o `null` muda o tipo no outputSchema e a
 * trava da superfície pede major; item aberto no ROADMAP).
 */
export function arredondarTaxa(x: number): number {
  if (!Number.isFinite(x) || x === 0) return 0;
  const casas = Math.max(2, 2 - Math.floor(Math.log10(Math.abs(x))));
  return Number(x.toFixed(Math.min(casas, 20)));
}

async function handleGetHospitalizationRates(args: GetHospitalizationRatesArgs) {
  // Verifica se dados populacionais estão disponíveis (pasta de dados ou cache
  // local, enchido do canal por ensurePopulation() antes deste handler)
  if (!hasPopulationData()) {
    // Falha da FONTE (o download do bloco population não chegou), não ausência
    // respondida: sai como erro de verdade, com classe, e não como `{ error }`
    // num sucesso que a telemetria contava `ok` (decisão 49).
    throw new FalhaDaFonte(
      `${POPULATION_MISSING_MESSAGE} Esta ferramenta requer pop_uf.parquet (ou pop_uf_agregado/pop_municipios) em ${getPopulationDir()}; o canal ${CUBES_BASE_URL} publica os três no bloco population do manifest.json.`,
    );
  }

  // Valida anos pela cobertura REAL dos arquivos de população (lida deles, não
  // fixada aqui): idade simples de 2000 em diante (pop_uf) e faixa etária
  // quinquenal antes (pop_uf_agregado, 1991–1999 — sih:taxas-1992-1999).
  const coverage = await getPopulationCoverage();
  if (coverage && args.year && args.year.some(y => y < coverage.first_year || y > coverage.last_year)) {
    return {
      error: `Anos devem estar entre ${coverage.first_year} e ${coverage.last_year} (cobertura dos arquivos de população por UF: ${[coverage.aggregated, coverage.detailed].filter(Boolean).map((c) => `${c!.source} ${c!.first_year}–${c!.last_year}, ${c!.age}`).join("; ")}).`,
      data: [],
      population_years: coverage,
      available_sih_years: getAvailableYears(),
      note: NOTA_COBERTURA_POPULACIONAL,
    };
  }
  // Antes de 2000 o recorte etário só existe nas faixas quinquenais do arquivo
  if (coverage?.aggregated && args.year && (args.age_min !== undefined || args.age_max !== undefined)) {
    const agg = coverage.aggregated;
    const usesAggregated = args.year.some((y) => y >= agg.first_year && y <= agg.last_year && !(coverage.detailed && y >= coverage.detailed.first_year));
    if (usesAggregated && aggregatedAgeGroupsFor(args.age_min, args.age_max) === null) {
      return {
        error: `Antes de 2000 a população por UF só existe em faixas etárias quinquenais (${agg.age_groups.join(", ")}): o intervalo ${args.age_min ?? 0}–${args.age_max ?? "+"} não cai nos limites das faixas. Use age_min múltiplo de 5 e age_max terminado em 4 ou 9 (ou só age_min = 80).`,
        data: [],
        population_years: coverage,
      };
    }
  }

  // Normaliza UFs para uppercase
  const normalizedUfs = args.uf?.map(u => u.toUpperCase());

  // Verifica se os anos solicitados existem nos dados SIH: cubos locais MAIS
  // os anos frescos do pré-agregado de causas (PLAN-006) — uma chamada coberta
  // pelo grão A responde sem cubo nenhum no disco.
  const availableYears = causasYearsAvailable();
  const requestedYears = args.year || availableYears;
  const validYears = requestedYears.filter(y => availableYears.includes(y));

  // Defesa em profundidade: o funil (callTool) já recusa o caso total antes de
  // chegar aqui; esta cópia só fala quando a cobertura de CAUSAS for menor que a
  // união que o funil conhece. A resposta é a MESMA função — decisão 41.
  if (validYears.length === 0) {
    return respostaSemAnos(requestedYears, availableYears);
  }

  const ratePer = args.rate_per || 100000;
  const filters: CausasFilters = {
    years: validYears,
    ufs: normalizedUfs,
    cidChapters: args.cid_chapter,
    sex: args.sex,
    ageMin: args.age_min,
    ageMax: args.age_max,
    isCsap: args.is_csap,
  };

  // Qual arquivo de população serve a cada ano consultado (sih:taxas-1992-1999)
  const popSources: Record<number, "detailed" | "aggregated" | null> = {};
  for (const y of validYears) popSources[y] = await populationSourceFor(y);

  // Define agrupamento: se uf ou year foram passados sem group_by, agrupa automaticamente
  const groupBy = args.group_by ? [...args.group_by] : [];
  if (normalizedUfs && normalizedUfs.length > 1 && !groupBy.includes("uf")) {
    groupBy.push("uf");
  }
  if (validYears.length > 1 && !groupBy.includes("year")) {
    groupBy.push("year");
  }

  const hasUfGrouping = groupBy.includes("uf");
  const hasYearGrouping = groupBy.includes("year");

  // Busca internações — cubo LEVE quando o recorte cabe (0.14.2): a taxa usa
  // contagem e óbitos, que as séries têm. É o caminho da pergunta longa
  // ("taxa por 100 mil ao longo do tempo"), que no cubo de causas custava
  // 1.253 MB de download.
  const hospData = seriesFitsCall("get_hospitalization_rates", args)
    ? await querySeriesYearly({
        years: validYears,
        ufs: normalizedUfs,
        cidChapters: args.cid_chapter,
        groupBy,
      })
    : await queryCausas({
        filters,
        groupBy,
        metrics: ["n", "deaths"],
      });

  // Filtra resultados nulos (quando GROUP BY vazio e sem dados, retorna {null, null})
  const validHospData = (hospData as Array<Record<string, unknown>>).filter(
    row => row.n_hospitalizations !== null && row.n_hospitalizations !== undefined
  );

  if (validHospData.length === 0) {
    // Sem internações, mas podemos ainda fornecer a população
    const popYear = validYears[0];
    let population = 0;
    try {
      population = await getPopulation({ year: popYear, uf: normalizedUfs, sex: args.sex, ageMin: args.age_min, ageMax: args.age_max });
    } catch { /* ignore */ }

    return {
      data: [],
      summary: {
        total_hospitalizations: 0,
        total_population: population,
        overall_rate: 0,
        rate_per: ratePer,
        rate_type: args.rate_type || "crude",
      },
      metadata: {
        population_source: popSources,
        filters_applied: { ...args, uf: normalizedUfs, year: validYears },
        note: "Nenhuma internação encontrada para os filtros aplicados.",
        available_sih_years: availableYears,
      },
    };
  }

  // Busca população correspondente e calcula taxas
  const results = [];

  for (const row of validHospData) {
    const hospYear = hasYearGrouping ? Number(row.year) : validYears[0];
    const hospUf = hasUfGrouping ? String(row.uf) : undefined;

    // Busca população para o estrato
    let population = 0;
    try {
      population = await getPopulation({
        year: hospYear,
        uf: hospUf ? [hospUf] : normalizedUfs,
        sex: args.sex,
        ageMin: args.age_min,
        ageMax: args.age_max,
      });
    } catch (popError) {
      console.error(`[get_hospitalization_rates] Erro população (year=${hospYear}, uf=${hospUf}): ${popError}`);
    }

    const nHosp = Number(row.n_hospitalizations) || 0;
    const deaths = Number(row.deaths) || 0;
    const rate = population > 0 ? (nHosp / population) * ratePer : 0;

    results.push({
      ...(hasYearGrouping ? { year: hospYear } : {}),
      ...(hasUfGrouping ? { uf: hospUf } : {}),
      n_hospitalizations: nHosp,
      deaths,
      population,
      rate: arredondarTaxa(rate),
      rate_per: ratePer,
      // Deprecado: mantido uma versão para quem lia o nome antigo. Até a 1.1.x
      // este campo carregava a taxa na base `rate_per` (por mil, por 10 mil),
      // contradizendo o próprio nome; agora vale sempre por 100 mil.
      rate_per_100k: population > 0 ? arredondarTaxa((nHosp / population) * 100000) : 0,
      population_source: popSources[hospYear] ?? null,
      mortality_rate: nHosp > 0 ? Math.round((deaths / nHosp) * 10000) / 100 : 0,
    });
  }

  // Calcula totais
  const totalHosp = results.reduce((acc, r) => acc + r.n_hospitalizations, 0);
  const totalPop = results.reduce((acc, r) => acc + r.population, 0);
  const overallRate = totalPop > 0 ? (totalHosp / totalPop) * ratePer : 0;

  return {
    data: results,
    summary: {
      total_hospitalizations: totalHosp,
      total_population: totalPop,
      overall_rate: arredondarTaxa(overallRate),
      rate_per: ratePer,
      rate_type: args.rate_type || "crude",
    },
    metadata: {
      population_source: popSources,
      population_notes: populationNotes(popSources),
      filters_applied: { ...args, uf: normalizedUfs, year: validYears },
    },
  };
}

interface CompareIcsapTrendsArgs {
  start_year: number;
  end_year: number;
  compare_by?: "uf" | "csap_group";
  compare_values?: string[];
  indicator?: "percentage" | "count" | "rate_per_10k";
  include_trend_line?: boolean;
  universe?: IcsapUniverse;
}

async function handleCompareIcsapTrends(args: CompareIcsapTrendsArgs) {
  const { start_year, end_year, compare_by, indicator, include_trend_line } = args;
  const indicatorType = indicator || "percentage";
  const includeTrend = include_trend_line !== false;

  // Validação de anos pelo intervalo REAL de pop_uf.parquet (lido do arquivo,
  // não fixado aqui) — só quando o indicador usa denominador populacional:
  // `percentage` e `count` valem para qualquer ano do SIH (0.9.0; antes a
  // checagem barrava 1998–1999 sem motivo).
  const popRange = await getPopulationYearRange();
  if (indicatorType === "rate_per_10k" && popRange && (start_year < popRange.first_year || end_year > popRange.last_year)) {
    return {
      error: `Para rate_per_10k os anos devem estar entre ${popRange.first_year} e ${popRange.last_year} (cobertura dos arquivos de população: idade simples de 2000 em diante, faixa etária quinquenal antes — ver get_available_years.population_years); percentage e count aceitam qualquer ano do SIH.`,
      series: [],
      population_years: popRange,
      available_sih_years: getAvailableYears(),
      note: NOTA_COBERTURA_POPULACIONAL,
    };
  }

  // Se usa taxa, verifica população
  if (indicatorType === "rate_per_10k" && !hasPopulationData()) {
    // Falha da fonte, como em handleGetHospitalizationRates (decisão 49).
    throw new FalhaDaFonte(`Taxa por população requer dados populacionais. ${POPULATION_MISSING_MESSAGE}`);
  }

  // Normaliza compare_values (UFs para uppercase)
  const compare_values = args.compare_values?.map(v =>
    compare_by === "uf" ? v.toUpperCase() : v
  );

  // Filtra anos pelos disponíveis no SIH: cubos locais MAIS os anos frescos
  // do resumo pré-agregado (PLAN-005) — a série longa responde sem cubo local.
  const allYears = Array.from({ length: end_year - start_year + 1 }, (_, i) => start_year + i);
  const availableYears = icsapYearsAvailable();
  const years = allYears.filter(y => availableYears.includes(y));

  // Defesa em profundidade, como em handleGetHospitalizationRates: o funil
  // recusa o caso total antes; aqui só quando a cobertura da ICSAP for menor
  // que a união que o funil conhece. Mesma função, mesma frase (decisão 41).
  if (years.length === 0) {
    return respostaSemAnos(allYears, availableYears, "series");
  }

  const filters: IcsapFilters = {
    years,
    csapGroups: compare_by === "csap_group" ? compare_values : undefined,
    ufs: compare_by === "uf" ? compare_values : undefined,
  };

  // Determina groupBy baseado em compare_by
  const groupBy = ["year"];
  if (compare_by) {
    groupBy.push(compare_by);
  }

  // Busca dados ICSAP
  const data = await calculateIcsapIndicators({
    filters,
    groupBy,
    universe: args.universe,
  });

  // Organiza série temporal
  const seriesMap: Record<string, Record<number, { icsap: number; total: number; population?: number }>> = {};

  for (const row of data as Array<Record<string, unknown>>) {
    const year = Number(row.year);
    const compareKey = compare_by ? String(row[compare_by]) : "total";
    const icsap = Number(row.n_icsap) || 0;
    const total = Number(row.n_total) || 0;

    if (!seriesMap[compareKey]) {
      seriesMap[compareKey] = {};
    }
    seriesMap[compareKey][year] = { icsap, total };
  }

  // Se precisa de taxa, busca população por ano
  if (indicatorType === "rate_per_10k") {
    for (const compareKey of Object.keys(seriesMap)) {
      for (const year of years) {
        if (seriesMap[compareKey][year]) {
          try {
            const ufFilter = compare_by === "uf" ? [compareKey] : undefined;
            const pop = await getPopulation({ year, uf: ufFilter });
            seriesMap[compareKey][year].population = pop;
          } catch {
            seriesMap[compareKey][year].population = 0;
          }
        }
      }
    }
  }

  // Constrói séries e calcula indicadores
  const series: Array<Record<string, unknown>> = [];
  const trendData: Record<string, { values: number[]; years: number[] }> = {};

  for (const year of years) {
    const row: Record<string, unknown> = { year };

    for (const compareKey of Object.keys(seriesMap)) {
      const entry = seriesMap[compareKey][year];
      if (entry) {
        let value: number;

        switch (indicatorType) {
          case "count":
            value = entry.icsap;
            break;
          case "rate_per_10k":
            value = entry.population && entry.population > 0
              ? (entry.icsap / entry.population) * 10000
              : 0;
            break;
          case "percentage":
          default:
            value = entry.total > 0 ? (entry.icsap / entry.total) * 100 : 0;
        }

        row[compareKey] = Math.round(value * 100) / 100;

        // Acumula para cálculo de tendência
        if (!trendData[compareKey]) {
          trendData[compareKey] = { values: [], years: [] };
        }
        trendData[compareKey].values.push(value);
        trendData[compareKey].years.push(year);
      }
    }

    series.push(row);
  }

  // Calcula tendências (regressão linear simples)
  const trends: Record<string, {
    slope: number;
    direction: "increasing" | "decreasing" | "stable";
    avg_annual_change: number;
    start_value: number;
    end_value: number;
    change_pct: number;
  }> = {};

  if (includeTrend) {
    for (const [compareKey, td] of Object.entries(trendData)) {
      const n = td.values.length;
      if (n < 2) continue;

      // Regressão linear simples
      const sumX = td.years.reduce((a, b) => a + b, 0);
      const sumY = td.values.reduce((a, b) => a + b, 0);
      const sumXY = td.years.reduce((acc, x, i) => acc + x * td.values[i], 0);
      const sumX2 = td.years.reduce((acc, x) => acc + x * x, 0);

      const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
      const startValue = td.values[0];
      const endValue = td.values[n - 1];
      const changePct = startValue > 0 ? ((endValue - startValue) / startValue) * 100 : 0;

      trends[compareKey] = {
        slope: Math.round(slope * 1000) / 1000,
        direction: slope > 0.1 ? "increasing" : slope < -0.1 ? "decreasing" : "stable",
        avg_annual_change: Math.round(slope * 100) / 100,
        start_value: Math.round(startValue * 100) / 100,
        end_value: Math.round(endValue * 100) / 100,
        change_pct: Math.round(changePct * 100) / 100,
      };
    }
  }

  // Identifica melhor/pior desempenho (para percentage, menor é melhor)
  let bestPerformer: string | undefined;
  let worstPerformer: string | undefined;

  if (Object.keys(trends).length > 1) {
    const sortedByChange = Object.entries(trends).sort((a, b) => a[1].change_pct - b[1].change_pct);
    if (indicatorType === "percentage") {
      // Para porcentagem ICSAP, queda é melhor
      bestPerformer = sortedByChange[0][0];
      worstPerformer = sortedByChange[sortedByChange.length - 1][0];
    } else {
      // Para contagem e taxa, menor variação positiva ou maior queda é melhor
      bestPerformer = sortedByChange[0][0];
      worstPerformer = sortedByChange[sortedByChange.length - 1][0];
    }
  }

  return {
    indicator: indicatorType,
    period: { start: start_year, end: end_year },
    compare_by: compare_by || "total",
    series,
    ...notesField(years, { icsap: true }, [
      universeNote(args.universe),
      ...(indicatorType === "rate_per_10k" ? populationNotes(await popSourcesFor(years)) : []),
    ]),
    trends: includeTrend ? trends : undefined,
    summary: {
      best_performer: bestPerformer,
      worst_performer: worstPerformer,
      note: indicatorType === "percentage"
        ? "Para % ICSAP, queda indica melhoria na Atenção Primária"
        : undefined,
    },
  };
}

// =============================================================================
// DESPACHO — o mesmo para os dois transportes (stdio em src/index.ts, HTTP em
// src/http.ts). A factory de src/server.ts registra as doze ferramentas
// apontando para callTool(): trocar o transporte não muda o que a ferramenta
// devolve, e é isso que scripts/smoke-http.mjs prova contra o mesmo baseline.
// =============================================================================

// Ferramentas que não leem cubo (só tabelas de referência, metadados ou
// população): não disparam download do cache.
const TOOLS_WITHOUT_CUBES = new Set(["list_csap_groups", "list_cid_chapters", "get_available_years", "classify_as_csap"]);

// Ferramentas cuja agregação passa por queryIcsapAggregate (PLAN-005): antes
// delas o cache garante o RESUMO pré-agregado (276 KB) e, para os filtros
// finos, os ESTRATOS dos anos pedidos. get_hospitalization_rates fica fora:
// lê o cubo de CAUSAS (queryCausas), que o resumo não representa.
const ICSAP_AGG_TOOLS = new Set(["get_icsap", "get_icsap_indicators", "compare_icsap_trends"]);

/**
 * Qual TIPO de cubo cada ferramenta lê (0.14.1): o cache baixa só esse tipo.
 * A pergunta "total do Brasil desde 1992" no chat levou 4 min porque o cache
 * baixava os três cubos de cada ano (~1,6 GB) para uma consulta que lê ~1,3 MB
 * de séries. Ferramenta fora do mapa (futura) baixa os três, como antes.
 */
const TOOL_CUBES: Record<string, CubeKind[]> = {
  get_hospitalizations: ["causas"],
  get_hospitalization_trends: ["series"],
  compare_regions: ["causas"],
  get_hospitalization_rates: ["causas"],
  get_icsap: ["icsap"],
  get_icsap_indicators: ["icsap"],
  compare_icsap_trends: ["icsap"],
  rank_csap_groups: ["icsap"],
};

/**
 * A chamada cabe no cubo LEVE de séries? (0.14.2, decisão 33.)
 *
 * `compare_regions` e `get_hospitalization_rates` devolvem só contagem e
 * óbitos, que o cubo de séries tem por year/uf/cid_chapter/cid_revision —
 * 1,2 MB nos 34 anos contra 1.253 MB do de causas. Cabe quando a chamada não
 * pede nenhuma dimensão que só existe no pesado (sexo, idade, raça, município,
 * categoria CID de 3 dígitos) nem o filtro de sensíveis. `get_hospitalizations`
 * NÃO entra: devolve dias e valor, que o cubo leve não carrega.
 */
function seriesFitsCall(name: string, args: unknown): boolean {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const fino =
    a.sex !== undefined ||
    a.age_min !== undefined ||
    a.age_max !== undefined ||
    a.is_csap !== undefined ||
    a.municipality_code !== undefined ||
    (Array.isArray(a.race) && a.race.length > 0);
  if (fino) return false;
  const groupBy = Array.isArray(a.group_by) ? a.group_by.map(String) : [];
  if (groupBy.some((g) => !SERIES_GROUP_COLS.has(g))) return false;
  if (name === "compare_regions") return true;
  if (name === "get_hospitalization_rates") return true;
  return false;
}

/** Só para a prova de equivalência (scripts/series-routing-equivalence.mjs). */
export const __seriesFitsCallForTests = seriesFitsCall;

/** Tipos de cubo que ESTA chamada precisa: o roteamento decide, não só o nome. */
function cubesForCall(name: string, args: unknown): CubeKind[] | undefined {
  if (seriesFitsCall(name, args)) return ["series"];
  return TOOL_CUBES[name];
}

/**
 * Teto de linhas na resposta (0.14.2). Agrupar por município explode: medido
 * em 09/09/2026, `get_icsap` por município × grupo CSAP em UM ano devolveu
 * 83.769 linhas e 17,9 MB — resposta que nenhum cliente lê e que afoga o
 * contexto de quem perguntou. A maior resposta do golden tem 5,3 KB, então o
 * teto não encosta em nada que já existe. Não trunca em silêncio: corta pela
 * ordenação que a consulta já tem (determinística) e diz quanto ficou de fora.
 */
const MAX_ROWS = 5000;

function capData(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const r = result as Record<string, unknown>;
  const data = r.data;
  if (!Array.isArray(data) || data.length <= MAX_ROWS) return result;
  const omitidas = data.length - MAX_ROWS;
  const nota =
    `Resposta TRUNCADA: ${data.length.toLocaleString("pt-BR")} linhas encontradas, ${MAX_ROWS.toLocaleString("pt-BR")} devolvidas ` +
    `(as primeiras da ordenação da consulta; ${omitidas.toLocaleString("pt-BR")} ficaram de fora). Os totais em \`summary\`, quando presentes, ` +
    `são do conjunto INTEIRO e não do trecho. Para ver o resto, estreite a pergunta (menos anos, uma UF, um grupo) ou use \`limit\` com ordenação explícita.`;
  const notes = Array.isArray(r.notes) ? [nota, ...(r.notes as string[])] : [nota];
  return { ...r, data: data.slice(0, MAX_ROWS), notes, truncated: { returned: MAX_ROWS, total: data.length } };
}

/**
 * A chamada cabe INTEIRA no resumo? (Espelho conservador de resumoEligible,
 * sobre os argumentos crus.) Quando sim, o callTool nem baixa os cubos dos
 * anos pedidos — é isto que faz a série de 34 anos funcionar A FRIO com
 * manifesto + 276 KB, em vez de 1,5 GB de cubos.
 */
function resumoCoversCall(name: string, args: unknown): boolean {
  if (!ICSAP_AGG_TOOLS.has(name)) return false;
  const state = icsapSummaryState();
  if (!state.resumoPath) return false;
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (a.municipality_code || a.sex || a.age_min !== undefined || a.age_max !== undefined) return false;
  if (Array.isArray(a.race) && a.race.length > 0) return false;
  const groupBy = Array.isArray(a.group_by) ? a.group_by.map(String) : [];
  if (groupBy.some((g) => !["year", "uf", "csap_group", "cid_revision"].includes(g))) return false;
  const years = yearsFromArgs(args);
  if (!years || years.length === 0) return false;
  return years.every((y) => state.freshYears.has(y));
}

/**
 * Anos consultáveis da ICSAP: os cubos locais MAIS os anos frescos do resumo
 * (uma chamada coberta pelo resumo não precisa de cubo nenhum no disco).
 */
function icsapYearsAvailable(): number[] {
  const state = icsapSummaryState();
  const set = new Set(getAvailableYears());
  if (state.resumoPath) for (const y of state.freshYears) set.add(y);
  return [...set].sort((a, b) => a - b);
}

/** O mesmo para as ferramentas de CAUSAS (PLAN-006), pela mesma razão. */
function causasYearsAvailable(): number[] {
  const state = causasSummaryState();
  const set = new Set(getAvailableYears());
  if (state.resumoPath) for (const y of state.freshYears) set.add(y);
  return [...set].sort((a, b) => a - b);
}

// Ferramentas que leem o cubo de CAUSAS (PLAN-006). `rank_csap_groups` e as de
// ICSAP ficam de fora: leem o cubo ICSAP, que tem o resumo do PLAN-005.
const CAUSAS_TOOLS = new Set(["get_hospitalizations", "compare_regions", "get_hospitalization_rates"]);

/**
 * A chamada cabe INTEIRA num pré-agregado de causas? (Espelho conservador de
 * `causasRoute`, sobre os argumentos crus.) Quando sim, o callTool nem baixa os
 * cubos dos anos pedidos — é isto que faz "internações e gasto por ano desde
 * 1992" responder com 569 KB em vez de 1,25 GB.
 *
 * Devolve qual grão cobre, ou null. `seriesFitsCall` tem precedência: o cubo
 * leve de séries (1,2 MB nos 34 anos) já é mais barato que o grão A.
 */
function causasSummaryCoversCall(name: string, args: unknown): "resumo" | "estratos" | null {
  if (!CAUSAS_TOOLS.has(name)) return null;
  if (seriesFitsCall(name, args)) return null;
  const state = causasSummaryState();
  if (!state.resumoPath) return null;
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (Array.isArray(a.month) && a.month.length > 0) return null;
  if (a.municipality_code) return null;
  const years = yearsFromArgs(args);
  if (!years || years.length === 0) return null;
  if (!years.every((y) => state.freshYears.has(y))) return null;

  const groupBy = Array.isArray(a.group_by) ? a.group_by.map(String) : [];
  const pedeDemografia =
    a.sex !== undefined ||
    a.age_min !== undefined ||
    a.age_max !== undefined ||
    (Array.isArray(a.race) && a.race.length > 0) ||
    groupBy.includes("sex") ||
    groupBy.includes("race");

  if (!pedeDemografia) return groupBy.every((g) => CAUSAS_RESUMO_GROUP_COLS.has(g)) ? "resumo" : null;
  if (!groupBy.every((g) => CAUSAS_ESTRATOS_GROUP_COLS.has(g))) return null;
  if (aggregatedAgeGroupsFor(a.age_min as number | undefined, a.age_max as number | undefined) === null) return null;
  return "estratos";
}

/** Só para a prova de equivalência (scripts/causas-routing-equivalence.mjs). */
export const __causasSummaryCoversCallForTests = causasSummaryCoversCall;

// Ferramentas que precisam do denominador populacional (0.12.0): garantem os
// arquivos de população no cache local antes de rodar — chamada própria, fora
// do `if` dos cubos, porque get_available_years está em TOOLS_WITHOUT_CUBES e
// mesmo assim relata population_years.
const TOOLS_WITH_POPULATION = new Set(["get_hospitalization_rates", "compare_icsap_trends", "get_available_years"]);

/**
 * População: só age quando a pasta de dados configurada não tem os três
 * arquivos (instalação pelo npm) e o cache está ligado. Idempotente. Falha de
 * rede não derruba a chamada — o handler responde "sem denominador" com a
 * mensagem única (POPULATION_MISSING_MESSAGE); o motivo vai para o stderr.
 */
async function ensurePopulationForTool(name: string): Promise<void> {
  if (!CUBES_CACHE_ENABLED || !TOOLS_WITH_POPULATION.has(name)) return;
  if (populationPresent(configuredDataDirectory())) return;
  try {
    const { downloaded, available } = await ensurePopulation(cubesCacheDir(), (m) => console.error(`[cache] ${m}`));
    if (downloaded.length) {
      console.error(`[cache] população (${downloaded.join(", ")}) baixada para ${cubesCacheDir()}`);
      resetPopulationCoverageCache();
    }
    if (!available) console.error(`[cache] manifesto de ${CUBES_BASE_URL} sem bloco population — sem denominador até o produtor publicar`);
  } catch (e) {
    console.error(`[cache] população não baixada: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export type ToolArgs = Record<string, unknown> | undefined;

/** Nota das duas guardas de cobertura POPULACIONAL (taxas): aponta onde a cobertura está publicada. */
const NOTA_COBERTURA_POPULACIONAL = "Use get_available_years (population_years) para ver os anos com denominador populacional.";

/**
 * A resposta ÚNICA para "nenhum dos anos pedidos tem dado SIH" (decisão 41).
 *
 * Até a 0.17.0 esta frase existia em TRÊS lugares (o funil, get_hospitalization_rates
 * e compare_icsap_trends — a terceira com redação própria) e havia uma QUARTA
 * guarda, mais antiga, dentro do bloco de cache: `isError: true`, sem
 * proveniência e sem nota, que só falava quando o disco não tinha cubo nenhum.
 * Medido em 24/09/2026: a mesma pergunta (`year:[1800]`) tinha duas respostas
 * de formatos diferentes, e quem escolhia era o estado do disco do contêiner —
 * que dorme e acorda frio. Oito das oito ferramentas com ano divergiam.
 *
 * Duas listas, nomeadas pelo que são: `available_sih_years` é o que ESTA
 * instância consegue responder agora (cubos em disco mais os anos frescos dos
 * pré-agregados — pode ser vazio num contêiner recém-acordado);
 * `published_years` é o que o CANAL publica, que é o que ensina o chamador a
 * acertar. A segunda só existe com o cache de cubos ligado (sem canal, não há
 * manifesto), e sai do memo — nunca vai à rede daqui.
 *
 * `chave` acompanha o payload da ferramenta (`data` na maioria, `series` em
 * compare_icsap_trends), para o esquema de saída de cada uma fechar.
 */
function respostaSemAnos(anosPedidos: number[], atendiveis: Iterable<number>, chave: "data" | "series" = "data"): Record<string, unknown> {
  const publicados = publishedYears(cachedCubesManifest());
  return {
    error: `Nenhum dos anos solicitados (${anosPedidos.join(", ")}) tem dados SIH disponíveis.`,
    [chave]: [],
    available_sih_years: [...atendiveis].sort((a, b) => a - b),
    ...(publicados.length > 0 ? { published_years: publicados } : {}),
    note: "Use get_available_years para ver anos com dados de internação.",
  };
}

/**
 * O ÚNICO lugar de `src/` que monta um resultado de erro (`isError: true`) —
 * guardado por tests/guarda-classe-do-erro.test.ts. A classe é parâmetro
 * OBRIGATÓRIO: quem monta erro diz a classe, e o compilador cobra. `undefined`
 * só para a exceção que nenhum tipo reconhece (aí a borda classifica pela
 * frase, como último recurso). A classe vai à borda em `_meta` (ver
 * CLASSE_DO_ERRO_META em src/upstream.ts); o texto não muda.
 */
function resultadoDeErro(texto: string, classe: ClasseDoErro | undefined): CallToolResult {
  return {
    content: [{ type: "text", text: texto }],
    isError: true,
    ...(classe ? { _meta: { [CLASSE_DO_ERRO_META]: classe } } : {}),
  };
}

/**
 * Executa uma ferramenta pelo nome e devolve o resultado MCP com o bloco de
 * proveniência. Erros viram `isError: true` com mensagem acionável — nunca
 * exceção para o transporte.
 */
export async function callTool(name: string, args: ToolArgs): Promise<CallToolResult> {
  // UM coletor de rede por chamada (src/upstream.ts): toda ida ao canal feita
  // por `ensure*`/`loadCubesManifest`, a qualquer profundidade, cai nele, e
  // `sihProvenance`/`populationProvenance` a leem ao montar o bloco. O
  // coletor fecha com a resposta — inclusive a parcial, quando um `ensure*`
  // engoliu a falha: é assim que a resposta que veio "com dificuldade" diz.
  //
  // Ao fechar, ainda DENTRO do coletor, a medição vai ao registro do canal
  // lateral (src/obtencao.ts) — nunca à resposta: a borda a busca por fora,
  // para a telemetria (blob11/double4/double5).
  return withUpstreamCall(() => medirChamada(name, () => executarTool(name, args)));
}

async function executarTool(name: string, args: ToolArgs): Promise<CallToolResult> {
  try {
    let result: unknown;

    // Denominadores populacionais do canal (0.12.0): antes do switch e fora do
    // `if` dos cubos — get_available_years não lê cubo mas relata population_years.
    await ensurePopulationForTool(name);

    // Pré-agregados da ICSAP (PLAN-005): o resumo (276 KB) entra antes da
    // decisão de baixar cubos, porque uma chamada coberta por ele dispensa os
    // cubos por completo. Nunca lança: sem resumo, tudo segue como antes.
    if (CUBES_CACHE_ENABLED && ICSAP_AGG_TOOLS.has(name)) {
      await ensureIcsapSummary(getDataDirectory(), (m) => console.error(`[cache] ${m}`));
    }

    // Pré-agregados do cubo de CAUSAS (PLAN-006), pela mesma razão: o grão A
    // (569 KB) chega antes da decisão de baixar 1,25 GB de cubos. Quando a
    // chamada pede sexo, raça ou faixa etária alinhada, os estratos dos anos
    // pedidos (~0,55 MB/ano) vêm junto — e só então a cobertura é confirmada:
    // arquivo que não chegou não cobre chamada nenhuma.
    let causasCoverage: "resumo" | "estratos" | null = null;
    if (CUBES_CACHE_ENABLED && CAUSAS_TOOLS.has(name)) {
      const dir = getDataDirectory();
      await ensureCausasSummary(dir, (m) => console.error(`[cache] ${m}`));
      causasCoverage = causasSummaryCoversCall(name, args);
      if (causasCoverage === "estratos") {
        const years = yearsFromArgs(args) ?? [];
        await ensureCausasEstratosYears(dir, years, (m) => console.error(`[cache] ${m}`));
        const paths = causasSummaryState().estratosPaths;
        if (!years.every((y) => paths.has(y))) causasCoverage = null;
      }
    }
    // Coberta por um pré-agregado = nenhum cubo precisa ir para o disco.
    const semCubos = resumoCoversCall(name, args) || causasCoverage !== null;

    // Cache local dos cubos (src/cache.ts): ferramentas que leem cubo garantem
    // antes os anos pedidos — ou a série publicada inteira, quando a chamada
    // não diz ano. Só entra em ação quando a pasta de dados não tem cubos
    // (instalação pelo npm); com data/ cheio, ensureYears() não baixa nada.
    // Chamada coberta pelo resumo pula o bloco: nada de cubo para responder.
    // Chamada coberta pelo resumo não precisa de cubo, mas PRECISA do sidecar:
    // é dele que saem as notas de era (0.14.2). Sem isto, a série de 34 anos
    // respondia sem dizer que 1992–1997 usa lista CID-9 derivada e não oficial.
    if (CUBES_CACHE_ENABLED && !TOOLS_WITHOUT_CUBES.has(name) && semCubos) {
      const { downloaded } = await ensureSidecars(getDataDirectory(), yearsFromArgs(args), (m) => console.error(`[cache] ${m}`));
      if (downloaded.length) resetSidecars();
    }

    if (CUBES_CACHE_ENABLED && !TOOLS_WITHOUT_CUBES.has(name) && !semCubos) {
      const dir = getDataDirectory();
      // Ano pedido que o canal não publica NÃO é tratado aqui: ensureYears só o
      // deixa de fora, e a guarda de ano ausente logo abaixo responde — a mesma
      // resposta com ou sem cubo em disco. Até a 0.17.0 havia aqui uma guarda
      // própria (`isError: true`, sem proveniência) que só falava com o disco
      // vazio, e era ela que fazia a mesma pergunta ter duas respostas
      // (decisão 41). Manifesto indisponível continua lançando, como antes.
      const { downloaded } = await ensureYears(dir, yearsFromArgs(args), (m) => console.error(`[cache] ${m}`), cubesForCall(name, args));
      if (downloaded.length) {
        console.error(`[cache] ano(s) ${downloaded.join(", ")} baixado(s) para ${dir}`);
        // Sidecar novo no disco: relê, senão as notas de era ficam do estado antigo.
        resetSidecars();
      }
      // Estratos dos anos pedidos (PLAN-005): denominador fino sem DISTINCT.
      if (ICSAP_AGG_TOOLS.has(name)) {
        await ensureEstratosYears(dir, yearsFromArgs(args), (m) => console.error(`[cache] ${m}`));
      }
    }

    // -----------------------------------------------------------------------
    // ANO QUE NÃO EXISTE NÃO PODE SER RESPONDIDO COM ZERO (sih:zero-calado).
    //
    // Medido em 14/09/2026, varrendo a classe nos sete servidores do portfólio:
    // `get_hospitalizations({year:[2030]})` devolvia uma linha de medidas NULAS
    // e `summary.total_hospitalizations: 0`, sem `error` e sem nota — o que se
    // lê como "não houve internação em 2030", e não como "não tenho 2030". Seis
    // das oito ferramentas de dado se comportavam assim; só as duas que
    // precisam de denominador populacional avisavam, porque a guarda nasceu
    // DENTRO delas, na validação de cobertura, e nunca subiu para cá.
    //
    // Zero é a resposta errada mais perigosa que existe: atravessa o esquema,
    // atravessa o golden (que pina o caminho feliz com fixture cheia), atravessa
    // o cliente e chega ao leitor como número medido.
    //
    // POR QUE A CONTA DE "ATENDÍVEL" INCLUI OS PRÉ-AGREGADOS. `getAvailableYears()`
    // só enxerga os CUBOS (sih_causas|series|icsap_YYYY.parquet). Uma chamada
    // coberta pelo grão A ou B do PLAN-006 responde SEM cubo nenhum em disco —
    // é o motivo de o caminho rápido existir. Guardar só pelos cubos recusaria
    // exatamente as consultas que o pré-agregado veio acelerar. Por isso a união
    // com os `freshYears` dos dois resumos, e por isso esta guarda roda DEPOIS
    // do bloco de cache: é lá que os anos pedidos são baixados ou cobertos.
    //
    // Conservadora por desenho: na dúvida, responde. Só acusa o ano que não
    // está em lugar nenhum.
    // -----------------------------------------------------------------------
    let anosAusentes: number[] = [];
    const anosPedidos = TOOLS_WITHOUT_CUBES.has(name) ? null : yearsFromArgs(args);
    if (anosPedidos && anosPedidos.length > 0) {
      const atendiveis = new Set<number>(getAvailableYears());
      for (const y of causasSummaryState().freshYears) atendiveis.add(y);
      for (const y of icsapSummaryState().freshYears) atendiveis.add(y);
      anosAusentes = anosPedidos.filter((y) => !atendiveis.has(y));

      // Nenhum ano atendível: a resposta única de respostaSemAnos(), a mesma
      // que get_hospitalization_rates e compare_icsap_trends usam na defesa em
      // profundidade deles. Uma função em vez de três cópias é o que faz as
      // doze soarem como um servidor só — e o que impede a frase de derivar.
      if (anosAusentes.length === anosPedidos.length) {
        return withProvenance(respostaSemAnos(anosPedidos, atendiveis), provenanceFor(name, args)) as CallToolResult;
      }
    }

    switch (name) {
      // Metadados
      case "list_csap_groups":
        result = await handleListCsapGroups(args as { group_code?: string; include_cid_codes?: boolean });
        break;
      case "list_cid_chapters":
        result = await handleListCidChapters();
        break;
      case "get_available_years":
        result = await handleGetAvailableYears();
        break;
      case "classify_as_csap":
        result = await handleClassifyAsCsap(args as { cid_codes: string[] });
        break;

      // Internações Gerais
      case "get_hospitalizations":
        result = await handleGetHospitalizations(args as GetHospitalizationsArgs);
        break;
      case "get_hospitalization_trends":
        result = await handleGetHospitalizationTrends(args as unknown as GetTrendsArgs);
        break;
      case "compare_regions":
        result = await handleCompareRegions(args as CompareRegionsArgs);
        break;

      // ICSAP
      case "get_icsap":
        result = await handleGetIcsap(args as GetIcsapArgs);
        break;
      case "get_icsap_indicators":
        result = await handleGetIcsapIndicators(args as GetIcsapIndicatorsArgs);
        break;
      case "rank_csap_groups":
        result = await handleRankCsapGroups(args as RankCsapGroupsArgs);
        break;

      // Ferramentas com dados populacionais
      case "get_hospitalization_rates":
        result = await handleGetHospitalizationRates(args as unknown as GetHospitalizationRatesArgs);
        break;
      case "compare_icsap_trends":
        result = await handleCompareIcsapTrends(args as unknown as CompareIcsapTrendsArgs);
        break;

      default:
        // Inalcançável: o SDK recusa ferramenta fora da lista antes de chegar
        // aqui ("Tool X not found", erro JSON-RPC). Chegar é bug nosso — uma
        // tool listada sem `case` —, por isso `defeito` e não `contrato`.
        return resultadoDeErro(`Ferramenta desconhecida: ${name}`, "defeito");
    }

    // Toda resposta sai com o bloco de proveniência do contrato (concise):
    // fonte, URL, safra, retrieved_at, citação e licença — ver src/provenance.ts.
    // O teto de linhas é aplicado aqui, no funil: vale para as 12 ferramentas e
    // para as que vierem, sem depender de cada handler lembrar (0.14.2).
    // PARCIAL: alguns anos pedidos não existem. Responder só com os que existem
    // e calar sobre o resto ESTREITA A PERGUNTA sem avisar — a série de "2022 a
    // 2023" volta cobrindo só 2023, com o mesmo aspecto de uma série completa.
    // Era assim mesmo nas duas ferramentas que avisavam no caso total: elas
    // filtram para `validYears` e seguem. A nota é a metade que faltava.
    if (anosAusentes.length > 0 && result && typeof result === "object" && !Array.isArray(result)) {
      const presentes = (anosPedidos ?? []).filter((y) => !anosAusentes.includes(y));
      (result as Record<string, unknown>).years_not_available = {
        years: anosAusentes,
        note:
          `Os anos ${anosAusentes.join(", ")} não têm dados SIH e ficaram FORA deste resultado; ` +
          `os números cobrem apenas ${presentes.join(", ")}.`,
      };
    }

    return withProvenance(capData(result), provenanceFor(name, args)) as CallToolResult;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    // A classe pelo TIPO (OrigemError, src/erros.ts, TypeError & cia.); sem
    // ela, o Worker classifica pela frase.
    return resultadoDeErro(`Erro ao executar ${name}: ${errorMessage}`, classeDaExcecao(error));
  }
}
