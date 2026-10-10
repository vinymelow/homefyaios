# Reconciliação das fontes

Este documento existe porque a fundação não pode repousar em contradições silenciosas. As quatro fontes foram escritas em dias diferentes, por perspectivas diferentes, e **divergem em pontos que viram código**. Aqui cada divergência fica registrada com a decisão que vale, quem decidiu e em que marco ela passa a pesar.

Regra de manutenção: toda contradição nova que aparecer durante a construção entra aqui **antes** de virar código. Decisão de produto ou de risco financeiro é do dono; o agente de código só recomenda.

## 1. Fontes e precedência

| Fonte | Data | O que governa |
| --- | --- | --- |
| `docs/adr/` | — | Decisões travadas. Só mudam por nova ADR. |
| `docs/IMPLEMENTATION.md` (Especificação) | 8/10/2026 | **Contrato do código**: tabelas, rotas, eventos, tipos, variáveis, testes. |
| `docs/AGENTS-MANUAL.md` (Manual) | 8/10/2026 | Os agentes: elenco, prompts, integrações, conhecimento, skills; parâmetros de mídia e do Q4. |
| `docs/BLUEPRINT.md` | 7/10/2026 | Intenção: o quê e por quê. Não é contrato de código. |
| `.claude/`, `knowledge/` (pacote `homefy-agents`) | 8/10/2026 | Implementa o Manual. Sua configuração de execução manual não é a da app. |

**Regra de desempate.** Vence a fonte mais específica e mais recente sobre o assunto. Em empate, vence o valor que **reduz risco financeiro**. Dúvida real, que muda dinheiro, reputação ou conformidade: pergunta ao dono.

Integridade: os três documentos em `docs/` são cópias byte a byte dos arquivos enviados.

| Arquivo | SHA-256 |
| --- | --- |
| `BLUEPRINT.md` | `8a0d95cff3bf10f46490c4bdf32f9b6a2e24d17465fc6b58f648017800a1deab` |
| `IMPLEMENTATION.md` | `26f9efc94eb7035e903df054ab7ebd5169e82bfdd838b3d530f52d034325b424` |
| `AGENTS-MANUAL.md` | `b5f5ec647c5f4a65d15a40beca3670c12bbce3c2c36733d74b177090a99a6971` |

## 2. Contradições

| ID | Assunto | Fonte A | Fonte B | Decisão | Status |
| --- | --- | --- | --- | --- | --- |
| C-01 | Elenco de agentes | Especificação §4.2, §4.3, §6.2, §8.2: **A1–A8** (regex do ator `agent:A[1-8]`, `AGENT_MODEL_A1…A8`) | Manual: **A0–A9** (A0 Alfred como agente conversacional; A9 Redator de Retenção) | O Manual vence (mais recente, e declara que completa os outros). Regex do ator vira `agent:A[0-9]`; variáveis `AGENT_MODEL_A0…A9`; contrato `RetentionDraft` entra com o A9 (M7); A0 entra no runtime no M4. **ADR-023** | Resolvida |
| C-02 | Onde vivem prompts e skills | Manual §1: `apps/alfred/src/agents/prompts/<id>@<versão>.md` e `knowledge/skills/<nome>/SKILL.md` | Manual §17.1 e pacote: `.claude/agents/*.md` e `.claude/skills/*/SKILL.md` | `.claude/` é a fonte canônica: um só conjunto de arquivos serve ao modo manual e à app (o Manual §17.1 diz isso). A "versão" do prompt exigida pela Especificação §8.4 é o **hash de conteúdo**, registrado em `prompts.lock.json` com a data da última avaliação aprovada (M2). **ADR-024** | Resolvida |
| C-03 | `settingSources` do Agent SDK | Especificação §8.1: `[]` (sem configurações, `CLAUDE.md` ou skills do disco) | Pacote (`README`, `run-agent.ts`): `["project"]`, para as skills carregarem | Recomendação: a app **injeta explicitamente** prompt + skills do agente + arquivos de `knowledge/` da ficha dele e mantém `[]`, preservando o isolamento (nada do disco, nenhum hook no processo de agentes). O `run-agent.ts` fica como ferramenta do modo manual. **ADR-029 (proposta)** | **Aguarda o dono** (decide no M2; reversível) |
| C-04 | Versão do Postgres | Blueprint §12: Postgres 16 | Especificação ADR-004: **PostgreSQL 17** + pgvector | 17. Testes rodam em `pgvector/pgvector:pg17` (Testcontainers) | Resolvida |
| C-05 | Moeda | Blueprint §4.2 e §14: "euros", "€10 mil" | Especificação §1.1 e §2: **USD**, centavos; "US$ 10 mil" | USD. A métrica-norte é horas humanas por US$ 10 mil de receita | Resolvida |
| C-06 | Onde existem credenciais de escrita | Blueprint, Anexo A: `packages/executors/*` | Especificação §4.1–4.2: `apps/alfred/src/executors/**` e `connectors/**`, só no processo `alfred-executor` | A Especificação vence. O `CLAUDE.md` já usa o caminho certo | Resolvida |
| C-07 | Nomes de tabelas e colunas | Blueprint §6.1 (`limits(scope, metric, value, window)`, `evidence_packs`, `events.subject`) | Especificação §5 (`limits(key, value, …)`, `evidence`, `events.subject_type/subject_id`) | A Especificação vence | Resolvida |
| C-08 | Catálogo de eventos | Blueprint §6.2 (`audit.passed`, `page.staged`, `ad.launched.paused`…) | Especificação §6.3 (`audit.verdict`, `ad.created_paused`…) | A Especificação vence (35 tipos) | Resolvida |
| C-09 | Formato das políticas | Blueprint, Anexo D (`allow_if` em mapa, `else`) | Especificação §9.2 (`fact`/`op`/`value`, `min_level_for_auto`, `approval`) | A Especificação vence | Resolvida |
| C-10 | Em que processo rodam os motores determinísticos (E1, E2, E3) | Especificação §4.2: `alfred-agents` executa "agentes A1–A8 e motores E1–E3" | Especificação §5.6: `agents_rw` **não** lê `limits`, `autonomy_levels`, nem toca `approvals` e `actions`; nenhum papel recebe `INSERT` em `policy_decisions`. Mas E2 precisa dos tetos, E1 das regras de mídia e E3 dos níveis de autonomia | Os motores lidam com dinheiro e não devem morar no processo que lê conteúdo não confiável (princípio 2). Recomendação: **E1, E2 e E3 rodam no `alfred-api`** (plano de controle, sem LLM); o `alfred-agents` roda só LLM e lê o envelope de verba já calculado. No M0, `api_rw` já recebe `INSERT` em `policy_decisions` e pode emitir como `engine:E1..E3`; `agents_rw` lê apenas o `killswitch`. **ADR-028 (proposta)** | **Aguarda o dono** (decide no M2, T-212) |
| C-11 | Quem pode subir o kill switch | Especificação §5.6: só `api_rw` muda o kill switch | Especificação §10.3 (`tools.lock.json` diferente → nível 1, no executor) e §17.4 (sem métricas por 6 h → nível 1, no scheduler) | Função `raise_killswitch` (**só sobe**) para `api_rw`, `executor_rw`, `scheduler_rw` (processos sem LLM). `lower_killswitch` só para `api_rw`, e o API exige passkey recente. `agents_rw` nunca toca. Subir reduz risco, então é sempre permitido | Resolvida (M0) |
| C-12 | Gatilho de fadiga | Blueprint §9.3: CTR cai ≥ 30% do pico e a frequência sobe | Manual §15 e `limits.yaml`: CTR ≥ 20% abaixo da própria linha de base **e** frequência 7 d > 2,5 | O Manual vence (mais recente, com fonte). É parâmetro em `limits`, ajustável | Resolvida |
| C-13 | Contagem de páginas sem HTML | Blueprint M1/M3: "26 sem HTML" | Especificação §10.2: "origem dos números 26 e 29 do blueprint" (o Blueprint só traz o 26) | Dado a conferir. O M1 mede na loja e reporta o número real; nenhum teste fixa 26 ou 29 contra dados reais. **Em falso**, a Shopify falsa reproduz 68/26/29 por construção: são propriedades da fixture, e é só ela que os testes fixam. O Pipeline já mostra os dois filtros (Sem HTML, Sem texto) e o Núcleo, o total e o "sem HTML"; quem mede a loja real é o dono, ao ligar o token de leitura (`docs/runbooks/shopify.md` §4) | Aberta (M1, no real) |
| C-14 | Em que processo rodam o sincronizador de catálogo, a ingestão de métricas, a reconciliação e o orquestrador | Especificação §4.2: `alfred-scheduler` só "dispara jobs agendados" e nunca recebe tokens externos; os tokens de **leitura** (Shopify, Meta, Apify) ficam no `alfred-agents` | Especificação §5.6 e §6.3: `agents_rw` só emite `agent:*` e não escreve em tabelas de domínio; `catalog.synced`, `metrics.ingested` e `product.stage.changed` têm emissor `system`, que só `api_rw` e `scheduler_rw` podem usar | Recomendação: o orquestrador roda no `alfred-scheduler` (só banco, sem token); os workers de leitura (sincronizar, ingerir, reconciliar) rodam no `alfred-api` com tokens **de leitura**, `api_rw` ganha escrita nas tabelas de catálogo e métricas, e o esquema do pg-boss passa a valer também para `api_rw`. Nada disso dá a um processo com LLM um token ou um papel novo. **ADR-032 (Proposta)** | **Decidida provisoriamente no M1 e implementada** (T-102 a T-104): o scheduler recebe o token de leitura e roda os workers de leitura; aguarda o dono (Q-07) |

## 3. Lacunas preenchidas

O contrato é omisso ou incompleto nestes pontos. O preenchimento abaixo é a menor extensão que o faz funcionar, sem mudar nenhum nome já contratado.

| ID | Lacuna | Preenchimento | Marco |
| --- | --- | --- | --- |
| G-01 | A Especificação prevê 32 tabelas, mas precisa de apoio que não lista: catálogo validado por `append_event` (§5.6), armazenamento de `Idempotency-Key` por 24 h (§11.1), bootstrap e desafios do WebAuthn (§11.4), controle de migrações | Tabelas auxiliares: `event_types`, `api_idempotency`, `bootstrap_codes`, `webauthn_challenges`, `schema_migrations`. As 32 tabelas de domínio não mudam | M0 |
| G-02 | A matriz de papéis (§5.6) não cobre tabelas de infraestrutura (`event_dispatch`, `webhook_receipts`, esquema `pgboss`) | Matriz declarativa em `packages/db/src/roles/matrix.ts`. Um teste exige **decisão explícita por tabela × papel** (sem decisão, o teste falha). Padrão: negar | M0 |
| G-03 | A Especificação §13.1 pressupõe um "servidor de testes injetando um `limit.breached`", e o Blueprint (Anexo B) pede `POST /events`, mas a tabela de rotas (§11.2) não tem rota de injeção | `POST /api/test/events`, registrada **só** com `ALLOW_TEST_INJECTION=1` e nunca em produção (o boot recusa a combinação) | M0 |
| G-04 | A §5.5 resume criativos, anúncios, métricas, pedidos, experimentos, lições, custos, mensagens | Cada tabela é desenhada no marco que a usa, e a §5.5 é atualizada no mesmo PR | M1–M7 |
| G-05 | Três diagramas se perderam na exportação ("embedded content"): arquitetura de runtime (Especificação §3), fluxo de 11 passos (§14.1) e calendário do Q4 (Manual §3.3) | Reconstruídos a partir do texto ao redor, em `docs/diagrams/`, **rotulados como reconstrução** | Fase 0 |
| G-06 | Fuso e moeda da conta de anúncios da Meta (P1) desconhecidos | Nenhum código compara "dia da loja" com "dia da conta" sem conversão explícita (`@homefy/core`, `time`). O valor real bloqueia o M6 | M6 |
| G-07 | O §4.1 coloca o Playwright em `apps/jarvis/e2e`, mas o teste de ponta a ponta precisa subir o Postgres, a API e o agendador, e o Jarvis **nunca** acessa o banco (barreira de lint também nos testes dele) | O pacote `e2e/` fica na raiz do repositório; o §4.1 foi corrigido no mesmo commit. O Jarvis continua só interface | M0 |
| G-08 | A Especificação diz que descer o kill switch "exige passkey recente", mas não diz o que acontece se o nível mudou entre a leitura da tela e o clique (um gatilho automático pode subir o nível nesse intervalo) | `expectedLevel` opcional em `POST /api/killswitch`: ao descer, o banco confere o nível atual sob a trava da linha e recusa com 409 se for outro (migração `0006`). O Jarvis sempre envia e também desativa os botões de descer com os dados atrasados. Pela INV-011, na dúvida o sistema fica parado | M0 |
| G-09 | O §12.5 pede o orçamento de 250 KB de JavaScript e contraste AA, mas nenhum teste os impunha, e um `node:crypto` em `packages/core` já havia inflado o Jarvis em ~140 KB sem ninguém ver | INV-023 (nova): pacotes isomórficos sem `node:*` (lint) e orçamento medido no e2e; contraste e WCAG 2.2 AA conferidos com axe nos dois temas | M0 |
| G-10 | O resumo do Compose (§4.4) não tem o contêiner de migração que o §17.2 manda usar ("`alfred migrate` num contêiner avulso"), nem diz onde ficam os Dockerfiles | Serviço `migrate` (termina sozinho, único com a credencial de administrador) que a API e o scheduler esperam (`service_completed_successfully`); Dockerfiles em `apps/<app>/Dockerfile` com a raiz do repositório como contexto; composição em camadas (`compose.yml` + `.local`, `.e2e` ou `.prod`) em vez de dois arquivos | M0 |
| G-11 | O §4.4 diz que o domínio interno "só responde dentro da rede Tailscale", sem dizer como impor isso se alguém alcançar o IP público | Duas travas no Caddy: o site interno escuta só no IP da Tailscale (`bind`) e só atende a faixa da Tailscale (`remote_ip 100.64.0.0/10`); o Caddy roda com `network_mode: host` (vê o IP real de quem chega) e a API e o Jarvis publicam só em `127.0.0.1`. Um teste sobe o Caddy real com as regras de produção | M0 |
| G-12 | O §17.4 manda o scheduler avisar o healthchecks.io a cada 5 minutos, mas não diz quando o aviso NÃO deve sair | O aviso de "vivo" só sai se o banco responde e o despachante varreu o Ledger há menos de 60 s; checagem ruim manda `/fail` com o motivo e processo travado fica em silêncio. Pela INV-011, na dúvida não diz "vivo" | M0 |
| G-13 | O §5.2 lista só as colunas de negócio de `products` e `product_variants`, mas o sincronizador precisa guardar o que a Shopify diz (status, tipo, fornecedor da loja, tags, SEO, se a página tem texto e HTML, mídia, datas, hash do conteúdo, quando conferiu e se sumiu), o histórico de sincronizações e as execuções agendadas. Quem escreve o quê também não estava definido | Migração `0007`: colunas de **espelho** em `products` e `product_variants` (mais `inventory_item_gid` e `removed_at` na variante), `catalog_syncs` e `scheduled_runs`. O `scheduler_rw` escreve só as colunas de espelho (privilégio por coluna) e nunca estágio, custo, fornecedor, categoria nem mercado; `shopify_snapshots` é imutável. Nenhum nome contratado muda | M1 |
| G-14 | Nem o §13.2 nem o §14.1 dizem em que estágio entra um produto que já existe na loja e que o pipeline nunca viu | Só na importação: ativo **com** HTML → `PUBLISHED` (o pipeline não precisa refazer a página); ativo sem HTML ou rascunho → `INTAKE` (a fila de trabalho do M2); arquivado → `ARCHIVED`. O sincronizador não tem privilégio para mudar o estágio depois; a partir daí ele é do orquestrador. Cada importação grava `product.stage.changed` com `from: null` | M1 |
| G-15 | O §13.2 nomeia as nove colunas do Pipeline e diz quais estágios cabem em duas (Entrada: `SUBMITTED` a `RESEARCH`; Criação: `STRATEGY` a `AUDIT` mais `REWORK`), mas não diz onde ficam `PAUSED_STOCK`, `AD_TEST_READY`, `LEARN` nem `FATIGUE` | `PAUSED_STOCK` → Bloqueado; `AD_TEST_READY` e `LEARN` → Em teste; `FATIGUE` → Escala; `CREATIVE_BRIEF`, `CREATIVES` e `CREATIVE_REVIEW` → Criativos; `KILLED` e `ARCHIVED` → Encerrado. É um `Record` completo em `@homefy/contracts` (`MACRO_STAGE_OF`): estágio novo sem coluna não compila | M1 |
| G-16 | O §10.2 manda paginar o catálogo de 50 em 50, mas a Shopify cobra por custo: com 10 variantes por produto, 50 produtos custam ~1.250 pontos e passam do teto de 1.000 por consulta (`MAX_COST_EXCEEDED`) | Padrão 25 produtos (~627 pontos) e variantes de 10 em 10 (uma consulta extra para o produto que tem mais); `CATALOG_PAGE_SIZE` (1 a 250) ajusta, e o leitor encolhe a página à metade sozinho se a Shopify recusar o custo | M1 |
| G-17 | O §15.2 pede uma "Shopify" falsa com 68 produtos, mas uma fixture de respostas mudas não pega consulta inválida (INV-007) | A falsa **executa** as consultas de verdade (graphql-js) contra um subconjunto do schema escrito à mão; o teste de contrato valida cada consulta contra esse subconjunto a cada commit e, todo dia (`shopify-schema.yml`), contra a introspecção oficial da versão `2026-10`. Os 68 produtos (66 ativos, 2 rascunhos, 26 sem HTML, 29 sem texto, um com 12 variantes) são sintéticos | M1 |
| G-18 | O §10.2 manda criar as assinaturas de webhook com `webhookSubscriptionCreate` no boot, mas isso é uma **escrita** na loja, e escrita só existe no `alfred-executor` (INV-001) | As assinaturas são declarativas, na configuração do app de leitura (`shopify.app.toml`, `docs/runbooks/shopify.md` §3). A Alfred só **lê** `webhookSubscriptions` a cada sincronização e avisa (`health.degraded`) se faltar alguma. Os caminhos são `/webhooks/shopify/<slug>` (`products-create`, `products-update`, `inventory-levels-update`, `orders-paid`, `refunds-create`) | M1 |
| G-19 | Nada define o que fazer quando um produto some da lista da Shopify, nem quando a lista vem truncada (INV-006, INV-011) | O produto ganha `removed_at` (nunca é apagado) e só depois de ler o catálogo **inteiro**; se o número a remover passar de `CATALOG_MAX_REMOVED_RATIO` (0,5), a sincronização recusa marcar qualquer remoção e avisa. Voltando à loja, o produto volta sozinho | M1 |
| G-20 | O §10.2 não diz o que gravar de um webhook nem o que fazer com um corpo que a Shopify mandou assinado mas que não bate com o esperado | O evento é **mínimo** (GID, data, quantidade; pedido só com linhas e total, sem dado de cliente, §16.2). Corpo assinado fora do contrato responde 200 (para a Shopify não desistir da assinatura), vira recibo sem evento e um `health.degraded` por tópico por dia. Pedido em outra moeda que não USD é ignorado (INV-010). A chave de idempotência é `shopify:wh:<id da entrega>` (§6.2) | M1 |
| G-21 | O §17 pede reconciliação às 03:00 e o ADR-031 traz o cron do pg-boss, mas o horário é de **relógio de parede** num fuso com horário de verão, e com duas instâncias a tarefa não pode rodar duas vezes | `DailyScheduler`: cada ocorrência é reivindicada em `scheduled_runs` (PK `(name, due_at)`) na mesma transação que enfileira o job; a ocorrência perdida durante uma queda roda **uma vez** ao voltar; na primeira vez só se anota a ocorrência atual. Horário em `CATALOG_RECONCILE_AT` (fuso da loja) | M1 |
| G-22 | O §6.1 não dá política de tentativas às filas | As três filas do catálogo têm 5 retentativas com espera de 1 minuto dobrando, fixadas pelo migrador (`QueueSpec`); `catalog.sync` é `short` (a fila recusa pedido repetido, o que também impede duas cargas iniciais seguidas). A política de uma fila não muda depois de criada | M1 |
| G-23 | O ambiente onde o M1 foi escrito não alcança `shopify.dev` nem a loja | Os formatos do Dev Dashboard e do `shopify.app.toml` no runbook seguem a documentação como era conhecida e **precisam ser conferidos** antes de implantar; o que o Alfred exige (versão, escopos, caminhos) é testado, o que a Shopify aceita no painel não | M1 |

## 4. Parâmetros em conflito

Parâmetros vivem na tabela `limits`, nunca no código. Quando duas fontes dão valores diferentes, a coluna "Valor inicial" diz qual entra como semente. **Nenhum teto financeiro é semeado com valor inventado** (P8): sem teto definido pelo dono, ações que gastam são negadas (padrão seguro, INV-011).

| ID | Parâmetro | Valores nas fontes | Valor inicial | Quem confirma |
| --- | --- | --- | --- | --- |
| P-01 | Horário silencioso (Lisboa) | 22:00–08:00 (Blueprint §5.3) · 23:00–08:00 (`limits.yaml`) | 23:00–08:00 (é o arquivo que os agentes leem) | Dono, no M4 |
| P-02 | Matar sem nenhuma compra | gasto ≥ 2× o CPA de equilíbrio (Blueprint §9.3) · ≥ 1,5× (`limits.yaml`) | 1,5× (protege mais o dinheiro) | Dono, no M6 |
| P-03 | Matar por CPA | CPA > 1,5× após gastar ≥ 3× o equilíbrio (Blueprint) · CPA > 1,3× após ≥ 3 compras por 3 dias (`limits.yaml`) | `limits.yaml` (o modo sombra mede) | Dono, no M6 |
| P-04 | Divergência Shopify × plataforma | 20% (Especificação, `POL-BUDGET-001`) · 25% (`limits.yaml`) | 20% (mais restritivo). A política referencia a chave de `limits` em vez de repetir o número | Dono, no M6 |
| P-05 | Fadiga: queda de CTR | 30% do pico (Blueprint) · 20% da linha de base (Manual) | 20% da linha de base | Dono, no M6 |
| P-06 | Candidato a escalar | CPA ≤ 0,8× o equilíbrio e ≥ 5 compras em ≥ 3 dias (Blueprint) · razão-alvo 0,7 e mínimo de 3 compras (`limits.yaml`) | Não codificar antes do M6; o modo sombra decide | Dono, no M6 |
| P-07 | Cobertura mínima de estoque para escalar | 14 dias (`POL-BUDGET-001`) | 14 dias | Dono, no M6 |
| P-08 | Tetos financeiros (gasto diário, teste por produto, IA por produto) | Valores em `limits.yaml` estão marcados `TODO(owner)` | **Sem semente.** Ficam indefinidos até o dono decidir | Dono (pendência P8), antes do M5 |

## 5. Decisões que aguardam o dono

| ID | Decisão | Bloqueia | Recomendação |
| --- | --- | --- | --- |
| Q-01 | O repositório GitHub `vinymelow/homefyaios` está **público**; o Blueprint (§11) pede privado, e os documentos têm dados da loja e achados de conformidade do catálogo | Qualquer `git push` | Tornar privado em *Settings → Danger Zone → Change visibility*. Nada foi publicado até lá |
| Q-02 | C-03: `settingSources` | M2 | Injeção explícita com `[]` |
| Q-03 | C-10: motores E1, E2 e E3 no `alfred-api` | M2 (T-212) | Aceitar |
| Q-04 | P-01 a P-07 | M4 a M6 | Confirmar ou ajustar os valores iniciais |
| Q-05 | Pré-requisitos de contas, acessos e dados (Especificação §1.2, §1.3 e P1–P9) | Portões de cada marco | Ver `docs/ROADMAP.md` |
| Q-06 | **Dois apps na Shopify**: um de leitura (M1) e outro de escrita (M3). O token de um app carrega todos os escopos do app; um app só, que ganhasse `write_products` no M3, transformaria o token de leitura do scheduler em token de escrita (INV-001). O leitor já recusa um token com qualquer `write_*` | Ligar o M1 à loja real; o M3 | Aceitar os dois apps (`docs/runbooks/shopify.md` §1) |
| Q-07 | ADR-031 (pg-boss 12 atrás de `JobQueue`) e ADR-032 (sincronização e ingestão no `alfred-scheduler`, C-14), ambas propostas | Nada (reversíveis: troca de fiação) | Aceitar as duas |

## 6. Alterações feitas nos documentos-fonte

Quando o código obriga a mudar um nome contratado ou a acrescentar ao contrato, a alteração é feita **no documento afetado, no mesmo commit**, e listada abaixo:

| Commit | Documento | Mudança | Motivo |
| --- | --- | --- | --- |
| T-003 | `IMPLEMENTATION.md` | Novo §5.7 "Adendos de implementação (M0)": tabelas auxiliares, retorno de `append_event`, funções do kill switch, gatilhos de proposta e ação, matriz de privilégios | Registrar o que o código acrescentou ao contrato, sem renomear nada |
| T-004 | `IMPLEMENTATION.md` | §6.1 passos 4 e 5 reescritos (a reivindicação em `event_dispatch` é que garante o exatamente-uma-vez; `singletonKey` só identifica o job em filas `standard`); §5.7 ganha os adendos de fila, despachante e `emit` | O texto original atribuía a idempotência à `singletonKey`, o que o pg-boss não faz em filas `standard` (conferido na tipagem da biblioteca) |
| T-008/T-010 | `IMPLEMENTATION.md` | §4.1 (o `e2e/` sai de `apps/jarvis` e vai para a raiz), §11.2 (`expectedLevel` no `POST /api/killswitch`) e §5.7 (adendos do kill switch, do Jarvis, dos pacotes isomórficos e dos testes de ponta a ponta) | G-07, G-08 e G-09 |
| T-009 | `IMPLEMENTATION.md` | §4.1 (Dockerfiles, `infra/` em camadas, `renovate.json`), §4.3 (variáveis do `migrate`, do Jarvis, do Caddy e do sinal de vida), §4.4 (os arquivos reais do Compose), §5.7 (adendo de infra) e §15.1 (as duas pilhas de ponta a ponta) | G-10, G-11 e G-12 |
| T-101 a T-105 | `IMPLEMENTATION.md` | §4.2 (o scheduler recebe o token de leitura), §4.3 (`CONNECTORS_MODE`, `SHOPIFY_*` e `CATALOG_*`), novo §5.8 "Adendos de implementação (M1)", §6.2 (formatos de chave de idempotência do M1) e §6.3 (assuntos de `catalog.synced`; o sincronizador emite `product.stage.changed`), §10.2 (leitura no scheduler, página de 25, assinaturas declarativas), §11.2 (rotas de produtos e `:slug` do webhook), §13.2 (escopo do Pipeline no M1), §15.1 e §15.2 (contrato e Shopify falsa) e §18.2 (status) | G-13 a G-23, C-14 e ADR-032 |

## 7. Diagramas reconstruídos

A exportação dos documentos substituiu três diagramas por marcadores `[embedded content: …]`. Os arquivos em `docs/diagrams/` foram reconstruídos **a partir do texto** (não do original): servem para ler o sistema de relance e devem ser descartados se o diagrama original reaparecer.
