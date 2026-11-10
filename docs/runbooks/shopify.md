# Runbook: integração com a Shopify (M1: leitura, webhooks e reconciliação)

Quando usar: ligar o Alfred à loja real pela primeira vez (portão do M1), girar segredos, ou investigar quando o catálogo do
Jarvis diverge da loja. Fonte: `docs/IMPLEMENTATION.md` §1.2, §4.2 e §10.2, `docs/adr/ADR-010-shopify.md` e
`docs/adr/ADR-032-ingestao-e-orquestracao-no-alfred-scheduler.md`. Conexão da loja: `docs/adr/ADR-058-shopify-token-por-client-credentials.md`.

O que está pronto **em falso** (conectores falsos, 68 produtos sintéticos): o leitor, o sincronizador, os webhooks, a
reconciliação noturna e a tela Pipeline. O que **só você** consegue fazer está marcado com **[dono]**. Nada abaixo é
executado pelo Alfred em modo `fake`.

> **Limite desta construção.** O ambiente onde o código foi escrito não alcança `shopify.dev`, então os formatos de
> configuração do app (Dev Dashboard, `shopify.app.toml`) abaixo seguem a documentação pública como ela era conhecida e
> **precisam ser conferidos contra a documentação atual** antes de implantar. O que o Alfred exige (versão `2026-10`,
> escopos, caminhos dos webhooks) é testado; o que a Shopify aceita no painel dela, não.

## 1. Dois apps, não um (INV-001) **[dono]**

O token de um app da Shopify carrega **todos os escopos do app**. Um app só, com `write_products`, daria escrita ao
`alfred-scheduler`. O leitor percebe e **para** (`shopify.token_can_write`). Por isso são dois apps (Q-06, decidida):

| App | Escopos (exatos) | Quem usa | Quando |
| --- | --- | --- | --- |
| **Leitura** | `read_products`, `read_inventory`, `read_orders`, `read_themes`. Nenhum `write_` | `alfred-scheduler` e `alfred-executor` (ler); `alfred-api` (só o Client secret, para os webhooks) | Agora (M1) |
| **Escrita** | só `write_products` | só o `alfred-executor` | Só mais tarde, quando o Alfred for publicar páginas (M3) |

- O app que já existe com `write_themes` **não serve** para nenhum dos dois: crie um só de leitura.
- Os dois apps precisam estar na **mesma organização** da loja (ver o limite na seção 2).
- As assinaturas de webhook ficam no app de **leitura** (seção 3).

## 2. Conectar pela tela Conexões **[dono]**

Tudo em **Jarvis → Conexões → Shopify**. Nada de terminal (ADR-053). A tela só grava: o valor nunca volta.

**Passo a passo (app novo, do Dev Dashboard):**

1. **Endereço da loja:** Shopify → Configurações → Domínios. Cole o que termina em `.myshopify.com`.
2. **App de leitura:** Dev Dashboard → o app → Configurações. Cole o **Client ID** e o **Client secret**.
3. Clique **Testar conexão**. Certo: "Conectada: `<loja>`, escopos de leitura conferidos."
4. **App de escrita (só mais tarde):** o mesmo, com o Client ID e o Client secret do **outro** app.

**Dois modos por app. Cole UM:**

| Modo | Quando | O que colar | O que o Alfred faz |
| --- | --- | --- | --- |
| **Client ID + Client secret** | App novo (Dev Dashboard; o único tipo desde 01/01/2026) | Os dois campos do app | Troca os dois por um token, guarda só em memória e renova sozinho (o token vale 24 h) |
| **Token fixo** | App personalizado antigo, que mostra um token | Só o campo "token fixo" | Usa o token como está. Girar é com você |

- Com os dois modos preenchidos, **vale o Client ID + secret**. A tela Saúde avisa.
- O token obtido **não é gravado** em lugar nenhum (nem banco, nem log). Não há o que copiar.
- **Se o Client secret de leitura já estava salvo** antes desta versão: salve de novo. Só assim ele chega ao agendador.
- A versão da API é **fixada** em `2026-10` (INV-007). Trocar é um pull request (ADR + teste de contrato).

**O que o teste pode dizer:**

| Frase | O que fazer |
| --- | --- |
| "A Shopify recusou o Client ID ou o secret. Copie de novo do Dev Dashboard." | Copie os dois de novo, do app certo |
| "Este app não pode gerar token para esta loja: o app e a loja precisam estar na mesma organização." | Crie o app na organização da loja. Se não der, use um app antigo com token fixo |
| "O app de leitura tem escopo de escrita (write_…). Crie um app só de leitura." | Tire o escopo ou crie outro app |
| "O app de escrita tem escopo além de write_products (…)." | Deixe só `write_products` |
| "A Shopify não respondeu. Tente de novo em alguns minutos." | Espere e teste de novo |

> **Limite (não provado).** Nenhuma chamada real foi feita daqui: a troca de Client ID + secret por token
> (`POST /admin/oauth/access_token`, `grant_type=client_credentials`) segue a **documentação** da Shopify, e as telas do
> Dev Dashboard **não puderam ser conferidas**. A primeira conexão real é o teste. Se a frase for outra, anote-a
> (ADR-058, "O que NÃO está provado").

**Reserva (bootstrap):** as variáveis `SHOPIFY_*` em `infra/secrets/*.env` continuam valendo enquanto o campo não está
no cofre (ADR-045 ponto 7). Variável terminada em `_WRITE` só no executor: nos outros processos o boot recusa (INV-001).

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
| "o token foi recusado (401)" | Token fixo revogado ou trocado (com Client ID + secret o Alfred renova sozinho, uma vez) | Conexões → Shopify: cole de novo e use Testar conexão |
| `shopify.cost_exceeded` / `THROTTLED` nos logs | Limite de custo da Admin API | Normal e tratado (o leitor espera e encolhe a página). Persistindo, reduza `CATALOG_PAGE_SIZE` |
| Webhook 401 nos logs da borda | Assinatura inválida: client secret errado ou entrega forjada | Confira o Client secret do app de **leitura** em Conexões; a Shopify refaz as entregas |
| Produto aparece como "removido" no Pipeline | Sumiu da Shopify (`removed_at`); nada foi apagado | Se voltar à loja, volta sozinho na próxima reconciliação |

## 6. Reverter

A integração só lê. Para desligá-la: `CONNECTORS_MODE=fake` (ou pare o `alfred-scheduler`). O espelho no banco fica como
está (nada é apagado, INV-006); o histórico de sincronizações fica em `catalog_syncs` e no Ledger.
