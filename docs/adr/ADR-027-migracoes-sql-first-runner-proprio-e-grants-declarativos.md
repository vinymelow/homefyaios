# ADR-027 — Migrações SQL-first, runner próprio e grants declarativos

- **Status:** Aceita
- **Origem:** ADR-004; `docs/IMPLEMENTATION.md` §5, §5.6 e §17.2
- **Data:** 2026-10-10

## Contexto

O Ledger depende de gatilhos, funções `SECURITY DEFINER` e papéis, que o Drizzle não modela. A Especificação exige "migrações SQL versionadas", migrações reversíveis (§15.5) e o padrão expandir e depois contrair (§17.2).

## Decisão

Migrações são arquivos SQL em `packages/db/migrations/NNNN_nome.up.sql` com par `.down.sql`, aplicadas por um runner pequeno com trava consultiva, checksum e registro em `schema_migrations`. O Drizzle define os tipos de acesso em TypeScript; um teste de **deriva** compara colunas do banco com as do Drizzle. Os privilégios por papel vêm de uma matriz declarativa (`packages/db/src/roles/matrix.ts`) reaplicada após cada migração, e um teste exige decisão explícita para cada tabela × papel.

## Consequências

Uma tabela nova sem decisão na matriz quebra o teste. Migrações de produção só sobem (`up`); o `down` serve a desenvolvimento e ao teste de ida e volta.
