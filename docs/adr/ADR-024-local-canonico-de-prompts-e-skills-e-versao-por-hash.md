# ADR-024 — Local canônico de prompts e skills, e versão por hash

- **Status:** Aceita
- **Origem:** `docs/RECONCILIATION.md` C-02
- **Data:** 2026-10-10

## Contexto

O Manual §1 aponta `apps/alfred/src/agents/prompts/<id>@<versão>.md` e `knowledge/skills/`, mas o próprio Manual §17.1 e o pacote `homefy-agents` usam `.claude/agents/` e `.claude/skills/`, para que os mesmos arquivos sirvam ao modo manual e à app. A Especificação §8.4 exige que a versão do prompt seja gravada em cada tarefa e que mudar um prompt rode a avaliação do agente.

## Decisão

`.claude/agents/*.md` e `.claude/skills/*/SKILL.md` são a **fonte única**. A versão de um prompt é o `sha256` do conteúdo do arquivo, guardado em `prompts.lock.json` junto com a data da última avaliação aprovada. O CI falha se o hash de um agente mudou e a avaliação dele não foi refeita.

## Consequências

Nenhuma cópia versionada de prompt na app. O carregador (M2) lê `.claude/` e grava o hash em `agent_tasks.prompt_version`. O linter do pacote (`pnpm check:rules`) valida frontmatter, skills, arquivos de conhecimento citados e a trava de escrita de cada agente desde já.
