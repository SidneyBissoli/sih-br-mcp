/**
 * Consultas de escolha de ferramenta (camada 4a) — pt-BR, na persona de quem usa o servidor
 * (pesquisador de saúde coletiva, jornalista de dados, gestor do SUS). `expectedTools` = os
 * primeiros passos aceitáveis; mais de um só onde dois são defensáveis.
 *
 * Prefixo = área: `int-` (contagens e séries), `tax-` (taxas por população), `icsap-`, `ref-`
 * (tabelas de classificação), `meta-` (o que o canal tem). Os pares difíceis de propósito: contagem
 * × taxa, série × contagem por ano, % ICSAP de um lugar × ranking de grupos × série comparada,
 * listar grupo × classificar código.
 */

import type { EvalFixture } from "@sbissoli/mcp-evals";

export const FIXTURES: EvalFixture[] = [
  // ── internações ───────────────────────────────────────────────────────────
  { id: "int-01", query: "Quantas internações pelo SUS houve na Bahia em 2022, separadas por sexo?", expectedTools: ["get_hospitalizations"], note: "Contagem com recorte por dimensão." },
  { id: "int-02", query: "Quantas internações por doenças do aparelho respiratório (capítulo X) houve em São Paulo em 2023?", expectedTools: ["get_hospitalizations"], note: "Contagem filtrada por capítulo CID." },
  { id: "int-03", query: "Como evoluíram mês a mês as internações no Amazonas entre 2019 e 2021?", expectedTools: ["get_hospitalization_trends"], note: "Série mensal: trends, não contagem." },
  { id: "int-04", query: "Mostre a tendência anual de internações no Brasil de 2010 a 2024.", expectedTools: ["get_hospitalization_trends"], note: "Série anual longa." },
  { id: "int-05", query: "Quais as 5 UFs com mais óbitos hospitalares no SUS em 2023?", expectedTools: ["compare_regions", "get_hospitalizations"], note: "Ranking de UFs; get_hospitalizations com limit também resolve desde a 1.9.0." },
  { id: "int-06", query: "Compare as cinco regiões do país pelo número de internações em 2021.", expectedTools: ["compare_regions"], note: "Comparação por região." },
  { id: "int-07", query: "Quantas internações de mulheres pretas e pardas entre 20 e 39 anos houve em Minas Gerais em 2020?", expectedTools: ["get_hospitalizations"], note: "Filtros de raça, sexo e idade." },
  // ── taxas ─────────────────────────────────────────────────────────────────
  { id: "tax-01", query: "Qual a taxa de internação por 100 mil habitantes em cada UF em 2022?", expectedTools: ["get_hospitalization_rates"], note: "Taxa por população, não contagem." },
  { id: "tax-02", query: "Qual estado tem a maior taxa de internação por doenças circulatórias entre idosos em 2023?", expectedTools: ["get_hospitalization_rates"], note: "Taxa específica por idade e capítulo." },
  { id: "tax-03", query: "Calcule a taxa de internação por mil habitantes no Paraná em 1998.", expectedTools: ["get_hospitalization_rates"], note: "Taxa em outra base e ano antigo (população agregada)." },
  // ── ICSAP ─────────────────────────────────────────────────────────────────
  { id: "icsap-01", query: "Qual o percentual de internações por condições sensíveis à atenção primária no Ceará em 2023?", expectedTools: ["get_icsap_indicators", "get_icsap"], note: "% ICSAP de um lugar." },
  { id: "icsap-02", query: "Quais grupos de condições sensíveis à atenção primária mais internam no Brasil?", expectedTools: ["rank_csap_groups"], note: "Ranking dos 19 grupos." },
  { id: "icsap-03", query: "Compare a evolução do % de ICSAP entre Pernambuco e Bahia de 2015 a 2023.", expectedTools: ["compare_icsap_trends"], note: "Série comparada entre UFs." },
  { id: "icsap-04", query: "Quantas internações por diabetes sensíveis à atenção básica houve em Goiás em 2022?", expectedTools: ["get_icsap"], note: "Contagem de um grupo CSAP (g13)." },
  { id: "icsap-05", query: "O % de ICSAP caiu ou subiu em cada grupo de 2010 a 2020 no Brasil?", expectedTools: ["compare_icsap_trends"], note: "Série por grupo CSAP." },
  { id: "icsap-06", query: "Quais grupos de ICSAP custaram mais ao SUS em valor pago no Rio de Janeiro em 2023?", expectedTools: ["rank_csap_groups"], note: "Ranking por valor." },
  { id: "icsap-07", query: "Me dê o % de internações evitáveis pela atenção primária no município 355030 em 2022.", expectedTools: ["get_icsap_indicators", "get_icsap"], note: "Indicador por município." },
  // ── referência ────────────────────────────────────────────────────────────
  { id: "ref-01", query: "O código CID-10 J45 é uma condição sensível à atenção primária?", expectedTools: ["classify_as_csap"], note: "Classificar código." },
  { id: "ref-02", query: "Quais diagnósticos fazem parte do grupo de hipertensão na lista brasileira de ICSAP?", expectedTools: ["list_csap_groups"], note: "Conteúdo de um grupo." },
  { id: "ref-03", query: "Liste os 19 grupos da lista brasileira de condições sensíveis à atenção primária.", expectedTools: ["list_csap_groups"], note: "Lista dos grupos." },
  { id: "ref-04", query: "Qual capítulo da CID-10 cobre as lesões e envenenamentos, e qual a faixa de códigos?", expectedTools: ["list_cid_chapters"], note: "Capítulos da CID-10." },
  { id: "ref-05", query: "Classifique estes códigos como CSAP ou não: A09, N39.0, K35 e E11.", expectedTools: ["classify_as_csap"], note: "Classificação em lote." },
  // ── metadados ─────────────────────────────────────────────────────────────
  { id: "meta-01", query: "De que anos o servidor tem dados de internação do SIH e a partir de quando há raça/cor?", expectedTools: ["get_available_years"], note: "Cobertura temporal." },
  { id: "meta-02", query: "Os dados de internação de 2025 já estão completos ou ainda podem mudar?", expectedTools: ["get_available_years"], note: "Frescor e janela dos cubos." },
];
