/**
 * Canal LATERAL da medição de obtenção, do contêiner para a borda (2.0.1).
 *
 * O PROBLEMA. A medição (idas ao canal `sih/cubos/`, tentativas, anomalias —
 * o `retrieval` do coletor de `src/upstream.ts`) nasce AQUI, no contêiner, e a
 * telemetria mora no Worker de borda (`worker/src/analytics.ts`, posições fixas
 * blob11/double4/double5 da frota). A regra do contrato de proveniência 2.0 é
 * que o diagnóstico de obtenção NUNCA passa pela resposta ao usuário — nem
 * `structuredContent`, nem `content`, nem `_meta`, nem cabeçalho ou evento SSE
 * da resposta ao cliente. Então ele vai por FORA dela:
 *
 *  1. a borda sorteia um id por pedido que tem `tools/call` e o manda no
 *     cabeçalho interno `x-sih-obtencao-id` (o do cliente é descartado:
 *     `forwardedHeaders` é lista positiva, e a borda sobrescreve);
 *  2. `src/http.ts` roda o handler MCP dentro de `comPedido(id, …)`
 *     (AsyncLocalStorage); ao fechar cada chamada de tool, `medirChamada`
 *     (chamada por `callTool`, em src/tools.ts) lê `currentRetrieval()` ainda
 *     DENTRO do coletor — num `finally`, cobrindo sucesso, `isError` e
 *     exceção — e guarda `{ tool, retrieval }` neste registro em memória;
 *  3. depois que a resposta saiu, a borda pede `GET /_obtencao/<id>` pelo
 *     MESMO stub do contêiner; a rota devolve a lista e APAGA a entrada.
 *
 * A rota não é alcançável do público: o Worker só repassa ao contêiner
 * `SERVER_CONFIG.mcpRoute` (caminho fixo, `worker/src/index.ts`), e o contêiner
 * só fala com o Worker. Sem id (stdio, testes, warm-cache) nada é guardado.
 *
 * O registro é LIMITADO: TTL curto (a borda busca segundos depois da resposta;
 * o que ninguém buscou morre) e teto de entradas e de medições por entrada.
 */

import { AsyncLocalStorage } from "node:async_hooks";

import type { RetrievalInput } from "@sbissoli/mcp-provenance";

import { currentRetrieval } from "./upstream.js";

/** Cabeçalho interno borda → contêiner com o id do pedido. Igual em worker/src/obtencao.ts. */
export const OBTENCAO_HEADER = "x-sih-obtencao-id";

/** Prefixo da rota interna de leitura (fora de /mcp). Igual em worker/src/obtencao.ts. */
export const OBTENCAO_ROTA = "/_obtencao/";

/** Vida de uma entrada não buscada. */
export const OBTENCAO_TTL_MS = 60_000;

/** Teto de pedidos guardados ao mesmo tempo (o mais antigo sai primeiro). */
export const OBTENCAO_MAX_ENTRADAS = 500;

/** Teto de medições por pedido (lote JSON-RPC grande não incha o registro). */
export const OBTENCAO_MAX_MEDICOES = 50;

/** A medição de UMA chamada de tool: `retrieval` null = nada foi à rede. */
export interface MedicaoDeObtencao {
  tool: string;
  retrieval: RetrievalInput | null;
}

/** Só aceita id com cara de id (o UUID que a borda sorteia). */
const ID_VALIDO = /^[A-Za-z0-9-]{1,64}$/;

/** O id do cabeçalho, se válido; `undefined` em qualquer outro caso. */
export function idDoCabecalho(valor: string | string[] | null | undefined): string | undefined {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return typeof v === "string" && ID_VALIDO.test(v) ? v : undefined;
}

const pedidoAtual = new AsyncLocalStorage<string>();

/** Roda `fn` no escopo do pedido `id`; sem id, roda fora de qualquer escopo. */
export function comPedido<T>(id: string | undefined, fn: () => T): T {
  return id ? pedidoAtual.run(id, fn) : fn();
}

/** Relógio trocável nos testes. */
export const relogioObtencao = { agora: (): number => Date.now() };

interface Entrada {
  expiraEm: number;
  medicoes: MedicaoDeObtencao[];
}

// Map preserva a ordem de inserção: a primeira chave é a mais antiga.
const registro = new Map<string, Entrada>();

function podar(agora: number): void {
  for (const [id, e] of registro) {
    if (e.expiraEm <= agora) registro.delete(id);
  }
}

/** Guarda a medição de uma chamada no pedido corrente; sem pedido, não faz nada. */
export function registrarObtencao(tool: string, retrieval: RetrievalInput | null): void {
  const id = pedidoAtual.getStore();
  if (!id) return;
  const agora = relogioObtencao.agora();
  let entrada = registro.get(id);
  if (!entrada || entrada.expiraEm <= agora) {
    registro.delete(id);
    podar(agora);
    while (registro.size >= OBTENCAO_MAX_ENTRADAS) {
      const maisAntiga = registro.keys().next().value;
      if (maisAntiga === undefined) break;
      registro.delete(maisAntiga);
    }
    entrada = { expiraEm: agora + OBTENCAO_TTL_MS, medicoes: [] };
    registro.set(id, entrada);
  }
  if (entrada.medicoes.length < OBTENCAO_MAX_MEDICOES) entrada.medicoes.push({ tool, retrieval });
}

/** Lê UMA vez: devolve as medições do pedido e apaga a entrada. Inexistente ou vencida → []. */
export function retirarObtencao(id: string): MedicaoDeObtencao[] {
  const entrada = registro.get(id);
  registro.delete(id);
  if (!entrada || entrada.expiraEm <= relogioObtencao.agora()) return [];
  return entrada.medicoes;
}

/**
 * Corpo da rota `GET /_obtencao/<id>`, ou `null` se o caminho não é dela.
 * Id inválido responde lista vazia, como id desconhecido.
 */
export function respostaDaRotaObtencao(pathname: string): { medicoes: MedicaoDeObtencao[] } | null {
  if (!pathname.startsWith(OBTENCAO_ROTA)) return null;
  // Sem decodificar: o id válido só tem [A-Za-z0-9-], que a URL não escapa.
  const id = idDoCabecalho(pathname.slice(OBTENCAO_ROTA.length));
  return { medicoes: id ? retirarObtencao(id) : [] };
}

/**
 * Roda UMA chamada de tool e, ao fechar — sucesso, `isError` ou exceção —,
 * guarda a medição dela. Tem de rodar DENTRO do coletor (`withUpstreamCall`):
 * é lá que `currentRetrieval()` enxerga as idas da chamada.
 */
export async function medirChamada<T>(tool: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    try {
      registrarObtencao(tool, currentRetrieval());
    } catch {
      // Telemetria nunca derruba a chamada.
    }
  }
}

/** Só para testes: esvazia o registro e diz quantas entradas há. */
export const registroObtencaoParaTestes = {
  limpar: (): void => registro.clear(),
  tamanho: (): number => registro.size,
};
