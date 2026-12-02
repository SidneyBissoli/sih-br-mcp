/**
 * Respostas que pareciam certas e não eram (sonda em produção de 02/12/2026,
 * abertura da camada de testes por ferramenta no sih). Nenhuma levantava erro:
 * cada uma devolvia um número plausível com o sentido trocado.
 *
 * - `compare_regions` com `compare_by: "region"` devolvia o ranking das UFs
 *   (o agrupamento por região era um TODO no código).
 * - `rank_csap_groups` com `limit` dividia pela soma das linhas devolvidas:
 *   com `limit: 5`, cinco grupos somavam 100%.
 * - `get_hospitalizations` com `limit` cortava pela ordem alfabética da
 *   dimensão e somava no `summary` só as linhas devolvidas — o schema sempre
 *   disse "recorte inteiro".
 * - a proveniência lia os anos de uma cópia própria que não conhecia
 *   `start_year`/`end_year` e fazia `Number([2022, 2023])` = NaN: consulta de
 *   dois anos ou mais saía com o registro de safra da série inteira.
 *
 * Cada teste compara a resposta com OUTRA chamada que já era certa (o modo UF
 * sem limite, os 19 grupos), e não com um número escrito à mão: o defeito era
 * de sentido, e só a comparação entre caminhos o vê.
 */

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import brazilRegions from "../src/data/brazil-regions.json" with { type: "json" };
import { yearsFromArgs } from "../src/provenance.js";
import { createServer } from "../src/server.js";

let cliente: Client;

beforeAll(async () => {
  const server = createServer();
  const [doCliente, doServidor] = InMemoryTransport.createLinkedPair();
  cliente = new Client({ name: "respostas-convincentes", version: "0.0.0" });
  await Promise.all([server.connect(doServidor), cliente.connect(doCliente)]);
});

afterAll(async () => {
  await cliente.close();
});

async function chamar(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await cliente.callTool({ name, arguments: args });
  expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
  return r.structuredContent as Record<string, unknown>;
}

type LinhaRanking = { uf: string; region?: string; region_name?: string; n_hospitalizations: number; deaths: number };

describe("compare_regions por região", () => {
  it("devolve as regiões, cada uma a soma das suas UFs", async () => {
    const porUf = (await chamar("compare_regions", { year: [2023], compare_by: "uf", limit: 27 })).ranking as LinhaRanking[];
    const porRegiao = (await chamar("compare_regions", { year: [2023], compare_by: "region" })).ranking as LinhaRanking[];

    // A fixture é um recorte de UFs: as regiões esperadas são as que têm UF nela.
    const esperadas = brazilRegions.regions.filter((r) => r.ufs.some((u) => porUf.some((l) => l.uf === u))).map((r) => r.code);
    expect(esperadas.length).toBeGreaterThan(1);
    expect(porRegiao.map((l) => l.region).sort()).toEqual(esperadas.sort());
    for (const l of porRegiao) {
      const ufs = l.uf.split(",");
      const soma = porUf.filter((u) => ufs.includes(u.uf)).reduce((a, u) => a + u.n_hospitalizations, 0);
      expect(l.n_hospitalizations).toBe(soma);
      expect(l.region_name).toBeTruthy();
    }
    const total = (rs: LinhaRanking[]) => rs.reduce((a, l) => a + l.n_hospitalizations, 0);
    expect(total(porRegiao)).toBe(total(porUf));
    // Ordem decrescente da métrica pedida.
    const ns = porRegiao.map((l) => l.n_hospitalizations);
    expect(ns).toEqual([...ns].sort((a, b) => b - a));
  });

  it("`limit` corta as regiões já ordenadas", async () => {
    const todas = (await chamar("compare_regions", { year: [2023], compare_by: "region" })).ranking as LinhaRanking[];
    const duas = (await chamar("compare_regions", { year: [2023], compare_by: "region", limit: 2 })).ranking as LinhaRanking[];
    expect(duas.map((l) => l.region)).toEqual(todas.slice(0, 2).map((l) => l.region));
  });

  it("por UF não muda: sem campos de região", async () => {
    const porUf = (await chamar("compare_regions", { year: [2023] })).ranking as LinhaRanking[];
    expect(porUf.length).toBeGreaterThan(1);
    for (const l of porUf) {
      expect(l.uf).toMatch(/^[A-Z]{2}$/);
      expect(l.region).toBeUndefined();
    }
  });
});

describe("rank_csap_groups com limit", () => {
  type Grupo = { csap_group: string; pct_of_total: number };
  it("o percentual é sobre todos os grupos, não sobre os mostrados", async () => {
    const todos = await chamar("rank_csap_groups", { year: [2023] });
    const cinco = await chamar("rank_csap_groups", { year: [2023], limit: 5 });
    const rTodos = todos.ranking as Grupo[];
    const rCinco = cinco.ranking as Grupo[];

    expect(rCinco).toHaveLength(5);
    expect(cinco.total_groups).toBe(5);
    expect(rCinco).toEqual(rTodos.slice(0, 5));
    const soma = rCinco.reduce((a, g) => a + g.pct_of_total, 0);
    expect(soma).toBeLessThan(99);
    expect(cinco.concentration).toEqual(todos.concentration);
  });
});

describe("get_hospitalizations com limit", () => {
  type Linha = { uf: string; n_hospitalizations: number };
  it("devolve as MAIORES linhas e o resumo do recorte inteiro", async () => {
    const tudo = await chamar("get_hospitalizations", { year: [2023], group_by: ["uf"] });
    const cinco = await chamar("get_hospitalizations", { year: [2023], group_by: ["uf"], limit: 5 });

    const maiores = [...(tudo.data as Linha[])].sort((a, b) => b.n_hospitalizations - a.n_hospitalizations).slice(0, 5);
    expect((cinco.data as Linha[]).map((l) => l.uf)).toEqual(maiores.map((l) => l.uf));

    const resumo = (r: Record<string, unknown>) => r.summary as Record<string, number>;
    for (const k of ["total_hospitalizations", "total_days", "total_value", "deaths", "hospital_mortality_rate"]) {
      expect(resumo(cinco)[k], k).toBe(resumo(tudo)[k]);
    }
    expect(resumo(cinco).records_returned).toBe(5);
  });

  it("sem limit, a ordem segue a dimensão (como antes)", async () => {
    const r = await chamar("get_hospitalizations", { year: [2023], group_by: ["uf"] });
    const ufs = (r.data as Linha[]).map((l) => l.uf);
    expect(ufs).toEqual([...ufs].sort());
  });
});

describe("anos da proveniência", () => {
  it("lê lista de anos e os dois pares de intervalo", () => {
    expect(yearsFromArgs({ year: [2022, 2023] })).toEqual([2022, 2023]);
    expect(yearsFromArgs({ start_year: 2021, end_year: 2023 })).toEqual([2021, 2022, 2023]);
    expect(yearsFromArgs({ year_start: 2010, year_end: 2011 })).toEqual([2010, 2011]);
    expect(yearsFromArgs({})).toEqual([]);
  });
});
