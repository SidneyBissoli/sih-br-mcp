/**
 * UM caso com conteúdo conferido por ferramenta — a tabela por trás de três das quatro camadas
 * (ordem do dono de 29/11/2026; no sih desde 02/12/2026):
 *
 *  - camada 1, guarda de cobertura (`tests/tool-coverage.test.ts`): toda tool de `tools/list` tem
 *    caso aqui, consulta de escolha de tool e pergunta de avaliação de resposta;
 *  - camada 2, ao vivo (`tests/live/tools-live.live.test.ts`): cada caso com o cache LIGADO contra o
 *    canal real de cubos (`data.sidneybissoli.com/sih/cubos/`) — o código do PR sobre o dado de
 *    verdade, toda semana;
 *  - camada 3, reprodução (`tests/tools/tool-cases-fixture.test.ts`): cada caso dentro do `npm test`
 *    contra a fixture CONGELADA `tests/fixtures/sih` (2023, Roraima inteira e um punhado de
 *    internações de outras UFs).
 *
 * Por que a reprodução não é gravação de `fetch`, como nos irmãos: o sih não chama API — lê Parquet
 * pelo DuckDB, e a fixture versionada (decisão 46) já é a "resposta gravada da fonte". Consequência:
 * o MESMO `check` roda contra dois dados diferentes (a fixture e o canal), então ele afirma o que vale
 * nos dois — as RELAÇÕES internas da resposta (estratos somam o total, percentual = parte/todo, taxa =
 * internações/população, região = as UFs dela, ordem do ranking) e FAIXAS largas para o tamanho
 * (Roraima em 2023: 48.349 internações na fixture, 49.580 no canal em 02/12/2026). Uma relação
 * quebrada é exatamente a classe de defeito que a sonda de 02/12 achou (1.9.0): percentual sobre as
 * linhas mostradas, resumo parcial, região que era UF.
 *
 * Roraima (RR) porque é a UF completa da fixture. `node:assert/strict` (não o `expect` do vitest)
 * para a tabela poder ser importada fora do vitest.
 */

import assert from "node:assert/strict";
import { algum, todos, type CasoDeTool, type Json } from "@sbissoli/mcp-tool-tests";

import brazilRegions from "../../src/data/brazil-regions.json" with { type: "json" };

/** De onde a tool lê: cubos do SIH, população (IBGE/DATASUS) ou tabela embutida. */
export type Fonte = "cubos" | "populacao" | "local";

export type ToolCase = CasoDeTool<Fonte>;

/** `x` está em [min, max]. */
function entre(x: number, min: number, max: number, oque: string): void {
  assert.ok(Number.isFinite(x) && x >= min && x <= max, `${oque}: ${x} fora de [${min}, ${max}]`);
}

/** Percentual com duas casas confere com parte/todo. */
function pct(parte: number, todo: number, dito: number, oque: string): void {
  assert.ok(todo > 0, `${oque}: denominador zero`);
  assert.ok(Math.abs((parte / todo) * 100 - dito) <= 0.01, `${oque}: ${dito}% ≠ ${parte}/${todo}`);
}

const soma = (xs: Json[], campo: string): number => xs.reduce((a: number, x: Json) => a + Number(x[campo]), 0);

/** Roraima, 2023, internações pela data de internação: 48.349 (fixture) e 49.580 (canal, 02/12/2026). */
const RR_2023 = { min: 45_000, max: 55_000 };

export const TOOL_CASES: ToolCase[] = [
  // ── Referência (tabelas embutidas) ─────────────────────────────────────────
  {
    id: "capitulos-cid10",
    tool: "list_cid_chapters",
    args: {},
    fontes: ["local"],
    protege: "os 22 capítulos da CID-10, X = J00-J99 (respiratório)",
    check: (s) => {
      assert.equal(s.total_chapters, 22);
      assert.equal(s.chapters.length, 22);
      algum(s.chapters, (c: Json) => c.code === "X" && c.range === "J00-J99", "capítulo X = J00-J99");
      algum(s.chapters, (c: Json) => c.code === "I" && c.range === "A00-B99", "capítulo I = A00-B99");
    },
  },
  {
    id: "grupo-csap-g06",
    tool: "list_csap_groups",
    args: { group_code: "g06", include_cid_codes: true },
    fontes: ["local"],
    protege: "g06 Pneumonias bacterianas da Portaria 221/2008 — J13 e J18.1 dentro, J18.9 fora",
    check: (s) => {
      assert.equal(s.group.code, "g06");
      assert.match(s.group.name_pt, /Pneumonias bacterianas/);
      for (const c of ["J13", "J14", "J18.1"]) assert.ok(s.group.cid_codes.includes(c), `g06 sem ${c}`);
      assert.ok(!s.group.cid_codes.includes("J18.9"), "J18.9 (não especificada) não é da lista");
    },
  },
  {
    id: "classificar-csap",
    tool: "classify_as_csap",
    args: { cid_codes: ["J18.1", "J181", "I10", "K35", "XYZ"] },
    fontes: ["local"],
    protege: "as duas notações do mesmo código, CSAP e não CSAP, e código inválido = null, nunca false",
    check: (s) => {
      const por = (cid: string) => s.classifications.find((c: Json) => c.cid === cid);
      assert.equal(por("J18.1").csap_group, "g06");
      assert.equal(por("J181").csap_group, "g06");
      assert.equal(por("I10").csap_group, "g09");
      assert.equal(por("K35").is_csap, false);
      assert.equal(por("XYZ").is_csap, null);
      assert.ok(por("XYZ").error, "código inválido explica por quê");
      assert.deepEqual(s.summary, { total: 5, csap: 3, non_csap: 1, not_classified: 1 });
    },
  },

  // ── Canal e anos ────────────────────────────────────────────────────────────
  {
    id: "anos-disponiveis",
    tool: "get_available_years",
    args: {},
    fontes: ["cubos"],
    protege: "anos que as ferramentas respondem (2023 entre eles), intervalo coerente com a lista",
    check: (s) => {
      assert.ok(s.years.includes(2023), "2023 disponível");
      assert.deepEqual(s.data_range, { first_year: s.years[0], last_year: s.years.at(-1), total_years: s.years.length });
      // A sonda de 02/12/2026: `years` era só o cache local. Todo ano publicado tem de estar na lista.
      for (const y of s.cubes_channel.published_years) assert.ok(s.years.includes(y), `publicado ${y} fora de years`);
      assert.equal(s.race_available["2023"], true);
      assert.ok(s.cid_revision["2023"]["10"] > 0, "2023 em CID-10");
      for (const y of s.years_cid9) assert.ok(y >= 1992 && y <= 1997 && s.years.includes(y), `CID-9 em ${y}`);
    },
  },

  // ── Internações ─────────────────────────────────────────────────────────────
  {
    id: "internacoes-rr-sexo",
    tool: "get_hospitalizations",
    args: { year: [2023], uf: ["RR"], group_by: ["sex"] },
    fontes: ["cubos"],
    protege: "Roraima 2023 por sexo: os estratos somam o resumo, mortalidade = óbitos/internações",
    check: (s) => {
      assert.deepEqual(s.data.map((l: Json) => l.sex).sort(), ["F", "M"]);
      assert.equal(soma(s.data, "n_hospitalizations"), s.summary.total_hospitalizations);
      assert.equal(soma(s.data, "deaths"), s.summary.deaths);
      entre(s.summary.total_hospitalizations, RR_2023.min, RR_2023.max, "internações RR 2023");
      pct(s.summary.deaths, s.summary.total_hospitalizations, s.summary.hospital_mortality_rate, "mortalidade");
    },
  },
  {
    id: "serie-mensal-rr",
    tool: "get_hospitalization_trends",
    args: { year_start: 2023, year_end: 2023, uf: ["RR"], granularity: "monthly" },
    fontes: ["cubos"],
    protege: "série mensal de Roraima em 2023: os 12 meses, e a soma no tamanho do ano",
    check: (s) => {
      assert.equal(s.granularity, "monthly");
      assert.deepEqual(
        s.series.map((p: Json) => p.year_month),
        Array.from({ length: 12 }, (_, i) => `2023-${String(i + 1).padStart(2, "0")}`),
      );
      entre(soma(s.series, "n"), RR_2023.min, RR_2023.max, "soma dos meses");
      todos(s.series, (p: Json) => p.n > 2_000, "todo mês com internação");
    },
  },
  {
    id: "taxa-rr",
    tool: "get_hospitalization_rates",
    args: { year: [2023], uf: ["RR"] },
    fontes: ["cubos", "populacao"],
    protege: "taxa bruta de Roraima em 2023 = internações / população × 100 mil",
    check: (s) => {
      const [l] = s.data;
      assert.equal(s.data.length, 1);
      assert.equal(l.rate_per, 100_000);
      entre(l.population, 600_000, 800_000, "população de RR em 2023");
      entre(l.n_hospitalizations, RR_2023.min, RR_2023.max, "internações");
      assert.ok(Math.abs((l.n_hospitalizations / l.population) * 100_000 - l.rate) < 0.01, `taxa ${l.rate} ≠ n/pop`);
      assert.equal(s.summary.overall_rate, l.rate);
    },
  },
  {
    id: "regioes-2023",
    tool: "compare_regions",
    args: { year: [2023], compare_by: "region" },
    fontes: ["cubos"],
    protege: "ranking por REGIÃO (cada linha = as UFs da região), em ordem decrescente — era ranking de UF até a 1.8.4",
    check: (s) => {
      assert.equal(s.compare_by, "region");
      const regioes = new Map(brazilRegions.regions.map((r) => [r.code, r.ufs.join(",")]));
      todos(s.ranking, (l: Json) => regioes.get(l.region) === l.uf && !!l.region_name, "linha = uma região e as UFs dela");
      assert.equal(new Set(s.ranking.map((l: Json) => l.region)).size, s.ranking.length, "região repetida");
      const ns = s.ranking.map((l: Json) => l.n_hospitalizations);
      assert.deepEqual(ns, [...ns].sort((a: number, b: number) => b - a), "ordem decrescente");
      algum(s.ranking, (l: Json) => l.region === "N" && l.n_hospitalizations >= RR_2023.min, "Norte contém Roraima");
    },
  },

  // ── ICSAP ───────────────────────────────────────────────────────────────────
  {
    id: "icsap-rr-grupos",
    tool: "get_icsap",
    args: { year: [2023], uf: ["RR"], group_by: ["csap_group"] },
    fontes: ["cubos"],
    protege: "ICSAP de Roraima por grupo: um denominador só, % = grupo/total, pneumonia bacteriana (g06) no topo",
    check: (s) => {
      todos(s.data, (l: Json) => /^g(0[1-9]|1[0-9])$/.test(l.csap_group), "grupos g01–g19");
      const denominadores = new Set(s.data.map((l: Json) => l.n_total));
      assert.equal(denominadores.size, 1, "todos os grupos sobre o mesmo universo");
      for (const l of s.data) pct(l.n_icsap, l.n_total, l.icsap_percentage, l.csap_group);
      const maior = [...s.data].sort((a: Json, b: Json) => b.n_icsap - a.n_icsap)[0];
      assert.equal(maior.csap_group, "g06");
    },
  },
  {
    id: "indicador-icsap-rr",
    tool: "get_icsap_indicators",
    args: { year: [2023], uf: ["RR"] },
    fontes: ["cubos"],
    protege: "% ICSAP de Roraima em 2023 = ICSAP / total do universo csapAIH",
    check: (s) => {
      assert.equal(s.data.length, 1);
      const [l] = s.data;
      pct(l.n_icsap, l.n_total, l.icsap_percentage, "% ICSAP");
      entre(l.icsap_percentage, 15, 35, "% ICSAP de RR");
      assert.ok(l.n_total < RR_2023.max, "universo menor que o total de internações");
    },
  },
  {
    id: "ranking-csap-rr-top5",
    tool: "rank_csap_groups",
    args: { year: [2023], uf: ["RR"], limit: 5 },
    fontes: ["cubos"],
    protege: "top 5 dos 19 grupos: % sobre TODOS os grupos (os 5 somavam 100% até a 1.8.4)",
    check: (s) => {
      assert.equal(s.ranking.length, 5);
      assert.equal(s.total_groups, 5);
      assert.equal(s.ranking[0].csap_group, "g06");
      const vs = s.ranking.map((g: Json) => g.metric_value);
      assert.deepEqual(vs, [...vs].sort((a: number, b: number) => b - a), "ordem decrescente");
      const soma5 = soma(s.ranking, "pct_of_total");
      assert.ok(soma5 < 95, `os 5 primeiros somam ${soma5}% — o denominador são só eles`);
      assert.ok(Math.abs(s.concentration.top_5_percentage - soma5) < 0.02);
    },
  },
  {
    id: "tendencia-icsap-rr",
    tool: "compare_icsap_trends",
    args: { start_year: 2023, end_year: 2023, compare_by: "uf", compare_values: ["RR"], indicator: "percentage" },
    fontes: ["cubos"],
    protege: "% ICSAP de Roraima na série comparada, no mesmo patamar do indicador",
    check: (s) => {
      assert.equal(s.indicator, "percentage");
      assert.equal(s.series.length, 1);
      assert.equal(s.series[0].year, 2023);
      entre(s.series[0].RR, 15, 35, "% ICSAP de RR");
    },
  },
];
