# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versões seguem
o `package.json`, espelhado à mão em `server.json` (raiz e `packages[0]`) e em
`lhm.plugin.json` — este repositório não tem hook `version`, e o `publish.yml` reprova
se divergirem. Uma versão = uma tag `v*`, que dispara a publicação no npm
(`sih-br-mcp`, runtime stdio) e no MCP Registry e o deploy do contêiner em
`https://sih.sidneybissoli.com/mcp`.

**Este arquivo foi reconstruído em 2026-10-08**, porque o repositório não tinha
changelog até então. Fontes: as tags `v*`, as notas das releases do GitHub, as datas
de publicação do npm (`npm view sih-br-mcp time`, que dão a data de cada seção, em UTC) e os
commits de cada intervalo entre tags; o porquê vem das decisões numeradas do
`CONTEXT.md` quando o commit é curto. As 28 versões do npm (0.12.0 a 1.4.2) têm tag;
não há versão no npm anterior à 0.12.0. As versões 0.9.0 a 0.11.0 e a 0.13.0 foram
numeradas no código e nunca publicadas: o trabalho delas está na versão publicada
seguinte. Não tinham release no GitHub em 08/10/2026 (só tag e npm): 0.15.5, 0.15.6,
0.15.7, 0.16.0 e 1.4.2. As tags `cubes-AAAAMMDD-HHMM` (06 a 08/09/2026) marcam reconstruções dos cubos
de dados pelo `rebuild-cubes.yml`, antes de o produtor migrar para o healthbr-data na
0.11.0 — são publicações de dados, não do servidor.

## [Unreleased]

## [2.2.0] — 2026-12-17

### Added

- **`annotations.title` nas 12 ferramentas**, igual ao `title` de cada uma. O Claude Connectors Directory lê o título de exibição ali (política do diretório, item 5E) e listaria as 12 como "Missing title annotation". Vem da peça comum (`@sbissoli/mcp-surface/anotacoes`, 0.8.0), não de cópia local; `tests/anotacoes.test.ts` prova pelo `tools/list` com forma de cliente. `@sbissoli/mcp-surface` passa de `devDependencies` a `dependencies`, porque o contêiner e o `npx` importam o caminho em runtime.
- **`PRIVACY.md`**, a partir do modelo comum (`templates/privacy` do mcp-br-commons): o que a telemetria da borda grava (ferramenta, desfecho e classe do erro, país e organização da rede, idas ao canal de dados), sem IP nem conteúdo de consulta. O que se grava não mudou; o repositório não tinha política.

### Changed

- **Sentinela dos `overrides` do npm**, pela peça comum (`@sbissoli/mcp-tool-tests` 0.6.0, `suiteDosOverrides`): o teste `overrides-sentinela.test.ts` reprova, dizendo qual remover, quando o terceiro consertou e um override ficou redundante, ou ninguém mais puxa a dependência. Todo remendo de terceiro passa a ter quem avise que pode sair (pedido do dono, 05/12/2026).

## [2.1.0] — 2026-12-04

Liga o contrato de proveniência 2.0 (tempo 2; decisão do dono de 04/12/2026): a resposta
ao usuário leva só proveniência. A medição de obtenção (`retrieval`: idas ao canal
sih/cubos/, tentativas e anomalias) sai da resposta e fica só na telemetria da borda
(`blob11`/`double4`/`double5`), aonde já chegava pelo canal lateral da 2.0.1.

### Alterado

- `src/provenance.ts`: `contractVersion` `"1.3"` → `"2.0"`. Com a
  `@sbissoli/mcp-provenance` 0.5.0, o bloco deixa de emitir `retrieval` no `concise`, no
  `detailed` e no rodapé; `contract_version` passa a `"2.0"`. As demais chaves (`revision`,
  `notices`, `derived`/`derivation_note`) seguem iguais. MINOR, não major: a chave removida
  já era declarada opcional no `outputSchema` desde a 2.0.0 (tempo 1).
- `src/output-schemas.ts`: a descrição do bloco de proveniência não cita mais "diagnóstico de
  origem", e `retrieval` fica com a forma e a descrição do pacote (declarada, não exigida),
  sem a descrição própria que a apresentava como parte da resposta. README/LEIA-ME
  dizem contrato 2.0.
- Testes: `tests/retrieval-tempo1.test.ts` virou `tests/retrieval-fora-da-resposta.test.ts`
  e prova o contrário do tempo 1 — sem `retrieval` em `structuredContent`, texto e `_meta`,
  mesmo numa chamada que foi à rede com anomalia, e a mesma medição no registro que a borda
  lê. `tests/revisao.test.ts` confere o contrato `"2.0"`. Golden regravado: só sai
  `retrieval` e muda a versão na citação; `baselines/surface-stdio.json`, `surface.lock.json`,
  `server.json` e `lhm.plugin.json` regravados pelos scripts.

## [2.0.1] — 2026-12-04

A medição de obtenção chega à telemetria da borda por um canal LATERAL, sem passar pela
resposta ao usuário (regra do dono para o contrato de proveniência 2.0: nem
`structuredContent`, nem `content`, nem `_meta`, nem cabeçalho ou evento SSE da resposta ao
cliente). A superfície MCP e o fio não mudam (trava e golden iguais, salvo a versão na
citação).

### Acrescentado

- Contêiner (`src/obtencao.ts`): `callTool` fecha cada chamada por `medirChamada`, que lê
  `currentRetrieval()` ainda dentro do coletor, num `finally` (sucesso, `isError` e
  exceção), e guarda `{ tool, retrieval }` num registro em memória sob o id do pedido
  (AsyncLocalStorage aberto por `src/http.ts` a partir do cabeçalho interno
  `x-sih-obtencao-id`). Registro com TTL de 60 s, teto de 500 pedidos e de 50 medições por
  pedido; sem id (stdio, testes) nada é guardado. Rota interna `GET /_obtencao/<id>`, fora
  de `/mcp`, que devolve a lista e apaga a entrada.
- Borda (`worker/src/obtencao.ts`, `worker/src/index.ts`): pedido com `tools/call` ganha um
  id sorteado (`crypto.randomUUID()`) no cabeçalho interno — o que vier do cliente é
  descartado —; depois de a resposta ter saído (em `waitUntil`), a borda lê
  `/_obtencao/<id>` pelo mesmo stub e grava `blob11`/`double4`/`double5` de cada tool,
  casada pelo nome e na ordem. Falha da leitura = `""`, 0, 0, sem lançar. A rota interna não
  é alcançável de fora: o Worker só repassa ao contêiner o caminho fixo `/mcp`.

## [2.0.0] — 2026-12-04

Tempo 1 do contrato de proveniência 2.0 (decisão do dono, 04/12/2026): a resposta ao
usuário leva só proveniência, e a dificuldade de obtenção (idas, tentativas, anomalias — o
bloco `retrieval`) passa a ser assunto de quem mantém o servidor, na telemetria. Nesta
versão **o fio não muda**: o servidor segue emitindo o contrato 1.3, com `retrieval` em toda
resposta (golden idêntico, salvo a versão na citação).

### Mudou (quebra no schema, não no fio)

- Sobe para as bibliotecas do contrato 2.0: `@sbissoli/mcp-provenance` ^0.5.0 e
  `@sbissoli/mcp-upstream` ^0.5.3. O `outputSchema` das 12 ferramentas passa a declarar
  `provenance.retrieval` **sem exigir** (e a descrição da variante objeto deixa de dizer
  "unstable=true pede ao agente…"). É **major** porque um cliente que valida deixa de ter
  `retrieval` garantido — a trava de superfície (`quebrasDeContrato` do
  `@sbissoli/mcp-surface`) classifica isso como quebra, com razão. É o que prepara o tempo 2:
  conector com o schema novo guardado aceita a resposta sem a chave quando o servidor ligar
  `contractVersion: "2.0"`.

### Acrescentado

- Telemetria da borda (`worker/src/analytics.ts`): a linha do Analytics Engine ganha as
  posições fixas do diagnóstico de obtenção da frota (`colunasDeObtencao` do
  `@sbissoli/mcp-telemetry` ^0.2.0): `blob11` = anomalias superadas, `double4` = idas à
  origem, `double5` = tentativas; `double2`/`double3` = 0 (cache não medido aqui). A
  medição nasce no contêiner (a ida ao canal `sih/cubos/` do healthbr-data,
  `src/upstream.ts`) e a borda não a lê do corpo da resposta (seria levar o dado pela
  resposta, o que a 2.0 encerra); o canal que a traz até a borda por fora da resposta
  chegou na 2.0.1.

### Interno

- A guarda de cobertura e o catálogo da avaliação de escolha passam a ser as peças do commons
  (`problemasDeCobertura` do `@sbissoli/mcp-tool-tests` 0.3.0, `catalogFromToolList` do
  `@sbissoli/mcp-evals` 0.4.0), no lugar das versões escritas aqui em 02/12 — que existiam porque
  o commons não tinha as duas peças. Só testes; nada muda no pacote.

## [1.9.1] — 2026-12-02

Texto, não número: as descrições passam a dizer, sem ambiguidade, que o eixo `uf` é a UF de
RESIDÊNCIA do paciente de 1998 em diante. Decisão 60 do `CONTEXT.md`.

### Corrigido

- `get_hospitalizations` dizia "`uf` é a UF do ARQUIVO (estabelecimento), não de residência"
  numa frase que também falava de `value` (válido na série inteira) — lida de corrido, valia
  para todos os anos, e o contrário é o certo: de 1998 em diante o cubo agrupa por
  `MUNIC_RES`. Reescritas as descrições de `get_hospitalizations`, `compare_regions` e
  `get_icsap`, os seis parâmetros `uf` de entrada e as instruções do servidor (o "local de
  residência" do TabNet, não o "local de internação").

As quatro camadas de teste por ferramenta (abaixo) entraram no master antes desta versão,
sem release própria — decisão 59.

### Acrescentado

- As quatro camadas de teste por ferramenta, sobre UMA tabela de casos
  (`tests/support/tool-cases.ts`, um caso por tool, com conteúdo conferido): guarda de
  cobertura derivada do `tools/list` (`tests/tool-coverage.test.ts`); os casos contra a
  fixture congelada dentro do `npm test`, com a régua de tamanho
  (`tests/tools/tool-cases-fixture.test.ts`); os mesmos casos com o cache ligado contra o canal
  real de cubos, toda segunda (`tests/live/tools-live.live.test.ts`, `tools-live.yml`); a
  avaliação de escolha de ferramenta (`evals/run.ts`, API paga, só por ordem do dono) e a de
  respostas por `claude -p` contra a produção (`npm run eval:answers`).

## [1.9.0] — 2026-12-02

Cinco respostas que pareciam certas e não eram, achadas pela sonda das 12 ferramentas em
produção em 02/12/2026 (abertura da camada de testes por ferramenta). Nenhuma levantava
erro: cada uma devolvia um número plausível com o sentido trocado. Decisão 58 do `CONTEXT.md`.

### Corrigido

- `get_available_years`: `years` e `data_range` passam a ser os anos que as ferramentas
  respondem (os publicados no canal, baixados sob demanda), não os cubos já no cache. O
  contêiner que tinha baixado só 2010 respondia `years: [2010]`, intervalo 2010–2010. Os
  anos em cache foram para `cubes_channel.cached_years` (campo novo), e os campos por ano
  (raça/cor, revisão da CID, moeda…) cobrem a série inteira pelos sidecars.
- `compare_regions` com `compare_by: "region"` devolvia o ranking das UFs (o agrupamento
  por região era um TODO). Agora soma as UFs de cada região; a linha ganha `region` e
  `region_name`, e `uf` traz as UFs da região separadas por vírgula.
- `rank_csap_groups` com `limit`: `pct_of_total` e `concentration` passam a ser sobre os 19
  grupos. Com `limit: 5`, os cinco grupos somavam 100%.
- `get_hospitalizations` com `limit`: devolve as linhas com MAIS internações (antes, as
  primeiras na ordem alfabética da dimensão) e o `summary` soma o recorte inteiro, como o
  schema sempre disse (antes, só as linhas devolvidas). Sem `limit`, nada muda.
- Proveniência: os anos lidos dos argumentos vêm da mesma função do cache. A cópia antiga
  não conhecia `start_year`/`end_year` e lia uma lista de anos como NaN, e toda consulta de
  dois anos ou mais saía com o registro de safra da série inteira (1992–2025, com a
  ressalva de "provisório" de anos que a consulta não leu).

### Testes

- `tests/respostas-convincentes.test.ts` e `tests/anos-publicados.test.ts` (8 casos), cada
  um comparando a resposta com outro caminho que já era certo; prova por mutação: devolver
  qualquer um dos seis trechos ao estado da 1.8.4 deixa um caso vermelho.
- Golden regravado: muda a versão na citação e quatro casos (`get_available_years`, os dois
  `get_hospitalizations` com `limit`, `compare_regions` por região). Baseline da superfície
  regravado (descrições e os campos novos).

## [1.8.4] — 2026-12-02

Versão de manutenção: nenhuma ferramenta, esquema ou resposta muda além do número da
versão na citação (o golden das ferramentas foi regravado com 30 diferenças, todas a
versão). Existe para levar ao contêiner a telemetria abaixo, que estava no master desde
01/12 e só vai ao ar com tag.

### Segurança

- `cross-spawn` 7.0.6 → 7.1.2 no lockfile (aviso crítico GHSA-ghv9-86vm-4v8m, injeção de
  comando no Windows ao disparar arquivos batch). Chega pelo `@modelcontextprotocol/client`, que
  só os testes usam; o pacote publicado não o leva.

### Dependências

- `@sbissoli/mcp-upstream` 0.5.1 → 0.5.2, `vite`, `vitest` e grupos de minor/patch (Dependabot).

### Alterado

- **A leitura do envelope para a telemetria passa a vir do `@sbissoli/mcp-telemetry` 0.1.0**
  (mcp-br-commons): os sete servidores copiavam este `worker/src/envelope.ts` (nascido aqui), e as
  cópias divergiam. Ganha o PRAZO da leitura medido no senado em 01/12/2026: o `subscriptions/listen`
  do protocolo 2026-07-28 deixa o stream aberto, e a leitura em `waitUntil` era cancelada pela
  Cloudflare, perdendo a linha de telemetria. `worker/src/envelope.ts` vira adaptador (a regra de
  classe daqui — a classe do `_meta` vence a frase — ligada ao pacote, mesmos nomes); os testes do
  envelope passam sem alteração. Só o Worker muda.

## [1.8.3] — 2026-11-15

Versão só de segurança: nenhuma ferramenta, esquema ou resposta muda além do número
da versão na citação.

### Segurança

- **`hono` 4.13.13 → 4.13.18** (#80). Chega por `@modelcontextprotocol/node`
  (`^4.11.4`), então só o `package-lock.json` muda. Fecha os cinco alertas do
  Dependabot corrigidos na 4.13.16: GHSA-46wx-v44x-9hh2 (`csrf()` e `text/ping`),
  GHSA-4m76-xfj5-7975 (`mount()` e middleware do prefixo), GHSA-3gg2-335m-rxc6
  (helper `css`), GHSA-h7mg-cq63-vhpq (RegExpRouter e middleware curinga) e
  GHSA-4h7h-rv7c-7m2v (`validator('form')` e `multipart/form-data`). Atinge o
  contêiner HTTP em `https://sih.sidneybissoli.com/mcp` e quem instala o pacote do npm.
- **Os 7 alertas do code scanning fechados** (#79): permissões mínimas nos workflows,
  prefixo do `r2.dev` e o servidor do autoteste.

### Manutenção

- Dependências de desenvolvimento atualizadas pelo Dependabot (#77, #78).

## [1.8.2] — 2026-11-02

### Adicionado

- **Página de comparação em `https://sih.sidneybissoli.com/vs-microdatasus-pysus`**
  (`worker/src/comparativo.ts`; só a borda muda, nenhuma ferramenta): a mesma pergunta —
  internações por pneumonia de moradores do ES em 2024 — respondida pelo microdatasus
  (R), pelo PySUS (Python) e pelo sih-br-mcp, medida em 02/11/2026. microdatasus 3.0.0
  e sih-br-mcp deram 13.305 internações e 1.250 óbitos, iguais grupo a grupo; o
  microdado exigiu 432 arquivos (1.358 MiB) e 40,6 min. PySUS 2.11.7 com `group="RD"`
  não viu 87 dos 432 arquivos (o catálogo dele traz 4.526 dos 10.946 arquivos RD sem
  grupo). Os scripts da medição estão em `scripts/comparativo/`; todo número da página
  mora em `MEDIDO` e `worker/tests/comparativo.test.ts` exige cada um no HTML. A página
  entra no `sitemap.xml` e ganha link na landing. Ação `geo:sih-br-mcp` do monitor: o
  comparativo existia desde 13/09 só como `docs/comparativo-alternativas.md`, dentro do
  repositório, onde motor com busca não chega.

### Corrigido

- **A guarda de versão do deploy passa a esperar o CONTAINER, não só o Worker**
  (`deploy-container.yml`; só CI, nada do pacote muda). Ela lia `/status`, que o Worker
  responde com a versão dele e troca em segundos; quem serve `/mcp` é o contêiner, que
  troca minutos depois. Na tag v1.8.1 a guarda passou na 1ª tentativa e o
  `mcp-surface verificar` seguinte pegou a superfície da 1.8.0 seis vezes — deploy
  vermelho com o servidor certo a caminho; re-rodado o job, passou (mcpscore 149/149).
  Agora ela exige também o `serverInfo.version` do `initialize` em `/mcp`, e espera até
  6 min.

## [1.8.1] — 2026-10-27

### Corrigido

- **Toda propriedade de primeiro nível dos `outputSchema` agora tem `description`.** Regra
  nova do `mcpscore` 1.29 (`tools_output_properties_documented`): eram 6 sem descrição —
  `concentration` de `rank_csap_groups`, `summary` de `classify_as_csap`, `summary` e
  `metadata` de `get_hospitalization_rates`, `period` e `summary` de
  `compare_icsap_trends`. Produção estava em 148/149. Só descrição muda; nenhum campo,
  tipo ou valor.
- **O build da imagem não cai mais por um manifesto lento.** `scripts/warm-cache.mjs`
  (passo `RUN` do Dockerfile) lia o manifesto do canal pela política interativa do
  servidor (8 s, 1 retry), pensada para uma consulta MCP esperando resposta: o deploy da
  tag v1.8.0 caiu com "manifesto remoto indisponível (timeout antes da resposta)" e "sem
  cópia local", e passou na re-execução sem mudar nada. Agora o script carrega o manifesto
  antes de qualquer outra rotina, com prazo de build (`SIH_WARM_MANIFEST_TIMEOUT_MS`,
  padrão 60 s); o resto do aquecimento herda o memo e, se ele expirar, a cópia em disco
  que essa leitura gravou. Caso 8 do `scripts/cache-selftest.mjs` prova que o prazo é de
  quem chama. Só o build da imagem muda: nada em `src/`.

## [1.8.0] — 2026-10-15

Dois consertos da fase "Ideias de leitores de 29/09/2026" (decisão 57). Minor porque
mudam três descrições do outputSchema (os tipos não mudam).

### Corrigido

- **Cubo e sidecar de proveniência de um ano saem sempre do mesmo build.** O bloco de
  proveniência sai do sidecar do ano; os números, do cubo. Até a 1.7.1 o cache local
  nunca trocava um cubo já presente (só conferia existência e tamanho), enquanto o
  caminho dos pré-agregados rebaixava o sidecar sempre que o sha mudava: depois de um
  rebuild do healthbr-data, uma resposta somada do cubo velho podia sair com a
  proveniência do build novo, e o aviso de cubo atrás do espelho sumia. Agora todo
  arquivo de um ano pedido (cubos dos tipos pedidos + sidecar) é conferido contra o
  SHA-256 do manifesto e rebaixado quando não confere — só o ano que mudou. A
  conferência fica memorizada por processo e num registro pequeno por pasta
  (`.sha256-conferidos.json`), para uma sessão nova do `npx` não pagar de novo o hash
  de cubo já conferido. Caso 7 do `scripts/cache-selftest.mjs`, que reprova a 1.7.1.
- **Taxa pequena não vira mais zero em `get_hospitalization_rates`.** `rate`,
  `rate_per_100k` e `overall_rate` eram arredondadas a duas casas, e toda taxa abaixo
  de 0,005 na base pedida saía `0` (São Paulo, 2 internações para 45,8 M de
  habitantes). Medido em 15/10/2026 com a ferramenta real: por mil, 135 de 5.586
  estratos ano × UF × capítulo (2015–2024) e 148 de 16.463 estratos 2023 × UF ×
  capítulo × sexo × faixa quinquenal saíam zerados. Agora a taxa guarda no mínimo
  3 algarismos significativos e nunca menos de duas casas; taxa ≥ 1 sai como antes.

## [1.7.1] — 2026-10-15

Tempo 2 do contrato de proveniência 1.3 (decisão 56): o que a 1.6.0 passou a ACEITAR
no esquema passa a SAIR nas respostas, sete dias depois, como manda o rollout em dois
tempos. O `tools/list` não muda (`surface.lock.json` idêntico), daí o patch.

### Alterado

- **O servidor emite o contrato 1.3.** O bloco de proveniência do concise (o JSON do
  texto e o `structuredContent`) leva `revision` em todo bloco que a tem —
  `provisional` quando algum ano consultado tem a janela de competências aberta, com
  a nota que nomeia os anos; `current` nos demais, com a nota de que o DATASUS
  reedita competências passadas —, `derived` + `derivation_note` nos blocos dos cubos
  (e nos de população e da tabela de referência derivada) e `notices` quando há
  aviso. Sem aviso, a chave fica ausente, não vazia.
- **O `data_vintage` diz só de quando é o dado.** Saíram as marcas
  " (janela INCOMPLETA)" e " [ATRÁS do espelho healthbr-data: …]", que existiam
  porque o concise não mostrava `revision` nem `notices`: a janela aberta agora é
  `revision: provisional`, e o cubo atrás do espelho vira o aviso "Há meses mais
  recentes já recebidos do DATASUS que ainda não entraram nestes números; a
  atualização é semanal." — uma vez por bloco, venha de quantos anos vier. O
  detalhe das partições atrás continua em `get_available_years.freshness`.
- Golden regravado: só as chaves novas e a versão na citação (a fixture tem a janela
  completa e o frescor desligado, então o vintage não muda).

## [1.7.0] — 2026-10-12

A citação da proveniência diz quando os arquivos de origem foram conferidos iguais ao
original no FTP do DATASUS (decisão 55). A superfície não muda; o texto da citação muda,
daí o minor.

### Adicionado

- Conferência por partição do healthbr-data (S2): quando todas as partições dos cubos
  usados têm marca de conferência no índice do espelho, com a MESMA origem que o cubo
  somou (MD5 e tamanho), a citação acrescenta "e conferidos iguais ao original no FTP do
  DATASUS (por tamanho) em AAAA-MM-DD", a data da marca mais antiga. Sem marca válida em
  alguma partição, a citação fica como antes.
- A checagem de frescor, quando o manifesto não mudou, baixa também o resumo do manifesto
  (~3,4 MB, em segundo plano) para ler essas marcas.

## [1.6.0] — 2026-10-08

Contrato de proveniência: tempo 2 da v1.2 e tempo 1 da v1.3 (decisão 54). As respostas
de hoje saem byte a byte iguais; muda o esquema de saída (só acréscimo), daí o minor.

### Adicionado

- O esquema de saída declara as quatro chaves da v1.3 do bloco conciso — `notices`,
  `derived`, `derivation_note` e `revision` —, opcionais, com descrição deste servidor.
  Cliente que já guardou a lista de ferramentas aceita o bloco 1.3 quando ele for ligado.
- **`revision` informada pelo servidor** (ainda fora do fio, que segue no contrato 1.2):
  `provisional` quando algum ano da resposta ainda tem competências abertas no SIH (a
  janela do ano está incompleta no sidecar), com a nota nomeando os anos; `current` nos
  demais. Teste dos dois casos em `tests/revisao.test.ts`.

### Alterado

- `@sbissoli/mcp-provenance` ^0.3.0 → ^0.4.0 e `@sbissoli/mcp-upstream` ^0.4.0 → ^0.4.2.
- O servidor declara `contractVersion: "1.2"`. Nenhuma ferramenta do sih funde sub-fontes
  (cada procedência tem o seu bloco), então `field_sources` não aparece e o fio não muda.
- As descrições do bloco no esquema deixam de citar o número do contrato ("contrato
  v1.1"), que envelhecia a cada versão.

## [1.5.0] — 2026-10-08

O que cada número é, e em que versão. Duas lacunas apontadas por um leitor do artigo do
bcb no dev.to (Daniel Oliveira, sobre os dados XBRL da SEC): o período de cada número
precisa vir com ele, e o servidor tem de dizer se o número é definitivo ou revisável.

### Corrigido

- **O esquema contradizia o dado.** `year_month` da série mensal era descrito como
  "Competência AAAA-MM", mas a série é pela data de INTERNAÇÃO (DT_INTER), lida das
  competências do ano e dos meses seguintes (decisão 10) — a competência só vale nas
  internações sem DT_INTER na fonte (1992-01..04, 1993-01). Os campos `year` dizem agora
  "Ano da internação (DT_INTER)".
- O intervalo de competências do `data_vintage` é o mínimo e o máximo, não as pontas da
  lista do sidecar (que só acertavam porque o sidecar vem ordenado); teste com a lista
  embaralhada.

### Alterado

- `get_hospitalization_trends` e as `instructions` dizem que ano e mês são os da
  internação, que o ano mais recente cresce até a janela fechar (AIH faturada com atraso)
  e que o DATASUS reedita arquivos de competências passadas — cada número é a versão do
  download do espelho, não contagem final. Até aqui isso só aparecia quando o cubo estava
  atrás do espelho, e como "(janela INCOMPLETA)" dentro do `data_vintage`.
- Superfície declarada nova: trava, `server.json`, `lhm.plugin.json`, referência do smoke
  e golden (só a versão na citação) regravados.

## [1.4.2] — 2026-10-08

A impressão digital da superfície passa a ir **na entrada do MCP Registry**, para o
cliente conferir. **Nenhuma tool, resource, prompt ou resposta muda** — o sha da
superfície declarada é o mesmo travado em 1.4.0 (`873091ada6bf`).

### Adicionado

- `server.json` publica, sob `_meta["io.modelcontextprotocol.registry/publisher-provided"]`,
  o sha256 da superfície declarada e quem responde sem credencial no endpoint publicado
  (forma `mcp-surface/1`, SPEC.md do `@sbissoli/mcp-surface` 0.5.0). Ideia de dois
  leitores do artigo do replay no dev.to (Mike Dabydeen e Valentina Koniukhova). (#51)
- `npm run surface:lock` grava o bloco; o teste da trava reprova `server.json`
  defasado; o `publish.yml` termina com `mcp-surface conferir-registro` (registro × ar,
  como um cliente). (#51)

### Alterado

- Nome completo do autor nos campos públicos de autoria. (#50)

## [1.4.1] — 2026-10-06

Só dependências: SDK do MCP (`@modelcontextprotocol/server`) 2.1.0 → 2.3.0 e
`@modelcontextprotocol/node` 2.1.1. Nenhuma resposta e nenhum esquema mudam (as 30
diferenças do golden são a versão dentro da citação). (#48)

### Segurança

- GHSA-6qxp-vccf-f47h em `@modelcontextprotocol/client`: sobe a 2.3.0 — dependência só
  de testes e scripts, nunca carregada pelo pacote publicado.
- `source-map-js` 1.2.2 nos dois lockfiles (GHSA-68fv-2mgg-jv7q). (#49)

## [1.4.0] — 2026-10-06

### Alterado

- `@sbissoli/mcp-provenance` 0.3.0 e `@sbissoli/mcp-upstream` 0.4.0 — passo 1 do contrato
  de proveniência v1.2, como nos seis irmãos: o esquema de saída passa a DECLARAR a chave
  opcional `field_sources` do bloco conciso, sem emiti-la. O servidor segue emitindo o
  contrato 1.1, byte a byte igual; a diferença de superfície é só aditiva, por isso
  minor. (#47)

## [1.3.0] — 2026-10-06

### Alterado

- **`retrieved_at` passa a ser o download MAIS ANTIGO** entre os `.dbc` das partições
  usadas. Até a 1.2.3 era o máximo dos sidecars (cada um já o máximo das suas
  partições), que escondia o arquivo baixado há mais tempo. A citação passa a dizer
  que os microdados são idênticos aos `.dbc` originais do DATASUS na data do download
  (MD5 registrado), o mais antigo em AAAA-MM-DD. Mudança de valor, não de formato.
  Decisão 51. (#46)

### Adicionado

- Trava da superfície (`surface.lock.json`, `@sbissoli/mcp-surface`): superfície que
  muda sem subir a versão = build vermelho e deploy recusado. (#42)
- Teste de saída com forma de cliente (`@sbissoli/mcp-surface/cliente`). (#43)
- Server card no Worker (`/.well-known/mcp/server-card.json`). (#44)

## [1.2.3] — 2026-10-01

### Corrigido

- Exceção no handler volta a ser erro de verdade: os 9 handlers de dado tinham um
  `try/catch` que devolvia qualquer exceção (falha do DuckDB, cubo ausente, erro do
  canal) como `{ error, data: [] }` num sucesso, e a telemetria registrava `ok`. A
  exceção agora sobe ao `callTool` → `isError` com a classe em `_meta`; erro-mole fica
  só onde é deliberado. (#40)

## [1.2.2] — 2026-10-01

### Corrigido

- Classe do erro na telemetria declarada pelo TIPO em todo erro lançado de `src/`. (#38)

## [1.2.1] — 2026-09-30

Sem mudança na superfície publicada.

### Corrigido

- Classe do erro na telemetria pelo tipo da falha, não pela frase: 4xx do canal, corpo
  inesperado, corpo vazio e falha de tamanho/SHA-256 caíam em `outro` e passam a
  `fonte`. Como as tools rodam no contêiner e a telemetria no Worker, a classe viaja em
  `_meta` (`br.com.sidneybissoli.sih/classe-do-erro`). (#36)
- A fixture congelada de testes se defende por pasta (marcador
  `.fixture-somente-leitura`): uma sonda avulsa tinha baixado o resumo real para dentro
  dela. Produção não é afetada. (#35)

### Alterado

- `wrangler` 4.144.0 no Worker (undici 7.29.1). (#34)

## [1.2.0] — 2026-09-30

### Corrigido

- **`get_hospitalization_rates` punha a taxa em `rate_per_100k` qualquer que fosse
  `rate_per`**: com `rate_per: 1000`, o campo "por 100 mil" carregava a taxa por mil —
  erro de 100× para quem confia no nome. Novo campo obrigatório `rate` (internações por
  `rate_per` habitantes); `rate_per_100k` passa a valer sempre por 100 mil e fica
  `deprecated`. Na base padrão os dois coincidem. Decisão 45. (#33)

### Alterado

- Dependências do grupo minor-and-patch (5 atualizações). (#32)

## [1.1.0] — 2026-09-27

### Adicionado

- **`retrieval` no bloco de proveniência** (contrato v1.1 do `@sbissoli/mcp-provenance`):
  quantas idas ao canal `sih/cubos/` a chamada custou, quantas tentativas e que
  anomalias foram contornadas. Aqui `retrieval: null` significa resposta servida do
  disco. Decisão 44. (#31)
- Ficha do LobeHub derivada da superfície — a listagem estava "Unvalidated" com zero
  tools. (#30)

### Alterado

- Ponto único de rede (`src/upstream.ts`, `@sbissoli/mcp-upstream` 0.3.0) com política
  medida contra o canal: User-Agent, 15 s por tentativa, 2 retries em 429/5xx/rede.
  Antes não havia retry nem User-Agent em nenhum `fetch`. (#31)

### Corrigido

- Worker encaminha `Mcp-Method` e `Mcp-Param-*` ao contêiner — a era moderna do
  protocolo morria na borda. (#28)
- Worker trata todo cabeçalho `mcp-*` por prefixo e alinha o rate limit aos irmãos — o
  auditor tomava 429. (#29)

## [1.0.1] — 2026-09-25

### Corrigido

- Conformidade (mcpscore a 100%): o contêiner atende as duas eras do protocolo
  (`createMcpHandler`), cursor de paginação inválido devolve `-32602` em vez da lista,
  `instructions` no handshake e `server/discover` com a revisão negociada. (#27)

## [1.0.0] — 2026-09-25

**Major sem mudança de ferramenta, esquema ou resposta.** O que o major afirma é
estabilidade: a superfície vira contrato, e quebra de chamador passa a ser major
(superfície que muda segue sendo minor). Decisão 42.

### Adicionado

- Ícone (`/icon.png` no Worker), `websiteUrl` e `icons` no `serverInfo` do handshake e no
  `server.json`, e o endpoint remoto em `remotes`. (#26)

## [0.18.0] — 2026-09-25

### Corrigido

- **A mesma pergunta passa a ter UMA resposta, com ou sem cubo em disco.** Um ano que
  não existe recebia `isError` sem proveniência com o contêiner frio e sucesso honesto
  com `available_sih_years` e `note` com algum cubo em disco — 8 das 8 ferramentas com
  ano divergiam, e o caso frio era o comum. A guarda antiga saiu; a frase vem de uma
  função só; `published_years` (a verdade do canal) entra ao lado de
  `available_sih_years`. Decisão 41. (#25)

## [0.17.0] — 2026-09-24

### Corrigido

- `classify_as_csap` deixa de responder sobre o que não é CID-10: `["ZZZZ"]` devolvia
  `is_csap: false`, uma afirmação clínica sobre uma string que não nomeia condição.
  Agora volta `is_csap: null` com `error`. Decisão 40.
- O ponto trocava a resposta: `J18.1` saía `is_csap: false` e `J181` saía `true`, para a
  mesma pneumonia — o ponto era tirado só do lado da lista. As duas notações agora
  casam. O resumo deixa de contar os não classificados como `non_csap`.

### Adicionado

- Telemetria lê o desfecho e a classe do erro do envelope da resposta. (#24)

### Alterado

- `@duckdb/node-api` 1.5.5-r.5 e dependências de desenvolvimento. (#22, #23)

## [0.16.0] — 2026-09-17

### Adicionado

- **`outputSchema` nas 12 ferramentas**, escrito à mão a partir de 101 chamadas medidas,
  e o gate de contrato de saída: o `structuredContent` é validado contra o esquema lido
  do `tools/list`. Anunciado, não imposto em runtime. Decisão 39. (#21)

## [0.15.7] — 2026-09-16

### Adicionado

- Telemetria com id de sessão (`Mcp-Session-Id`) e nome do cliente.

### Corrigido

- O portão dos estratos pré-assados usa o mesmo critério de frescor do runtime.

## [0.15.6] — 2026-09-14

### Alterado

- Deploy do contêiner por tag, e o Worker entra no CI. (#20)

## [0.15.5] — 2026-09-14

### Corrigido

- **Ano que não existe deixa de ser respondido com zero** em 6 das 8 ferramentas de
  dado: quem pedia um ano fora da série recebia medidas nulas e total 0, sem aviso, e
  passa a receber `{error, available_sih_years, note}`; pedido parcialmente atendível
  traz `years_not_available`. Mudança de comportamento. Decisão 38. (#19)

### Adicionado

- Suíte vitest: decisão de rota e envelope de saída. (#18)

## [0.15.4] — 2026-09-13

### Alterado

- **Contrato de entrada:** os 12 esquemas ganham `additionalProperties: false` e a
  recusa nomeia a chave desconhecida. Antes, `list_csap_groups({group_codes: "g01"})`
  devolvia os 19 grupos como se fosse o pedido.
- README e descrições com o vocabulário das perguntas reais (internações hospitalares,
  AIH, DATASUS, uma linha em inglês): o monitor GEO não achava o servidor em 24 de 24
  sondas.

### Adicionado

- Rota privada do dono, para o uso próprio parar de contar como adoção.

## [0.15.3] — 2026-09-10

### Alterado

- Estratos do grão B (sexo, faixa etária, raça) pré-baixados na imagem do contêiner: a
  série longa com recorte demográfico cai de 14,0 s para 2,8 s. Stdio não é afetado.

## [0.15.2] — 2026-09-10

### Corrigido

- **Contagem dobrada:** o glob `sih_<tipo>_*.parquet` casava também os pré-agregados
  baixados para a mesma pasta, e `get_hospitalizations` por ano e mês devolveu
  26.648.728 internações em 2023, o dobro das 13.324.364 reais. O cubo agora só lê cubo.
  Achado por um usuário na primeira pergunta real ao conector.

## [0.15.1] — 2026-09-10

### Alterado

- Os 34 sidecars de proveniência e os dois resumos pré-agregados vão pré-assados na
  imagem do contêiner (eram 9,7 dos 10,3 MB do custo frio da série de 34 anos).

## [0.15.0] — 2026-09-10

### Alterado

- O cubo de causas, o último caminho caro (1.253 MB nos 34 anos), passa a ser
  respondido pelos pré-agregados do canal (grãos A e B, manifesto 1.4.0). Medido no
  endpoint público: série de 34 anos 54,7 s → 0,6 s; principais capítulos CID 58,7 s →
  0,2 s. PLAN-006.

## [0.14.2] — 2026-09-10

### Corrigido

- As notas de era de 1992–1997 sumiam: o resultado vazio era memoizado (array vazio é
  verdadeiro em JS) e o caminho do resumo não trazia sidecar. Decisão 33.
- Teto de 5.000 linhas por resposta nas 12 ferramentas, com aviso de quantas ficaram de
  fora (`get_icsap` por município × grupo devolvia 83.769 linhas e 17,9 MB).

## [0.14.1] — 2026-09-10

### Corrigido

- "Total do Brasil desde 1992" levava 4 minutos: o cache baixava os três cubos de cada
  ano para consultas que leem um tipo só, `year_start`/`year_end` do trends não era
  reconhecido como ano, e o trends anual lia o cubo de causas onde o de séries tem as
  mesmas medidas. Decisão 32.

## [0.14.0] — 2026-09-09

### Alterado

- Série ICSAP pelos pré-agregados do canal (resumo e estratos, manifesto 1.3.0).
  PLAN-005, decisão 31.

### Segurança

- `sharp` 0.35.4 por override (libheif, alerta high do Dependabot). (#11)

## [0.13.1] — 2026-09-09

Leva também o trabalho da 0.13.0, que nunca foi tagueada nem publicada.

### Adicionado

- **Servidor remoto:** entrada Streamable HTTP, contêiner Cloudflare atrás do Worker de
  borda, em `https://sih.sidneybissoli.com/mcp`. Decisão 30.

### Alterado

- SDK v2, factory `createServer()` e dois transportes sobre o mesmo despacho. A
  validação de entrada passa a valer: `rank_csap_groups({limit: 50})` é recusado com
  `-32602` (o esquema sempre disse no máximo 19). `SERVER_VERSION` passa a ler o
  `package.json` — estava fixo em "0.10.0", e o handshake e a citação anunciavam versão
  errada. Decisão 29.

### Corrigido

- A consulta ICSAP de vários anos estourava a memória do contêiner (ano a ano agora) e o
  `shutdown` esperava o DuckDB fechar no meio da consulta (sai em 5 s).
- Descrição do `server.json` com até 100 caracteres — o registro devolveu 422 na 0.12.1.

## [0.12.1] — 2026-09-08

### Adicionado

- `server.json` e `mcpName`: o servidor passa a existir no MCP Registry como
  `io.github.SidneyBissoli/sih-br-mcp`. A primeira publicação no registro foi recusada
  (descrição acima de 100 caracteres, 422) e refeita por dispatch do `publish.yml`
  depois de encurtar a descrição.

## [0.12.0] — 2026-09-08

Primeira publicação no npm (`npx -y sih-br-mcp`, Node 22+). O pacote não embarca dado:
cubos, tabelas de classificação e população vêm do canal público
`https://data.sidneybissoli.com/sih/cubos/` na primeira chamada, com SHA-256 conferido
contra o manifesto. Leva o trabalho das 0.9.0 a 0.11.0, numeradas e não publicadas.

### Adicionado

- População (IBGE Projeção 2024 e DATASUS) vem do canal como os cubos, com proveniência
  própria.
- Taxas por 100 mil para 1992–1999.
- Era antiga 1992–1997 (CID-9), com a lista ICSAP em CID-9 derivada e validada na
  fronteira 1997/98 (decisões 21 e 22); % ICSAP pelo método do csapAIH (0.10.0).

### Alterado

- Consumidor puro do canal `sih/cubos/`: o produtor dos cubos migrou para o
  healthbr-data (0.11.0).

### Corrigido

- Download com `?v=<sha256>`: a borda do domínio servia o cubo do build anterior.
- Correção do `COD_IDADE` na era antiga (0.9.0).
