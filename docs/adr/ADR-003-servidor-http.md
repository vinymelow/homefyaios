# ADR-003 — Servidor HTTP

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Fastify 5.

## Por quê

Rápido, plugins maduros, acesso ao corpo bruto para HMAC.

## Alternativas rejeitadas

Express (sem tipagem nativa); Next.js API routes (mistura HUD e backend).

## Como é imposta

`apps/alfred/src/http/` (T-005); o corpo bruto dos webhooks entra no T-103.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
