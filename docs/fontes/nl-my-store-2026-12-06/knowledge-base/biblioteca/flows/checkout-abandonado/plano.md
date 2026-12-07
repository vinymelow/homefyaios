# Checkout abandonado · proposta (03/12/2026)

Estado: preview à espera de OK do Vinycius (P3). Nada escrito no Klaviyo.

## Estrutura do flow
- Gatilho: métrica Shopify "Checkout Started" (`SKjYWx`).
- Filtro do flow: "Placed Order" (`Tnm3za`) zero vezes desde o início do flow; consentimento de email "subscribed"; fora do X02 `UHNUk4` (D21).
- Reentrada: no máximo 1 vez a cada 7 dias.
- Espera 2 horas, depois C01. Espera mais 22 horas, depois C02.
- Sem desconto. Sem urgência nem escassez.

## Emails
| Email | Assunto | Preview | Botão |
|---|---|---|---|
| C01 (2 h) | You left something in your cart [NOVO] | Your picks are saved. Free shipping on orders over $19.99. [NOVO] | Return to checkout |
| C02 (24 h) | Your cart is still saved [NOVO] | Pick up where you left off. Free shipping on orders over $19.99. [NOVO] | Complete my order |

Itens do carrinho vêm do evento (`event.extra.line_items`): foto, título do Shopify, quantidade e preço da linha. Botão abre `event.extra.responsive_checkout_url`.

[A CONFIRMAR] Num checkout de teste: confirmar que os campos do evento trazem foto e preço certos, e a moeda para clientes UK/AU/CA/NZ (o preço sai em $ da loja).

Ficheiros: c01.html, c02.html (para o Klaviyo); c01-preview.html, c02-preview.html e PNGs a 600 e 375 (com produtos de exemplo lidos do Shopify a 03/12: Musclefy Massage Gun $82.90, Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free $29.99).
