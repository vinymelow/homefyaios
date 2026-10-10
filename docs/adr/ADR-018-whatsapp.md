# ADR-018 — WhatsApp

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Evolution API v2.3 auto-hospedada; Baileys em desenvolvimento, Cloud API em produção.

## Por quê

Mesmo código, troca de conector por configuração.

## Alternativas rejeitadas

Integração direta com a Cloud API sem camada.

## Como é imposta

M4: conector Evolution; número dedicado, nunca o da loja.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
