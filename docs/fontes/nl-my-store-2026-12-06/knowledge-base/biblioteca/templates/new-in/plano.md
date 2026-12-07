# New In · template de campanha (04/12/2026)

> **Substituído a 04/12/2026 (D30):** o NI02 passa a ser o **HT1A** e o NI01 o **HT1B**, gerados por `biblioteca/gerador/montar_templates.py` a partir de `biblioteca/templates.json`. Ficheiros novos: `biblioteca/templates/ht1a.html` e `ht1b.html` (+ previews e PNG a 600/375). Os ficheiros desta pasta ficam como histórico e não se usam em envios novos.
>
> O que mudou do NI02 para o HT1A: blocos separados com IDs HB; "Why you'll like it" passa a HB06 formato A (pede uma segunda foto do produto); os 4 números-chave passam a HB07 `cartoes`; "In the box" passa a nota do HB04; sai a linha "Free shipping on orders over $19.99." do corpo (repetia o 1.º badge do HB12); entra a barra de territórios HB14 (links [A CONFIRMAR]); linha 600 × 1 em todos os blocos sem imagem à largura toda.

Estado anterior: NI02 (foco no produto) à espera de OK do Vinycius (P3). NI01 (grelha) substituído a pedido do Viny (04/12): New In deve vender o produto, com descrição que gera desejo. Nada escrito no Klaviyo.
Decisão (Viny, 04/12): New In é template de campanha com hero, não flow. Motivo: o Klaviyo não tem gatilho de produto novo e o conector do Shopify Flow só regista eventos de um cliente com email (help.klaviyo.com/hc/en-us/articles/360014410811).

## Uso
- Envio como campanha para A01 `R2U8Rx`, excluindo X02 `UHNUk4` e A06 `WMUiZM` (envio/audiencias.md). Agendar e enviar é do Vinycius.
- Cada envio segue o M1: brief com os produtos, eu preencho o template e entrego para aprovação.

## Estrutura NI01
1. H01 cabeçalho.
2. **Hero 1200×800 px (3:2), mostrado a 600×400.** Sem texto dentro da imagem. Origem: foto de produto do Shopify, do fornecedor ou cenário IA (aprovado só para cenários). Leva link e alt.
3. Eyebrow "New in", título e 1–2 frases em HTML.
4. Grelha 2×2 de produtos: foto quadrada 600×600, título igual ao Shopify, preço do dia (sem riscado, salvo compareAtPrice real), link "Shop now" (46 px de altura).
5. Botão único "Shop new arrivals" para a coleção.
6. "Free shipping on orders over $19.99." + V01 + R01 v1.1.
- Máximo de botões cheios: 1. Grelha pode ter 2 ou 4 produtos (sempre par).

## Ficheiros
- ni01-template.html: com campos [A PREENCHER].
- ni01-preview.html e PNGs 600/375: exemplo com 4 produtos ativos reais e preços do Shopify (04/12/2026). São só para mostrar o layout, não são produtos novos. No PNG as fotos aparecem cinzentas porque o render não acede ao CDN do Shopify.

## [A CONFIRMAR]
- Não existe coleção "New in" no Shopify; o botão aponta para All products. Recomendado: o Viny criar uma coleção "New in" (automática por data) para o botão.
- "Browfy - Eyebrow Microblanding" está assim escrito no Shopify (provável gralha de "Microblading"); o email usa o título tal como está.

## NI02 · foco num produto (versão de 04/12/2026, agora HT1A)
Hero 3:2 → eyebrow "New in" → título e intro tirados da página do produto [SITE] → 4 números-chave (specs) → "Why you'll like it" com 4 benefícios [SITE] → nome e preço do dia → botão "Shop the <produto>" → "In the box" → bloco opcional "Also new in the shop" com 2 produtos → frete grátis, V01, R01.
- Todo o copy sai da página do produto e é revisto contra as regras (sem promessas de saúde, devolução, prazos ou escassez).
- Exemplo: Musclefy Massage Gun, $82.90 (Shopify, 04/12/2026). compareAtPrice $119.50 não usado (riscado só se for preço real anterior) [A CONFIRMAR].
- Ficheiros: ni02-template.html, ni02-preview.html, ni02-preview-600/375.png.
