# Pós-venda · IDs no Klaviyo (criado a 04/12/2026, conta TJT57f "Homefy")

Estado: **rascunho** (draft). Pôr live é do Vinycius.

| Objeto | ID |
|---|---|
| Flow "[RASCUNHO Claude] Pós-venda" | `TLrzXb` (https://www.klaviyo.com/flow/TLrzXb/edit) |
| Gatilho | métrica Fulfilled Order `WXcNA8` |
| Ação 1: espera 14 dias | `127637157` |
| Ação 2: email PV01 (mensagem `RkYDQ5`, template do flow `UVQqR3`) | `127637158` |
| Template de origem (rascunho) | `SZzLKV` |

- Filtro do flow: consentimento de email "subscribed" E fora do segmento X02 `UHNUk4` E 0 Refunded Order `QWU7s4` desde o início do flow E 0 Cancelled Order `VaLV5D` desde o início do flow.
- Reentrada: no máximo 1 vez por dia.
- Remetente e reply-to: send.homefy@gmail.com, nome "Homefy". Assunto "How's your Homefy order?", preview "Tell us what you think in a quick review." Smart sending ligado. UTMs desligados.
- Avaliações: links para o widget ViVA da página de produto (`#viva-reviews-container-div`). Sem incentivo.
- Tags: `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.
- Relido a 04/12/2026 (P4): gatilho, 4 filtros, espera, assunto, preview e HTML do template do flow iguais a pv01.html; 4 tags presentes.
