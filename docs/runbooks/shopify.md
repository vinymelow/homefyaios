# Runbook: integração com a Shopify (M1: leitura, webhooks e reconciliação)

Quando usar: ligar o Alfred à loja real pela primeira vez (portão do M1), girar segredos, ou investigar quando o catálogo do
Jarvis diverge da loja. Fonte: `docs/IMPLEMENTATION.md` §1.2, §4.2 e §10.2, `docs/adr/ADR-010-shopify.md` e
`docs/adr/ADR-032-ingestao-e-orquestracao-no-alfred-scheduler.md`.

O que está pronto **em falso** (conectores falsos, 68 produtos sintéticos): o leitor, o sincronizador, os webhooks, a
reconciliação noturna e a tela Pipeline. O que **só você** consegue fazer está marcado com **[dono]**. Nada abaixo é
executado pelo Alfred em modo `fake`.

> **Limite desta construção.** O ambiente onde o código foi escrito não alcança `shopify.dev`, então os formatos de
> configuração do app (Dev Dashboard, `shopify.app.toml`) abaixo seguem a documentação pública como ela era conhecida e
> **precisam ser conferidos contra a documentação atual** antes de implantar. O que o Alfred exige (versão `2026-10`,
> escopos, caminhos dos webhooks) é testado; o que a Shopify aceita no painel dela, não.

## 1. Dois apps, não um (INV-001) **[dono]**

O token de um app da Shopify carrega **todos os escopos do app**. Se o mesmo app ganhar `write_products` no M3, o token de
leitura que o `alfred-scheduler` usa passaria a poder escrever na loja. O leitor percebe e **para**: a cada sincronização
ele consulta os escopos do token e recusa qualquer `write_*` (`shopify.token_can_write`). Por isso:

| App | Escopos | Quem usa | Variável |
| --- | --- | --- | --- |
| **Homefy Alfred, leitura** (M1) | `read_products`, `read_inventory`, `read_orders`, `read_themes` | `alfred-scheduler` (token), `alfred-api` (client secret, para os webhooks) | `SHOPIFY_TOKEN_READ`, `SHOPIFY_CLIENT_SECRET` |
| **Homefy Alfred, escrita** (M3) | `write_products` e o que o X1 precisar | só o `alfred-executor` | `SHOPIFY_TOKEN_WRITE` |

Pergunta aberta para você (`docs/RECONCILIATION.md`, Q-06): confirmar que são dois apps. O desenho antigo (um app, com o
escopo de escrita "só no M3") não separa os tokens de verdade.

## 2. Segredos **[dono]**

1. No app de **leitura**, instale-o na loja Homefy e copie o token de acesso (Admin API) e o **client secret**.
2. Coloque em `infra/secrets/scheduler.env`: `SHOPIFY_TOKEN_READ`, `SHOPIFY_SHOP_DOMAIN=<loja>.myshopify.com`,
   `SHOPIFY_API_VERSION=2026-10`, `CONNECTORS_MODE=real`; e em `infra/secrets/api.env`: `SHOPIFY_CLIENT_SECRET` (e as mesmas
   `SHOPIFY_SHOP_DOMAIN` e `SHOPIFY_API_VERSION`). Cifre com sops (`infra/secrets/README.md`). **Nunca** coloque uma
   variável terminada em `_WRITE` nesses dois arquivos: o boot recusa (INV-001).
3. A versão é **fixada** em `2026-10`; qualquer outro valor derruba o boot (INV-007). Trocar a versão é um pull request
   (ADR + teste de contrato), não uma variável.

## 3. Assinaturas de webhook (declarativas, sem escrita pelo Alfred) **[dono]**

O Alfred recebe cinco webhooks em `https://alfred.homefyshop.online/webhooks/shopify/<tópico>` (a única porta da internet
para a Shopify; o Caddy da borda publica só esse prefixo, `/webhooks/evolution/*` e `/voice/tools/*`):

| Tópico da Shopify | Caminho | Vira o evento |
| --- | --- | --- |
| `products/create` | `/webhooks/shopify/products-create` | `shopify.product.created` |
| `products/update` | `/webhooks/shopify/products-update` | `shopify.product.updated` |
| `inventory_levels/update` | `/webhooks/shopify/inventory-levels-update` | `shopify.inventory.updated` |
| `orders/paid` | `/webhooks/shopify/orders-paid` | `shopify.order.paid` (sem dados do cliente) |
| `refunds/create` | `/webhooks/shopify/refunds-create` | `shopify.refund.created` |

As assinaturas ficam **na configuração do app de leitura** (arquivo `shopify.app.toml`, implantado com o Shopify CLI), não
criadas por código em tempo de execução: criar assinatura é uma escrita na loja, e escritas só existem no
`alfred-executor` (M3). Modelo (conferir o formato na documentação atual da Shopify):

```toml
[webhooks]
api_version = "2026-10"

  [[webhooks.subscriptions]]
  topics = ["products/create"]
  uri = "https://alfred.homefyshop.online/webhooks/shopify/products-create"

  [[webhooks.subscriptions]]
  topics = ["products/update"]
  uri = "https://alfred.homefyshop.online/webhooks/shopify/products-update"

  [[webhooks.subscriptions]]
  topics = ["inventory_levels/update"]
  uri = "https://alfred.homefyshop.online/webhooks/shopify/inventory-levels-update"

  [[webhooks.subscriptions]]
  topics = ["orders/paid"]
  uri = "https://alfred.homefyshop.online/webhooks/shopify/orders-paid"

  [[webhooks.subscriptions]]
  topics = ["refunds/create"]
  uri = "https://alfred.homefyshop.online/webhooks/shopify/refunds-create"
```

A rota **recusa** (401, sem gravar nada) qualquer entrega sem assinatura HMAC válida, de outra loja, ou de um tópico que não
é o do caminho; entrega repetida responde 200 sem gerar segundo evento. Se a Shopify mandar um corpo que o Alfred não
entende, a rota responde 200 (para a Shopify não desistir da assinatura), registra o recibo sem evento e sobe **um aviso de
saúde por dia** (`health.degraded`, componente `shopify-webhooks`).

**Conferência automática.** A cada sincronização o Alfred lista as assinaturas do app e compara com a tabela acima. Se
alguma faltar (esquecimento no deploy) ou apontar para o caminho errado, o Jarvis mostra o aviso
`shopify-webhooks` ("assinaturas de webhook ausentes…"). Produtos e estoque continuam em dia pela reconciliação noturna;
**pedidos e reembolsos só chegam por webhook**.

## 4. Primeira carga e reconciliação noturna

- Ao subir com `CONNECTORS_MODE=real`, o `alfred-scheduler` enfileira **uma** sincronização completa se o espelho nunca foi
  sincronizado. Acompanhe: `docker compose logs -f alfred-scheduler` ("sincronização do catálogo terminou") e, no Jarvis, a
  tela Pipeline.
- **Confira os números com a loja [dono]**: o critério do M1 é o Jarvis listar os produtos com as pendências corretas. O
  número de páginas "sem HTML" **é medido na loja real**; o Blueprint fala em 26 e a Especificação em "26 e 29"
  (`docs/RECONCILIATION.md`, C-13). O Pipeline mostra os dois filtros ("sem HTML" e "sem texto"); anote o que a loja tem.
- A reconciliação roda às **03:00 da loja** (`America/Denver`, `CATALOG_RECONCILE_AT`) e relê tudo. O critério do T-104 são
  três noites seguidas com diferença zero: veja os eventos `catalog.synced` com assunto `shopify:reconcile` (campos
  `created`, `updated`, `removed` todos 0), ou a tabela `catalog_syncs`. Se o scheduler ficou fora do ar às 03:00, a
  reconciliação roda uma vez ao voltar.

## 5. Quando algo dá errado

| Sintoma | O que significa | O que fazer |
| --- | --- | --- |
| Jarvis mostra `catalog-sync` degradado: "o token de LEITURA tem escopo de escrita" | O app de leitura ganhou `write_*` (INV-001) | Use o app só de leitura (seção 1). O Alfred não sincroniza enquanto o token puder escrever |
| "a moeda da loja é XXX; o Alfred só opera em USD" | Loja em outra moeda (INV-010) | Não use esta loja com o Alfred sem decidir (ADR) como tratar a moeda |
| "a Shopify deixou de listar N de M produtos (…%)" | Proteção contra lista truncada (INV-011): nenhuma remoção foi marcada | Veja se a loja realmente perdeu os produtos. Se foi de propósito, ajuste `CATALOG_MAX_REMOVED_RATIO` e rode de novo |
| "o token foi recusado (401)" | Token revogado ou trocado | Gere outro no app de leitura, atualize `scheduler.env.enc`, redeploy |
| `shopify.cost_exceeded` / `THROTTLED` nos logs | Limite de custo da Admin API | Normal e tratado (o leitor espera e encolhe a página). Persistindo, reduza `CATALOG_PAGE_SIZE` |
| Webhook 401 nos logs da borda | Assinatura inválida: client secret errado ou entrega forjada | Confira `SHOPIFY_CLIENT_SECRET` do app de **leitura**; a Shopify refaz as entregas |
| Produto aparece como "removido" no Pipeline | Sumiu da Shopify (`removed_at`); nada foi apagado | Se voltar à loja, volta sozinho na próxima reconciliação |

## 6. Reverter

A integração só lê. Para desligá-la: `CONNECTORS_MODE=fake` (ou pare o `alfred-scheduler`). O espelho no banco fica como
está (nada é apagado, INV-006); o histórico de sincronizações fica em `catalog_syncs` e no Ledger.
