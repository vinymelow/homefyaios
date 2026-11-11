# ADR-059 — O X1 cria o produto na loja como RASCUNHO (`shopify.create_draft_product`)

- **Status:** Aceita
- **Origem:** auditoria de 10/11/2026 (achado confirmado no código) e delegação do dono em 10/11/2026 ("execute agora, sem minha permissão"; o plano foi dito a ele e ele mandou continuar); registro em G-202. ADR-036, ADR-037, ADR-055 §2, IMPLEMENTATION.md §10.1 e §10.2; INV-001, INV-002, INV-003, INV-004, INV-006, INV-007, INV-011, INV-013. ROADMAP T-307.
- **Data:** 2026-11-11

## Contexto

Um produto que ainda não existe na Shopify nunca era publicado. O X1 só sabia `productUpdate` e recusava com `no_gid` ("O produto ainda não existe na Shopify"). Os produtos que nascem de uma escolha da descoberta ou de um link enviado (`POST /api/products`) não têm GID. A cadeia inteira (A1 a A5, até US$ 3,50 de IA e uma aprovação do dono) terminava em `BLOCKED`. Só funcionava o produto que já estava na loja.

A tabela de ações do §10.2 já previa `shopify.create_draft_product`; faltava construir.

## Decisão

1. **Ação nova, `shopify.create_draft_product`.** O X1 cria o produto com `status: DRAFT`, fixo no conector (não é parâmetro de ninguém; nada nasce à venda, INV-006). Vai só: título (o do produto no Alfred), `descriptionHtml` (a página auditada), título e descrição do SEO, fornecedor da configuração (`SHOPIFY_DRAFT_VENDOR`; vazio = a Shopify usa o nome da loja) e uma etiqueta (ponto 3). **Sem** preço, variante, estoque, imagem, canal de venda ou tema. O dono ainda não tem onde informar um preço de venda no Alfred, então nenhum preço é inventado: o produto nasce com a variante padrão da Shopify, sem preço. **Tornar o produto ATIVO não é feito pelo Alfred nesta mudança**: é ação do dono no admin da Shopify, ou de um marco futuro.
2. **Sempre o cartão do dono.** Regra `POL-DRAFT-001`, `min_level_for_auto: 4` (nunca liberada sozinha). As condições são as da página mais `product.in_store = false`. O cartão é uma entrega (leva a página): Aprovar / Ajustar / Adiar (ADR-055 §2). O executor reavalia a política no instante (INV-002) e relê o kill switch (INV-011).
3. **Idempotência por procura.** Criar não é idempotente na Shopify. O rascunho leva a etiqueta `alfred-proposal-<id da proposta>`; o executor pergunta à loja por ela (`products(query: "tag:...")`, com o token de leitura, conferindo a etiqueta exata) antes de criar, e de novo se a criação falhar sem resposta clara. O conector só repete a criação quando a loja a recusou **sem executar** (limite de taxa); falha de rede ou erro 5xx, que podem ter criado o produto, sobem na primeira vez e o executor procura pela etiqueta. Uma queda entre criar e registrar acha o rascunho na retomada e só conclui. Mais de um produto com a etiqueta, ou um que a ação não registrou: recusa e manda conferir.
4. **Reversão é manual.** `actions.rollback` = `{ "kind": "shopify.draft_product", "tag", "productGid", "removal": "manual" }`, gravado antes do efeito (com `productGid` nulo) e completado depois. O Alfred **não apaga nem arquiva** o rascunho (INV-006): o dono o remove no admin da Shopify. A aba Publicações diz isso e não oferece Reverter (`manual_only`). Arquivar por uma reversão aprovada fica para depois.
5. **Escopo.** O app de escrita continua só com `write_products`. Nenhum escopo novo.
6. **Fluxo.** No passo `publish`, produto sem GID recebe primeiro esta proposta. Executada, o orquestrador grava o GID no produto (`products.shopify_gid`, só de nulo para o GID que a ação registrou) e cria, no **mesmo passo**, a proposta da página (`shopify.update_description`, porque o produto está em rascunho), que segue o caminho de sempre. O sincronizador do catálogo também liga o produto novo da loja ao do Alfred quando a etiqueta aponta para uma proposta **nossa** de rascunho em execução ou executada (a etiqueta sozinha é dado da loja e não liga nada, INV-004). A recusa `no_gid` sobra só para uma proposta de página sem GID (caso inesperado).
7. **Sem migração e sem tipo de evento novo.** `action_type` é texto livre validado pelo contrato. O Ledger registra a criação por `action.started` e `action.succeeded` (com o GID em `externalRef`). Um evento próprio (`shopify.product.draft_created`) exige inserir em `event_types`, ou seja, a migração 0043; fica registrado em G-202 e não foi feito. O privilégio novo (`UPDATE(shopify_gid)` em `products` para `scheduler_rw`) está na matriz declarativa, reaplicada pelo `migrate`. **Isto enfraquece uma garantia do banco**: antes o `scheduler_rw` não conseguia alterar `shopify_gid` de jeito nenhum; agora consegue, e a regra "só de nulo para um GID" fica no código (as duas gravações levam `shopify_gid IS NULL`; o teste `gid-link-guard.test.ts` lê o código-fonte e falha se alguma não levar ou se surgir uma terceira). Devolver a regra ao banco pede um gatilho, na migração 0043 (ver "Reversão e o que falta").
8. **Falso e contrato** (INV-013, INV-007): a Shopify falsa executa `productCreate` e filtra `products` por etiqueta; `ACCESS_DENIED` sem `write_products`. O documento da mutação é validado contra o subconjunto do schema a cada commit e, com `SHOPIFY_SCHEMA_FILE`, contra a introspecção oficial da `2026-10`.

## Consequências

- O produto vindo da descoberta ou de um link chega à loja, em rascunho. Clientes não o veem.
- **São dois cartões para um produto novo**: criar o rascunho e, depois, a descrição (que hoje só é liberada sozinha após o portão dos 14 dias, `POL-PAGE-002`). O rascunho já nasce com a página; a segunda ação confere a página com o rigor de sempre (snapshot, verificação, Reverter).
- O produto chega a `PUBLISHED` no Alfred com a loja ainda em rascunho, como já acontecia com um rascunho que recebia a descrição (G-69). A página do produto no Jarvis diz "Rascunho na loja. Clientes ainda não veem."
- O rascunho fica com a etiqueta `alfred-proposal-<id>` na loja. Etiquetas aparecem no admin; o tema pode lê-las.
- O X1 passa a ter duas escritas (`productUpdate`, `productCreate`). "Nenhum arquivo de tema alterado" continua valendo por construção.

## O que NÃO está provado

- **`productCreate` nunca foi chamado contra a Shopify de verdade.** A forma (`productCreate(product: ProductCreateInput)`, campos `title`, `descriptionHtml`, `seo`, `vendor`, `tags`, `status`) foi escrita a partir da documentação da versão `2026-10` e do subconjunto do schema do repositório; a `shopify.dev` não era alcançável ao escrever. O teste contra a introspecção oficial só roda com `SHOPIFY_SCHEMA_FILE` (o workflow diário).
- **A busca por etiqueta na loja real.** O índice de busca da Shopify pode atrasar segundos. A retomada só acontece depois de `EXECUTOR_STALE_SECONDS` (mínimo 60 s, padrão 300 s), mas o atraso real não foi medido. Se a busca não achar um rascunho que existe, um segundo rascunho pode nascer; o executor recusa seguir quando vê dois.
- Como a Shopify reformata o HTML na criação, e se a variante padrão sem preço aparece como "US$ 0,00".
- O fluxo ponta a ponta numa loja de desenvolvimento (entra no portão do M3, T-304).

## Reversão e o que falta

**Migração 0043 (não criada: a 0042 pertence a outro trabalho e o executor de migrações recusa buraco na numeração).** Deve conter:

1. Gatilho `products_gid_guard` (`BEFORE UPDATE OF shopify_gid ON products`): recusa (`GID_IMMUTABLE`) quando `OLD.shopify_gid IS NOT NULL` e `NEW.shopify_gid IS DISTINCT FROM OLD.shopify_gid`. Só passa de nulo para um GID. Entrada do gatilho na matriz (`products_gid_guard: []`) e a volta do caso `shopify_gid` ao teste de recusa em `packages/db/test/catalog.test.ts`.
2. Opcional: `INSERT INTO event_types (type, added_in) VALUES ('shopify.product.draft_created', '0043')`, com o evento no catálogo de contratos (carga `productId`, `productGid`, `actionId`, `proposalId`; assunto `product`; ator `executor:X1`) e a emissão na mesma transação do `action.succeeded`.
3. `down`: remover o gatilho e a função; o tipo de evento só sai se nenhum evento dele existir.

- Do código: `git revert` dos commits desta ADR. Não há objeto de banco novo; a matriz de privilégios volta sozinha no próximo `migrate`.
- De um rascunho já criado: remover o produto no admin da Shopify. O sincronizador marca o produto como removido no espelho (nunca apaga).
- Parar sem reverter: o kill switch no nível 3 impede qualquer criação; rejeitar ou deixar vencer o cartão também (INV-011).
