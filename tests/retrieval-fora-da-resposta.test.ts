/**
 * Tempo 2 do contrato de proveniência 2.0 (04/12/2026, decisão do dono): a
 * resposta leva só PROVENIÊNCIA. A medição de obtenção (`retrieval`: idas,
 * tentativas, anomalias) sai do `structuredContent`, do texto/rodapé e do
 * `_meta`, e chega à telemetria só pelo canal lateral (src/obtencao.ts →
 * blob11/double4/double5 na borda, decisão 61).
 *
 * No tempo 1 este arquivo provava o contrário (a chave seguia no fio, contrato
 * 1.x). Agora prova: contrato "2.0", nenhuma `retrieval` na resposta — nem
 * quando a chamada FOI à rede e teve anomalia — e a MESMA medição no registro
 * que a borda lê.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { comPedido, medirChamada, registroObtencaoParaTestes, retirarObtencao } from "../src/obtencao.js";
import { provenance, sihProvenance } from "../src/provenance.js";
import { callTool } from "../src/tools.js";
import { upstreamCall, upstreamIo, withUpstreamCall } from "../src/upstream.js";

type Fetch = typeof globalThis.fetch;

beforeAll(() => {
  upstreamIo.sleep = async () => {};
  upstreamIo.random = () => 0;
});
beforeEach(() => registroObtencaoParaTestes.limpar());
afterEach(() => vi.unstubAllGlobals());

describe("tempo 2 do contrato 2.0: a medição sai da resposta e fica na telemetria", () => {
  it("o servidor emite o contrato 2.0", () => {
    expect(provenance.contractVersion).toBe("2.0");
  });

  it("callTool de verdade: sem retrieval em structuredContent, texto e _meta", async () => {
    const r = await comPedido("t2-1", () => callTool("get_available_years", {}));
    expect(r.isError).not.toBe(true);
    const sc = r.structuredContent as { provenance: Record<string, unknown> };
    expect(sc.provenance).not.toHaveProperty("retrieval");
    const fio = JSON.stringify({ content: r.content, structuredContent: r.structuredContent, _meta: r._meta });
    expect(fio).not.toContain("retrieval");
    // A medição da chamada continua no registro lido pela borda.
    expect(retirarObtencao("t2-1")).toEqual([{ tool: "get_available_years", retrieval: null }]);
  });

  it("chamada que FOI à rede com anomalia: o bloco não a mostra (concise, detailed, rodapé), o registro a guarda", async () => {
    const respostas = [() => new Response("", { status: 503 }), () => new Response("x", { status: 200 })];
    const fetchFalso: Fetch = async () => respostas.shift()!();
    vi.stubGlobal("fetch", fetchFalso);

    const bloco = await comPedido("t2-2", () =>
      withUpstreamCall(() =>
        medirChamada("get_icsap", async () => {
          await upstreamCall().text("https://canal.test/sih/cubos/manifest.json");
          return sihProvenance([2023]);
        }),
      ),
    );

    expect(bloco.contract_version).toBe("2.0");
    // A medição entra no build (o canônico a tem) — é o render 2.0 que a deixa fora do fio.
    expect(bloco.retrieval).toMatchObject({ requests: 1, attempts: 2, unstable: true });
    expect(provenance.render(bloco, "concise")).not.toHaveProperty("retrieval");
    expect(provenance.render(bloco, "detailed")).not.toHaveProperty("retrieval");
    const rodape = provenance.footer(bloco);
    expect(rodape).not.toMatch(/retrieval|tentativa|anomalia|5xx/i);

    expect(retirarObtencao("t2-2")).toEqual([
      { tool: "get_icsap", retrieval: { requests: 1, attempts: 2, anomalies: [{ kind: "http_5xx", count: 1 }] } },
    ]);
  });
});
