---
doc: envio/tags.md
versao: 1.0 (aprovada a 03/12/2026, 23:57; grupos e tags criados no Klaviyo)
data: 03/12/2026
dono: Claude (propõe) · Vinycius (aprova)
revisao: quando nascer um tipo de envio novo, e no fecho de cada campanha sazonal
---

# Tags no Klaviyo e marcação dos leads

Resumo: as **tags** organizam o nosso trabalho (campanhas, flows, listas, segmentos). As **propriedades de perfil** organizam as pessoas (de onde veio o lead, do que gosta). São duas ferramentas diferentes e precisamos das duas.

## 1. O que é uma tag no Klaviyo

- Uma etiqueta que se cola em **campanhas, flows, listas e segmentos**. Não se cola em perfis (pessoas).
- As tags ficam dentro de **grupos de tags**. Um grupo pode ser "exclusivo": cada objeto só leva uma tag desse grupo (útil para "objetivo", onde um envio tem um objetivo só).
- Para que servem: filtrar as listas de campanhas e flows no Klaviyo, comparar resultados por tipo no relatório (por exemplo, todas as campanhas "conversão" contra todas as "conteúdo"), e encontrar depressa o que pertence a uma época (Black Friday 2026).
- O que não fazem: não mudam quem recebe nem o que é enviado. São só organização.
- Limites de quantidade de tags e grupos: não verificados nesta conta; com o esquema abaixo usamos menos de 40 tags.

## 2. Convenção de nomes

- Minúsculas, sem acentos, palavras com hífen.
- Prefixo do grupo na própria tag, para se perceber sozinha numa lista: `obj-`, `cat-`, `oferta-`, `epoca-`, `fase-`.
- Datas como `aaaa` ou `aaaa-mm`. Nada de nomes de pessoas nem de outras marcas.

## 3. Grupos de tags propostos

| Grupo | Exclusivo? | Tags | Para quê |
|---|---|---|---|
| Objetivo | Sim | `obj-aquisicao` (trazer leads), `obj-conversao` (primeira compra), `obj-retencao` (voltar a comprar), `obj-reativacao` (acordar quem parou), `obj-servico` (rastreio, pós-venda) | Ler resultados por objetivo, não por email solto |
| Categoria | Não | `cat-bedroom`, `cat-kitchen`, `cat-bathroom`, `cat-backyard`, `cat-storage`, `cat-massage`, `cat-gadgets`, `cat-electronics`, `cat-mix` | Saber que categorias vendem por email. Vêm das coleções do Shopify (lidas a 03/12/2026) |
| Oferta | Sim | `oferta-sem-desconto`, `oferta-cupom-10`, `oferta-frete-gratis`, `oferta-promo-loja` | Ver se o desconto paga a si próprio |
| Época | Não | `epoca-bf-2026`, `epoca-natal-2026`, `epoca-maes-2027`… (cria-se uma por campanha sazonal, modo M5) | Arquivar e comparar a mesma época de ano para ano |
| Fase | Sim | `fase-teste` (rascunho ou A/B), `fase-sempre-on` (flows ativos), `fase-pausado` | Separar o que está a correr do que está em ensaio |

Mercado (US, UK, CA, AU, NZ) **não** vira tag: os envios são para os 5 mercados juntos (D01), e o país já está no perfil.

## 4. Como ficariam os objetos que já existem

| Objeto | ID | Tags |
|---|---|---|
| Flow Boas-vindas (popup 10%) | `XPQTeT` | `obj-aquisicao`, `oferta-cupom-10`, `cat-mix`, `fase-sempre-on` |
| Flow Checkout abandonado | `RtBEyz` | `obj-conversao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste` |
| Flow Pós-compra (04/12/2026) | `XTc9hw` | `obj-retencao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste` |
| Flow Rastreio (04/12/2026) | `RJPFuR` | `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste` |
| Flow Pós-venda (04/12/2026) | `TLrzXb` | `obj-servico`, `oferta-sem-desconto`, `cat-mix`, `fase-teste` |
| Flow Back in stock (04/12/2026) | `WRa4Qm` | `obj-conversao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste` |
| Email List | `QQR6Yv` | `obj-aquisicao` |
| Segmentos A01 a A06, X01, X02 | ver `envio/audiencias.md` §3 | A01, A02, A04 `obj-conversao`; A03, A05 `obj-retencao`; A06 `obj-reativacao`; X01, X02 sem tag (exclusões) |

Cada campanha nova recebe as suas tags no momento em que é criada (passa a fazer parte do QA, `qa/checklist.md`).

## 5. Propriedades de perfil: onde se marcam os leads

Isto é o que responde a "de onde veio e o que quer esta pessoa". Fica no perfil e serve para segmentar.

| Propriedade | Valores | Como entra |
|---|---|---|
| `origem_lead` | `popup-10`, `checkout-shopify`, `conta-shopify`, `back-in-stock`, `import` | Campo escondido no formulário (popup `RUDGxC`); o Shopify marca os outros pela fonte de consentimento |
| `interesse` | lista com as categorias acima (`bedroom`, `kitchen`…) | Por agora calculada pelo Klaviyo a partir de "Viewed Product"; mais tarde, pergunta opcional no 2.º passo do popup |
| `data_inscricao` | data | Automática no Klaviyo (data de entrada na lista) |
| País | automático | Localização do Klaviyo e endereço do Shopify |

Com isto nascem segmentos como "leads do popup que viram Kitchen e ainda não compraram" (o A07 de `envio/audiencias.md`).

## 6. Estado (03/12/2026)

- Feito: 5 grupos e 22 tags criados no Klaviyo (Objetivo, Oferta e Fase exclusivos; Categoria e Época não). Tabela do §4 aplicada; tags dos 2 flows relidas (P4). Só existe `epoca-natal-2026`; as outras épocas criam-se com cada campanha (M5).
- Cada flow novo da fundação recebe as tags no momento em que é criado. Pós-compra `XTc9hw`, Rastreio `RJPFuR`, Pós-venda `TLrzXb` e Back in stock `WRa4Qm` etiquetados e relidos a 04/12/2026.
- Pendente: campo escondido `origem_lead = popup-10` no formulário `RUDGxC`, quando se voltar ao popup (fica para depois dos flows base, a pedido do Vinycius).
- Pendente: juntar "tags aplicadas" ao `qa/checklist.md`.

IDs dos grupos: Objetivo `c6b23f98-98bf-4246-886a-0065ff072a14` · Categoria `efae983c-40be-4326-9364-76f4f1530172` · Oferta `176509b4-9727-431b-8138-31fdcb30935a` · Época `6d8f9fd1-3930-447b-bafb-51a499487173` · Fase `8fc06e9d-064d-4d52-8e3d-c474523b57ed`.
