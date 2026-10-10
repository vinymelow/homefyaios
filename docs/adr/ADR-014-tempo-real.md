# ADR-014 — Tempo real

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Server-Sent Events do Alfred para o Jarvis; comandos por HTTP POST.

## Por quê

Unidirecional basta; atravessa proxies sem esforço.

## Alternativas rejeitadas

WebSocket bidirecional.

## Como é imposta

`GET /api/stream` com `Last-Event-ID` e batimento (T-007).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
