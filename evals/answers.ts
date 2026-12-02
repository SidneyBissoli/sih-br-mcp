/**
 * Avaliação de RESPOSTAS (camada 4b): uma pergunta por ferramenta, feita a um modelo de verdade por
 * `claude -p` contra a produção, julgada pelos fatos que a resposta final tem de trazer (e não pode
 * trazer) — o runner é `@sbissoli/mcp-evals/answers` (`npm run eval:answers`, na assinatura).
 *
 * Todo fato foi lido em produção em 02/12/2026 (sih-br-mcp 1.9.0). As perguntas pedem dado do
 * passado que um modelo não sabe de memória, para a ferramenta ter de ser chamada.
 */

import type { AnswerQuestion } from "@sbissoli/mcp-evals/answers";

export type { AnswerQuestion };

export const ANSWER_QUESTIONS: AnswerQuestion[] = [
  { id: "a-anos", tool: "get_available_years", question: "De que ano a que ano este servidor tem internações do SIH, e em quais anos o diagnóstico vem em CID-9?", mustMatch: [/1992/, /2025/, /1997/], mustNotMatch: [/s[óo] (tem|h[áa]) (dados de )?2010/i] },
  { id: "a-capitulos", tool: "list_cid_chapters", question: "Pela tabela de capítulos da CID-10 deste servidor, qual capítulo vai de V01 a Y98 e como ele se chama?", mustMatch: [/\bXX\b/, /causas externas/i] },
  { id: "a-grupo", tool: "list_csap_groups", question: "Quais códigos CID-10 compõem o grupo g06 da lista brasileira de internações por condições sensíveis à atenção primária?", mustMatch: [/J13/, /J14/, /J18\.?1/] },
  { id: "a-classificar", tool: "classify_as_csap", question: "Pela Portaria 221/2008, os códigos J18.1, I10 e K35 são condições sensíveis à atenção primária? Se sim, de que grupo?", mustMatch: [/pneumonias? bacterianas?|g06/i, /hipertens|g09/i] },
  { id: "a-internacoes", tool: "get_hospitalizations", alsoOk: ["get_hospitalization_trends"], question: "Quantas internações pelo SUS houve em Roraima em 2023 (pela data de internação), segundo o SIH?", mustMatch: [/49[.,\s]?580/] },
  { id: "a-serie", tool: "get_hospitalization_trends", question: "Em que mês de 2023 Roraima teve mais internações pelo SUS, e quantas foram?", mustMatch: [/mar[çc]o/i, /5[.,\s]?130/] },
  { id: "a-taxa", tool: "get_hospitalization_rates", question: "Qual foi a taxa bruta de internação pelo SUS por 100 mil habitantes em Roraima em 2023?", mustMatch: [/7[.,\s]?131/] },
  { id: "a-regioes", tool: "compare_regions", alsoOk: ["get_hospitalizations"], question: "Qual região do Brasil teve mais internações pelo SUS em 2023, e quantas foram? Compare as cinco regiões.", mustMatch: [/Sudeste/, /5[.,\s]?251[.,\s]?298|5[,.]25 milh/i, /Centro-Oeste/] },
  { id: "a-icsap", tool: "get_icsap", question: "Quantas internações por pneumonias bacterianas (grupo g06 da lista de ICSAP) houve em Roraima em 2023?", mustMatch: [/2[.,\s]?810/] },
  { id: "a-indicador", tool: "get_icsap_indicators", alsoOk: ["get_icsap"], question: "Qual o percentual de internações por condições sensíveis à atenção primária em Roraima em 2023?", mustMatch: [/24[,.]7/] },
  { id: "a-ranking", tool: "rank_csap_groups", question: "Quais foram os três grupos de condições sensíveis à atenção primária com mais internações no Brasil em 2023, em ordem?", mustMatch: [/cerebrovascular/i, /rim|urin[áa]ri/i, /insufici[êe]ncia card[íi]aca/i] },
  { id: "a-tendencia", tool: "compare_icsap_trends", alsoOk: ["get_icsap_indicators"], question: "Compare o percentual de internações por condições sensíveis à atenção primária de Roraima e do Amapá em 2022 e 2023.", mustMatch: [/23[,.]7/, /24[,.]7/, /20[,.]2/, /15[,.](78|8)(?!\d)/] },
];
