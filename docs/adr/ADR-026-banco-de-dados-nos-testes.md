# ADR-026 — Banco de dados nos testes

- **Status:** Aceita
- **Origem:** ADR-022; `docs/IMPLEMENTATION.md` §15.1
- **Data:** 2026-10-10

## Contexto

A ADR-022 manda testar contra Postgres real. O alvo de produção é `pgvector/pgvector:pg17`.

## Decisão

Os testes de banco sobem a imagem `pgvector/pgvector:pg17` com Testcontainers. Quando `TEST_DATABASE_URL` está definida, apontam para esse servidor administrativo em vez de subir contêiner (CI com serviço e ambientes sem Docker). Cada arquivo de teste cria um **banco próprio**, isolado e descartável. Nenhum teste de banco usa mock.

## Consequências

Testes de integração exigem Docker ou `TEST_DATABASE_URL`. A suíte falha com mensagem clara, nunca pula em silêncio.
