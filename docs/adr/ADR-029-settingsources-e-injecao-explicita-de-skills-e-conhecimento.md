# ADR-029 — settingSources e injeção explícita de skills e conhecimento

- **Status:** Proposta
- **Origem:** `docs/RECONCILIATION.md` C-03
- **Data:** 2026-10-10

## Contexto

A Especificação §8.1 usa `settingSources: []` para o processo de agentes não carregar nada do disco. O pacote de agentes diz que, assim, as skills não carregam, e troca para `["project"]` com `cwd` no repositório.

## Decisão

Proposta: a app **injeta explicitamente**, a cada tarefa, o prompt do agente, as skills da ficha dele e os arquivos de `knowledge/` listados (o Manual §4 já diz que o runtime entrega só os arquivos da ficha), mantendo `settingSources: []`. O `run-agent.ts` do pacote permanece como ferramenta do modo manual.

## Consequências

O processo de agentes não lê `.claude/settings.json`, hooks nem `CLAUDE.md`, e não precisa de `jq` na imagem. A trava de escrita vem da ausência de credenciais (INV-001), das ferramentas em processo somente-leitura e do hook programático `PreToolUse`. Decisão do dono no M2; reversível.
