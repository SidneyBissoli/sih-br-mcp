/**
 * Camada 2 das quatro: todo caso de `tests/support/tool-cases.ts` pelo servidor real, com o cache
 * LIGADO contra o canal público de cubos (`data.sidneybissoli.com/sih/cubos/`, R2) — o código do
 * repositório sobre o dado de verdade. Roda no cron semanal (`tools-live.yml`) com
 * `INTEGRATION_TESTS=1`; pulada no `npm test`.
 *
 * Lendo um vermelho: o mesmo caso roda na camada 3 sobre a fixture congelada. Fixture verde + ao
 * vivo vermelho = o DADO publicado mudou (um rebuild dos cubos do healthbr-data) ou passou das
 * faixas do caso; fixture vermelha = o nosso código.
 *
 * A queda do CANAL não é defeito do produto: antes dos casos, uma sonda pede o manifesto; sem
 * resposta, a suíte inteira é pulada com `::warning title=Fonte indisponível` (a mesma anotação que o
 * painel do portfólio lê nos irmãos). Com o canal respondendo, todo vermelho conta.
 *
 * As variáveis vêm ANTES do `import()` do servidor: `src/cache.ts` e `src/db/duckdb.ts` as leem na
 * carga (o mesmo motivo de `tests/ano-ausente-frio.test.ts`). Pastas temporárias: o disco começa
 * frio e cada caso baixa só os anos e tipos de cubo que pede (2023: ~60 MB de causas, mais séries,
 * ICSAP e população).
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";

const LIVE = process.env.INTEGRATION_TESTS === "1" || process.env.INTEGRATION_TESTS === "true";

if (LIVE) {
  process.env.SIH_DATA_DIR = mkdtempSync(join(tmpdir(), "sih-vivo-dados-"));
  process.env.SIH_CACHE_DIR = mkdtempSync(join(tmpdir(), "sih-vivo-cache-"));
  process.env.SIH_CUBES_CACHE = "on";
  process.env.SIH_FRESHNESS_CHECK = "off";
}

const { CUBES_BASE_URL } = await import("../../src/cache.js");
const { chamarTool, fecharCliente } = await import("../support/chamar-tool.js");
const { TOOL_CASES } = await import("../support/tool-cases.js");

/** Download de um ano frio + a consulta: folga para o runner do GitHub. */
const TIMEOUT_CASO_MS = 300_000;

let canalNoAr = false;

beforeAll(async () => {
  if (!LIVE) return;
  try {
    const r = await fetch(`${CUBES_BASE_URL}manifest.json`, { method: "HEAD", signal: AbortSignal.timeout(20_000) });
    canalNoAr = r.ok;
    if (!r.ok) console.log(`::warning title=Fonte indisponível::canal de cubos respondeu ${r.status} — camada ao vivo pulada`);
  } catch (e) {
    console.log(`::warning title=Fonte indisponível::canal de cubos inalcançável (${e instanceof Error ? e.message : String(e)}) — camada ao vivo pulada`);
  }
});

afterAll(async () => {
  await fecharCliente();
});

describe.skipIf(!LIVE)("Camada 2 — toda tool contra o canal real de cubos, com conteúdo conferido", () => {
  for (const c of TOOL_CASES) {
    it(
      `${c.tool} — ${c.protege}`,
      async (ctx) => {
        if (!canalNoAr) ctx.skip();
        const r = await chamarTool(c.tool, c.args);
        c.check(r.estruturado, r.texto);
      },
      TIMEOUT_CASO_MS,
    );
  }
});
