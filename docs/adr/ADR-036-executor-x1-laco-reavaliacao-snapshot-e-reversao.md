# ADR-036 — O executor X1: laço de sete etapas, reavaliação no instante, snapshot e reversão

- **Status:** Proposta
- **Origem:** Especificação §9.4, §10.1, §10.2, §14.1, §19.1; ADR-033 ("o que segue sem prova até o M3"); INV-001, INV-002, INV-003, INV-006, INV-011, INV-014
- **Data:** 2026-10-11

## Contexto

Até o M2 nada sai do Alfred: a proposta de publicar uma página é avaliada (E3), aprovada pelo dono e espera até vencer. O M3 liga a ponta: o `alfred-executor` escreve na Shopify. É o primeiro código com credencial de escrita e o primeiro que pode estragar algo que o cliente enxerga. A Especificação descreve o laço (§10.1) e as ações do X1 (§10.2), mas deixa em aberto:

- **(a)** como uma proposta liberada chega ao executor, e o que acontece se o aviso se perder;
- **(b)** o que significa "reavalia a política no instante da execução" (INV-002) num processo que não tem o motor de políticas, e que desfecho tem uma proposta que deixou de valer entre a decisão e a escrita;
- **(c)** o que entra no snapshot, o que a reversão repõe e o que é "o estado exato do snapshot" (critério do T-303);
- **(d)** como a reversão pedida pelo dono passa pelas mesmas regras de qualquer ação externa (INV-002, INV-003);
- **(e)** como o executor evita apagar trabalho do dono (INV-006) quando alguém editou a página na loja depois da publicação.

## Decisão

Proposta:

1. **Entrega.** O despachante roteia `policy.decided` e `approval.decided` para o assinante `executor`, que alimenta a fila `executor.run` (a Especificação já lista o executor como consumidor dos dois). O worker nasce de `defineWorker` (INV-014), relê a proposta e **ignora o que não libera nada** (decisão diferente de ALLOW; resposta diferente de aprovar). O evento só diz ONDE olhar. Uma varredura do próprio processo (`EXECUTOR_SWEEP_SECONDS`) reenfileira as propostas `allowed` ou `approved` ainda sem ação e retoma as ações `started` paradas há mais de `EXECUTOR_STALE_SECONDS`: um aviso perdido nunca é uma publicação perdida (e um aviso repetido nunca é uma publicação dupla, ponto 3).
2. **O laço.** O estado é gravado antes de cada efeito; a escrita externa é o único passo fora de transação:
   1. transação: `mark_proposal(executing)`, `actions(started)` com a chave `x1:<proposalId>` e `action.started`;
   2. **reavaliação** (ponto 4), antes de qualquer escrita;
   3. o kill switch é lido de novo (nível 3: a ação termina `failed` com `killswitch`, nada é escrito);
   4. o produto é lido **ao vivo**, o snapshot é gravado (`shopify_snapshots`, `pre_write`) e o `rollback` da ação é preenchido;
   5. a escrita (`productUpdate`), a única mutação do conector;
   6. a verificação, relendo a loja e comparando o texto normalizado; se falhar, o snapshot é reaplicado, a reversão é verificada, e a ação termina `failed` com `action.rolled_back`;
   7. transação: `actions(succeeded)`, `mark_proposal(executed)`, `action.succeeded` e `page.published`.
3. **Idempotência.** A chave é `x1:<proposalId>` e `actions.proposal_id` é único: uma proposta tem uma ação. Repetir a chave reaproveita o registro: `succeeded` devolve o resultado sem escrever; `started` relê a loja e, se o conteúdo desejado já está lá, só conclui. Duas execuções simultâneas da mesma proposta: a segunda não consegue o `mark_proposal(executing)` (a linha está travada e o status já mudou) e termina em silêncio.
4. **Reavaliação** (`judgeExecution`, pura, em `@homefy/policy`). Roda no executor com os fatos do banco de agora (o mesmo adaptador do E3) **mais os fatos vivos da Shopify**, lidos no passo 4: o produto ainda existe, o estado (ACTIVE ou DRAFT) é o que a ação supõe e cada valor em dólar escrito na página é o preço de uma variante **de agora** (a conferência de variantes que o M2 deixou para o M3). Proposta `allowed` exige ALLOW agora; proposta `approved` vale se `judgeApproval(decisão do pedido, decisão de agora)` valer (a mesma regra da aprovação, G-47). Fato que não se prova fica ausente (G-50). Se a política não vale mais, a ação termina `failed` com `policy_changed` e o motivo, **sem nenhuma escrita**. A proposta passa por `executing` antes disso porque a máquina de estados da proposta (§5.4) só deixa `executing` virar `failed`, e porque assim o Ledger e o Jarvis mostram o que aconteceu.
5. **Snapshot.** O que o leitor já devolve (`CatalogProduct.snapshot` e `contentHash`, os mesmos do sincronizador) gravado em `shopify_snapshots` com `reason = 'pre_write'`. O X1 só **escreve** `descriptionHtml` e `seo`; a reversão repõe exatamente esses campos. "Estado exato" e "a loja ficou como mandei" são verificados por releitura sobre os campos que o X1 toca (`fieldsHash`, G-72), não pelo `contentHash`, que inclui estoque e preço e muda a cada pedido.
6. **Reverter é uma ação como as outras.** `POST /api/actions/:id/rollback` exige passkey recente e **cria a proposta** `shopify.revert_page` (origem `operator`, payload `{ actionId, force }`); a política a libera (`POL-REVERT-001`: a passkey que a rota exigiu é a aprovação, e a regra confere que a ação é a última bem-sucedida do produto); o mesmo laço a executa, com snapshot próprio (o "desfazer do desfazer" existe). O executor marca a ação original `rolled_back` e a proposta original `rolled_back`, e emite `action.rolled_back`. Só a **última** ação bem-sucedida de um produto pode ser revertida.
7. **Deriva (INV-006).** Antes de repor, o executor compara a loja com o que ele mesmo deixou lá (o `afterHash` gravado na ação, a impressão da página como a loja a devolveu depois da escrita, G-72). Se alguém editou a página depois, a reversão termina `failed` com `drift`; só segue com `force`, a segunda confirmação do Jarvis, que diz o que será sobrescrito. O que o dono tinha feito não se perde: fica no snapshot da própria reversão. O Alfred nunca apaga trabalho do dono sem ele saber.
8. **Escopo mínimo de escrita.** O conector de escrita (`connectors/shopify/writer.ts`) tem **uma** mutação, `productUpdate` com `descriptionHtml` e `seo`. Não existe mutação de tema, arquivo, preço, estoque, mídia ou exclusão: "nenhum arquivo de tema alterado" vale por construção e é conferido no registro de requisições da Shopify falsa. No boot em modo real o token de escrita é recusado se tiver qualquer escopo de escrita além de `write_products`. O HTML é **re-sanitizado pelo executor** imediatamente antes de escrever e precisa ser idêntico ao do artefato aprovado (o HTML que o Auditor viu é o HTML que sai).
9. **Quem pode o quê.** `executor_rw` ganha `INSERT` em `shopify_snapshots` (só `pre_write`, por gatilho) e `SELECT` nas tabelas que a reavaliação lê; escreve `actions` e muda o status da proposta só por `mark_proposal()`. Só `apps/alfred/src/executors/**` e `main.executor.ts` importam o conector de escrita (regra de lint). O token de escrita existe apenas no ambiente do `alfred-executor`.
10. **Depois da ação.** O orquestrador passa a assinar `action.succeeded`, `action.failed` e `action.rolled_back`: anda o passo `publish` (estágio `PUBLISHED`) e, ao ser revertida a publicação, devolve o produto a `STAGED`. O espelho do catálogo se corrige pelo webhook `products/update` da própria Shopify, como sempre (ADR-037 faz a Shopify falsa entregá-lo).
11. **Quando a reposição também falha, e quando uma ação trava (G-73).** Se a verificação falha e a reposição automática não confere, o executor sobe o kill switch ao nível 3 e a ação termina `failed` com `rollback_failed`: a loja está num estado que só uma pessoa confere, e o padrão seguro é parar. Uma ação retomada pela varredura mais de `EXECUTOR_MAX_RESUMES` vezes termina `failed` com `stuck`.

## Consequências

- O princípio "agentes propõem, o motor decide, executores executam" ganha o último elo verificável: sem `mark_proposal` não há `executing`, sem `executing` não há ação, e sem ação não há escrita. A reavaliação não depende de o aviso chegar na ordem certa.
- Reverter deixa rastro completo no Ledger (`proposal.created` do dono, `policy.decided`, `action.started`, `action.succeeded` da reversão, `action.rolled_back` da original) e é, ela mesma, reversível.
- A reavaliação precisa dos mesmos arquivos de política e conhecimento do E3 (`knowledge/`), então a imagem do executor leva `dist/resources` como a do agents.
- Um produto novo, ainda sem GID na loja, não pode receber `publish_page`: a ação termina `failed` com o motivo (criar o rascunho do produto é `shopify.create_draft_product`, fora do M3).
- Se o dono preferir que a reversão peça uma aprovação própria no cartão, muda só a regra `POL-REVERT-001` (`min_level_for_auto`); o executor e os testes do laço não mudam.
- **Não está provado até o dono entregar a dev store** (T-302 no real): a conformidade do mutation `productUpdate` com o schema de verdade da `2026-10` (o teste de contrato roda diariamente contra a introspecção oficial, `shopify-schema.yml`) e o comportamento real da normalização de HTML pela Shopify.
