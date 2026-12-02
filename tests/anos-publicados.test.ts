/**
 * `get_available_years.years` são os anos que as ferramentas RESPONDEM, não os
 * que estão no disco.
 *
 * Defeito medido em produção em 02/12/2026: o contêiner tinha baixado só o
 * cubo de 2010, e a ferramenta respondia `years: [2010]` e `data_range`
 * 2010–2010 — enquanto o canal publica 1992–2025 e qualquer ferramenta baixa o
 * ano pedido na hora. Um modelo leria "o SIH só tem 2010".
 *
 * Por isso o teste roda com o cache LIGADO, o disco VAZIO e um manifesto
 * injetado (a rede nunca é tocada: a porta "discard" recusa na hora, e o
 * sidecar que não baixa é só ressalva a menos). As variáveis vêm antes do
 * `import()` dinâmico pelo mesmo motivo de tests/ano-ausente-frio.test.ts.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.SIH_DATA_DIR = mkdtempSync(join(tmpdir(), "sih-anos-dados-"));
process.env.SIH_CACHE_DIR = mkdtempSync(join(tmpdir(), "sih-anos-cache-"));
process.env.SIH_CUBES_CACHE = "on";
process.env.SIH_FRESHNESS_CHECK = "off";
process.env.SIH_CUBES_BASE_URL = "http://127.0.0.1:9/";

const PUBLICADOS = [1998, 2010, 2023];

let cliente: Client;

beforeAll(async () => {
  const { setCubesManifestForTests } = await import("../src/cache.js");
  const excerto = JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures/sih/cubes-manifest-excerpt.json"), "utf8"));
  const arquivo = { name: "nunca-baixado.parquet", size_bytes: 0, sha256: "0".repeat(64) };
  const ano = {
    built_at: null,
    builder_version: null,
    records_in_cube: null,
    window_complete: null,
    ufs: null,
    manifest_last_updated: null,
    files: { causas: arquivo, series: arquivo, icsap: arquivo, provenance: arquivo },
  };
  setCubesManifestForTests({ ...excerto, years: Object.fromEntries(PUBLICADOS.map((y) => [String(y), ano])) });

  const { createServer } = await import("../src/server.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/server");
  const { Client } = await import("@modelcontextprotocol/client");
  const server = createServer();
  const [doCliente, doServidor] = InMemoryTransport.createLinkedPair();
  cliente = new Client({ name: "anos-publicados", version: "0.0.0" });
  await Promise.all([server.connect(doServidor), cliente.connect(doCliente)]);
});

afterAll(async () => {
  await cliente.close();
});

describe("get_available_years com o disco vazio", () => {
  it("lista os anos publicados no canal, e o cache à parte", async () => {
    const r = await cliente.callTool({ name: "get_available_years", arguments: {} });
    expect(r.isError).toBeFalsy();
    const s = r.structuredContent as {
      years: number[];
      data_range: { first_year?: number; last_year?: number; total_years: number };
      cubes_channel: { published_years: number[]; cached_years?: number[] };
    };
    expect(s.years).toEqual(PUBLICADOS);
    expect(s.data_range).toEqual({ first_year: 1998, last_year: 2023, total_years: 3 });
    expect(s.cubes_channel.published_years).toEqual(PUBLICADOS);
    expect(s.cubes_channel.cached_years).toEqual([]);
  });
});
