# Pós-compra · IDs no Klaviyo (criado a 04/12/2026, conta TJT57f "Homefy")

Estado: **rascunho** (draft). Pôr live é do Vinycius.

| Objeto | ID |
|---|---|
| Flow "[RASCUNHO Claude] Pós-compra" | `XTc9hw` (https://www.klaviyo.com/flow/XTc9hw/edit) |
| Gatilho | métrica Placed Order `Tnm3za` |
| Ação 1: espera 1 hora | `127635485` |
| Ação 2: email P01 (mensagem `TFjjDV`, template do flow `VtKdaq`) | `127635486` |
| Ação 3: espera 14 dias | `127635487` |
| Ação 4: email P02 (mensagem `T4ih3i`, template do flow `UQJaxM`) | `127635488` |
| Templates de origem (rascunho) | P01 `UYcV7v`, P02 `RmVpYn` |

- Filtro do flow: consentimento de email "subscribed" E fora do segmento X02 `UHNUk4`.
- Reentrada: no máximo 1 vez por dia (cada encomenda nova, separada por mais de 24 h, volta a entrar).
- Remetente e reply-to: send.homefy@gmail.com, nome "Homefy". Smart sending ligado. UTMs desligados.
- Tags: `obj-retencao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.
- Relido a 04/12/2026 (P4): gatilho, filtros, esperas, assuntos, previews e HTML dos 2 templates do flow iguais a p01.html e p02.html; 4 tags presentes.
