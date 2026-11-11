# Runbook: executor (M3, publicação com reversão)

Quando usar: subir o `alfred-executor`, entender o que ele fez (ou por que não fez) numa página, reverter uma publicação, ou
preparar a dev store e a loja real (os portões do T-302 e do T-304). Fontes: `docs/IMPLEMENTATION.md` §10,
`docs/adr/ADR-036-executor-x1-laco-reavaliacao-snapshot-e-reversao.md`,
`docs/adr/ADR-037-shopify-falsa-como-servico-de-rede.md` e `docs/RECONCILIATION.md` (G-63 a G-73).

O que está pronto **em falso**: o laço do executor, o X1 (`update_description`, `publish_page` e `revert_page`), a reversão
pelo Jarvis com passkey, a Shopify falsa de rede e a infraestrutura (Compose, segredos, imagem). O que **só você** consegue
fazer está marcado com **[dono]**: o app de escrita na Shopify, a dev store, as publicações na loja real e os pré-requisitos
do M3 (§7). **Nenhuma escrita jamais foi feita na loja real nesta construção.**

## 1. O que o executor faz, e só isso

- Escreve **duas** coisas na Shopify: `productUpdate` com `descriptionHtml` e o `seo` (título e descrição para busca) do
  produto, e `productCreate` para criar um produto **em rascunho** (ADR-059; §4a). Não existe no código mutação de tema,
  arquivo, preço, estoque, mídia, canal de venda ou exclusão (G-66): "nenhum arquivo de tema alterado" vale por construção.
- Só age sobre uma proposta que a política liberou (`ALLOW`) ou que você aprovou, e **reavalia a política no instante da
  escrita** (INV-002). Se algo mudou (preço, estado do produto, kill switch, HTML), a ação termina `failed` **sem escrever**.
- Antes de escrever guarda o **estado de antes** (um snapshot `pre_write`); depois de escrever **relê a loja** e confere campo a
  campo; se não bateu, repõe o snapshot e confere de novo (INV-003).
- Uma proposta tem **uma** ação: repetir o pedido nunca escreve duas vezes (chave `x1:<proposalId>`).
- Reverter é uma ação como as outras: o Jarvis cria o pedido (com a sua passkey) e o executor o cumpre. Só a **última**
  publicação bem-sucedida de um produto se reverte, e só se a loja ainda estiver como o executor a deixou (§4).

Quem decide é o motor de políticas; quem escreve é só este processo, e é o único com credencial de escrita (INV-001).

## 2. Subir e o que o boot recusa

O processo é `node dist/main.executor.js`. No Compose: `pnpm infra:init` gera `infra/secrets/executor.env` (senha do papel
`executor_rw`, conectores falsos) e `pnpm infra:up` sobe o serviço `alfred-executor` junto da loja falsa (§3). Ele **não sobe** se:

- conectar com um papel diferente de `executor_rw` (privilégio mínimo);
- houver `ANTHROPIC_API_KEY` no ambiente: o executor não roda modelo de linguagem (INV-001);
- o motor de políticas tiver uma regra inválida (o mesmo carregador do `alfred-api`);
- `CONNECTORS_MODE=real` e: faltar `SHOPIFY_TOKEN_WRITE`; ele for **igual** a `SHOPIFY_TOKEN_READ` (um app só carregaria todos os
  escopos no mesmo token, Q-06); o token de escrita tiver **qualquer escopo de escrita além de `write_products`**; o token de
  leitura tiver qualquer `write_*`; a versão da Admin API não for a fixada (`SHOPIFY_API_VERSION=2026-10`, INV-007); ou a
  moeda da loja não for USD (INV-010);
- `CONNECTORS_MODE=real` fora de `ALFRED_ENV=staging` ou `production`, ou `SHOPIFY_FAKE_URL` com `CONNECTORS_MODE=real` (INV-013).

Todos os erros de configuração saem juntos, numa lista. Os parâmetros do laço (varredura, ação parada, retomadas) são variáveis
com padrão (`infra/secrets/executor.env.example`), nunca fixos no código.

Três avisos de operação:

- O mesmo processo roda também o **X3** (as mensagens do WhatsApp, `docs/runbooks/whatsapp.md`) e o **X5** (o vídeo, M5; sem
  `VIDEO_PROVIDER` ele sobe e se recusa a gerar; `docs/runbooks/creatives.md`). Cada um tem as suas credenciais de escrita, só neste
  processo, e as suas variáveis de ritmo (`infra/secrets/executor.env.example`).
- Réplicas do executor não escrevem duas vezes (o banco permite **uma** ação por proposta e `mark_proposal` trava a linha), mas
  também não ganham nada: a escrita é uma mutação por página. Mantenha uma.
- Parar o executor é seguro (INV-011): as propostas liberadas ou aprovadas **esperam**; ao voltar, a varredura as reenfileira e
  retoma a ação que ficou parada, olhando a loja primeiro (se a página já está como pedido, só confere e conclui).

## 3. Em desenvolvimento: a Shopify falsa de rede

Com conectores falsos o scheduler e o executor falam com o **mesmo** serviço `fake-shopify` (`infra/compose.fake.yml`, só
local e testes; ADR-037). Assim o que o executor escreve é o que o scheduler lê, e a página aparece como "com HTML" no
Pipeline pelo caminho de produção (webhook assinado → Ledger → sincronizador → leitura da loja). O serviço **não existe** em
`infra/compose.prod.yml` e recusa subir fora de `ALFRED_ENV=local`.

O que ele oferece a quem testa (só na rede interna do Compose; no e2e a porta é publicada em `127.0.0.1:4110`):

| Rota | Para quê |
| --- | --- |
| `GET /healthz` | o Compose confere se subiu |
| `GET /__fake/requests` | tudo o que a loja recebeu (nome da operação, tipo, qual app; **nunca** o token). Prova o "nenhum arquivo de tema alterado": as escritas são só `productUpdate` |
| `GET /__fake/counts` | os números da loja (sem HTML, sem texto, rascunhos) |
| `GET /__fake/products/:id` | o produto como está agora |
| `POST /__fake/products/:id` | edita o produto "como se fosse no admin da loja" (para provar a deriva, §4) |

Para olhar o registro numa pilha local (a imagem não tem `curl`):

```bash
docker compose -f infra/compose.yml -f infra/compose.fake.yml -f infra/compose.local.yml exec fake-shopify \
  node -e "fetch('http://127.0.0.1:4010/__fake/requests').then(r => r.json()).then(j => console.log(JSON.stringify(j, null, 2)))"
```

A loja falsa tem **dois** tokens fixos, claramente falsos, como a loja de verdade com dois apps: o de leitura tem a mutação
recusada (`ACCESS_DENIED`), e só o de escrita grava. É o que prova que o leitor nunca escreve.

## 4. Publicar e reverter pelo Jarvis

1. **Entrada.** Um produto novo entra por "Novo produto". Um produto que **já está na loja** sem página entra por
   "Reescrever a página" (no detalhe do produto, se ele estiver na fila de entrada ou bloqueado): você informa o link do
   fornecedor (e custo, frete, mercado e notas) e o motor refaz a página do começo (G-63).
2. **Cartão.** Depois do Auditor aparece um cartão em Decisões. Aprovar (A) manda a proposta ao executor; a política confere os
   números de novo antes de deixá-la andar.
3. **Andamento.** O cartão mostra "Execução": esperando o executor, escrevendo e conferindo, concluída, falhou (com o motivo) ou
   revertida. A aba **Publicações** do produto guarda cada ação com o **estado de antes** (a foto exata, em `iframe` sem
   scripts) e o botão Reverter.
4. **Reverter** pede a sua passkey e mostra o que será reposto: a descrição e o título e a descrição para busca. Preço,
   estoque, fotos, tags e tema ficam como estão.
5. **Deriva (INV-006).** Se alguém editou a página na loja **depois** da publicação, a reversão **para** (código `drift`) em vez
   de apagar o trabalho. A aba mostra o aviso e o botão vira "Reverter mesmo assim", que pede uma segunda confirmação e diz
   o que será sobrescrito. O que estava na loja não se perde: fica guardado no snapshot da própria reversão.

## 4a. Produto que ainda não existe na loja: o rascunho (ADR-059)

- **O que acontece.** Produto vindo da descoberta ou de um link não tem endereço na Shopify. Depois do Auditor, o primeiro
  cartão é **"Criar o rascunho do produto na loja (não fica visível para clientes)"**. Aprovado, o executor cria o produto em
  **rascunho**: título, a página, SEO e o fornecedor (`SHOPIFY_DRAFT_VENDOR`). Sem preço, estoque, imagem ou canal de venda.
- **Depois.** Vem um segundo cartão, o da descrição, que segue o caminho de sempre (snapshot, conferência, Reverter).
- **Ativar** o produto é com você, no admin da Shopify. O Alfred não ativa.
- **Desfazer.** O Alfred não apaga produto. Para remover o rascunho: admin da Shopify → Produtos → o rascunho → Excluir. O
  espelho o marca como removido. A aba Publicações mostra "Rascunho criado na loja" sem botão Reverter.
- **Como achar o rascunho na loja.** Ele leva a etiqueta `alfred-proposal-<id da proposta>`. É por ela que o executor não cria
  dois (procura antes de criar). Não apague a etiqueta enquanto a ação estiver em andamento.
- **Se aparecerem dois rascunhos iguais** (a busca da loja atrasou): a ação para com `state_mismatch`. Remova o que sobrar e
  repita a execução do produto.

## 5. Quando uma ação falha

A falha do **trabalho** (a política mudou, a loja recusou, a página foi editada depois, a verificação não bateu) termina a ação
`failed`, com o texto em português em `actions.error` e o código em `actions.response.failure.code`; ela **não se repete
sozinha**. A falha de **infraestrutura** (rede, 5xx) sobe como erro, a fila tenta de novo e a varredura retoma a ação parada.

| Código | O que significa | O que fazer |
| --- | --- | --- |
| `policy_changed` | A política deixou de valer entre a decisão e a escrita (preço fora do que a loja tem agora, HTML vetado, aprovação velha). **Nada foi escrito** | Leia o motivo no cartão. Se ainda quiser a página, o motor propõe de novo |
| `killswitch` | O kill switch estava no nível 3 na hora da escrita. Nada foi escrito | Depois de baixar o kill switch, a proposta precisa ser feita de novo (ADR-036, ponto 2) |
| `state_mismatch` | O produto está ativo ou em rascunho na loja diferente do que a proposta supunha | Proponha de novo: o orquestrador escolhe `update_description` (rascunho) ou `publish_page` (ativo) pelo estado de agora (G-69) |
| `html_changed`, `artifact_missing` | O HTML não é idêntico ao que o Auditor viu, ou a página não existe mais ou não foi aprovada | A página volta ao motor; nada foi escrito |
| `no_gid` | Uma proposta de **página** para um produto que ainda não existe na loja (proposta antiga; hoje o Alfred propõe criar o rascunho primeiro, §4a) | Repita a execução do produto |
| `target_changed`, `product_missing` | O endereço do produto mudou, ou a Shopify não o conhece mais | Confira a loja; o catálogo marca o produto como removido se ele sumiu |
| `bad_proposal` | A proposta veio sem alvo ou conteúdo legível | É defeito do motor: abra a proposta (`/api/proposals/<id>`) e a execução do produto |
| `shopify_refused` | A Shopify recusou a gravação (`userErrors`, por exemplo HTML grande demais). A loja ficou como estava | Leia a mensagem; ajuste a página e proponha de novo |
| `shopify_error` | A Shopify não aceitou (erro que não se repete); a loja continua como estava | Veja `docs/runbooks/shopify.md` (limites de custo, token) |
| `verification_failed` | A loja **não ficou como o executor mandou**. O estado de antes foi reposto e conferido: nada foi publicado | Veja em qual campo divergiu (a mensagem diz). Se a Shopify reformata o HTML de um jeito novo, é caso de G-67 |
| `rollback_failed` | A verificação falhou **e a reposição automática também**. A loja está num estado que só uma pessoa confere. **O kill switch subiu ao nível 3** | Abra a página do produto no admin da Shopify, confira (o snapshot está em `shopify_snapshots`, ação em `actions.rollback`), corrija à mão se precisar e só então baixe o kill switch (G-73) |
| `drift` | Na reversão (ou ao retomar uma ação), a página na loja não é nem a de antes nem a pedida: alguém a editou | Confira a loja. Se quiser repor mesmo assim, "Reverter mesmo assim" (§4) |
| `not_revertible`, `snapshot_missing` | A ação não pode ser revertida (não terminou bem, não guardou como desfazer) ou o snapshot não existe | Reponha à mão pela Shopify; o snapshot, quando existe, está em `shopify_snapshots` |
| `stuck` | A ação foi retomada mais de `EXECUTOR_MAX_RESUMES` vezes e travou sempre no mesmo ponto | Confira a página do produto na loja antes de propor de novo |

## 6. Desligar e reverter

- **Parar de escrever:** pare o `alfred-executor` (`docker compose … stop alfred-executor`) ou suba o kill switch ao nível 3
  (nega tudo, e o executor lê o nível de novo imediatamente antes de escrever). As propostas ficam esperando; nada se perde.
- **Voltar uma página:** pelo Jarvis, aba Publicações → Reverter (passkey). Sem o Jarvis: o snapshot `pre_write` da ação está em
  `shopify_snapshots` (o HTML e o SEO de antes) e dá para repor à mão no admin da Shopify.
- **Voltar o código:** `docs/runbooks/deploy.md`, seção 3 (reimplantar a tag anterior). A migração `0012` só **acrescenta** (um
  gatilho que dá ao executor a posse dos snapshots `pre_write` e três índices), então a versão anterior roda sobre o banco novo;
  o `alfred migrate` não desfaz migrações em produção (o `0012_executor.down.sql` serve a desenvolvimento e testes).

## 7. Do falso à loja real **[dono]**

Nada disto o Alfred faz por conta própria (Especificação §19.1, ROADMAP §4):

1. **Segundo app da Shopify, só de escrita** (Q-06): escopo `write_products` e **nenhum outro**; o token entra em
   `infra/secrets/executor.env.enc` como `SHOPIFY_TOKEN_WRITE`, e o de leitura continua só no scheduler e no executor.
2. **Dev store** (T-302): 10 escritas e 10 verificações corretas, com o `productUpdate` de verdade da `2026-10` e a
   normalização de HTML real da Shopify. É o que o ADR-036 diz que **não está provado** em falso.
3. **Antes de tocar a loja real:** a consulta jurídica de privacidade (P6), a cópia de segurança **restaurada** (não só feita), o
   alerta do healthchecks.io testado e o kill switch acionado pelos três canais (go-live §19.1).
4. **T-304:** publicar as páginas pendentes da loja real em lotes de 5, **cada uma com a sua aprovação**, conferindo depois do
   primeiro lote que nenhum arquivo de tema mudou e que 3 reversões devolvem o estado exato do snapshot (T-303).
