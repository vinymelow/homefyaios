# Runbook: agentes (M2, Product Engine)

Quando usar: subir o `alfred-agents`, entender por que uma execução parou em `BLOCKED`, reproduzir um caminho com o modo
falso, mudar o prompt de um agente ou ligar o modelo de verdade (portão do T-214). Fontes: `docs/IMPLEMENTATION.md` §7 e §8,
`docs/adr/ADR-034-runtime-de-agentes-porta-agentrunner-e-modo-falso.md`, `docs/RECONCILIATION.md` (G-36 a G-45).

O que está pronto **em falso**: o orquestrador, o runtime, as ferramentas, os agentes A1 a A5 (roteiros determinísticos), a
camada determinística da avaliação e o processo `alfred-agents`. O que **só você** consegue fazer está marcado com
**[dono]**: a chave da Anthropic, a rodada real de 10 produtos (T-214), a escolha dos atores do Apify e as respostas às
perguntas abertas que bloqueiam texto de página (garantia, devolução, prazo de entrega, ofertas).

## 1. Os dois modos

| | Modo falso (padrão) | Modo real **[dono]** |
| --- | --- | --- |
| `CONNECTORS_MODE` | `fake` | `real` |
| Quem responde | `FakeAgentRunner`: roteiros A1 a A5 que chamam as **mesmas** ferramentas do agente | `SdkAgentRunner`: Claude Agent SDK, um subprocesso por tarefa |
| Chave da Anthropic | nenhuma (`ANTHROPIC_API_KEY` nem é lida) | obrigatória, só em `infra/secrets/agents.env` |
| Páginas de fora | `FixturePageFetcher`: páginas sintéticas (`supplier.example`, `shop-a` a `shop-d`) | `HttpPageFetcher`: HTTPS público, travado contra SSRF |
| Custo | simulado, só para o livro de custos e os tetos terem o que contar | o do modelo |
| Como reconhecer | `agent_tasks.sdk_session_id` **nulo** (o Jarvis marca a execução como simulada) | preenchido |

A garantia contra o descuido: o `FakeAgentRunner` nunca é montado com `CONNECTORS_MODE=real` (INV-013), e as diretivas da
§4 só existem para ele.

## 2. Subir e o que o boot recusa

O processo é `node dist/main.agents.js` (o Compose já faz isso: `pnpm infra:init` gera `infra/secrets/agents.env` com a
senha do papel `agents_rw`, e `pnpm infra:up` sobe o serviço `alfred-agents`). Ele **não sobe** se:

- conectar com um papel diferente de `agents_rw` (privilégio mínimo, ADR-028);
- houver no ambiente qualquer variável terminada em `_WRITE` (INV-001);
- o prompt de algum agente tiver mudado sem o `.claude/prompts.lock.json` mudar junto (§3);
- `CONNECTORS_MODE=real` sem `ANTHROPIC_API_KEY`, com a chave incompleta ou sem o Claude Agent SDK instalado na imagem. O
  boot diz qual é o problema; todos os erros de configuração saem juntos.

Os limites de cada agente (modelo, turnos, teto em dólares, prazo e páginas lidas) valem os da §8.2 e são trocados por
variável (`AGENT_MODEL_<id>`, `AGENT_MAX_TURNS_<id>`, `AGENT_BUDGET_USD_<id>`, `AGENT_TIMEOUT_SECONDS_<id>`,
`AGENT_MAX_FETCHES_<id>`; exemplos comentados em `infra/secrets/agents.env.example`). O teto de cada tarefa e o
`max_cost_usd` do playbook são independentes: a soma dos tetos iniciais de A1 a A5 é US$ 2,70, abaixo dos US$ 3,00 do fluxo,
mas se você subir os tetos por tarefa a execução ainda para em `cost_cap` ao chegar ao do playbook (§5).

Um processo roda **uma tarefa por vez**. Para mais vazão, suba réplicas do serviço (G-42); o banco impede duplicata
(`UNIQUE` por passo e tentativa) e o job duplicado de uma tarefa já terminada não repete nada.

## 3. Mudar o prompt de um agente

O prompt de cada agente é o texto montado: corpo de `.claude/agents/<ficha>.md` + `SKILL.md` de cada skill da ficha + os
arquivos de `knowledge/` listados no bloco `<knowledge>`. A versão é o SHA-256 desse texto, gravada em cada tarefa
(`agent_tasks.prompt_version`) e travada em `.claude/prompts.lock.json`.

1. Edite a ficha, a skill ou o arquivo de conhecimento.
2. `pnpm --filter @homefy/alfred exec tsx src/cli.ts prompts` mostra quais agentes divergem do lock (e o `lexicon.lock.json`
   do léxico determinístico do Auditor).
3. Rode a avaliação do agente (`evals/<agente>/`, §15.3). Mudar prompt sem avaliar é o que o lock existe para impedir.
4. `... prompts --write` regrava os locks; commite os dois arquivos junto com a mudança.

O boot do `alfred-agents` e o teste `test/agents/prompts.test.ts` (dentro do `pnpm test`) recusam a divergência. O texto que
vai ao modelo é o mesmo nos dois modos, então o hash muda nos dois.

## 4. Dirigir o modo falso (diretivas)

Para provar um caminho da máquina sem modelo, escreva nas **anotações do envio** (campo de notas do produto) uma ou mais
diretivas `fake:<ação>` ou `fake:<ação>:A#`. Só o `FakeAgentRunner` as lê (G-38); com o modelo de verdade, o texto vira dado
dentro do envelope `untrusted` e **não faz nada** (INV-004).

| Diretiva | Agente padrão | Efeito |
| --- | --- | --- |
| `fake:rework` | A3 | a primeira versão sai com um número errado; o Auditor manda refazer (REWORK), o A3 reescreve e a segunda versão passa |
| `fake:block` | A3 | a copy promete entrega em 2 dias, o que nenhuma política sustenta; o Auditor veta (BLOCK): `BLOCKED` por `audit_block` |
| `fake:thin` | A3 | o A3 declara fatos insuficientes (`THIN_FACTS`): `BLOCKED` por `thin_facts` |
| `fake:invalid-once` | A1 | primeira saída inválida; a nova tentativa, com a mensagem de validação, passa |
| `fake:invalid-always` | A1 | saída inválida sempre: `BLOCKED` por `invalid_output` |
| `fake:error-once` | A1 | erro transitório na primeira tentativa; retenta (30 s, 2 min, 8 min) |
| `fake:budget` | A1 | estoura o orçamento da tarefa: `BLOCKED` por `budget_exceeded`, sem nova tentativa |
| `fake:expensive` | A1 | a saída fica pronta, mas o custo simulado passa do teto da tarefa: `budget_exceeded`, **nada é gravado** e o dinheiro gasto é contado |

Outro agente se escolhe com o sufixo (`fake:invalid-once:A2`). Um agente que não existe invalida a diretiva inteira.

## 5. Por que uma execução parou em `BLOCKED`

O padrão seguro é parar (INV-011). O motivo fica em `workflow_runs.block_reason`, com a frase em português que o Jarvis
mostra (`orchestrator/outcome-text.ts`):

| Motivo | O que aconteceu | O que fazer |
| --- | --- | --- |
| `decision_reject` | o A1 recomenda **rejeitar** o produto (bandeira vermelha, margem inviável, risco) | ler as razões no Intel Brief; só repetir se você discordar e corrigir a causa (custo, fornecedor, notas) |
| `decision_ask_owner` | o A1 tem perguntas que só você responde (dados que faltam) | responder nas anotações e repetir o passo |
| `decision_kit_only` | o preço realista ficou abaixo do piso de US$ 15; só vende em kit | decidir pelo kit ou descartar |
| `thin_facts` | o A3 não tem fatos verificados suficientes para escrever sem inventar | confirmar fatos no Jarvis (promove `INFERENCE` a `FACT`) ou voltar ao fornecedor |
| `audit_block` | o Auditor vetou o conteúdo (frase proibida, alegação sem fato, HTML perigoso) | ler os achados (regra, trecho, correção) e decidir |
| `rework_limit` | o Auditor pediu reescrita mais vezes do que o fluxo permite (2) | ler os achados; costuma ser fato que falta, não texto |
| `budget_exceeded` | um agente estourou o teto da tarefa | olhar o custo por tarefa; subir o teto só com motivo |
| `invalid_output` / `error` | o agente falhou mesmo depois das retentativas | ver `agent_tasks.error`; repetir o passo quando a causa passar |
| `cost_cap` | a execução chegou ao `max_cost_usd` do playbook | **não** se repete sozinha: revisar por que gastou |
| `proposal_*` | a política negou, você rejeitou, a proposta expirou ou falhou | ver a decisão e o motivo na proposta |

Cancelar ou repetir uma execução é o evento `run.control_requested`: o orquestrador é o único que mexe nela (§11.2). A rota
e os botões do Jarvis vêm no M2-g e no M2-h (esta seção ganha as telas quando existirem).

## 6. Fatos: de onde vêm e quando viram `FACT`

A classe que o agente declara é um **pedido**. O runtime decide com o que a tarefa de fato leu (G-39): `FACT` só com a página
lida na própria tarefa (`evidence`); o que vem das anotações do dono vira `INFERENCE` e só o botão "confirmar" do Jarvis o
promove; sem fonte verificável vira `UNVERIFIED`. Um fato que você confirmou nunca é trocado por valor de agente, e um valor
novo da mesma chave substitui o ativo (`superseded_by`), sem apagar o anterior (INV-006).

## 7. Ligar o modelo de verdade **[dono]**

Nada disto é feito pelo Alfred sozinho, e nada acontece antes do portão do M2 em modo real:

1. Chave da Anthropic em `infra/secrets/agents.env` (cifrada com sops, `infra/secrets/README.md`); `CONNECTORS_MODE=real`.
2. A imagem do `alfred-agents` precisa ter o Claude Agent SDK instalado (ADR-034, item 5); a imagem padrão do Alfred não o
   tem, e o boot em modo real diz isso. O alvo de imagem com o SDK fixado e travado por lockfile é pré-requisito do T-214.
3. Escolher os atores do Apify em `ops/apify-actors.yaml` (hoje todos `TODO/...`): até lá, `apify_run` devolve "não
   configurado" e o A2 relata a lacuna em vez de inventar (G-40).
4. Preencher `knowledge/brand/guarantee.md`, `ops/returns_policy.md`, `ops/shipping_policy.md` e `offers/active.yaml`:
   enquanto estiverem como exemplo, nenhuma página pode prometer prazo de entrega, garantia, janela de devolução ou oferta.
5. Rodar as avaliações de A1 a A5 com o avaliador (§15.3) e, só depois, a rodada de 10 produtos em rascunho (T-214). Nada é
   publicado: publicar é o M3.
