---
doc: protocolos/shopify.md
versao: 1.1
data: 04/12/2026
dono: Claude (mantém) · Vinycius (aprova)
revisao: quando uma consulta falhar ou a API mudar de versão (hoje: Admin API 2026-10)
---

# Protocolo Shopify

Como ler factos de produto, preço, envio e loja da Homefy no conector Shopify, com consultas testadas e regras de uso.

## 1. Identidade esperada (P0)

Antes do primeiro uso em cada chat, chamar `store_info` e confirmar:

| Campo | Esperado (lido a 03/12/2026) |
| --- | --- |
| Loja | "Homefy — Cozy details for everyday living." |
| Domínio | `homefyshop.online` |
| Moeda | USD |
| Fuso | America/Denver (MST) |
| País | United States |
| Plano | Basic |

Se algum campo não bater: parar, dizer o lido e o esperado, não usar o conector.

## 2. Permissões

- **Por defeito, só leitura.** Nada se cria, edita ou apaga na loja.
- **Exceção:** escrita só quando o Vinycius a pede explicitamente no chat (ex.: zonas de envio, 03/12/2026). Nesse caso: ler o estado antes, mudar só o pedido, reler depois (P4) e dizer o antes e o depois.
- **Tema:** `theme_bash` só para ler (`cat`, `grep`, `jq --jsonc`). Nunca `theme_commit` nem `theme_publish` sem pedido.
- Nenhum nome de produto, preço, vendor ou política é corrigido pelo Claude: as correções vão para `marca-pendencias.md` para o Vinycius decidir.

## 3. Consultas testadas (03/12/2026)

Notas da API 2026-10: campos obsoletos são recusados. Usar `shopAddress` (não `billingAddress`), `status` (não `enabled`) e `conditions.regionsCondition.regions` nos mercados.

**Produto por handle** (a consulta base de cada email):
```graphql
query($h: String!) {
  productByIdentifier(identifier: { handle: $h }) {
    title handle status onlineStoreUrl publishedAt totalInventory
    variants(first: 20) { nodes { title sku price compareAtPrice availableForSale inventoryQuantity } }
    featuredMedia { ... on MediaImage { image { url altText width height } } }
  }
}
```
Testada com `pedicure-callus-remover`: Pedify™ Flawless Callus Remover, $19.99, riscado $39.99, 192 unidades.

**Produtos mais recentes:** `products(first: 10, sortKey: CREATED_AT, reverse: true)` com os mesmos campos.

**Coleções:** `collections(first: 50) { nodes { title handle productsCount { count } updatedAt } }`.

**Loja, políticas e mercados:** `shop { shopAddress {…} shopPolicies { type title url updatedAt body } enabledPresentmentCurrencies primaryDomain { url } }` e `markets { nodes { name handle status conditions { regionsCondition { regions { nodes { name … on MarketRegionCountry { code } } } } } } }`.

**Envio:** `deliveryProfiles { nodes { profileLocationGroups { locationGroupZones { nodes { zone { name countries { code { countryCode } } } methodDefinitions { nodes { name active rateProvider { … on DeliveryRateDefinition { price { amount } } } methodConditions { operator conditionCriteria { … on MoneyV2 { amount } } } } } } } } } }`.

**Cores do tema:** `theme_bash` com `jq --jsonc '.current' config/settings_data.json` no tema MAIN.

## 4. Regras de preço

| Regra | Como |
| --- | --- |
| Preço mostrado | `price` da variante, lido no dia do envio |
| Preço riscado | Só se `compareAtPrice` existir **e for maior** que `price` |
| Vários preços | "From $X" com o menor `price` das variantes ativas [ADAPTADO] |
| Promoção da campanha | Já tem de estar na loja; a % do brief só confere, nunca se calcula |
| Nota de aprovação | Produto, variante, preço, riscado e data e hora da leitura |
| Releitura | No dia do envio, antes de o Vinycius agendar |

Casos encontrados a 03/12/2026 (não usar como riscado):
- `compareAtPrice` igual a `price` (ex.: Bamboofy Premium Knee Sleeve, Browfy): sem riscado.
- `compareAtPrice` menor que `price` (Storage Pull, 2 Tier Under-Sink Drawer: $37.49 / $26.79): sem riscado, e avisar.

## 5. Produto apto para email

Um produto só entra num email se tiver, lido no dia:
1. `status` = ACTIVE.
2. `onlineStoreUrl` preenchido (está publicado na loja online). Ex. a 03/12: Bamboofy e Browfy estão ACTIVE mas sem URL, logo não entram.
3. Pelo menos uma variante com `availableForSale` = true.
4. Preço coerente (não parece custo de fornecedor; na dúvida, perguntar).
5. Imagem do próprio produto, do Shopify ou do fornecedor (P2).

## 6. Nomes e campos

- **Nome do produto = `title` do Shopify,** com ™ e grafia como estão. Nunca traduzir, encurtar nem corrigir por conta própria. Se o título tiver um erro (ex.: "Microblanding"), avisar e esperar decisão antes de o usar.
- **Vendor não é marca nem facto.** Vários produtos têm frases de escassez no vendor ("Only 18 left in stock!"). Nunca copiar o vendor para um email.
- **Stock:** `inventoryQuantity` em dropshipping não é stock real do fornecedor. Nunca escrever "only X left", "back in stock" ou "selling fast" com base nele.
- **Disponibilidade nos emails.** "Back in stock", "available now" e "ships today" só com a disponibilidade confirmada no dia, no Shopify (`availableForSale`) ou no fornecedor. Se o produto ainda não está disponível, o copy diz "coming soon" e o assunto, o hero e a faixa mudam com ele; nunca se escreve primeiro e se corrige depois.
- **Fontes que se contradizem** (stock, preço, certificação): dizer na resposta, com o local exato de cada uma; nunca resolver em silêncio.
- **Tipos de produto** ("Eletronics", "Storage & Org") servem para filtrar, não para copy.

## 7. Envio e políticas

- Envio e oferta: ver `envio/configuracao.md` (dono da regra). Reler as zonas antes de citar valores.
- Políticas (`shopPolicies`): ler `updatedAt` e o corpo. A 03/12/2026, envio vazio, reembolso com contacto de outra loja: nenhum email cita prazos ou devoluções.

## 8. Alternativa se o conector falhar

Abrir a página pública do produto (`onlineStoreUrl`) e ler preço e título; marcar a fonte como [SITE] com data e hora. Se nem isso der: [A CONFIRMAR] e não entregar o email como aprovado.
