# ADR-020 — Segredos

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

sops + age, arquivos criptografados no repositório.

## Por quê

Sem fornecedor extra; auditável no git.

## Alternativas rejeitadas

`.env` em texto puro.

## Como é imposta

`.sops.yaml` e `infra/secrets/*.enc` (T-009); `.gitignore` bloqueia texto puro (INV-008).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
