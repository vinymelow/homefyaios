# Back in stock · proposta (04/12/2026)

Estado: criado em rascunho no Klaviyo a 04/12/2026, flow `WRa4Qm` (IDs em klaviyo-ids.md). Parado até haver produtos que param de vender sem stock e formulário BIS publicado. Pôr live é do Vinycius.

## Bloqueio conhecido (lido no Shopify a 04/12/2026)
- 309 de 311 variantes têm "Continue selling when out of stock" ligado; só 2 param de vender. O botão "Notify me" do Klaviyo só aparece em variante esgotada que deixou de vender. [SHOPIFY]
- Não existe formulário de back in stock no Klaviyo (só pode haver 1 por conta) e a métrica "Subscribed to Back in Stock" `S8iWjU` tem 0 eventos.
- Para o flow funcionar, o Vinycius precisa de: (1) desligar "continue selling" nos produtos com stock limitado de verdade; (2) criar e publicar o formulário BIS no Klaviyo (Sign-up forms > back in stock); (3) pôr o flow live.

## Flow
- Gatilho: métrica Klaviyo "Subscribed to Back in Stock" `S8iWjU`.
- Ação 1: "Back in stock delay" (espera até a variante voltar a ter stock). Regras de lote/stock mínimo ficam nas definições da conta.
- Ação 2: email BIS01. Smart sending **desligado** (exigência do Klaviyo para BIS).
- Filtros: o Klaviyo recomenda não pôr filtros neste flow. Proposta: só a exclusão do X02 `UHNUk4` (regra D21). Sem filtro de consentimento de marketing, porque quem pede o aviso pediu este email; pôr esse filtro bloquearia quem não está inscrito na newsletter.
- Tags: `obj-conversao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.

## BIS01
- Assunto: "Good news, it's back" · Preview: "The item you asked about is available again."
- Hero: foto da variante (ou do produto), puxada do catálogo no momento do envio. Nome, preço e link também vêm do catálogo (`{% catalog event.VariantId integration='shopify' %}`). Preço sem riscado.
- Copy: "You asked us to let you know when this item was available again. It's back in stock now." [NOVO]. Sem escassez, sem prazos.
- Botão único "Shop now" → página do produto com a variante.
- Linha final explica por que recebeu o email. Depois V01 e R01 v1.1.
- Preview com Musclefy Massage Gun, $82.90 (Shopify, 04/12/2026). No PNG a foto aparece como bloco cinza porque o ambiente de render não acede ao CDN do Shopify; no HTML de preview a foto real carrega.

## [A CONFIRMAR]
- Testar no preview do Klaviyo com um evento real (o render por API precisa de perfil e evento).
- Rodapé R01 diz "because you signed up at homefyshop.online": serve, mas quem só pediu aviso de stock pode não ter subscrito a newsletter.

## Texto de venda por produto (decisão do Viny, 04/12/2026)
- Campo no Shopify: metafield de produto `custom.email_pitch` (texto de uma linha). O Viny cria a definição e preenche; eu posso escrever os textos a partir da página de cada produto.
- Regras do texto: 1 a 2 frases, até ~200 caracteres, inglês dos EUA, tirado da página do produto. Sem promessas de saúde, devolução, prazos ou escassez.
- BIS01 local já tem o bloco: `{% if catalog_item.metadata.custom.email_pitch %}…{% endif %}`, entre o preço e o botão. Sem o campo, o bloco não aparece.
- [A CONFIRMAR] Se o Klaviyo sincroniza este metafield: a API de catálogo não mostra itens do Shopify. Teste: depois de preencher um produto, abrir em Klaviyo > Catalog > item > "Additional details" e ver se `custom.email_pitch` aparece. Só depois atualizo o template do flow (`SDhfcL`).
- Fonte da sintaxe: resposta da equipa Klaviyo na comunidade (27/01/2026), não verificada na doc oficial.
