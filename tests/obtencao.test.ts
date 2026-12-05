/**
 * Canal LATERAL da medição de obtenção (src/obtencao.ts, 2.0.1): o contêiner
 * guarda, por pedido da borda, a medição de cada chamada de tool, e a borda a
 * lê UMA vez por `GET /_obtencao/<id>` — nunca pela resposta ao usuário.
 *
 * Sem rede: `globalThis.fetch` é dublado por `Response` de verdade, como em
 * tests/upstream.test.ts, e o backoff é calado por `upstreamIo.sleep`.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  comPedido,
  idDoCabecalho,
  medirChamada,
  OBTENCAO_MAX_ENTRADAS,
  OBTENCAO_MAX_MEDICOES,
  OBTENCAO_TTL_MS,
  registrarObtencao,
  registroObtencaoParaTestes,
  relogioObtencao,
  respostaDaRotaObtencao,
  retirarObtencao,
} from "../src/obtencao.js";
import { callTool } from "../src/tools.js";
import { upstreamCall, upstreamIo, withUpstreamCall } from "../src/upstream.js";

type Fetch = typeof globalThis.fetch;

function dublar(respostas: Array<() => Response>): void {
  const fetchFalso: Fetch = async (input) => {
    const proxima = respostas.shift();
    if (!proxima) throw new Error(`dublê sem resposta para ${String(input)}`);
    return proxima();
  };
  vi.stubGlobal("fetch", fetchFalso);
}
const ok = () => () => new Response("x", { status: 200 });
const status = (code: number) => () => new Response("", { status: code });

const agoraReal = relogioObtencao.agora;

beforeAll(() => {
  upstreamIo.sleep = async () => {};
  upstreamIo.random = () => 0;
});

beforeEach(() => registroObtencaoParaTestes.limpar());

afterEach(() => {
  vi.unstubAllGlobals();
  relogioObtencao.agora = agoraReal;
});

describe("registro em memória", () => {
  it("sem pedido (stdio, testes, warm-cache) não guarda nada", () => {
    registrarObtencao("get_icsap", { requests: 1, attempts: 1 });
    expect(registroObtencaoParaTestes.tamanho()).toBe(0);
  });

  it("guarda por pedido, na ordem; a leitura é única", () => {
    comPedido("p-1", () => {
      registrarObtencao("get_icsap", { requests: 1, attempts: 2, anomalies: [{ kind: "http_5xx", count: 1 }] });
      registrarObtencao("list_cid_chapters", null);
    });
    comPedido("p-2", () => registrarObtencao("get_hospitalizations", null));
    expect(retirarObtencao("p-1")).toEqual([
      { tool: "get_icsap", retrieval: { requests: 1, attempts: 2, anomalies: [{ kind: "http_5xx", count: 1 }] } },
      { tool: "list_cid_chapters", retrieval: null },
    ]);
    expect(retirarObtencao("p-1")).toEqual([]);
    expect(retirarObtencao("p-2")).toEqual([{ tool: "get_hospitalizations", retrieval: null }]);
    expect(registroObtencaoParaTestes.tamanho()).toBe(0);
  });

  it("TTL: o que ninguém buscou em 60 s morre", () => {
    let t = 1_000_000;
    relogioObtencao.agora = () => t;
    comPedido("velho", () => registrarObtencao("get_icsap", null));
    t += OBTENCAO_TTL_MS;
    expect(retirarObtencao("velho")).toEqual([]);
    // E é podado quando outro pedido entra.
    comPedido("velho2", () => registrarObtencao("get_icsap", null));
    t += OBTENCAO_TTL_MS;
    comPedido("novo", () => registrarObtencao("get_icsap", null));
    expect(registroObtencaoParaTestes.tamanho()).toBe(1);
  });

  it("teto de entradas: o mais antigo sai primeiro", () => {
    for (let i = 0; i <= OBTENCAO_MAX_ENTRADAS; i++) comPedido(`p${i}`, () => registrarObtencao("get_icsap", null));
    expect(registroObtencaoParaTestes.tamanho()).toBe(OBTENCAO_MAX_ENTRADAS);
    expect(retirarObtencao("p0")).toEqual([]);
    expect(retirarObtencao(`p${OBTENCAO_MAX_ENTRADAS}`)).toHaveLength(1);
  });

  it("teto de medições por pedido", () => {
    comPedido("lote", () => {
      for (let i = 0; i < OBTENCAO_MAX_MEDICOES + 10; i++) registrarObtencao("get_icsap", null);
    });
    expect(retirarObtencao("lote")).toHaveLength(OBTENCAO_MAX_MEDICOES);
  });
});

describe("rota interna GET /_obtencao/<id>", () => {
  it("devolve e apaga; inexistente ou id inválido → lista vazia; outro caminho → null", () => {
    comPedido("abc-123", () => registrarObtencao("get_icsap", null));
    expect(respostaDaRotaObtencao("/_obtencao/abc-123")).toEqual({ medicoes: [{ tool: "get_icsap", retrieval: null }] });
    expect(respostaDaRotaObtencao("/_obtencao/abc-123")).toEqual({ medicoes: [] });
    expect(respostaDaRotaObtencao("/_obtencao/")).toEqual({ medicoes: [] });
    expect(respostaDaRotaObtencao("/_obtencao/%3Cscript%3E")).toEqual({ medicoes: [] });
    expect(respostaDaRotaObtencao("/mcp")).toBeNull();
    expect(respostaDaRotaObtencao("/healthz")).toBeNull();
  });

  it("o cabeçalho só vale com cara de id", () => {
    expect(idDoCabecalho("6f1c2a3e-9b7d-4c1e-8a2f-0123456789ab")).toBe("6f1c2a3e-9b7d-4c1e-8a2f-0123456789ab");
    expect(idDoCabecalho(["a-1", "b"])).toBe("a-1");
    expect(idDoCabecalho(undefined)).toBeUndefined();
    expect(idDoCabecalho("")).toBeUndefined();
    expect(idDoCabecalho("tem espaço")).toBeUndefined();
    expect(idDoCabecalho("x".repeat(65))).toBeUndefined();
  });
});

describe("medição capturada ao fechar a chamada (dentro do coletor)", () => {
  // O mesmo encaixe de `callTool`: withUpstreamCall → medirChamada → a tool.
  const chamar = <T>(fn: () => Promise<T>) => withUpstreamCall(() => medirChamada("get_icsap", fn));

  it("sucesso que foi à rede, com uma anomalia superada", async () => {
    dublar([status(503), ok()]);
    await comPedido("s1", () => chamar(async () => upstreamCall().text("https://canal.test/a")));
    expect(retirarObtencao("s1")).toEqual([
      { tool: "get_icsap", retrieval: { requests: 1, attempts: 2, anomalies: [{ kind: "http_5xx", count: 1 }] } },
    ]);
  });

  it("resultado isError (a tool engoliu a falha) também é medido", async () => {
    dublar([status(503), status(503), status(503)]);
    const r = await comPedido("s2", () =>
      chamar(async () => {
        try {
          await upstreamCall().text("https://canal.test/b");
          return { isError: false };
        } catch {
          return { isError: true };
        }
      }),
    );
    expect(r).toEqual({ isError: true });
    const [m] = retirarObtencao("s2");
    expect(m?.tool).toBe("get_icsap");
    expect(m?.retrieval).toMatchObject({ requests: 1, attempts: 3 });
  });

  it("exceção: a medição é guardada e a exceção segue", async () => {
    dublar([ok()]);
    await expect(
      comPedido("s3", () =>
        chamar(async () => {
          await upstreamCall().text("https://canal.test/c");
          throw new Error("estourou depois da ida");
        }),
      ),
    ).rejects.toThrow("estourou depois da ida");
    expect(retirarObtencao("s3")).toEqual([{ tool: "get_icsap", retrieval: { requests: 1, attempts: 1, anomalies: [] } }]);
  });

  it("nada foi à rede → retrieval null", async () => {
    await comPedido("s4", () => chamar(async () => "disco"));
    expect(retirarObtencao("s4")).toEqual([{ tool: "get_icsap", retrieval: null }]);
  });
});

describe("callTool de verdade (fixture, cache desligado)", () => {
  it("registra a medição da tool e a resposta é IDÊNTICA com e sem o canal", async () => {
    const sem = await callTool("get_available_years", {});
    const com = await comPedido("ct-1", () => callTool("get_available_years", {}));
    expect(com).toEqual(sem);
    expect(JSON.stringify(com)).not.toContain("ct-1");
    expect(retirarObtencao("ct-1")).toEqual([{ tool: "get_available_years", retrieval: null }]);
  });

  it("erro de contrato (isError) também deixa a medição", async () => {
    const r = await comPedido("ct-2", () => callTool("ferramenta_que_nao_existe", {}));
    expect(r.isError).toBe(true);
    expect(retirarObtencao("ct-2")).toEqual([{ tool: "ferramenta_que_nao_existe", retrieval: null }]);
  });
});
