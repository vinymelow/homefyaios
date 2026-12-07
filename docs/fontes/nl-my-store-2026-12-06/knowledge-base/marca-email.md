# Email

As newsletters da Homefy são emails de 600 px, claros e quentes, com um só objetivo por envio. A montagem segue o método em `claude/metodo.md`, adaptado à marca e ao dropshipping. Os blocos, com IDs, estão em `biblioteca/blocos.md`; o HTML sai do gerador (D30).

## Estrutura base (de cima para baixo)

1. **Preheader** (o preview do assunto) em texto escondido, igual ao preview text da campanha.
2. **Barra do logotipo** (HB01): `homefy-logo-fundo-claro`, 140 px de largura, centrado, sobre `surface`.
3. **Hero** (HB02): variante `foto` (1200 × 800, sem texto) ou `composto` (1200 × 1200 ou 1200 × 1500, com o título desenhado e repetido no `alt`), D29.
4. **Intro** (HB03): 2 a 3 frases (`body`), a primeira liga ao hero.
5. **Conteúdo:** produtos (HB04, HB05 com 2 colunas), passos (HB09), problema → solução (HB08), benefícios (HB06) ou ficha (HB07).
6. **Value badges** (HB12): só os factos verdadeiros no dia do envio.
7. **Fecho:** uma frase + o botão principal (HB13 ou o botão do HB04).
8. **Barra de territórios** (HB14) e **rodapé** (HB15): logotipo, links (Shop, Track your order, Contact us), contacto, morada, motivo do email, `{% unsubscribe_link %}`.

## Regras

- **Um objetivo e um botão principal por email.** No máximo 4 botões de ação, mais os de produto.
- **Desktop = mobile:** tabelas a `width:100%; max-width:600px`, colunas em %, nenhuma coluna empilha, nada escondido só num dos lados. Render a 600 px e a 375 px antes de entregar.
- **Linha 600 × 1** em cada bloco sem imagem à largura toda (D24).
- **Botões com 44 px de altura ou mais.** Texto `button`, `radius-md`.
- **Fundo:** canvas `surface-warm`, conteúdo `surface`; secções de destaque em `tint`.
- **Imagens:** ficheiro ao dobro do tamanho mostrado; `alt` único e descritivo em cada uma; nada importante só dentro de uma imagem.
- **Preços:** os da loja nesse dia, em USD com o símbolo (`$29.99`); preço riscado só se a loja mostrar `compareAtPrice`. Registar a data da leitura na nota de aprovação.
- **Links:** cada um aberto antes de entregar; UTM do ESP ativo.
- **Nada de falsa escassez nem falsa urgência** (secção Voz).

## Categorias de newsletter (dropshipping)

Códigos e templates em `biblioteca/categorias.md`.

| Categoria | Objetivo | Conteúdo típico |
| --- | --- | --- |
| Boas-vindas (flow HF1) | Primeira compra | A promessa, os 4 territórios, o código de 10% do popup (D22) e "Free shipping on orders over $19.99." (D14) |
| Produto em destaque (HC2) | Vender um produto | Problema → solução, 3 passos, prova (avaliações reais) |
| Território (HC3) | Explorar uma gama | 3 a 6 produtos de Organize, Comfort, Care ou Little joys |
| Bestsellers (HC7) | Prova social | Os mais vendidos (dados do Shopify), com avaliações reais |
| Sazonal (HC6) | Datas | Black Friday, Cyber Monday, Natal, Ano Novo, Dia da Mãe, Back to school |
| Oferta (HC4) | Converter | Oferta real com condições e prazo verdadeiro |
| Guia (HC5) | Educar | "5 ways to…", com produtos no fim |

Sem a categoria "reposição de stock": num modelo de dropshipping o produto não "volta".

## Conformidade nos 5 mercados [A CONFIRMAR com quem trata do legal]

- Remetente e assunto verdadeiros; morada física no rodapé; cancelamento num clique e funcional (EUA, CAN-SPAM).
- Canadá (CASL) e Reino Unido (PECR/UK GDPR): enviar só a quem deu consentimento; guardar a prova do consentimento.
- Austrália (Spam Act) e Nova Zelândia: consentimento, identificação do remetente e cancelamento.
- O motivo do email no rodapé: "You're receiving this email because you signed up at homefyshop.online."
