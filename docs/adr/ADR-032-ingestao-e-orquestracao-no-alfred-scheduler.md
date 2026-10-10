# ADR-032 — Sincronização, ingestão e reconciliação no alfred-scheduler

- **Status:** Proposta
- **Origem:** `docs/RECONCILIATION.md` C-14; decidida provisoriamente no início do M1
- **Data:** 2026-10-10

## Contexto

As fontes se contradizem sobre onde roda o trabalho que lê as plataformas e grava o espelho no banco (sincronizador de catálogo, reconciliação noturna, ingestão de métricas, orquestrador):

- A Especificação §4.2 diz que o `alfred-scheduler` só "dispara jobs agendados" e nunca recebe tokens externos, e que os tokens de **leitura** ficam no `alfred-agents`.
- A §5.6 e a §6.3 dizem que o `agents_rw` só emite `agent:*` e não escreve em tabelas de domínio, e que `catalog.synced`, `metrics.ingested` e `product.stage.changed` têm emissor `system`, que só `api_rw` e `scheduler_rw` podem usar.

O sincronizador precisa, ao mesmo tempo, de um token de leitura da Shopify e de escrita nas tabelas do catálogo com emissor `system`. Nenhum dos quatro processos descritos reúne as duas coisas sem quebrar uma das regras.

## Alternativas

1. **No `alfred-agents`** (que tem os tokens de leitura): daria a um processo que lê conteúdo não confiável e roda LLM a escrita nas tabelas que alimentam o motor de margem. Reduz o princípio "quem lê o que não é confiável não decide dinheiro".
2. **No `alfred-api`**: reúne as duas coisas, mas é o processo exposto à internet (webhooks, rotas públicas); um token de leitura ali amplia o estrago de uma invasão da API.
3. **Num quinto processo (`alfred-sync`)**: o desenho mais enxuto em privilégios (sem entrada de rede, sem LLM, papel de banco próprio), ao custo de mudar a Especificação (processo novo, papel novo, serviço novo no Compose).
4. **No `alfred-scheduler`**: sem entrada de rede e sem LLM; já tem o papel `scheduler_rw`, que emite `system`, e a fila. Passa a receber tokens de **leitura**.

## Decisão

Proposta: **a alternativa 4**. Os workers de leitura (sincronizar o catálogo, reconciliar de noite e, no M6, ingerir métricas) e o orquestrador (M2) rodam no `alfred-scheduler`. Ele recebe `SHOPIFY_TOKEN_READ` (e, no M6, `META_MCP_TOKEN_READ`) e **nunca** variável terminada em `_WRITE` (INV-001, já imposta no boot). O `scheduler_rw` ganha escrita nas **colunas de espelho** das tabelas do catálogo (privilégio por coluna: não toca custo, fornecedor nem estágio) e `INSERT` nos snapshots. A API continua só com o segredo de verificação dos webhooks. Os workers são módulos independentes do processo (`defineWorker`); trocar de processo é mudar a fiação de `main.*.ts` e a matriz de privilégios.

## Consequências

- Três regras ficam intactas: nenhum LLM recebe credencial de escrita; o `agents_rw` continua sem escrever em tabela de domínio; a API não ganha token externo.
- A §4.2 muda: o scheduler recebe tokens de leitura. A §5.6 ganha a linha de escrita do `scheduler_rw` no catálogo. As duas alterações entram no mesmo commit (`IMPLEMENTATION.md`).
- Se o dono preferir a alternativa 3 (processo próprio), os workers e os testes não mudam; só a fiação, o papel e o Compose.
- Se o dono preferir a alternativa 2, mesma coisa: a fiação vai para o `main.api.ts` e o `api_rw` recebe os privilégios.

## Estado da implementação

Implementada **provisoriamente** no M1 (T-102 a T-104), enquanto o dono não decide (Q-07): o `alfred-scheduler` recebe `CONNECTORS_MODE` e `SHOPIFY_*` (só o token de **leitura**), sincroniza o catálogo, reconcilia à noite e despacha o Ledger; o `scheduler_rw` escreve apenas as colunas de espelho (migração `0007`, `packages/db/src/roles/matrix.ts`). O boot do scheduler recusa qualquer variável terminada em `_WRITE` (`apps/alfred/test/boot-scheduler.test.ts`, INV-001) e o leitor recusa um token com escopo de escrita (`apps/alfred/test/connectors/shopify.reader.test.ts`). Para trocar de processo (alternativas 2 ou 3), muda a fiação de `main.*.ts`, a matriz de privilégios e o Compose; os workers (`jobs/catalog/`) e os testes de comportamento não mudam.
