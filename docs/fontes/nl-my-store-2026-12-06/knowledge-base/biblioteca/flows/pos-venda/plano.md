# Pós-venda (pedido de avaliação) · proposta (04/12/2026)

Estado: criado em rascunho no Klaviyo a 04/12/2026, flow `TLrzXb` (IDs em klaviyo-ids.md). Pôr live é do Vinycius.

## Estrutura do flow
- Gatilho: métrica Shopify "Fulfilled Order" (`WXcNA8`), o mesmo do rastreio.
- Filtro do flow: consentimento de email "subscribed"; fora do X02 `UHNUk4` (D21); sem "Refunded Order" (`QWU7s4`) nem "Cancelled Order" (`VaLV5D`) desde que entrou no flow.
- Reentrada: no máximo 1 vez por dia.
- Espera 14 dias depois do envio, depois PV01.
- Sem desconto e sem nenhum incentivo para avaliar (avaliações incentivadas ou filtradas são proibidas pela FTC nos EUA e pelas regras do Reino Unido). Pede-se avaliação a todos, boa ou má.
- Tags: `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.

## Email
| Email | Assunto | Preview | Botão |
|---|---|---|---|
| PV01 (14 dias) | How's your Homefy order? [NOVO] | Tell us what you think in a quick review. [NOVO] | Review your order (página do 1.º produto, secção de avaliações) |

Cada item da encomenda tem o link "Write a review" para a página do produto (`/products/{handle}#viva-reviews-container-div`). Bloco "Something not right?" manda responder ao email (reply-to send.homefy@gmail.com), para os problemas chegarem a nós.

## O que li (04/12/2026)
- Página de produto do tema live ("WAREHOUSE + galeria só horizontal (2026-12-03)"): mostra o widget ViVA Reviews (botão "Write A Review") e o widget Ali Reviews.
- Apps de avaliações instaladas no Shopify: ViVA Reviews, Ali Reviews, Judge.me Reviews, Judge.me Importer, CWILL (Trustoo) Reviews. Klaviyo Reviews sem nenhuma avaliação.
- Página "Review Submission" (`/pages/review-submission`) publicada mas vazia: não serve de destino.
- `item.product.handle` vem no evento Fulfilled Order (confirmado em eventos reais).

## [A CONFIRMAR]
- Que app recolhe as avaliações (decisão do Vinycius). Recomendação: ViVA, porque é a que tem o formulário nas páginas de produto. Se for outra, muda só a âncora do link.
- Se alguma das apps já envia o seu próprio pedido de avaliação por email: desligar esse envio para o cliente não receber dois.
- 14 dias é estimativa sem prazo de entrega conhecido; ajustar quando a política de envio existir.
- Links de produto: abrir antes de pôr live (daqui não há acesso ao site).

Ficheiros: pv01.html (para o Klaviyo); pv01-preview.html e PNGs a 600 e 375 (produtos de exemplo do Shopify de 03/12).
