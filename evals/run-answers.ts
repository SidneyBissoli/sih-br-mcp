/**
 * Runner da avaliação de respostas (camada 4b; perguntas em `answers.ts`).
 *
 *   npm run eval:answers                                     # produção
 *   npm run eval:answers -- --url http://localhost:8787/mcp
 *   npm run eval:answers -- --only a-taxa a-regioes
 *
 * O runner é do `@sbissoli/mcp-evals/answers`: cada pergunta é uma sessão `claude -p` que só vê este
 * servidor, na ASSINATURA do CLI logado (o runner tira ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN do
 * ambiente do filho). Rodada parcial (`--only`) se acrescenta ao relatório do dia
 * (`evals/results/answers-<data>.md`). Sai 1 se alguma pergunta falhar.
 */

import { passed, runAnswerEval } from "@sbissoli/mcp-evals/answers";
import { ANSWER_QUESTIONS } from "./answers.js";

const { outcomes, file } = await runAnswerEval({
  server: "sih",
  defaultUrl: "https://sih.sidneybissoli.com/mcp",
  questions: ANSWER_QUESTIONS,
});
const falhas = outcomes.filter((o) => !passed(o)).length;
console.log(`\n${outcomes.length - falhas}/${outcomes.length} passaram — ${file}`);
process.exit(falhas > 0 ? 1 : 0);
