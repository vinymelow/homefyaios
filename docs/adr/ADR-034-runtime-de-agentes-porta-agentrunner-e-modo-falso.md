# ADR-034 — Runtime de agentes: porta AgentRunner, modo falso e prompt por injeção explícita

- **Status:** Proposta
- **Origem:** ADR-024, ADR-029 (Q-02), Especificação §8; INV-013
- **Data:** 2026-10-10

## Contexto

A Especificação §8.1 mostra o runtime chamando `query()` do Claude Agent SDK. Mas (a) o desenvolvimento e os testes **não podem** chamar um modelo de verdade (INV-013 manda que nada de plataforma real seja tocado, e uma chamada custa dinheiro), (b) o M2 precisa provar o pipeline inteiro antes de existir chave da Anthropic, e (c) a Especificação e o pacote de agentes divergem sobre como entregar prompt, skills e conhecimento (C-03, ADR-029, ainda sem decisão do dono).

## Decisão

Proposta:

1. **Porta `AgentRunner`.** O runtime (`apps/alfred/src/agents/runtime.ts`) recebe a execução por uma interface pequena (`run(definição, entrada, contexto) → resultado do SDK`). Há duas implementações: `SdkAgentRunner`, que chama `query()` com as opções do §8.1 (ambiente mínimo com só `PATH`, `HOME` e `ANTHROPIC_API_KEY`; `settingSources: []`; `persistSession: false`; `strictMcpConfig`; `permissionMode: 'dontAsk'`; orçamento e turnos; saída em JSON Schema), e `FakeAgentRunner`, determinístico, que devolve a saída de cada agente a partir de roteiros e entradas, com falhas injetáveis (saída inválida, estouro de orçamento, erro transitório). O resto do runtime (validação com zod, `finalize`, custo, eventos) é o mesmo nos dois.
2. **O modo falso é o padrão.** `CONNECTORS_MODE=fake` (INV-013) vale também para o modelo: o `alfred-agents` só importa o SDK com `real`. Sem chave, sem chamada, sem custo.
3. **Prompt por injeção explícita** (a recomendação da ADR-029, reversível): o prompt do sistema é o corpo do arquivo do agente em `.claude/agents/`, mais o `SKILL.md` de cada skill da ficha dele, mais os arquivos de `knowledge/` listados no bloco `<knowledge>`. A **versão do prompt é o SHA-256 do texto montado** (ADR-024), guardada em cada `agent_tasks.prompt_version` e em `prompts.lock.json`; um teste falha se o arquivo mudou e o lock não, o que obriga a nova avaliação (§15.3).
4. **Ferramentas em processo, só leitura**, escopadas ao produto da tarefa (o argumento da ferramenta não escolhe o produto). O hook `PreToolUse` do SDK nega qualquer ferramenta fora da lista do agente.
5. **O SDK não é empacotado** no `dist/` (ele inicia um subprocesso e precisa dos próprios arquivos). Fica como dependência externa instalada só na imagem do `alfred-agents`; as imagens da API e do scheduler não o carregam.

## Consequências

- Os testes cobrem o `SdkAgentRunner` contra uma função `query` falsa que imita o fluxo de mensagens do SDK, provando as opções passadas (nenhuma variável `*_WRITE`, nenhuma ferramenta nativa de arquivo ou terminal, `settingSources` vazio) e o mapeamento de resultados do `finalize`.
- A qualidade do modelo (as avaliações do §15.3 com nota de um avaliador) **só se mede com chave real**: o que roda em falso é a parte determinística (validação de schema, fatos existentes, termos proibidos, HTML pelo sanitizador). A rodada real do T-214 é um portão do dono.
- Se o dono escolher `settingSources: ['project']`, muda a montagem do prompt e a imagem (`jq`, o repositório no `cwd`); o contrato de saída e os testes de comportamento não mudam.
