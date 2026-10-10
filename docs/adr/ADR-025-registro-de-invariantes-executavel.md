# ADR-025 — Registro de invariantes executável

- **Status:** Aceita
- **Origem:** Pedido do dono: "não desenvolver nada sem um conceito ou regras por trás de tudo"
- **Data:** 2026-10-10

## Contexto

As regras do projeto estão espalhadas em três documentos e em um `CLAUDE.md`. Regra que só existe em prosa se perde na primeira refatoração.

## Decisão

`docs/rules/INVARIANTS.yaml` lista cada regra com ID (`INV-nnn`), enunciado, fonte, marco e **mecanismos de imposição** (teste, restrição de banco, regra de lint, verificação de CI). `pnpm check:rules` (no CI) falha quando: um mecanismo declarado como imposto não existe ou não cita o ID da regra; um teste cita um ID que não existe; uma ADR sai de sequência. Regras ainda não construídas ficam como `planned`, com marco.

## Consequências

Mudar o comportamento de uma regra exige alterar o registro no mesmo PR. O relatório de cobertura mostra, a qualquer momento, o que já está protegido e o que ainda é só intenção.
