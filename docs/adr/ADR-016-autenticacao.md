# ADR-016 — Autenticação

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Passkey (SimpleWebAuthn) + sessão em Postgres com cookie httpOnly; rede via Tailscale.

## Por quê

Um único operador, sem senha.

## Alternativas rejeitadas

Auth0, Clerk (terceiro para um usuário).

## Como é imposta

`/auth/*` (T-006); cookie `HttpOnly`, `Secure`, `SameSite=Strict`; confirmação forte por passkey recente.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
