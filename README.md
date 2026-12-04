# DATASUS SIH/SUS — MCP server for Brazilian hospital admissions (AIH), 1992–2025

[![smithery badge](https://img.shields.io/badge/Smithery-listed-FF5601)](https://smithery.ai/servers/sidneybissoli/sih-br-mcp)
[![SidneyBissoli/sih-br-mcp MCP server](https://glama.ai/mcp/servers/SidneyBissoli/sih-br-mcp/badges/score.svg)](https://glama.ai/mcp/servers/SidneyBissoli/sih-br-mcp)

🇧🇷 [Leia em Português](https://github.com/SidneyBissoli/sih-br-mcp/blob/master/LEIA-ME.md)

MCP (Model Context Protocol) server that answers questions about **Brazilian public
hospital admissions** — DATASUS SIH/SUS, the "AIH reduzida" records — inside the AI
assistant, with no TabNet, no `.dbc` download from the FTP and no SQL. Twelve tools over
**34 years** (1992 to 2025, 420,103,883 admissions): causes by ICD-10 chapter and group
(ICD-9 before 1998), monthly series, **ICSAP** — ambulatory care sensitive conditions,
Brazilian list — and crude, age-specific or age-standardized **rates** by state (UF) and
municipality. Every stratum carries admissions, length of stay, **amount paid by SUS** and
deaths, with the data vintage and the source citation in every answer.

The source is Brazilian and in Portuguese: you can ask in English, but cause, group and
place names come back as DATASUS publishes them (CID-10 chapter titles, ICSAP group names,
municipality names).

> **Independent project.** This server is unofficial and is not affiliated with the
> Brazilian Ministry of Health or DATASUS. The data is the Ministry of Health's / DATASUS's,
> read from a public Parquet mirror (healthbr-data); check critical figures against the
> official source.

## Questions it answers

In plain language, in the MCP client: the assistant picks the tool and the parameters.

- "How many pneumonia admissions were there in Espírito Santo in 2024, by age group?"
  (`get_hospitalizations`)
- "Did Roraima's ICSAP rate fall between 2010 and 2023?" (`get_icsap_indicators`)
- "Compare admissions per 100,000 inhabitants between the North and Southeast regions in
  2023, age-standardized." (`get_hospitalization_rates`, `compare_regions`)
- "Which primary-care-sensitive conditions cause the most admissions in my municipality?"
  (`rank_csap_groups`)
- "Monthly series of dengue admissions since 1998." (`get_hospitalization_trends`)
- "Is J18.9 an ambulatory care sensitive condition?" (`classify_as_csap`)

## Comparison with the alternatives

Anyone working with SIH/SUS in R or Python already has well-established tools, and this
server **replaces none of them** — it sits somewhere else in the chain: it answers the
aggregate question at the point where it is asked, inside the assistant, with no ETL and
no microdata download. Detail, side-by-side examples and the measured numbers in
[`docs/comparativo-alternativas.md`](https://github.com/SidneyBissoli/sih-br-mcp/blob/master/docs/comparativo-alternativas.md)
(in Portuguese).

| Tool | What it does | When to prefer it |
| --- | --- | --- |
| **sih-br-mcp** (this one) | Answers 34 years of aggregates directly in the AI assistant, with ICSAP, standardized rates and provenance on every answer | The question is aggregate (state, municipality, year, month, ICD, age, sex, race, ICSAP) and the answer must be auditable |
| [microdatasus](https://github.com/rfsaldanha/microdatasus) 3.0.0 (R, CRAN) | Downloads and processes DATASUS microdata (SIH, SIM, SINASC, SIA, CNES, SINAN): handles DBC and labels the variables | You need the **individual AIH record**, variables outside the cubes or another DATASUS system |
| [PySUS](https://github.com/AlertaDengue/PySUS) 2.11.2 (Python) | Tools for Brazilian public health data; reads DBC/DBF from the DATASUS FTP | Your pipeline is Python and you want your own ETL over the microdata |
| [read.dbc](https://cran.r-project.org/package=read.dbc) 1.2.0 (R, CRAN) | Reads and decompresses the Ministry of Health's `.dbc` format | You already have the files and only need to open them |
| [csapAIH](https://fulvionedel.github.io/csapAIH/) (R, GitHub) | Classifies AIH records into ICSAP by the Brazilian list (the reference this server checks against) | The classification is over **your** microdata, in R |
| [brpop](https://cran.r-project.org/package=brpop) 0.7.0 (R, CRAN) | Brazilian population estimates by municipality, state, sex and age group | You compute your own rates and want the denominator in R |
| [healthbR](https://cran.r-project.org/package=healthbR) 0.4.0 (R, CRAN) | This server's R sibling: Brazilian public health data from the same Parquet mirror | You work in R and want the data in a `data.frame` to keep analysing |

**Do not use this server when** the question needs the individual AIH record, variables
the cubes do not carry (procedure performed, facility CNES, type of admission, secondary
diagnosis) or another DATASUS system (SIM, SINASC, SIA, SINAN) — for those, use
microdatasus, PySUS or the [healthbr-data](https://github.com/SidneyBissoli/healthbr-data)
Parquet mirror. What the cubes carry per stratum is in
[`docs/tool-specifications.md`](https://github.com/SidneyBissoli/sih-br-mcp/blob/master/docs/tool-specifications.md)
(in Portuguese): admissions, length of stay, amount paid (R$) and deaths, by year, month, state,
municipality, ICD chapter and group, sex, age, race/colour and ICSAP group.

## Use it (hosted — no setup)

The public endpoint, with no account and no key:

```
https://sih.sidneybissoli.com/mcp
```

- **claude.ai** (web and desktop): Settings → Connectors → Add custom connector → paste the
  URL above.
- **Claude Code:** `claude mcp add --transport http sih https://sih.sidneybissoli.com/mcp`
- **Other clients** with Streamable HTTP: the same URL.

## Run locally (npx · stdio)

npm package: [`sih-br-mcp`](https://www.npmjs.com/package/sih-br-mcp) (Node 22+). It ships
no data — cubes, tables and population come from the channel on the first call and stay in
the local cache.

```bash
npx -y sih-br-mcp           # stdio
```

Configuration in an MCP client (Claude Desktop, Claude Code):

```json
{ "mcpServers": { "sih": { "command": "npx", "args": ["-y", "sih-br-mcp"] } } }
```

From source:

```bash
npm install
npm run build
node dist/index.js          # stdio
```

Variables: `SIH_DATA_DIR` (a folder with ready-made cubes, instead of the cache),
`SIH_CACHE_DIR`, `SIH_CUBES_BASE_URL`, `SIH_CUBES_CACHE=off`, `SIH_FRESHNESS_CHECK=off`.

### Your own HTTP server (Streamable HTTP)

The same 12 tools over HTTP, for remote connectors:

```bash
npm run start:http          # http://localhost:8080/mcp  (GET /healthz to probe)
```

`PORT` and `SIH_HTTP_HOST` on top of the variables above. Sessionless: each request builds
a new server and transport, so any instance answers any call. The hosted endpoint runs
this way in a Cloudflare Container (`Dockerfile`, population pre-downloaded into the image)
behind the edge Worker in `worker/`, which handles the domain, rate limiting, optional
authentication and metering — design and costs in `docs/plan-004-servidor-remoto.md`.

## Where the data comes from

This server is a **consumer** of the public `sih/cubos/` channel of the
[healthbr-data](https://github.com/SidneyBissoli/healthbr-data) project; it neither builds
nor publishes any cube:

```
Ministry of Health / DATASUS (RD<UF><YYMM>.dbc, FTP)
  → healthbr-data sih/rd/ (1:1 Parquet, manifest with MD5 and download date)
  → healthbr-data sih-cubos pipeline (scripts/pipeline/sih-cubos/build-aggregations.R)
  → https://data.sidneybissoli.com/sih/cubos/  (cubes + per-year sidecar + manifest.json + tables/)
  → this server (on-demand local cache, SHA-256 checked against the manifest)
```

The full recipe is in `healthbr-data/scripts/pipeline/sih-cubos/README.md` and in the
[`sih-cubos`](https://github.com/SidneyBissoli/healthbr-data/blob/master/guides/dataset-cards/sih-cubos-README.md)
dataset card.

- **Cubes:** downloaded per year, only those the call asks for, to
  `~/.cache/sih-br-mcp/cubos/` (`SIH_CACHE_DIR`), with the `sih_provenance_<year>.json`
  sidecar next to them. `SIH_CUBES_BASE_URL` points to another channel;
  `SIH_CUBES_CACHE=off` turns the cache off (smoke and golden use it).
- **Network:** every trip to the channel goes through `src/upstream.ts` (the portfolio's
  shared fetch, `@sbissoli/mcp-upstream`): User-Agent, 15 s per attempt until the headers,
  2 retries on 429/5xx/network with backoff, body streamed under the file's deadline; the
  policy was measured against the channel (55 MB in 1.2 s) and is documented in the module
  header. Each answer's provenance block follows contract v1.3: it carries `retrieval` (how
  many trips, attempts and anomalies the call cost the channel — `null` when the answer came
  from disk), `revision` (`provisional` when a queried year still has open billing months,
  `current` otherwise), `derived` + `derivation_note` on the cube blocks and `notices` when
  there is a caveat (cube behind the mirror, freshness not checked).
- **Freshness:** `src/freshness.ts` compares the sidecar with `sih/rd/manifest-summary.json`
  and warns when a cube is behind the mirror; the producer rebuilds
  (`rebuild-sih-cubes.yml`, every Tuesday and after each mirror maintenance).
- **Pre-aggregates** (`icsap_summary` and `causas_summary` blocks): shortcuts DERIVED from
  the published cubes, in the same channel. The ICSAP one is a 276 KB summary plus the
  per-year strata; the causes one is **grain A** (`sih_causas_resumo.parquet`, 569 KB for
  all 34 years: `year × uf × cid_chapter × cid_revision × is_csap × exclusion` with
  admissions, days, amount and deaths) plus **grain B** per year, which adds sex,
  five-year age group and race. A call that fits the grain answers without downloading any
  cube — "admissions and spending per year since 1992" costs 569 KB instead of 1.25 GB.
  Routing is conservative: whatever does not fit (month, 3-character ICD category, CSAP
  group, age outside the five-year groups) goes to the cube and comes out exact. A year uses
  the pre-aggregate only while the manifest's `derived_from` still matches the published
  cube's SHA-256; a rebuild without a new derivation sends that year back to the slow path,
  never to a wrong number.
- **Classification tables** (`src/data/`): copies of the contract published under
  `sih/cubos/tables/`; `npm run tables:check` checks the SHA-256 against the manifest (runs
  in CI). Never edit them here — the producer is the source.
- **Population** (`pop_uf.parquet`, `pop_uf_agregado.parquet`, `pop_municipios.parquet`):
  comes from the same channel, signed in the `population` block of `manifest.json`
  (producer: healthbr-data's `build-population.R` + `build-sih-population.yml` — IBGE 2024
  projection by state; DATASUS POPBR/POPSVS by municipality). The rate tools
  (`get_hospitalization_rates`, `compare_icsap_trends` with `rate_per_10k`) and
  `get_available_years` download the three files into the cache on the first call, SHA-256
  checked; a data folder that already has `pop_uf.parquet` takes precedence (fixture, local
  build). The population provenance answers with the manifest's `built_at`.

## Verification

```bash
npm ci && npm run build
npm test                    # vitest: routing decision (pure) + envelope and outputSchema of the 12 (full and lean case)
npm run smoke:stdio         # tool surface × baselines/surface-stdio.json
npm run smoke:http          # same surface and calls over the HTTP transport (dist/http.js)
npm run golden:tools        # 12 tools byte by byte × baselines/golden-tools.json (2023/RR fixture)
npm run freshness:selftest  # offline freshness over a versioned excerpt of the manifest
npm run cache:selftest      # local cache (download + SHA-256) against a fake channel
npm run tables:check        # src/data tables × the channel's manifest
npm run equiv:summary       # ICSAP pre-aggregates × classic path, byte by byte
npm run equiv:series        # routing to the light series cube
npm run equiv:causas        # causes pre-aggregates (grains A and B) × cube, byte by byte
```

CI (`.github/workflows/ci.yml`) runs all of this on Node 22 and 24. The
`tests/fixtures/sih/` fixture is a real copy of the 2023/RR cubes produced by the
healthbr-data builder — it is what makes any bump measurable.

The split between the two families: the `scripts/*.mjs` scripts pin VALUES (a number
changes, the baseline flags it); the `tests/*.test.ts` suite asserts INVARIANTS (which cube
answers the question; every answer carries provenance, with the text equal to the
structure and obeying the `outputSchema` that `tools/list` publishes — validated with the
SDK's own validator), so republishing a cube does not move it. Each tool has a FULL case
and a LEAN case there — the answer with the optional fields absent, which the golden,
always on the full fixture, cannot reach — and the soft-error path ("year without data") is
validated too. The output schemas are in `src/output-schemas.ts`, written by hand from the
measured shapes, like the input ones.

### Surface fingerprint, checkable through the registry

Each release publishes, in its [MCP Registry](https://registry.modelcontextprotocol.io)
entry, the sha256 of the surface the version serves (`initialize`, tools, resources,
prompts) and which methods answer without a credential. Changing the surface without
bumping the version fails the build (`surface.lock.json`); the fingerprint in the registry
lets the client check the same from its side. Canonical form and procedure:
[`@sbissoli/mcp-surface` SPEC.md](https://github.com/SidneyBissoli/mcp-br-commons/blob/main/packages/mcp-surface/SPEC.md).
To check it yourself (Node 18+, no dependencies):

```sh
curl -sO https://raw.githubusercontent.com/SidneyBissoli/mcp-br-commons/main/packages/mcp-surface/exemplos/verify.mjs
node verify.mjs io.github.SidneyBissoli/sih-br-mcp
```

For maintainers: `npm run surface:lock` writes the block into `server.json`
(`mcp-surface registro`), the lock test fails a stale `server.json`, and `publish.yml` ends
with `mcp-surface conferir-registro` — this version's registry entry against the live
endpoint, as a client, without reading the lock. Idea from two readers of the replay
article on dev.to (Mike Dabydeen and Valentina Koniukhova).

## Documentation

- `CONTEXT.md` — numbered architectural decisions.
- `docs/analise-001` (billing-month window), `analise-002` (ICD-9 era, 1992–1997),
  `analise-003` (derived ICD-9 ICSAP list), `plan-002` (DuckDB Node Neo), `plan-003`
  (automatic rebuild, in healthbr-data), `plan-004` (remote HTTPS server), `plan-005`
  (pre-aggregated ICSAP series), `plan-006` (pre-aggregated causes cube),
  `tool-specifications.md`. These documents are in Portuguese.

## Contributing

Bugs and suggestions through the [issues](https://github.com/SidneyBissoli/sih-br-mcp/issues).
Before opening a pull request, run the verification above: `npm test`, the smokes and the
golden.

## License

MIT (`LICENSE`). The data belongs to the Ministry of Health / DATASUS; the Parquet
redistribution and the derived cubes are healthbr-data's (CC-BY-4.0).
