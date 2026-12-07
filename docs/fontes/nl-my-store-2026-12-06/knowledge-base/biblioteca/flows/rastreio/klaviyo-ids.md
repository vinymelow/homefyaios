# Rastreio · IDs no Klaviyo (criado a 04/12/2026, conta TJT57f "Homefy")

Estado: **rascunho** (draft). Pôr live é do Vinycius.

| Objeto | ID |
|---|---|
| Flow "[RASCUNHO Claude] Rastreio" | `RJPFuR` (https://www.klaviyo.com/flow/RJPFuR/edit) |
| Gatilho | métrica Fulfilled Order `WXcNA8` |
| Ação 1: email T01 (mensagem `TxfyZk`, template do flow `VjFsvP`) | `127636840` |
| Template de origem (rascunho) | `VuVXcB` |

- Filtro do flow: consentimento de email "subscribed" E fora do segmento X02 `UHNUk4`.
- Reentrada: no máximo 1 vez por dia. Sem espera: o email sai logo no envio.
- Remetente e reply-to: send.homefy@gmail.com, nome "Homefy". Smart sending ligado. UTMs desligados.
- Tags: `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.
- Relido a 04/12/2026 (P4): gatilho, filtros, assunto, preview e HTML do template do flow iguais a t01.html; 4 tags presentes.
