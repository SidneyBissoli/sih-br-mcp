/**
 * Canal LATERAL da medição de obtenção, lado da borda (src/obtencao.ts e
 * ../../src/obtencao.ts, 2.0.1): a borda manda um id interno ao contêiner,
 * lê `GET /_obtencao/<id>` DEPOIS de a resposta sair e grava a medição em
 * blob11/double4/double5. A resposta ao cliente não muda em nada.
 *
 * Dois dublês do contêiner:
 *  - `enlatado`: responde um SSE fixo em /mcp e uma medição fixa (ou falha) em
 *    /_obtencao/ — mede o que a borda faz com o que recebe;
 *  - `real`: o handler MCP do build da raiz (`../../dist`) rodando no escopo do
 *    id, com a rota interna de verdade — prova que o id atravessa o SDK até o
 *    `callTool` e volta pela rota, como em src/http.ts.
 */

import { CABECALHOS_MCP, comHost } from "@sbissoli/mcp-surface";
import { afterEach, describe, expect, it, vi } from "vitest";

type Modo = "enlatado" | "real";
type FalhaDaRota = "nenhuma" | "lanca" | "http500" | "lixo";

const estado = vi.hoisted(() => ({
  modo: "enlatado" as Modo,
  falha: "nenhuma" as FalhaDaRota,
  pedidos: [] as Request[],
  medicoes: [] as unknown[],
  respostasDaRota: [] as unknown[],
}));

const SSE_ENLATADO =
  'event: message\ndata: {"result":{"content":[{"type":"text","text":"{}"}],"structuredContent":{}},"jsonrpc":"2.0","id":7}\n\n';

vi.mock("@cloudflare/containers", async () => {
  const { createMcpHandler } = await import("@modelcontextprotocol/server");
  const { createServer } = await import("../../dist/server.js");
  const obt = await import("../../dist/obtencao.js");
  const handler = createMcpHandler(() => createServer(), { legacy: "stateless", responseMode: "sse" });
  const fetch = async (req: Request): Promise<Response> => {
    estado.pedidos.push(req);
    const caminho = new URL(req.url).pathname;
    if (caminho.startsWith(obt.OBTENCAO_ROTA)) {
      if (estado.modo === "real") {
        const corpo = obt.respostaDaRotaObtencao(caminho);
        estado.respostasDaRota.push(corpo);
        return Response.json(corpo);
      }
      if (estado.falha === "lanca") throw new Error("container caiu");
      if (estado.falha === "http500") return new Response("erro", { status: 500 });
      if (estado.falha === "lixo") return new Response("não é json", { status: 200 });
      return Response.json({ medicoes: estado.medicoes });
    }
    if (estado.modo === "real") {
      // O mesmo encaixe de src/http.ts (handleMcp).
      return obt.comPedido(obt.idDoCabecalho(req.headers.get(obt.OBTENCAO_HEADER)), () => handler.fetch(req));
    }
    return new Response(SSE_ENLATADO, {
      status: 200,
      headers: { "content-type": "text/event-stream", "x-do-container": "1" },
    });
  };
  return { Container: class {}, getContainer: () => ({ fetch }) };
});

// A borda repassa o corpo como STREAM; o Request do Node exige `duplex: "half"`.
const RequestDoNode = globalThis.Request;
vi.stubGlobal(
  "Request",
  class extends RequestDoNode {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init?.body instanceof ReadableStream ? ({ ...init, duplex: "half" } as RequestInit) : init);
    }
  },
);

const { default: worker } = await import("../src/index.js");
const { OBTENCAO_HEADER, casarObtencao, temToolCall } = await import("../src/obtencao.js");
type Env = import("../src/types.js").Env;

interface Ponto {
  blobs?: string[];
  doubles?: number[];
}

const HOST = "sih.sidneybissoli.com";
let ip = 0;

function montar() {
  const pontos: Ponto[] = [];
  const pendentes: Promise<unknown>[] = [];
  const env = {
    SIH: {} as Env["SIH"],
    ANALYTICS: { writeDataPoint: (p?: unknown) => void pontos.push(p as Ponto) } as AnalyticsEngineDataset,
  } as Env;
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void pendentes.push(p),
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return { pontos, pendentes, env, ctx };
}

async function chamar(corpo: unknown, extra: Record<string, string> = {}, caminho = "/mcp") {
  const m = montar();
  ip += 1;
  const res = await worker.fetch(
    comHost(
      new Request(`https://${HOST}${caminho}`, {
        method: "POST",
        headers: { ...CABECALHOS_MCP, "CF-Connecting-IP": `10.9.0.${ip}`, ...extra },
        body: JSON.stringify(corpo),
      }),
      HOST,
    ),
    m.env,
    m.ctx,
  );
  const texto = await res.text();
  await Promise.all(m.pendentes);
  return { res, texto, pontos: m.pontos };
}

const toolCall = (name: string, id = 7) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });
const pedidosMcp = () => estado.pedidos.filter((r) => new URL(r.url).pathname === "/mcp");
const pedidosObtencao = () => estado.pedidos.filter((r) => new URL(r.url).pathname.startsWith("/_obtencao/"));

afterEach(() => {
  estado.modo = "enlatado";
  estado.falha = "nenhuma";
  estado.pedidos = [];
  estado.medicoes = [];
  estado.respostasDaRota = [];
});

describe("borda: grava a medição buscada pelo canal lateral", () => {
  it("blob11/double4/double5 com a medição do contêiner", async () => {
    estado.medicoes = [{ tool: "get_icsap", retrieval: { requests: 2, attempts: 3, anomalies: [{ kind: "http_5xx", count: 1 }] } }];
    const { pontos } = await chamar(toolCall("get_icsap"));
    expect(pontos).toHaveLength(1);
    expect(pontos[0]!.blobs?.[0]).toBe("get_icsap");
    expect(pontos[0]!.blobs?.[10]).toBe("http_5xx:1");
    expect(pontos[0]!.doubles).toEqual([0, 0, 0, 2, 3]);
    // A busca usou o MESMO id que foi ao contêiner no pedido /mcp.
    const id = pedidosMcp()[0]!.headers.get(OBTENCAO_HEADER);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new URL(pedidosObtencao()[0]!.url).pathname).toBe(`/_obtencao/${id}`);
  });

  it.each(["lanca", "http500", "lixo"] as const)("falha da busca (%s) → \"\", 0, 0, sem lançar", async (falha) => {
    estado.falha = falha;
    const { res, pontos } = await chamar(toolCall("get_icsap"));
    expect(res.status).toBe(200);
    expect(pontos).toHaveLength(1);
    expect(pontos[0]!.blobs?.[10]).toBe("");
    expect(pontos[0]!.doubles?.slice(3)).toEqual([0, 0]);
  });

  it("sem tools/call: nenhum id ao contêiner e nenhuma busca", async () => {
    await chamar({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} });
    expect(pedidosMcp()[0]!.headers.get(OBTENCAO_HEADER)).toBeNull();
    expect(pedidosObtencao()).toHaveLength(0);
  });

  it("o cabeçalho do CLIENTE não vaza: o contêiner recebe o id da borda, ou nenhum", async () => {
    await chamar(toolCall("get_icsap"), { [OBTENCAO_HEADER]: "id-forjado" });
    const id = pedidosMcp()[0]!.headers.get(OBTENCAO_HEADER);
    expect(id).not.toBe("id-forjado");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    estado.pedidos = [];
    await chamar({ jsonrpc: "2.0", id: 8, method: "tools/list", params: {} }, { [OBTENCAO_HEADER]: "id-forjado" });
    expect(pedidosMcp()[0]!.headers.get(OBTENCAO_HEADER)).toBeNull();
  });

  it("/_obtencao/ não é alcançável do público: 404 na borda, sem tocar o contêiner", async () => {
    for (const caminho of ["/_obtencao/qualquer", "/_obtencao/", "/mcp/../_obtencao/x"]) {
      const m = montar();
      const res = await worker.fetch(
        comHost(new Request(`https://${HOST}${caminho}`, { method: "GET", headers: { "CF-Connecting-IP": "10.9.9.9" } }), HOST),
        m.env,
        m.ctx,
      );
      expect(res.status, caminho).toBe(404);
    }
    expect(estado.pedidos).toHaveLength(0);
  });

  it("a resposta ao cliente é a MESMA com e sem medição: corpo e cabeçalhos", async () => {
    estado.medicoes = [{ tool: "get_icsap", retrieval: { requests: 5, attempts: 9, anomalies: [{ kind: "timeout", count: 4 }] } }];
    const com = await chamar(toolCall("get_icsap"));
    estado.falha = "lanca";
    const sem = await chamar(toolCall("get_icsap"));
    expect(com.texto).toBe(SSE_ENLATADO);
    expect(com.texto).toBe(sem.texto);
    expect(com.res.status).toBe(sem.res.status);
    expect([...com.res.headers]).toEqual([...sem.res.headers]);
    for (const [k, v] of com.res.headers) {
      expect(k).not.toBe(OBTENCAO_HEADER);
      expect(v).not.toMatch(/timeout|attempts/);
    }
    // Só a telemetria difere.
    expect(com.pontos[0]!.doubles).toEqual([0, 0, 0, 5, 9]);
    expect(sem.pontos[0]!.doubles).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("ponta a ponta com o handler real do contêiner", () => {
  it("o id atravessa o SDK até o callTool; a rota devolve a medição uma vez e esvazia", async () => {
    estado.modo = "real";
    const { res, texto, pontos } = await chamar(toolCall("list_cid_chapters"));
    expect(res.status).toBe(200);
    expect(texto).toContain('"id":7');
    expect(texto).not.toContain("_obtencao");
    // Medição lida do contêiner: a tool não foi à rede → retrieval null → "", 0, 0;
    // e a rota foi chamada e devolveu a medição da tool (não lista vazia).
    expect(pontos[0]!.blobs?.[0]).toBe("list_cid_chapters");
    expect(pontos[0]!.doubles?.slice(3)).toEqual([0, 0]);
    expect(estado.respostasDaRota).toEqual([{ medicoes: [{ tool: "list_cid_chapters", retrieval: null }] }]);
    // A entrada já foi retirada pela borda: a segunda leitura vem vazia.
    const obt = await import("../../dist/obtencao.js");
    expect(obt.respostaDaRotaObtencao(new URL(pedidosObtencao()[0]!.url).pathname)).toEqual({ medicoes: [] });
  });
});

describe("peças puras", () => {
  it("temToolCall: só com tools/call, em lote ou não", () => {
    expect(temToolCall(toolCall("x"))).toBe(true);
    expect(temToolCall([{ method: "tools/list" }, toolCall("x")])).toBe(true);
    expect(temToolCall({ method: "tools/list" })).toBe(false);
    expect(temToolCall(undefined)).toBe(false);
  });

  it("casarObtencao: pelo nome e na ordem; protocolo e tool sem medição → null", () => {
    const r1 = { requests: 1, attempts: 1 };
    const r2 = { requests: 2, attempts: 2 };
    const msgs = [
      { nome: "initialize", cliente: "", id: "1" },
      { nome: "get_icsap", cliente: "", id: "2" },
      { nome: "get_icsap", cliente: "", id: "3" },
      { nome: "list_cid_chapters", cliente: "", id: "4" },
    ];
    expect(
      casarObtencao(msgs, [
        { tool: "get_icsap", retrieval: r1 },
        { tool: "get_icsap", retrieval: r2 },
      ]),
    ).toEqual([null, r1, r2, null]);
  });
});
