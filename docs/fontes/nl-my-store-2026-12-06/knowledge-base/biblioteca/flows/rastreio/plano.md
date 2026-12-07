# Rastreio · proposta (04/12/2026)

Estado: aprovado pelo Vinycius (P3) e criado em rascunho no Klaviyo a 04/12/2026, flow `RJPFuR` (ver klaviyo-ids.md). Live só pelo Vinycius.

## Estrutura do flow
- Gatilho: métrica Shopify "Fulfilled Order" (`WXcNA8`).
- Filtro do flow: consentimento de email "subscribed"; fora do X02 `UHNUk4` (D21).
- Reentrada: no máximo 1 vez por dia.
- Sem espera: T01 sai logo que o Shopify marca a encomenda como enviada.
- Sem desconto. Sem prazos de entrega nem devoluções.
- Tags: `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.

## Email
| Email | Assunto | Preview | Botão |
|---|---|---|---|
| T01 (0 h) | Your order is on its way [NOVO] | Here's your tracking code to follow your Homefy order. [NOVO] | Track your order (link da transportadora; se faltar, página de estado da encomenda) |

Campos vindos do evento (confirmados em 2 eventos reais de Fulfilled Order, lidos a 04/12/2026): `event.extra.order_number`, `fulfillments.0.tracking_company`, `fulfillments.0.tracking_number`, `fulfillments.0.tracking_url`, `order_status_url`, `line_items` (foto, título, quantidade). Se faltar transportadora ou código, o email mostra "See tracking page" / "Available on your order status page".

Página "Track Your Order" (`/pages/track-your-order`) publicada no Shopify (lida a 04/12/2026).

## [A CONFIRMAR]
- O Shopify já manda o email transacional de envio. O T01 é a versão de marca, só para quem tem consentimento de marketing (os outros continuam a receber o do Shopify).
- Encomendas enviadas em várias partes: o evento "Fulfilled Order" só dispara quando a encomenda fica toda enviada, e o email mostra o 1.º código de rastreio.
- Os eventos lidos são de 2023 (base X02); confirmar com a primeira encomenda nova que o link de rastreio continua a vir preenchido.
- Testar o render no preview da UI do Klaviyo com um evento real antes de pôr live.

Ficheiros: t01.html (para o Klaviyo); t01-preview.html e PNGs a 600 e 375 (produtos de exemplo do Shopify de 03/12; transportadora e código fictícios só no preview).
