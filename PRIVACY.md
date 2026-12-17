# Privacy Policy — sih-br-mcp

**Effective date:** 2026-12-17 · **Service:** `https://sih.sidneybissoli.com/mcp` (remote MCP server)

This service provides read-only access to aggregated Brazilian hospital
admissions from the Ministry of Health's hospital information system (DATASUS
SIH/SUS). It requires no account, no login, and no API key.

## What we collect

- **Nothing that identifies you.** The server does not log query content, the
  values of tool parameters, request bodies, or any user data.
- **Aggregate usage metrics:** event type (request, tool call, tool error,
  auth failure, rate-limited), tool or route name, and daily counts. These
  aggregates contain no IP addresses and no query content, and are publicly
  visible at `/metrics`.
- **Per-call telemetry:** for each call we record the tool name, the outcome
  (and error class), the country and the network organisation of the request as
  reported by Cloudflare, and how many downloads from the data channel it took.
  No IP address and no query content are recorded.
- **MCP session id and client name:** on each `initialize` the server issues a
  random session id (UUID v4) and the client echoes it on later requests. It is
  kept only in the usage telemetry, to link the messages of one handshake; it is
  not stored anywhere else and identifies neither a person nor a device. The
  name of the client software declared in the handshake (`clientInfo.name`,
  normalised) is recorded on the handshake line only.
- **Request logs** (Cloudflare Workers Logs) carry only the HTTP method, path,
  response status, the names of the tools called and latency, never the
  request body, tool arguments or client IP.
- **Rate limiting** uses the client IP (`CF-Connecting-IP`) in ephemeral
  in-process memory only (token bucket). It is never persisted or logged by the
  application.

## Infrastructure

The service runs on Cloudflare Workers and Cloudflare Containers. Cloudflare,
as hosting provider, may process connection metadata (including IP addresses)
per its own [privacy policy](https://www.cloudflare.com/privacypolicy/).

## Upstream requests

Your queries are not forwarded to any third party. The server answers from
pre-aggregated Parquet files, which it downloads whole, by year and file type,
from this project's public data channel (`data.sidneybissoli.com`, Cloudflare
R2) and checks against a published SHA-256 manifest. Those downloads carry no
information about you or about what you asked.

## Data license

Data returned by this service comes from the Ministry of Health of Brazil
(DATASUS, SIH/SUS), redistributed as Parquet by the healthbr-data project under
CC BY 4.0. Every response carries a provenance block (source URL, data
vintage, retrieval date, license). This service is not endorsed by the
Ministry of Health or DATASUS.

## Contact

Sidney da Silva Pereira Bissoli — sbissoli76@gmail.com
