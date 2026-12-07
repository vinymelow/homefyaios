# Checkout abandonado · IDs no Klaviyo

Criado a 03/12/2026, 23:47, depois do OK do Vinycius. Relido a 03/12 (P4): flow, ações e HTML iguais ao aprovado. Tudo em rascunho. Pôr live é sempre do Vinycius.

| Item | ID | Notas |
|---|---|---|
| Flow | `RtBEyz` | "[RASCUNHO Claude] Checkout abandonado", draft |
| Gatilho | métrica `SKjYWx` | Checkout Started (Shopify) |
| Filtro | Placed Order (`Tnm3za`) = 0 desde o início do flow; consentimento email subscribed; fora do X02 `UHNUk4` | |
| Reentrada | 1 vez a cada 7 dias | |
| Espera 1 | ação `127632489` | 2 horas |
| C01 | ação `127632490`, mensagem `WQTj62`, template `SD2vsr` (base `SjjY8E`) | "You left something in your cart" |
| Espera 2 | ação `127632491` | 22 horas |
| C02 | ação `127632492`, mensagem `WdSgtp`, template `Y2i9XS` (base `RSKWhx`) | "Your cart is still saved" |

De e reply-to: Homefy <send.homefy@gmail.com>. Smart sending ligado. UTMs desligados (o Vinycius ligou-os no W01; ligar aqui também se quiser).

Antes de pôr live: checkout de teste para confirmar foto, título e preço dos itens no email.
