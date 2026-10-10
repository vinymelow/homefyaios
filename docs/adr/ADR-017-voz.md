# ADR-017 — Voz

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Ultravox via WebRTC, cliente `ultravox-client`; chamadas criadas pelo servidor.

## Por quê

Chave nunca vai ao navegador.

## Alternativas rejeitadas

Chamada criada no cliente.

## Como é imposta

M4: `POST /api/voice/session` e `/voice/tools/*` com token por chamada.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
