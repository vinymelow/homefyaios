# ADR-019 — Arquivos de mídia

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Armazenamento S3-compatível (Cloudflare R2); Postgres guarda URI e hash.

## Por quê

Vídeos não pertencem ao banco.

## Alternativas rejeitadas

Disco local do VPS.

## Como é imposta

M5: `R2_*_WRITE` só no executor.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
