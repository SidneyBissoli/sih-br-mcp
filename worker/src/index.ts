/**
 * Entrypoint do Worker de borda — instância do template de hosting da Fase 0
 * com UMA diferença: o /mcp não roda no isolate, é encaminhado ao Cloudflare
 * Container que executa dist/http.js (DuckDB nativo não roda em Workers).
 *
 * Fluxo por request: rotas públicas (landing, descoberta, /health, /status,
 * /metrics, server card, glama) → Host/Origin do /mcp (403) → Bearer auth
 * opcional → rate limit por cliente → proxy ao container, com telemetria por
 * chamada no Analytics Engine e no UsageTracker.
 */

import { getContainer } from "@cloudflare/containers";

import { SELF_ROUTE, recordMessage, sessionFromRequest, tagRequest } from "./analytics.js";
import { checkAuth } from "./auth.js";
import { getServerCard } from "./card.js";
import { CONTAINER_INSTANCE, HEALTH_PROBE_TIMEOUT_MS, SERVER_CONFIG } from "./config.js";
import { SihContainer, type ContainerProbe } from "./container.js";
import { discoveryResponseForPath } from "./discovery.js";
import { desfechosDoCorpo, resolveDesfecho, type Desfecho } from "./envelope.js";
import { ICON_PNG_BASE64 } from "./icon.js";
import { landingResponse } from "./landing.js";
import { COMPARATIVO_ROUTE, comparativoResponse } from "./comparativo.js";
import { logger } from "./logger.js";
import { buscarObtencao, casarObtencao, OBTENCAO_HEADER, temToolCall, type MedicaoRecebida } from "./obtencao.js";
import {
  corsHeaders,
  forwardedHeaders,
  isAllowedHost,
  isAllowedOrigin,
  messagesFromBody,
} from "./mcp-proxy.js";
import { checkRateLimit } from "./rate-limit.js";
import { buildStatus } from "./status.js";
import type { Env } from "./types.js";
import { createUsageRecorder, usageSnapshot, UsageTracker } from "./usage.js";

// O runtime instancia os Durable Objects a partir dos exports do entrypoint.
export { SihContainer, UsageTracker };

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function text(body: string, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain", ...extraHeaders } });
}

/** Stub do container único, ou undefined sem o binding (dev/testes). */
function sihStub(env: Env) {
  return env.SIH ? getContainer(env.SIH, CONTAINER_INSTANCE) : undefined;
}

/** Sonda o container para GET /health sem acordá-lo; nunca lança. */
async function probeContainer(env: Env): Promise<ContainerProbe | { container: "unbound" }> {
  const stub = sihStub(env);
  if (!stub) return { container: "unbound" };
  try {
    return await stub.probe(HEALTH_PROBE_TIMEOUT_MS);
  } catch (e) {
    return { container: "down", error: String(e) };
  }
}

// Decodificado uma vez por isolate; os bytes vivem em icon.ts (fonte única).
const ICON_PNG = Uint8Array.from(atob(ICON_PNG_BASE64), (c) => c.charCodeAt(0));

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const start = Date.now();
    const record = createUsageRecorder(env, ctx);

    // --- Rotas públicas, servidas antes de qualquer auth ---
    if (url.pathname === "/") return landingResponse();
    // A comparação com microdatasus e PySUS: a segunda página de conteúdo do
    // domínio (ação geo:sih-br-mcp, 02/11/2026; ver src/comparativo.ts).
    if (url.pathname === COMPARATIVO_ROUTE) return comparativoResponse();
    // O ícone declarado em server.json e no serverInfo do contêiner. Público e
    // ANTES de qualquer auth: quem o busca é o crawler do diretório e o
    // cliente MCP que renderiza o handshake, nunca um chamador autenticado.
    if (url.pathname === "/icon.png") {
      return new Response(ICON_PNG, {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
      });
    }
    // robots.txt, sitemap.xml e a chave do IndexNow vêm ANTES da auth: um
    // rastreador não tem credencial, e robots.txt atrás de Bearer é o mesmo que
    // não ter robots.txt.
    const descoberta = discoveryResponseForPath(url.pathname);
    if (descoberta) return descoberta;
    if (url.pathname === "/health") {
      // O Worker está de pé (200 sempre); o container é relatado, não exigido:
      // "asleep" é o estado normal fora do horário de uso e não é falha.
      const sonda = await probeContainer(env);
      return json({ status: "ok", ...sonda }, 200, { "Cache-Control": "no-store" });
    }
    if (url.pathname === "/status") {
      return json(buildStatus(env), 200, { "Cache-Control": "no-store" });
    }
    if (url.pathname === "/metrics") {
      const snap = await usageSnapshot(env);
      return json(snap ?? { aviso: "binding USAGE ausente — estatísticas de uso desativadas" });
    }

    // MCP server card para scanners de registry que o leem em vez do /mcp.
    if (url.pathname === "/.well-known/mcp/server-card.json") {
      const stub = sihStub(env);
      const card = await getServerCard(
        stub ? (req) => stub.fetch(req) : () => Promise.reject(new Error("binding SIH ausente")),
      );
      return new Response(card, { status: 200, headers: { "Content-Type": "application/json" } });
    }

    // Descritor de conector do Glama (descoberta de registry).
    if (url.pathname === "/.well-known/glama.json") {
      return json({
        $schema: "https://glama.ai/mcp/schemas/connector.json",
        maintainers: [{ email: SERVER_CONFIG.contactEmail }],
      });
    }

    // A rota privada do dono (SELF_ROUTE) serve EXATAMENTE a mesma coisa; o
    // que muda e o registro — tagRequest marca self por ela, ver
    // src/analytics.ts. O container continua recebendo /mcp: a separacao e
    // assunto da borda, e ele nao precisa saber que a rota existe.
    if (url.pathname !== SERVER_CONFIG.mcpRoute && url.pathname !== SELF_ROUTE) {
      return text("Not Found", 404);
    }

    // --- /mcp: Host e Origin ANTES de auth e rate limit (spec 2025-11-25) ---
    const origin = request.headers.get("Origin");
    if (!isAllowedHost(request.headers.get("Host"))) {
      logger.warn("host_rejected", { host: request.headers.get("Host") });
      return text("Forbidden: invalid Host header", 403);
    }
    if (!isAllowedOrigin(origin, request.headers.get("Host"), env.ALLOWED_ORIGIN)) {
      logger.warn("origin_rejected", { origin });
      return text("Forbidden: invalid Origin header", 403);
    }
    const cors = corsHeaders(origin);

    // Preflight CORS nunca carrega Authorization — respondido na borda, sem
    // acordar o container (o transporte do SDK não trata OPTIONS).
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (!["POST", "GET", "DELETE"].includes(request.method)) {
      return text("Method Not Allowed", 405, { Allow: "GET, POST, DELETE, OPTIONS", ...cors });
    }
    // DELETE encerra sessão, e não há sessão do lado do servidor: o container é
    // stateless. Os seis irmãos respondem 405 pelo handler do SDK; aqui o
    // container respondia 200 (conferido em 16/09/2026) — uniformizado na borda,
    // sem encaminhar. A especificação permite 405 a servidor que não encerra
    // sessões; o id emitido no initialize é só telemetria.
    if (request.method === "DELETE") {
      return json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, 405, {
        Allow: "GET, POST, OPTIONS",
        ...cors,
      });
    }

    const authResponse = await checkAuth(request, env.API_KEY);
    if (authResponse) {
      record("auth_failure", url.pathname);
      logger.warn("auth_failure", { method: request.method, path: url.pathname, status: authResponse.status });
      return authResponse;
    }

    const clientId = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const decision = checkRateLimit(clientId);
    if (!decision.allowed) {
      record("rate_limited", url.pathname);
      return text("Too Many Requests", 429, { "Retry-After": String(decision.retryAfterS), ...cors });
    }

    record("request", url.pathname);

    const stub = sihStub(env);
    if (!stub) {
      return json({ jsonrpc: "2.0", error: { code: -32603, message: "container binding unavailable" }, id: null }, 503, cors);
    }

    // Nome(s) a registrar na telemetria: lidos de uma CÓPIA do corpo, antes de
    // o stream original seguir para o container. Só o POST carrega JSON-RPC.
    const corpo = request.method === "POST" ? await request.clone().json().catch(() => undefined) : undefined;
    const mensagens = messagesFromBody(corpo);
    const nomes = mensagens.map((m) => m.nome);
    // Sessão: o container é stateless e não emite id; o Worker sorteia no
    // initialize e devolve no cabeçalho, e nas demais requisições lê o que o
    // cliente repetiu. Vai na telemetria (blob9). Ver src/analytics.ts.
    const sessao = sessionFromRequest(request, corpo);

    // Corpo em STREAM, sem bufferizar: a resposta é SSE e a série de 34 anos
    // leva ~30 s. Cabeçalhos por lista positiva (src/mcp-proxy.ts); o Host que
    // o container vê é o dele. `stub.fetch` acorda o container se preciso e
    // renova o relógio do sleepAfter.
    //
    // Canal lateral da obtenção (src/obtencao.ts): pedido com `tools/call`
    // leva um id sorteado AQUI no cabeçalho interno; o do cliente nunca passa
    // (`forwardedHeaders` é lista positiva, e o `delete` abaixo garante mesmo
    // que ela mude). O caminho do alvo é FIXO (mcpRoute): a rota interna
    // /_obtencao/ do contêiner não é alcançável de fora.
    const obtencaoId = temToolCall(corpo) ? crypto.randomUUID() : "";
    const cabecalhosAlvo = forwardedHeaders(request.headers);
    cabecalhosAlvo.delete(OBTENCAO_HEADER);
    if (obtencaoId) cabecalhosAlvo.set(OBTENCAO_HEADER, obtencaoId);
    const alvo = new Request(`http://container${SERVER_CONFIG.mcpRoute}${url.search}`, {
      method: request.method,
      headers: cabecalhosAlvo,
      body: request.method === "POST" ? request.body : null,
    });

    let upstream: Response;
    try {
      upstream = await stub.fetch(alvo);
    } catch (e) {
      logger.error("container_fetch_failed", { err: String(e) });
      upstream = json(
        { jsonrpc: "2.0", error: { code: -32603, message: "container unavailable" }, id: null },
        502,
      );
    }

    // Telemetria por chamada (Analytics Engine + UsageTracker). O desfecho sai
    // do ENVELOPE da resposta, não do HTTP do container: o protocolo MCP manda
    // escrever o erro dentro da mensagem e deixar o HTTP em 200, e era por isso
    // que 4 de 4 falhas viravam `ok` na série até 24/09/2026. O HTTP fica como
    // critério de RESERVA para a mensagem cujo desfecho não deu para ler.
    const tag = tagRequest(request, env.SELF_MARKER, sessao.id);
    const falhou = upstream.status >= 400;
    const grava = (desfechos: Map<string, Desfecho>, medicoes: readonly MedicaoRecebida[] = []): void => {
      // A medição de obtenção de cada tool, lida do contêiner pelo canal
      // lateral (src/obtencao.ts); sem ela (protocolo, busca falhou) → null.
      const obtencoes = casarObtencao(mensagens, medicoes);
      mensagens.forEach(({ nome, cliente, id }, i) => {
        const { erro, classe } = resolveDesfecho(id, desfechos, falhou);
        record("tool_call", nome);
        if (erro) record("tool_error", nome);
        recordMessage(env.ANALYTICS, nome, erro, tag, cliente, classe, obtencoes[i] ?? null);
      });
    };
    // Só depois de a resposta ter sido lida inteira (o contêiner já fechou as
    // tools) e só quando houve `tools/call`. Nunca lança.
    const medicoesDoPedido = (): Promise<MedicaoRecebida[]> =>
      obtencaoId ? buscarObtencao((req) => stub.fetch(req), obtencaoId) : Promise.resolve([]);

    // Repassa o corpo como stream (new Response(body) não consome) e acrescenta
    // o CORS resolvido na borda.
    const headers = new Headers(upstream.headers);
    if (sessao.nova) headers.set("Mcp-Session-Id", sessao.id);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);

    // Só TEIA o corpo quando há mensagem esperando resposta — o GET /mcp é um
    // stream de vida longa sem pedido a casar, e teá-lo prenderia o Worker nele.
    // O ramo de leitura corre em waitUntil, DEPOIS de a resposta ter saído: o
    // cliente continua recebendo no mesmo ritmo de antes.
    const esperaResposta = mensagens.some((m) => m.id !== "");
    let corpoDoCliente = upstream.body;
    if (esperaResposta && upstream.body) {
      const [paraCliente, paraLeitura] = upstream.body.tee();
      corpoDoCliente = paraCliente;
      ctx.waitUntil(
        desfechosDoCorpo(paraLeitura)
          .catch(() => new Map<string, Desfecho>())
          .then(async (desfechos) => grava(desfechos, await medicoesDoPedido()))
          .catch(() => undefined),
      );
    } else {
      grava(new Map());
    }
    const response = new Response(corpoDoCliente, { status: upstream.status, statusText: upstream.statusText, headers });

    logger.info("request", {
      method: request.method,
      path: url.pathname,
      status: response.status,
      tools: nomes,
      ms: Date.now() - start,
    });
    return response;
  },
} satisfies ExportedHandler<Env>;
