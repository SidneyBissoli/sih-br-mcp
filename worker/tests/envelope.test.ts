/**
 * Leitura do envelope da resposta (src/envelope.ts) — o que separa "o
 * container devolveu 200" de "esta mensagem falhou, e por quê".
 *
 * Os corpos usados aqui são os MEDIDOS na produção em 24/09/2026, pela rota
 * privada do dono, e não inventados: recusa de esquema, ferramenta que não
 * existe, método que não existe, erro-mole (ausência como dado) e sucesso.
 * A regressão que importa é que o erro-mole continue valendo `ok`.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { recordMessage, type RequestTag } from "../src/analytics.js";
import { CLASSE_DO_ERRO_META } from "../src/call-shape.js";
import {
  LeitorDeEnvelope,
  MAX_EVENTO_BYTES,
  desfechoDaResposta,
  desfechosDoCorpo,
  resolveDesfecho,
  type Desfecho,
} from "../src/envelope.js";
import { messagesFromBody } from "../src/mcp-proxy.js";

/** Corpos SSE como o container do sih os escreve (uma linha `data:` por evento). */
const SSE = {
  recusaDeEsquema:
    'event: message\ndata: {"result":{"content":[{"type":"text","text":"Input validation error: Invalid arguments for tool get_hospitalizations: #: Property \\"year\\" does not match schema.; #/year: Instance type \\"string\\" is invalid. Expected \\"array\\"."}],"isError":true},"jsonrpc":"2.0","id":1}\n\n',
  toolInexistente:
    'event: message\ndata: {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Tool ferramenta_que_nao_existe not found"}}\n\n',
  metodoInexistente:
    'event: message\ndata: {"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}\n\n',
  erroMole:
    'event: message\ndata: {"result":{"content":[{"type":"text","text":"{\\"error\\": \\"Nenhum dos anos solicitados (1800) tem dados SIH disponíveis.\\"}"}]},"jsonrpc":"2.0","id":1}\n\n',
  sucesso: 'event: message\ndata: {"result":{"content":[{"type":"text","text":"{}"}]},"jsonrpc":"2.0","id":7}\n\n',
};

function ler(texto: string): Map<string, Desfecho> {
  const leitor = new LeitorDeEnvelope();
  leitor.push(texto);
  leitor.end();
  return leitor.desfechos;
}

describe("desfechoDaResposta — uma mensagem JSON-RPC", () => {
  it("isError: true é falha, e a classe sai da mensagem", () => {
    expect(
      desfechoDaResposta({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "Input validation error: Invalid arguments" }], isError: true },
      }),
    ).toEqual({ id: "1", desfecho: { erro: true, classe: "contrato" } });
  });

  it("erro JSON-RPC do protocolo é classificado pelo CÓDIGO, não pelo idioma da mensagem", () => {
    expect(desfechoDaResposta({ id: 1, error: { code: -32601, message: "Method not found" } })?.desfecho).toEqual({
      erro: true,
      classe: "contrato",
    });
    expect(desfechoDaResposta({ id: 1, error: { code: -32603, message: "qualquer coisa" } })?.desfecho).toEqual({
      erro: true,
      classe: "defeito",
    });
    // Código fora da faixa reservada cai na mensagem, como nos seis irmãos.
    expect(desfechoDaResposta({ id: 1, error: { code: -32000, message: "Tempo de resposta excedido" } })?.desfecho).toEqual(
      { erro: true, classe: "fonte" },
    );
  });

  it("id de texto também casa, e vira chave de texto", () => {
    expect(desfechoDaResposta({ id: "abc", result: {} })).toEqual({ id: "abc", desfecho: { erro: false, classe: "" } });
  });

  it("sem id, com id nulo, ou sem result e sem error, não há o que casar", () => {
    expect(desfechoDaResposta({ result: {} })).toBeNull();
    expect(desfechoDaResposta({ id: null, error: { code: -32700, message: "Parse error" } })).toBeNull();
    expect(desfechoDaResposta({ id: 1, method: "notifications/initialized" })).toBeNull();
    expect(desfechoDaResposta(null)).toBeNull();
    expect(desfechoDaResposta("texto")).toBeNull();
    expect(desfechoDaResposta([{ id: 1, result: {} }])).toBeNull();
  });
});

describe("classe pelo TIPO, em `_meta` (30/09/2026)", () => {
  // O texto que o container devolve quando o cubo não baixa com 403 — pela
  // frase, `outro`; o container manda a classe do `OrigemError` em `_meta`.
  const erro403 = (meta?: Record<string, unknown>) => ({
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: "Erro ao executar get_hospitalization_trends: https://data.sidneybissoli.com/sih/cubos/x.parquet: HTTP 403" }],
      isError: true,
      ...(meta ? { _meta: meta } : {}),
    },
  });

  it("sem `_meta`, a frase manda — e era `outro`, o defeito medido", () => {
    expect(desfechoDaResposta(erro403())?.desfecho).toEqual({ erro: true, classe: "outro" });
  });

  it("com a classe em `_meta`, ela vence a frase", () => {
    expect(desfechoDaResposta(erro403({ [CLASSE_DO_ERRO_META]: "fonte" }))?.desfecho).toEqual({
      erro: true,
      classe: "fonte",
    });
  });

  it("valor fora do vocabulário é ignorado: a frase continua sendo a reserva", () => {
    expect(desfechoDaResposta(erro403({ [CLASSE_DO_ERRO_META]: "qualquer" }))?.desfecho).toEqual({
      erro: true,
      classe: "outro",
    });
  });

  it("'Erro na query' do DuckDB: pela frase era `contrato` ('Invalid Input Error'); `defeito` em `_meta` vence", () => {
    // Texto medido em 30/09/2026 (tests/classe-do-erro.test.ts, Parquet que o
    // DuckDB recusa), encurtado; o container agora manda `defeito` (ErroInterno).
    const erroQuery = (meta?: Record<string, unknown>) => ({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: "Erro ao executar get_hospitalization_rates: Erro na query: Invalid Input Error: No magic bytes found at end of file '/x/pop_uf.parquet'\nSQL: SELECT 1",
          },
        ],
        isError: true,
        ...(meta ? { _meta: meta } : {}),
      },
    });
    expect(desfechoDaResposta(erroQuery())?.desfecho).toEqual({ erro: true, classe: "contrato" });
    expect(desfechoDaResposta(erroQuery({ [CLASSE_DO_ERRO_META]: "defeito" }))?.desfecho).toEqual({
      erro: true,
      classe: "defeito",
    });
  });

  it("a chave é a MESMA dos dois lados do fio (container e borda)", () => {
    const container = readFileSync(resolve(import.meta.dirname, "../../src/upstream.ts"), "utf8");
    expect(container).toContain(`export const CLASSE_DO_ERRO_META = "${CLASSE_DO_ERRO_META}";`);
  });
});

describe("LeitorDeEnvelope — corpos medidos na produção", () => {
  it("recusa de esquema: falha com classe contrato", () => {
    expect(ler(SSE.recusaDeEsquema).get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("ferramenta que não existe: falha com classe contrato", () => {
    expect(ler(SSE.toolInexistente).get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("método que não existe: falha com classe contrato", () => {
    expect(ler(SSE.metodoInexistente).get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("ERRO-MOLE continua sendo acerto: ausência respondida como dado não é falha", () => {
    // Seis ferramentas do sih respondem "não há dado para este ano" numa
    // resposta de SUCESSO (decisão 38). Contar isso como erro encheria a fila
    // de saúde de ferramentas que estão funcionando exatamente como desenhadas.
    expect(ler(SSE.erroMole).get("1")).toEqual({ erro: false, classe: "" });
  });

  it("sucesso comum é ok sem classe", () => {
    expect(ler(SSE.sucesso).get("7")).toEqual({ erro: false, classe: "" });
  });
});

describe("LeitorDeEnvelope — formatos e bordas do stream", () => {
  it("lê JSON cru, sem SSE (resposta direta do container)", () => {
    expect(ler('{"jsonrpc":"2.0","id":3,"error":{"code":-32602,"message":"Tool x not found"}}').get("3")).toEqual({
      erro: true,
      classe: "contrato",
    });
  });

  it("lote JSON-RPC: um desfecho por mensagem", () => {
    const d = ler(
      'data: [{"jsonrpc":"2.0","id":1,"result":{}},{"jsonrpc":"2.0","id":2,"error":{"code":-32601,"message":"Method not found"}}]\n\n',
    );
    expect(d.get("1")).toEqual({ erro: false, classe: "" });
    expect(d.get("2")).toEqual({ erro: true, classe: "contrato" });
  });

  it("evento partido em vários chunks, e linha sem o \\n final, ainda são lidos", () => {
    const leitor = new LeitorDeEnvelope();
    leitor.push('event: message\nda');
    leitor.push('ta: {"jsonrpc":"2.0","id":9,"err');
    leitor.push('or":{"code":-32601,"message":"Method not found"}}');
    leitor.end();
    expect(leitor.desfechos.get("9")).toEqual({ erro: true, classe: "contrato" });
  });

  it("várias linhas data: do mesmo evento são juntadas por \\n (formato SSE)", () => {
    const d = ler('data: {"jsonrpc":"2.0","id":4,\ndata: "result":{}}\n\n');
    expect(d.get("4")).toEqual({ erro: false, classe: "" });
  });

  it("CRLF e linhas de controle do SSE (event:, id:, retry:, comentário) não atrapalham", () => {
    const d = ler(
      ': ping\r\nevent: message\r\nid: 12\r\nretry: 3000\r\ndata: {"jsonrpc":"2.0","id":5,"result":{"isError":true,"content":[{"type":"text","text":"Ferramenta desconhecida: x"}]}}\r\n\r\n',
    );
    expect(d.get("5")).toEqual({ erro: true, classe: "contrato" });
  });

  it("stream cortado no meio de um JSON não inventa desfecho", () => {
    expect(ler('data: {"jsonrpc":"2.0","id":1,"result":{"isEr').size).toBe(0);
  });

  it("evento maior que o teto é descartado, e o EVENTO SEGUINTE continua sendo lido", () => {
    const gigante = "x".repeat(MAX_EVENTO_BYTES + 10);
    const d = ler(`data: {"texto":"${gigante}"}\n\n${SSE.toolInexistente}`);
    expect(d.get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("linha gigante SEM quebra não faz o buffer crescer com o corpo", () => {
    const leitor = new LeitorDeEnvelope();
    for (let i = 0; i < 40; i++) leitor.push("y".repeat(16 * 1024)); // 640 KiB numa linha só
    leitor.push("\n\n");
    leitor.push(SSE.metodoInexistente);
    leitor.end();
    expect(leitor.desfechos.get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("corpo sem nada de JSON-RPC não produz desfecho nenhum", () => {
    expect(ler("Internal Server Error").size).toBe(0);
    expect(ler("").size).toBe(0);
  });
});

describe("desfechosDoCorpo — leitura do stream", () => {
  function stream(pedacos: string[], falhaNoFim = false): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    let i = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i < pedacos.length) {
          controller.enqueue(enc.encode(pedacos[i++]));
          return;
        }
        if (falhaNoFim) controller.error(new Error("stream cortado"));
        else controller.close();
      },
    });
  }

  it("consome o stream inteiro e devolve os desfechos", async () => {
    const d = await desfechosDoCorpo(stream(["event: mes", "sage\n", SSE.toolInexistente.slice(14)]));
    expect(d.get("1")).toEqual({ erro: true, classe: "contrato" });
  });

  it("stream que ERRA no meio não lança: vale o que deu para ler", async () => {
    const d = await desfechosDoCorpo(stream([SSE.metodoInexistente, 'data: {"id":2,"resu'], true));
    expect(d.get("1")).toEqual({ erro: true, classe: "contrato" });
    expect(d.has("2")).toBe(false);
  });

  it("caracteres multibyte partidos entre dois chunks não corrompem o texto", async () => {
    // "não encontrado" com o ã cortado ao meio pelo limite do chunk.
    const enc = new TextEncoder();
    const corpo = 'data: {"jsonrpc":"2.0","id":6,"error":{"code":-32000,"message":"Ano não encontrado"}}\n\n';
    const bytes = enc.encode(corpo);
    const corte = corpo.indexOf("não") + 1 + 1; // no meio do ã (2 bytes)
    const s = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, corte));
        controller.enqueue(bytes.slice(corte));
        controller.close();
      },
    });
    expect((await desfechosDoCorpo(s)).get("6")).toEqual({ erro: true, classe: "nao_encontrado" });
  });
});

describe("resolveDesfecho — o critério de RESERVA", () => {
  const lido = new Map<string, Desfecho>([["1", { erro: true, classe: "contrato" }]]);

  it("o que o envelope disse vale sobre o HTTP", () => {
    expect(resolveDesfecho("1", lido, false)).toEqual({ erro: true, classe: "contrato" });
  });

  it("sem leitura, vale o HTTP do container — e a classe fica VAZIA, nunca inventada", () => {
    expect(resolveDesfecho("2", lido, true)).toEqual({ erro: true, classe: "" });
    expect(resolveDesfecho("2", lido, false)).toEqual({ erro: false, classe: "" });
  });

  it("notificação (sem id) nunca casa: vale o HTTP", () => {
    expect(resolveDesfecho("", lido, false)).toEqual({ erro: false, classe: "" });
  });
});

/**
 * O CIRCUITO FECHADO: pedido JSON-RPC de verdade + corpo de resposta de verdade,
 * em stream, até a linha que iria para o Analytics Engine. É o teste que prova
 * o conserto de 24/09/2026 — antes dele, `blobs[1]` era "ok" nos três primeiros
 * casos, porque o único critério era o HTTP do container, e ele era 200.
 */
describe("a linha que iria para o Analytics Engine", () => {
  const TAG: RequestTag = { self: true, country: "BR", asOrg: "Cloudflare", sessao: "s1" };

  interface DataPoint {
    indexes?: string[];
    blobs?: string[];
    doubles?: number[];
  }

  function coletor(): { pontos: DataPoint[]; ds: AnalyticsEngineDataset } {
    const pontos: DataPoint[] = [];
    return {
      pontos,
      ds: { writeDataPoint: (p?: unknown) => void pontos.push(p as DataPoint) } as AnalyticsEngineDataset,
    };
  }

  function corpo(texto: string): ReadableStream<Uint8Array> {
    const bytes = new TextEncoder().encode(texto);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        // Em dois pedaços, como o stream real chega.
        controller.enqueue(bytes.slice(0, Math.floor(bytes.length / 2)));
        controller.enqueue(bytes.slice(Math.floor(bytes.length / 2)));
        controller.close();
      },
    });
  }

  /** Repete o que o Worker faz em src/index.ts, sem as APIs do runtime. */
  async function linhas(pedido: unknown, resposta: string, statusHttp = 200): Promise<DataPoint[]> {
    const mensagens = messagesFromBody(pedido);
    const desfechos = await desfechosDoCorpo(corpo(resposta));
    const { pontos, ds } = coletor();
    for (const m of mensagens) {
      const { erro, classe } = resolveDesfecho(m.id, desfechos, statusHttp >= 400);
      recordMessage(ds, m.nome, erro, TAG, m.cliente, classe);
    }
    return pontos;
  }

  /** Uma linha só, e falha o teste se não for exatamente uma. */
  async function umaLinha(pedido: unknown, resposta: string, statusHttp = 200): Promise<DataPoint> {
    const pontos = await linhas(pedido, resposta, statusHttp);
    expect(pontos).toHaveLength(1);
    return pontos[0] as DataPoint;
  }

  const chamada = (nome: string, args: unknown = {}, id: unknown = 1) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: nome, arguments: args },
  });

  it("recusa de esquema, HTTP 200: error + classe contrato (antes era ok)", async () => {
    const linha = await umaLinha(chamada("get_hospitalizations", { year: "texto" }), SSE.recusaDeEsquema);
    expect(linha.blobs?.[0]).toBe("get_hospitalizations");
    expect(linha.blobs?.[1]).toBe("error");
    expect(linha.blobs?.[6]).toBe("contrato");
    expect(linha.doubles?.[0]).toBe(1);
  });

  it("ferramenta que não existe, HTTP 200: error + classe contrato (antes era ok)", async () => {
    const linha = await umaLinha(chamada("ferramenta_que_nao_existe"), SSE.toolInexistente);
    expect(linha.blobs?.[0]).toBe("ferramenta_que_nao_existe");
    expect(linha.blobs?.[1]).toBe("error");
    expect(linha.blobs?.[6]).toBe("contrato");
  });

  it("método que não existe, HTTP 200: error + classe contrato (antes era ok)", async () => {
    const linha = await umaLinha({ jsonrpc: "2.0", id: 1, method: "metodo/que/nao/existe" }, SSE.metodoInexistente);
    expect(linha.blobs?.[0]).toBe("metodo/que/nao/existe");
    expect(linha.blobs?.[1]).toBe("error");
  });

  it("ausência respondida como dado segue ok e SEM classe", async () => {
    const linha = await umaLinha(chamada("get_hospitalizations", { year: [1800] }), SSE.erroMole);
    expect(linha.blobs?.[1]).toBe("ok");
    expect(linha.blobs?.[6]).toBe("");
    expect(linha.doubles?.[0]).toBe(0);
  });

  it("chamada válida segue ok, e o resto da linha não muda", async () => {
    const linha = await umaLinha(chamada("get_available_years", {}, 7), SSE.sucesso);
    expect(linha.blobs?.[1]).toBe("ok");
    expect(linha.blobs?.[3]).toBe("self");
    expect(linha.blobs?.[4]).toBe("BR");
    expect(linha.blobs?.[5]).toBe("Cloudflare");
    expect(linha.blobs?.[8]).toBe("s1");
  });

  it("lote: cada mensagem recebe o desfecho DELA, não o do vizinho", async () => {
    const pontos = await linhas(
      [chamada("get_available_years", {}, 1), chamada("ferramenta_que_nao_existe", {}, 2)],
      'data: [{"jsonrpc":"2.0","id":1,"result":{}},{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"Tool ferramenta_que_nao_existe not found"}}]\n\n',
    );
    expect(pontos.map((p) => [p.blobs?.[0], p.blobs?.[1], p.blobs?.[6]])).toEqual([
      ["get_available_years", "ok", ""],
      ["ferramenta_que_nao_existe", "error", "contrato"],
    ]);
  });

  it("corpo ilegível com HTTP 5xx: continua error pelo critério de reserva, sem classe", async () => {
    const linha = await umaLinha(chamada("get_icsap"), "Internal Server Error", 502);
    expect(linha.blobs?.[1]).toBe("error");
    expect(linha.blobs?.[6]).toBe("");
  });

  it("notificação não tem resposta: fica com o HTTP, como sempre foi", async () => {
    const linha = await umaLinha({ jsonrpc: "2.0", method: "notifications/initialized" }, SSE.sucesso);
    expect(linha.blobs?.[0]).toBe("notifications/initialized");
    expect(linha.blobs?.[1]).toBe("ok");
  });

  // Diagnóstico de obtenção (contrato de proveniência 2.0): posições FIXAS
  // blob11/double4/double5 (`colunasDeObtencao` do @sbissoli/mcp-telemetry).
  it("medição de obtenção entregue → blob11/double4/double5 com ela; double2/3 = 0", () => {
    const { pontos, ds } = coletor();
    recordMessage(ds, "get_hospitalizations", false, TAG, "", "", {
      requests: 2,
      attempts: 4,
      anomalies: [
        { kind: "http_5xx", count: 1 },
        { kind: "timeout", count: 1 },
      ],
    });
    expect(pontos).toHaveLength(1);
    expect(pontos[0]!.blobs).toHaveLength(11);
    expect(pontos[0]!.blobs?.[10]).toBe("timeout:1,http_5xx:1"); // ordem do vocabulário
    expect(pontos[0]!.doubles).toEqual([0, 0, 0, 2, 4]);
  });

  it("a borda NÃO tira a medição do corpo da resposta, mesmo com o retrieval nela (tempo 1)", async () => {
    // A medição nasce no container e chega pelo canal LATERAL (src/obtencao.ts,
    // worker/tests/obtencao.test.ts); ler o corpo seria levar o dado pela
    // resposta, o que a 2.0 encerra. Sem o canal, uma resposta que foi à
    // origem, com retrieval {2, 3, http_5xx:1}, grava "não mediu".
    const resposta =
      'event: message\ndata: {"result":{"content":[{"type":"text","text":"{}"}],"structuredContent":{"provenance":{"retrieval":{"requests":2,"attempts":3,"anomalies":[{"kind":"http_5xx","count":1}],"unstable":true}}}},"jsonrpc":"2.0","id":9}\n\n';
    const linha = await umaLinha(chamada("get_hospitalizations", {}, 9), resposta);
    expect(linha.blobs?.[1]).toBe("ok");
    expect(linha.blobs?.[10]).toBe("");
    expect(linha.doubles).toEqual([0, 0, 0, 0, 0]);
  });

  it("linha de protocolo (não-tool) também grava \"\", 0, 0 nas posições novas", async () => {
    const linha = await umaLinha({ jsonrpc: "2.0", method: "notifications/initialized" }, SSE.sucesso);
    expect(linha.blobs?.[10]).toBe("");
    expect(linha.doubles?.slice(3)).toEqual([0, 0]);
  });
});
