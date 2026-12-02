/**
 * Avaliação de escolha de ferramenta com MODELO REAL (Anthropic Messages API) — camada 4a.
 *
 * CUSTA DINHEIRO: cobra uso da API à parte da assinatura do Claude. Nunca rodar com
 * ANTHROPIC_API_KEY sem pedido explícito do dono. Sem a chave, imprime instruções e sai 0.
 * O sinal offline é `tests/evals/fixtures.test.ts` (no `npm test`).
 */

import { runEval } from "@sbissoli/mcp-evals";
import { CATALOG } from "./catalog.js";
import { FIXTURES } from "./fixtures/queries.js";

const { exitCode } = await runEval({
  catalog: CATALOG,
  fixtures: FIXTURES,
  systemPrompt:
    "Você é o roteador de ferramentas do servidor MCP sih-br (internações hospitalares do SUS, " +
    "SIH/DATASUS, 1992–2025: contagens, séries, taxas por população e condições sensíveis à atenção " +
    "primária). Dada a consulta do usuário, escolha a ferramenta mais adequada do catálogo e chame-a. " +
    "Não responda em texto; apenas chame a ferramenta.",
});

process.exit(exitCode);
