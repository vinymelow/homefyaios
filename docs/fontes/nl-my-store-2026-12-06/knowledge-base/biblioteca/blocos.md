---
doc: biblioteca/blocos.md
versao: 2.2
data: 05/12/2026
dono: Claude (propõe e mantém) · Vinycius (aprova)
revisao: a cada bloco novo ou padrão que muda; o gerador e os templates mudam no mesmo chat
---

# Biblioteca de blocos · Homefy

Os 15 blocos de que se fazem todos os emails da Homefy (campanhas e flows). Cada bloco tem um ID fixo, um formato de dados e regras. O HTML de cada bloco vive num só sítio, `biblioteca/gerador/lib_blocos.py` (v3.1); os templates (`biblioteca/templates.json`) são listas de IDs, e o HTML final sai sempre do gerador (D30). Nunca se corrige um email à mão sem mudar o bloco.

v2 (05/12/2026): cores do brand book v1.0 (D36), envio a $9 (D39), mídia da biblioteca do Klaviyo e HB09 variante `fotos` (D40). v2.1: HB07 ficha sem foto e templates renomeados HT01–HT16 (D41).

IDs com prefixo **HB** (D28). Os três blocos que já existem como Universal Content no Klaviyo mantêm o ID interno do Klaviyo e mudam só de nome:

| ID | Era | Universal Content no Klaviyo (ID interno, não muda) | Nome no Klaviyo (renomear com pedido) |
| --- | --- | --- | --- |
| HB01 | H01 | `c76aa91c8d664fc992576bd1a4429909` | `Homefy · HB01 Barra do logotipo` |
| HB12 | V01 | `806bd86f7ff642c9ba60366acb79189a` | `Homefy · HB12 Factos de confiança` |
| HB15 | R01 | `be3f56b2a3044445bcdab771cbb5814b` | `Homefy · HB15 Rodapé` |

Os ficheiros `biblioteca/blocos-base/*.html` e os comentários `BLOCO H01/V01/R01` nos flows já criados ficam como estão até cada flow ser regenerado; o nome antigo continua a apontar para o mesmo bloco.

## 1. Regras que valem para todos os blocos

1. **Tabela própria.** Cada bloco é uma `<table role="presentation">` a `width:100%;max-width:600px;margin:0 auto`, com estilos inline e um comentário `<!-- BLOCO HBxx · Nome · Homefy v3.2 … -->` antes.
2. **Colunas em %.** Nenhuma coluna empilha no telemóvel; desktop = mobile (mesma ordem, mesmas colunas).
3. **Linha 600 × 1 (D24).** Todo o bloco **sem imagem à largura toda** (todos menos o HB02) termina com uma linha que leva uma imagem transparente de 600 × 1. O URL é o da biblioteca do Klaviyo da Homefy; a imagem existe desde 05/12/2026 (`homefy-spacer-600x1`, D42). Nos previews o gerador usa um GIF transparente embutido, só para o render.
   ```html
   <tr><td style="padding:0;line-height:1px;font-size:1px;"><img src="URL_600x1" width="600" height="1" alt="" style="display:block;width:100%;max-width:600px;height:1px;border:0;"></td></tr>
   ```
4. **Cores e tipo** só de `marca-tokens.json` v3 (brand book, D36): conteúdo `surface #FFFFFF`, faixas e caixas `mist #F3F5F6`, texto `ink #1A1A1A`, secundário `muted #5E6573`, títulos, links, preços e ícones `navy #1E2D7D`, hero `navy deep #131C52`, botão `green #66BF01` com texto `ink`, promoção `sale #B42318`, filetes `line #E1E3E4`. O verde nunca é texto em fundo claro. Família: `Montserrat,'Helvetica Neue',Helvetica,Arial,sans-serif`.
5. **Espaços:** 32 px de lado nos blocos de texto, 24 px nas grelhas; 32 px entre secções.
6. **Botões:** um botão cheio por bloco, ≥ 44 px de altura (padding 14 px + linha 20 px = 48 px), raio 12 px, texto 16 px SemiBold, sentence case, verbo primeiro. No máximo 4 botões de ação por email.
7. **Imagens:** ficheiro ao dobro do tamanho mostrado; `alt` único e descritivo; `border-radius:12px` nas fotos de produto; nada importante só dentro de uma imagem. Origem e peso segundo `biblioteca/imagens.md` (§1 e §4).
8. **Copy:** inglês dos EUA, sem travessões nem itálico, máximo um emoji e só no assunto ou no preview. Cada campo de texto leva a fonte na resposta 1 ([BRIEF], [SITE], [SHOPIFY], [VINYCIUS], [ADAPTADO], [NOVO]); preço, desconto, código, prazo e destino nunca são [NOVO].
9. **Factos:** preço = `price` do dia; riscado só com `compareAtPrice` > `price`; nome = `title` do Shopify (`protocolos/shopify.md`). Prazos e devoluções não entram enquanto valer a D16.
10. **Bloco novo só depois de 2 envios.** Um bloco feito para um envio fica como "bloco local" dentro do email (comentário `BLOCO LOCAL`). Só depois de usado em 2 envios entra aqui, com ID novo (HB16…), e no gerador. Uma **variante** de um bloco existente (como a `fotos` do HB09) entra direto, com decisão no registo.

## 2. Os três formatos de texto com foto

| Formato | Bloco | Quando | Regra de layout |
| --- | --- | --- | --- |
| **A · Foto + lista** | HB06 (variante `lista`) | Benefícios, "why you'll like it", 3 a 5 itens | Foto a 70% da largura, centrada; título e lista centrados; um item por linha a 375 px (frases curtas, ≤ 8 palavras por item) |
| **B · Foto + ficha** | HB07 (variante `ficha`) | Medidas, material, o que vem na caixa | Foto a 70% centrada; ficha em linhas "rótulo · valor" alinhadas à esquerda dentro de uma caixa `mist` |
| **C · Duas colunas** | HB06 (variante `colunas`) | Só até 3 itens de 2 a 4 palavras cada | Foto 50% à esquerda, lista 50% à direita; se um item passa de 4 palavras ou há mais de 3, usar o formato A |

## 3. Mídia da biblioteca do Klaviyo (D40)

A biblioteca do Klaviyo tem desde 05/12/2026 os ficheiros da loja (inventário em `biblioteca/imagens.md` §3). Onde cada tipo entra:

| Material | Bloco | Regra |
| --- | --- | --- |
| Kit de produto `*-hero`, `*-lifestyle`, `*-hero-poster` | HB02 (foto de base do hero, composto com `compor_hero.py`) | O Vinycius envia a foto no chat ou dá acesso à pasta: o Claude não descarrega do Klaviyo |
| Kit `*-problem` + `*-lifestyle` ou `*-hero` | HB08 com imagens (antes/depois) | Mesmo enquadramento quando possível; nada de resultado que a página não prove |
| Kit `*-step-1..3` | HB09 variante `fotos` | Os 3 passos com o texto da página do produto [SITE] |
| Kit `*-shot-<cor>`, `*-in-the-box`, `*-heads` | HB06, HB07 ficha, HB05 (uma cor por cartão) | Nome da cor como no Shopify |
| Capa `Untitleddesign_N` (quadrada) | HB05, HB04 | Mapa produto → capa em `biblioteca/imagens.md` §3.2 |
| GIF de produto em uso | No lugar da imagem do HB04, HB06 ou HB08 (não é bloco novo) | ≤ 1 MB, 1.º quadro completo (Outlook mostra só esse), sem texto essencial, nunca a imitar botão ou play que não funciona. No máximo 1 GIF por email |
| Vídeo | Miniatura parada no lugar de uma imagem, com link | Play só se o link abrir mesmo o vídeo (`biblioteca/imagens.md` §6) |
| Banners e categorias antigos, GIFs sazonais | Nenhum tal como estão | Feitos antes do brand book: referência ou M5 depois de revistos |

## 4. Catálogo de blocos

Os campos marcados com * são obrigatórios. "Opcional no template" quer dizer que o bloco pode sair sem mudar a categoria.

### HB01 · Barra do logotipo (Universal Content)
- **Quando:** topo de todos os emails.
- **Dados:** nenhum.
- **Regras (v3, D36 e D38):** fundo `navy`, `homefy-logo-fundo-escuro` mostrado a 140 px, centrado, link para `https://homefyshop.online`, `alt="Homefy"`. Termina com a linha 600 × 1. O logotipo fundo escuro está no Klaviyo desde 05/12/2026 (`homefy-logo-fundo-escuro-280`, `biblioteca/imagens.md` §2).

### HB02 · Hero
- **Quando:** logo a seguir ao HB01, em todas as campanhas.
- **Dados:** `imagem`*, `alt`*, `link`*, `variante`* (`foto` ou `composto`).
- **Variantes (D29, D37):**
  - `foto`: foto 1200 × 800 (3:2), mostrada a 600 × 400, sem texto na imagem; o título vai em texto vivo no bloco seguinte (HB03).
  - `composto`: 1200 × 1250 feito por `compor_hero.py`: a foto ocupa o hero inteiro e o eyebrow, o título (Light maiúsculas), a linha de facto e o botão ficam desenhados por cima, na zona calma, sobre degradê `navy deep` (`biblioteca/hero-playbook.md`). O `alt` repete o título palavra por palavra.
- **Fonte da foto:** kits de produto (`biblioteca/imagens.md` §3.1) antes de qualquer IA; IA só para o cenário (D02).
- **Regras:** imagem à largura toda (não leva linha 600 × 1), igual no desktop e no mobile. Rotação: não repetir a variante do envio anterior (`registo/envios.md`).

### HB03 · Introdução
- **Quando:** depois do hero, para dar o título vivo e o contexto.
- **Dados:** `eyebrow` (ex. "New in"), `titulo`*, `texto`* (1 a 3 frases).
- **Regras:** eyebrow 12 px 700 maiúsculas `navy`; título 30 px ExtraBold `navy`; texto 16/26 `ink`. A primeira frase liga ao hero. Centrado.

### HB04 · Produto único
- **Quando:** o produto da campanha, com o botão principal.
- **Dados:** `nome`* (= `title` do Shopify), `preco`* (do dia), `preco_riscado` (só se `compareAtPrice` > `price`), `link`*, `botao`* (ex. "Shop the Sleepfy™ Mask"), `imagem` + `alt` (se o hero não mostrar o produto; pode ser GIF, §3), `nota` (ex. "In the box: …", 1 linha).
- **Regras:** nome 20 px, preço `navy` (ou `sale #B42318` ao lado do riscado `muted`), um botão cheio. "From $X" quando há várias variantes ([ADAPTADO], `protocolos/shopify.md` §4).

### HB05 · Grelha 2 × 2
- **Quando:** 2 a 4 produtos (New In com vários, coleção, oferta, "Also new in the shop").
- **Dados:** `titulo` (opcional), `produtos`* (2 ou 4; cada um com `nome`, `preco`, `preco_riscado`, `imagem`, `alt`, `link`).
- **Regras:** sempre 2 colunas de 50%; número par de produtos; foto quadrada 600 × 600 mostrada a 252 px (capas `Untitleddesign_N`, §3); link de texto "Shop now" `navy` sublinhado com ≥ 44 px de área (padding 14 px), nunca botão cheio. Usado duas vezes seguidas no HT07 (até 8 produtos).

### HB06 · Foto + lista (formatos A e C)
- **Quando:** benefícios do produto, razões, "why you'll like it".
- **Dados:** `variante`* (`lista` = A, `colunas` = C), `imagem`*, `alt`*, `titulo`*, `itens`* (A: 3 a 5 itens `{titulo, detalhe}`; C: até 3 itens de 2 a 4 palavras).
- **Regras:** marcador ✓ branco num círculo `navy` de 22 px; cada benefício tirado da página do produto [SITE] (nada que a página não diga; sem promessas de saúde, F9). Pede uma segunda foto de produto em cada envio (kit `*-lifestyle` ou `*-shot-*`).

### HB07 · Ficha (formato B) e números-chave
- **Quando:** factos do produto: medidas, material, potência, o que vem na caixa.
- **Dados:** `variante`* (`ficha` ou `cartoes`); `ficha`: `imagem`* (ou `false` para a ficha sem foto do HT16 aviso), `alt`*, `titulo`, `linhas`* (3 a 6 pares `rotulo · valor`); `cartoes`: `itens`* (2 ou 4 pares `valor · rotulo`, ex. "6 · Speed levels").
- **Regras:** só factos da página ou do Shopify, com unidade como o fornecedor dá e conversão entre parênteses quando faz sentido (`marca-voz.md`). Cartões `mist`, valor `navy`, 2 colunas, raio 12 px, sem foto.

### HB08 · Problema → solução
- **Quando:** produto em destaque (HT04), quando o produto resolve um problema do dia a dia.
- **Dados:** `problema`* (1 frase), `solucao`* (1 frase), `imagens` (opcional: par "Before"/"After"; dos kits: `*-problem` e `*-lifestyle` ou `*-hero`).
- **Regras:** com imagens, duas colunas de 50% com rótulos "Before" e "After" (texto vivo); sem imagens, duas linhas de texto numa caixa `mist`. Nada de resultado prometido que a página não prove.

### HB09 · Passos
- **Quando:** guias (HT08) e "how it works" (HT04).
- **Dados:** `titulo`, `passos`* (exatamente 3; cada um com `titulo` e `texto` de 1 frase), `variante` (`texto`, por omissão, ou `fotos`).
- **Variante `texto`:** número branco num círculo `navy`, uma coluna com 3 linhas.
- **Variante `fotos` (D40):** cada passo com a sua foto (`imagem`* e `alt`* em cada passo; kits `*-step-1..3`): foto a 70% centrada, depois número e texto centrados, uma coluna igual no desktop e no mobile. Renderizada a 600 e a 375 px a 05/12/2026.

### HB10 · Caixa de oferta
- **Quando:** oferta real (HT12): código, desconto ou envio grátis com data de fim.
- **Dados:** `titulo`*, `codigo` (se houver), `condicoes`* (%, mínimo, validade, mercados), `data_fim`* (com fuso), `link`*, `botao`*.
- **Regras:** fundo `mist`, contorno tracejado `navy`; código em texto copiável (nunca dentro de imagem), 24 px 800 com espaçamento; data de fim verdadeira e igual no assunto, preview, hero e corpo (F8); sem contadores. Leva o botão cheio do email.

### HB11 · Avaliação real
- **Quando:** só com avaliações reais (ViVA no Shopify, ou outra fonte com link).
- **Dados:** `texto`* (citação exata), `nome`* (como aparece na fonte), `fonte`* (ex. "Verified review on homefyshop.online"), `estrelas` (número da fonte), `produto`.
- **Regras:** nunca inventada, editada ou traduzida; se a fonte não puder ser aberta, o bloco sai (opcional no HT04). Estrelas em texto ("5 out of 5"), não em imagem. As imagens `dep1..3` da biblioteca não substituem a fonte.

### HB12 · Factos de confiança (Universal Content, era V01)
- **Quando:** antes do rodapé, em quase todos os emails.
- **Dados:** nenhum (factos fixos lidos de `envio/configuracao.md` §4 antes de cada envio).
- **Regras:** 4 badges em 2 × 2 (Free shipping on orders over $9 · Tracked delivery · Secure checkout · We're here to help), ícones Lucide 48 px (`biblioteca/imagens.md` §2). Só o que for verdade nos 5 mercados no dia; devoluções e prazos não entram (D16). Termina com a linha 600 × 1.

### HB13 · Botão
- **Quando:** fecho de uma secção sem botão próprio (HT07 depois das grelhas).
- **Dados:** `texto`*, `link`*, `frase` (opcional, uma frase calorosa antes do botão, `marca-voz.md`).
- **Regras:** um botão cheio `green` com texto `ink`, centrado, ≥ 44 px.

### HB14 · Barra de territórios
- **Quando:** antes do HB15 nas campanhas, para levar a quem não clicou a explorar.
- **Dados:** `links` dos 4 territórios (Organize · Comfort · Care · Little joys).
- **Regras:** 4 colunas de 25% com texto `navy` 14 px 700 sublinhado e área ≥ 44 px; fundo `surface`.
- **[A CONFIRMAR]** As coleções por território não existem no Shopify (lidas a 04/12/2026: Bedroom, Kitchen, Bathroom, Storage & Org, All products). Até o Vinycius criar as 4 coleções, o gerador escreve os links como `[A CONFIRMAR] coleção <território>` e o bloco não pode ir para envio. Alternativa provisória (só com OK): Organize → `/collections/storage-org`, Comfort → `/collections/bedroom`, Care → `/collections/bathroom`, Little joys → `/collections/all-products`.

### HB15 · Rodapé (Universal Content, era R01)
- **Quando:** fim de todos os emails.
- **Dados:** nenhum (de `envio/configuracao.md` §3).
- **Regras:** logotipo 110 px, links Shop · Track your order · Contact us, contacto `send.homefy@gmail.com`, motivo do email, morada (Homefy · RONISOFT IT EXPRESS LLC · 1279 Beaulieu Dr, Bay Point, CA 94565, United States), `{% unsubscribe_link %}` e `{% manage_preferences_link %}`. Termina com a linha 600 × 1. Nunca remover o cancelamento.

## 5. Blocos de flow (dinâmicos)

Os flows usam os mesmos blocos, com uma diferença (`fluxo/modos.md` › Flows): preço e produto vêm de variáveis do Klaviyo, não do Shopify do dia.

| Variável | Uso | Visto em |
| --- | --- | --- |
| `event.extra.line_items` (foto, título, quantidade, preço da linha) | Itens do carrinho ou da encomenda (HB05 em lista) | C01, C02, P01 |
| `event.extra.responsive_checkout_url` | Botão do checkout | C01, C02 |
| `event.extra.order_status_url` | Botão de estado da encomenda | P01 |
| `{% catalog event.VariantId integration='shopify' %}` | Produto do back in stock | BIS01 |

## 6. O que falta para fechar esta biblioteca

| Item | Depende de | Estado |
| --- | --- | --- |
| Imagem transparente 600 × 1, logotipo fundo escuro e ícones navy no Klaviyo; URL em `biblioteca/imagens.md` | — | Feito a 05/12 (D42) |
| HB01, HB12, HB15 no Klaviyo com a v3, a linha 600 × 1 e o nome novo | Mostrar o preview antes (P3) | Pendente |
| Coleções por território para o HB14 | Vinycius no Shopify | Pendente |
| Versões leves (≤ 300 KB, GIF ≤ 1 MB) dos ficheiros importados que se forem usando | Vinycius, por email | Pendente, `biblioteca/imagens.md` §4 |
| Teste no telemóvel (Gmail) de cada template gerado | Envio de teste do Klaviyo | Não verificado no telemóvel |
