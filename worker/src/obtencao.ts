/**
 * Lado da BORDA do canal lateral da medição de obtenção (2.0.1); o lado do
 * contêiner, com o porquê do desenho, está em `../../src/obtencao.ts`.
 *
 * Em uma linha: a borda sorteia um id por pedido com `tools/call`, manda-o ao
 * contêiner no cabeçalho interno `x-sih-obtencao-id` e, DEPOIS de a resposta
 * ter saído (em `waitUntil`), lê `GET /_obtencao/<id>` pelo mesmo stub — a
 * medição nunca passa pela resposta ao cliente. Falha da busca = "não mediu"
 * ("", 0, 0 na linha), sem lançar.
 */

import type { ObtencaoMedida } from "@sbissoli/mcp-telemetry";

import type { MensagemDoPedido } from "./mcp-proxy.js";

/** Cabeçalho interno borda → contêiner. Igual em src/obtencao.ts da raiz. */
export const OBTENCAO_HEADER = "x-sih-obtencao-id";

/** Rota interna do contêiner que devolve (e apaga) a medição do pedido. */
export const OBTENCAO_ROTA = "/_obtencao/";

/** Teto da espera pela leitura: é telemetria, corre depois da resposta. */
export const OBTENCAO_TIMEOUT_MS = 5_000;

/** Uma medição como o contêiner a devolve: `retrieval` null = nada foi à rede. */
export interface MedicaoRecebida {
  tool: string;
  retrieval: ObtencaoMedida | null;
}

/** O corpo JSON-RPC tem algum `tools/call`? (Só então vale sortear id e buscar.) */
export function temToolCall(body: unknown): boolean {
  const itens = Array.isArray(body) ? body : [body];
  return itens.some((i) => !!i && typeof i === "object" && (i as { method?: unknown }).method === "tools/call");
}

function numero(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/** Valida UMA medição; forma estranha vira `null` (não mediu), nunca lança. */
function medicaoValida(v: unknown): MedicaoRecebida | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { tool, retrieval } = v as { tool?: unknown; retrieval?: unknown };
  if (typeof tool !== "string") return undefined;
  if (!retrieval || typeof retrieval !== "object") return { tool, retrieval: null };
  const r = retrieval as { requests?: unknown; attempts?: unknown; anomalies?: unknown };
  const requests = numero(r.requests);
  const attempts = numero(r.attempts);
  if (requests === undefined || attempts === undefined) return { tool, retrieval: null };
  const anomalies = Array.isArray(r.anomalies)
    ? r.anomalies.flatMap((a) => {
        const { kind, count } = (a ?? {}) as { kind?: unknown; count?: unknown };
        const n = numero(count);
        return typeof kind === "string" && n !== undefined ? [{ kind, count: n }] : [];
      })
    : [];
  return { tool, retrieval: { requests, attempts, anomalies } };
}

/**
 * Busca a medição do pedido `id` no contêiner. Qualquer falha (contêiner fora,
 * HTTP não-2xx, corpo que não é a forma esperada, timeout) → `[]`.
 */
export async function buscarObtencao(
  fetcher: (req: Request) => Promise<Response>,
  id: string,
): Promise<MedicaoRecebida[]> {
  try {
    const res = await fetcher(
      new Request(`http://container${OBTENCAO_ROTA}${encodeURIComponent(id)}`, {
        method: "GET",
        signal: AbortSignal.timeout(OBTENCAO_TIMEOUT_MS),
      }),
    );
    if (!res.ok) return [];
    const corpo = (await res.json()) as { medicoes?: unknown };
    if (!Array.isArray(corpo?.medicoes)) return [];
    return corpo.medicoes.flatMap((m) => {
      const v = medicaoValida(m);
      return v ? [v] : [];
    });
  } catch {
    return [];
  }
}

/**
 * Casa cada mensagem do pedido com a medição dela, pelo NOME da tool e na
 * ordem (num lote — raro — duas chamadas à mesma tool casam na ordem em que o
 * contêiner as fechou). Mensagem sem medição (protocolo, ou a busca falhou) →
 * `null`, que a telemetria grava como "", 0, 0.
 */
export function casarObtencao(mensagens: readonly MensagemDoPedido[], medicoes: readonly MedicaoRecebida[]): Array<ObtencaoMedida | null> {
  const usadas = new Set<number>();
  return mensagens.map(({ nome }) => {
    const i = medicoes.findIndex((m, j) => !usadas.has(j) && m.tool === nome);
    if (i < 0) return null;
    usadas.add(i);
    return medicoes[i]!.retrieval;
  });
}
