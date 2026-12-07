# Pós-compra · proposta (04/12/2026)

Estado: aprovado pelo Vinycius (P3) e criado em rascunho no Klaviyo a 04/12/2026, flow `XTc9hw` (ver klaviyo-ids.md). Live só pelo Vinycius.

## Estrutura do flow
- Gatilho: métrica Shopify "Placed Order" (`Tnm3za`).
- Filtro do flow: consentimento de email "subscribed"; fora do X02 `UHNUk4` (D21).
- Reentrada: no máximo 1 vez por dia (um cliente que volta a comprar noutro dia recebe a sequência outra vez).
- Espera 1 hora, depois P01. Espera mais 14 dias, depois P02.
- Sem desconto. Sem prazos de entrega nem devoluções (políticas por reescrever, `envio/configuracao.md` §5).
- Tags: `obj-retencao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.

## Emails
| Email | Assunto | Preview | Botão |
|---|---|---|---|
| P01 (1 h) | Thank you for your order [NOVO] | Here's what happens next with your Homefy order. [NOVO] | View order status (`event.extra.order_status_url`) |
| P02 (14 dias) | More ideas for your home [NOVO] | Explore Bedroom, Kitchen, Bathroom and more. Free shipping on orders over $19.99. [NOVO] | Shop all products (`/collections/all-products`) |

P01: itens da encomenda vindos do evento (`event.extra.line_items`: foto, título do Shopify, quantidade, preço da linha), campos confirmados num evento real de Placed Order a 04/12/2026. Bloco "What happens next" em 3 passos, sem prazos. "We'll email you a tracking code" [SHOPIFY: método de envio "Tracking Code + Support Included"; V01 aprovado].

P02: 4 atalhos para coleções do Shopify (lidas a 04/12/2026): Bedroom `/collections/bedroom` (36 produtos), Kitchen `/collections/kitchen` (22), Bathroom `/collections/bathroom` (15), Storage & Org `/collections/storage-org` (10). Sem imagens de coleção (não verificáveis a partir daqui).

## [A CONFIRMAR]
- O Shopify já manda a confirmação de encomenda (transacional). O P01 é a versão de marca, só para quem tem consentimento de marketing.
- 14 dias para o P02 é estimativa sem prazo de entrega conhecido; ajustar quando a política de envio existir.
- Links das coleções: abrir antes de pôr live (daqui não há acesso ao site).

Ficheiros: p01.html, p02.html (para o Klaviyo); p01-preview.html, p02-preview.html e PNGs a 600 e 375 (produtos de exemplo do Shopify de 03/12: Musclefy Massage Gun $82.90, Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free $29.99).
