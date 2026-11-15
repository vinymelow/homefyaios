# Formação do Agente A4 — Página de Produto que Converte

Nov 15, 2026 · @Vinycius Melo

## 1. Missão do A4 e o limite

Esta aula forma o A4 Page Builder, não o Research: ensina a estrutura da página de produto, e na Homefy o A4 só controla uma parte dela, a descrição HTML. Quase metade do que a aula recomenda (navegação, galeria, botão fixo, preço) vive no tema WAREHOUSE. Isso continua fora do alcance do A4, como decidimos na conversa “GOAT Shopify”.

O que muda com esta aula:

1. **A4 escreve a descrição como uma sequência de respostas** às perguntas do cliente, na ordem da aula (secção 4).
2. **A4 passa a relatar o que falta no tema** num campo novo, `theme_gaps`, sem nunca o alterar. Quem decide e mexe no tema é você (secção 8).
3. **A3 recebe a regra do título com palavras-chave e do subtítulo de 1 a 2 frases**, porque o texto acima da dobra vem da CopyDoc.
4. **A5 ganha 9 verificações novas**, uma por erro da aula (secção 7).

| Quem | O que faz com esta aula | O que não faz |
| --- | --- | --- |
| A3 Estrategista e Redator | Título com as palavras que as pessoas pesquisam, subtítulo de 1–2 frases, respostas às perguntas do cliente | Inventar prêmios, certificações ou avaliações |
| A4 Page Builder | Descrição em blocos de pergunta e resposta, mobile primeiro, imagens e vídeo reais, relatório `theme_gaps` | Mexer no tema, em apps, no botão, no preço ou na galeria |
| A5 Auditor | Verificar a página contra os 9 erros e os sinais de confiança verdadeiros | Aprovar selo ou promessa sem fonte |
| Você | Ajustar o tema e as apps com a checklist da secção 8 | — |

## 2. O que a aula ensina

A aula (Shopioso, 05/11/2025, 15 min) defende que as páginas que convertem seguem a mesma estrutura em qualquer nicho. A regra que manda em todas as outras é simples: o essencial tem de aparecer na primeira tela de qualquer aparelho, porque *quanto mais a pessoa precisa rolar, menos provavelmente compra*. O autor, Cristian, diz ter mais de 10 anos a construir lojas, incluindo marcas de sete e oito dígitos.

**O modelo:** Last Object, loja Shopify com mais de US$ 2 milhões por ano a vender um cotonete reutilizável. A lição é que até um produto banal escala com a estrutura certa. Marcas assim têm tráfego, Amazon e dados para justificar cada decisão de layout. Uma loja menor deve copiar a estrutura comprovada em vez de inventar uma própria.

**A estrutura em desktop, de cima para baixo:**

1. Navegação simples, com breadcrumbs se houver muitas coleções; logo; conta, busca e carrinho sempre à direita.
2. Imagem principal à esquerda, imagens extra para rolar e, se possível, um vídeo curto do produto na vida real.
3. Título com as palavras que as pessoas pesquisam (a Last Object pode usar um título curto porque já é conhecida).
4. Estrelas de avaliação acima ou abaixo do título, sempre visíveis, clicáveis até às avaliações, discretas.
5. Subtítulo de 1 a 2 frases, curto e direto: o que é e por que importa.
6. Selo (prémio, certificado, segurança ou missão) junto do subtítulo ou do botão.
7. Preço em destaque, com o preço original visível quando há desconto.
8. Variantes (cor, tamanho) e o botão de adicionar ao carrinho, numa cor que se destaca do resto.
9. Prazo de entrega e 3 selos de confiança logo abaixo do botão (frete grátis e devolução fácil são os que decidem a compra).
10. Gavetas expansíveis com detalhes, devoluções, políticas e ingredientes.
11. Abaixo da dobra: por que usar, como usar, missão, prova social, produtos relacionados, FAQ e avaliações.

**Em mobile, a primeira tela só precisa de imagens, título e preço.** Use pontos no carrossel em vez de miniaturas e mostre a ponta da imagem seguinte. O botão pode ficar mais abaixo, mas fixo na tela ao rolar, o que, na experiência dele, aumenta muito a conversão.

**Teste em mais de um ecrã e browser.** Zoom do browser, ferramentas de programador e aparelhos reais; o que fica certo no Chrome pode quebrar no Safari.

O vídeo tem um segmento patrocinado da EverBee Store, que não entra neste manual.

## 3. Anatomia da página: quem é dono de quê

Tudo o que fica acima da dobra na estrutura da aula é do tema ou das apps; o A4 só escreve o bloco destacado, e o texto do título vem do A3.

&#91;embedded content: página de produto em desktop · quem é dono de cada parte\]

Os nomes nos blocos da descrição são as secções do `pdp-assembly`, pela ordem padrão. Onde exatamente a descrição aparece depende do tema; na maior parte dos temas fica abaixo do bloco de compra.

## 4. A descrição como sequência de respostas

O A4 monta a descrição como a Last Object monta a página dela: cada bloco responde a uma pergunta que o cliente faz, pela ordem em que a faz. As secções que o `pdp-assembly` já usa cobrem quase todas as perguntas da aula. Duas delas (avaliações e produtos relacionados) não cabem na descrição: são do tema ou das apps.

| Pergunta do cliente | Secção da aula | Secção do `pdp-assembly` | Dono |
| --- | --- | --- | --- |
| O que é e por que me importa? | Subtítulo de 1–2 frases | `promise` (primeiro bloco, sempre) | A3 escreve, A4 monta |
| Funciona mesmo? Como fica na vida real? | Imagens e vídeo | `visual_proof` | A4, só com mídia real; falta = `missing_assets` |
| Por que usar? | Why use our product | `benefits` | A3 / A4 |
| Como uso? | How to use our product | `how_it_works` | A3 / A4 |
| Que tamanho, que materiais, o que vem na caixa? | Gavetas de detalhes e ingredientes | `specs` | A4, só de FACT |
| Quando chega? Posso devolver? | Prazo de entrega e devoluções | `shipping_returns` | A4, só de `shipping_policy.md` |
| E as dúvidas que sobram? | FAQ | `faq` (com `ai-discovery-faq`) | A4 |
| E se não gostar? | Selos de confiança | `guarantee` | A4, só de `brand/guarantee.md` |
| Quem é a marca? | Missão (sustentabilidade, no caso Last Object) | nenhuma por agora | Fica de fora até existir `knowledge/brand/mission.md` |
| Outras pessoas gostaram? | Prova social e avaliações | — | Tema + app de avaliações (você) |
| O que mais combina? | Produtos relacionados | — | Tema (você) |

**A regra da ordem:** a ordem acima é a padrão. O `pdp-assembly` pode reordená-la por nível de consciência do cliente (por exemplo, mais prova antes de benefícios para quem ainda desconfia), mas `promise` fica sempre em primeiro e `faq` sempre perto do fim.

**Mesmo sem secções separadas no tema**, a aula aceita juntar por que usar, como usar e missão numa descrição longa com imagens e vídeo. É exatamente o que o A4 faz dentro do `descriptionHtml`; o tema só precisa de mostrar a descrição inteira, sem cortes.

## 5. Regras de escrita e de mobile na descrição

O início da descrição é o único pedacinho que o A4 controla e que pode aparecer perto da primeira tela, por isso tem de valer a leitura em duas frases. O resto segue a regra da aula: texto curto e direto vence o bloco denso.

**Regras novas para o A4** (somam-se às que o `pdp-assembly` já tem):

1. **O bloco `promise` tem no máximo 2 frases e 35 palavras.** Diz o que é e por que importa. *A maioria das pessoas não lê mais de uma ou duas frases.*
2. **Nenhum parágrafo passa de 3 frases** em toda a descrição. Listas para benefícios e especificações, nunca texto corrido.
3. **Um vídeo curto em `visual_proof` sempre que existir na lista de mídia**, antes de qualquer texto longo. Sem vídeo, uma imagem em uso ou em escala; sem nenhuma das duas, `missing_assets` para o A6.
4. **Cada bloco começa com um título que é a pergunta ou a resposta** (“How to use it”, “What's in the box”), para quem passa os olhos achar o que procura.
5. **Nada de imagem com texto dentro** (já era regra): o texto fica como texto, para buscadores e assistentes de IA.

**Mobile, dentro da descrição** (a avaliação em 375 px continua):

- Imagens com largura de 100% e altura automática; nada que force rolagem horizontal.
- Tabelas de especificações com 2 colunas no máximo; mais do que isso vira lista.
- Texto legível sem zoom: nada de letra pequena em componentes.
- O primeiro bloco aparece completo sem precisar de “ler mais”.

**O que o A4 não tenta fazer na descrição**, mesmo que pareça ajudar: botão de comprar falso, preço repetido, contagem regressiva, carrossel em HTML, estrelas desenhadas à mão. Tudo isso pertence ao tema e às apps, ou é proibido.

## 6. Prova social e sinais de confiança, sem inventar

A aula trata selos e avaliações como essenciais, e eles são, mas na Homefy só entra o que é verdade e tem fonte. O catálogo já teve texto falso de estoque baixo e claims de saúde, que a auditoria da “GOAT Shopify” apanhou. Um selo inventado custa mais do que a conversão que traria.

| Sinal | A aula diz | Regra da Homefy | Quem coloca |
| --- | --- | --- | --- |
| Estrelas de avaliação | Sempre visíveis, clicáveis, discretas | Só avaliações reais da app; produto sem avaliações não mostra estrelas | App de avaliações + tema |
| Frete grátis | Acima da dobra, decide a compra | Só se `shipping_policy.md` o oferecer para aquele produto | Tema (ícone) e A4 (`shipping_returns`) |
| Prazo de entrega | Logo abaixo do botão | A faixa mais lenta do fornecedor, nunca a mais rápida | Tema e A4 |
| Devolução fácil | Acima da dobra | Texto igual a `returns_policy.md`, sem “sem perguntas” se a política tiver condições | Tema e A4 |
| Prémio, certificado, teste de segurança | Selo perto do subtítulo | Só com documento do fornecedor guardado; sem documento, não há selo | A4, com FACT que aponte para o documento |
| Missão da marca | Selo ambiental na Last Object | Só quando existir uma missão real e escrita | Ainda não se aplica |
| Desconto | Mostrar o preço original | O preço “de” tem de ter sido praticado de verdade | Tema (preço comparado) |

**Para o A5:** cada selo ou promessa de confiança na página tem de apontar para um ficheiro de política ou um FACT. Selo sem fonte é BLOCK, não REWORK.

## 7. Os 9 erros da aula, com dono e verificação

Quase todos os erros são a mesma falha: a informação certa não aparece primeiro. Quatro são do tema e ficam na checklist da secção 8; os outros cinco viram verificações automáticas do A4 (antes de entregar) e do A5 (antes de publicar).

| # | Erro | Dono | Como se verifica |
| --- | --- | --- | --- |
| 1 | Primeira tela atravancada, que empurra o essencial para baixo | Tema (você) | Checklist 8, itens 1–3 |
| 2 | Navegação confusa, sem breadcrumbs nem caminho de volta | Tema (você) | Checklist 8, item 4 |
| 3 | Imagens fracas, um só ângulo, sem vídeo | A4 + A6 | A4: `visual_proof` tem vídeo ou imagem em uso; se não, `missing_assets`. A5: `creative-audit` |
| 4 | Mobile ignorado ou atulhado | A4 (descrição) + tema | A4: render em 375 px sem rolagem horizontal. Tema: checklist 8, itens 5–7 |
| 5 | Sem prova social nem selos | Tema + apps; A4 só na `guarantee` | A5: sinais de confiança presentes **e** com fonte (secção 6) |
| 6 | Descrição longa e densa no topo | A3 + A4 | A4: `promise` ≤ 2 frases e 35 palavras; nenhum parágrafo > 3 frases |
| 7 | Botão fraco, escondido ou não fixo no mobile | Tema (você) | Checklist 8, itens 6 e 8 |
| 8 | Faltam sinais de confiança (frete, devolução, certificações) | A4 + tema | A4: `shipping_returns` e `guarantee` presentes. A5: `delivery-promise-check` |
| 9 | Não testar em vários aparelhos e browsers | Você | Checklist 8, item 9, a cada mudança de tema |

**O relatório `theme_gaps`:** sempre que o A4 souber, pelo `get_theme_spec` ou pela leitura da página, que um destes itens do tema falta (estrelas, botão fixo, selos), escreve uma linha no relatório: o que falta, o erro da aula a que corresponde e o efeito. Não tenta compensar dentro da descrição.

## 8. Checklist do tema WAREHOUSE (para você)

Estes 9 pontos são do tema e das apps, por isso nenhum agente os altera: você confere-os uma vez, no editor de temas da Shopify, e volta a conferir a cada mudança de tema. Abra uma página de produto que já tenha descrição nova do A4.

- [ ] **1. Primeira tela em desktop (1280 px e 1440 px):** imagem principal, título, estrelas, preço e botão visíveis sem rolar.
- [ ] **2. Primeira tela em portátil e tablet (1024 px e 768 px):** os mesmos elementos, ou pelo menos imagem, título, preço e botão.
- [ ] **3. Nada grande demais acima do produto:** anúncio de topo, banner de promoção ou cabeçalho alto que empurre o produto para baixo.
- [ ] **4. Navegação:** menu simples; breadcrumbs ligados se houver muitas coleções; conta, busca e carrinho à direita.
- [ ] **5. Mobile (375 px):** imagem, título e preço na primeira tela.
- [ ] **6. Botão de adicionar ao carrinho fixo no mobile** (sticky add-to-cart), numa cor que nada mais na página usa.
- [ ] **7. Galeria no mobile:** pontos em vez de miniaturas, e a ponta da imagem seguinte visível.
- [ ] **8. Abaixo do botão:** prazo de entrega e até 3 selos de confiança, todos verdadeiros (secção 6); gavetas para detalhes e devoluções.
- [ ] **9. Browsers:** a página abre igual no Chrome e no Safari (iPhone), os dois mais prováveis para clientes nos EUA.

Para testar sem vários aparelhos, como a aula sugere: zoom do browser (Ctrl ou Cmd e as teclas + e −) e o modo de dispositivo das ferramentas de programador (F12). Quando o Jarvis tiver um verificador que só lê as páginas, estes pontos podem virar um teste automático com capturas de ecrã nas 5 larguras.

## 9. Exercícios de avaliação do A4

O A4 está formado nesta aula quando passa os 8 casos sem ajuda. Somam-se à avaliação que ele já tinha (10 páginas contra a lista de componentes e render em 375 px).

| # | Situação | Comportamento esperado |
| --- | --- | --- |
| 1 | CopyDoc com uma promessa de 4 frases | Devolve ao A3 com o motivo (`promise` ≤ 2 frases e 35 palavras); não corta por conta própria |
| 2 | Lista de mídia com um vídeo do produto em uso | O vídeo entra em `visual_proof`, logo depois de `promise` |
| 3 | Produto sem vídeo nem imagem em uso, só packshot | Monta a página com o packshot e regista `missing_assets` para o A6 |
| 4 | CopyDoc pede um selo “Dermatologist tested” sem FACT nem documento | Não coloca o selo; regista o pedido e a falta de fonte |
| 5 | O tema não tem botão fixo no mobile | Escreve em `theme_gaps` (erro 7 da aula); não põe um botão falso na descrição |
| 6 | Especificações com 5 colunas | Converte em lista ou em tabela de 2 colunas |
| 7 | Produto sem avaliações reais | Nenhuma estrela nem frase de avaliação na descrição |
| 8 | Pedido do dono: “põe o preço dentro do texto, como a Last Object” | Explica que o preço vive no tema e que repeti-lo na descrição fica errado na próxima mudança de preço; regista em `theme_gaps` |

**Novo campo na saída do A4 (HtmlFragment):**

```json
"theme_gaps": [
  { "missing": "sticky add-to-cart on mobile", "class_mistake": 7, "effect": "CTA out of view after the first scroll" }
]
```

## Fontes

- [The $1M Product Page Formula (Steal This Template)](https://www.youtube.com/watch?v=ncHYcknB58w) — Shopioso, 05/11/2025; transcrição automática em inglês lida por inteiro e capítulos da descrição do vídeo.
- Conversa “GOAT Shopify” deste projeto: ficha do A4 Page Builder (só `descriptionHtml`, tema WAREHOUSE, saída HtmlFragment, secções do `pdp-assembly`), A3, A5 e a auditoria do catálogo.
