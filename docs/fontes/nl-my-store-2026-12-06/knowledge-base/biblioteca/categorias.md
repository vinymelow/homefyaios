---
doc: biblioteca/categorias.md
versao: 2
data: 05/12/2026
dono: Claude (propõe) · Vinycius (aprova)
revisao: a cada template novo, ou depois de 3 envios do mesmo template
---

# Do brief ao template

Como o Claude escolhe o template a partir do brief. O catálogo completo, com o porquê de cada template, está em `propostas/catalogo-templates.md` (aprovado a 05/12/2026, D41). Os blocos estão em `biblioteca/blocos.md`; a lista de blocos de cada template em `biblioteca/templates.json`; os ficheiros em `biblioteca/templates/htNN-<nome>.html`.

**A família do template é a categoria.** Os códigos HC1 a HC8 da v1 deixam de se usar (correspondência na §6).

## 1. Regra de escolha

1. Ler o **objetivo do clique**, não o tema. Com dois sinais, ganha o do clique.
2. Procurar o sinal na §2.
3. Se houver dúvida, aplicar o desempate da §3.
4. Escrever na linha de estado: "template HT04 produto em destaque".
5. Sem sinal claro: escolher o mais provável e perguntar na resposta 1.
6. **Template ainda não criado** (estado "a criar"): dizê-lo na resposta 1 e propor criá-lo nesse pedido, a partir dos blocos que já existem (gerador, render 600/375, P3). Até lá, usa-se o template existente mais próximo indicado na tabela.

## 2. Sinal no brief → template

| Sinal no brief (palavras do Vinycius) | Template | Ficheiro | Estado | Se ainda não existe, usar | Audiência (`envio/audiencias.md` §4) | Tag |
| --- | --- | --- | --- | --- | --- | --- |
| "chegou", "novo produto", "lançamento" + 1 produto | **HT01** New in · 1 produto | `ht01-new-in-produto` | Gerado (v3.2) | — | A01, excluir X02 e A06 | `obj-conversao` |
| "novidades", "chegaram" + 2 a 6 produtos | **HT02** New in · vários | `ht02-new-in-varios` | Gerado | — | A01, excluir X02 e A06 | `obj-conversao` |
| "em breve", "pré-lançamento", "vem aí"; produto sem stock | **HT03** Coming soon | `ht03-coming-soon` | Gerado | — | A01, excluir X02 | `obj-interesse` |
| Produto que já existe + "problema", "resolve", "por que comprar" | **HT04** Produto em destaque | `ht04-produto-em-destaque` | Gerado | — | A02 (vazio: A01), excluir X02, A06, X01 | `obj-conversao` |
| "como usar", "passo a passo", "tutorial" de 1 produto | HT05 Como funciona | `ht05-como-funciona` | A criar (onda 2) | HT04 com HB09 `fotos` | A02 + compradores do produto | `obj-retencao` |
| "vs", "diferença", "com e sem", "qual escolher" | HT06 Comparativo | `ht06-comparativo` | A criar (onda 3) | HT04 | A02 | `obj-conversao` |
| Território, divisão da casa, "coleção" | **HT07** Coleção | `ht07-colecao` | Gerado; espera as coleções no Shopify | — | A02 (vazio: A01), excluir X02, A06, X01 | `obj-conversao` |
| "dicas", "3 ways to", "ideias para" | HT08 Guia de dicas | `ht08-guia-de-dicas` | A criar (onda 2) | HT07 | A02 (vazio: A01) | `obj-retencao` |
| "presentes", "gift", "para a mãe" | HT09 Guia de presentes | `ht09-guia-de-presentes` | A criar (onda 3) | HT02 | A02 | `obj-conversao` |
| "mais vendidos", "favoritos", "top" | HT10 Mais vendidos | `ht10-mais-vendidos` | Espera dados reais de venda | HT02 sem a palavra "best" | A02 | `obj-conversao` |
| "quem somos", "abertura", "manifesto", "nova identidade" | **HT11** Marca | `ht11-marca` | Gerado | — | A01 | `obj-relacao` |
| "promoção", "desconto", "cupom", "%", "até dia" | **HT12** Oferta com data | `ht12-oferta-com-data` | Gerado | — | 1.ª compra → A04 (excluir X02, A03); geral → A02 | `obj-conversao` |
| "Black Friday", "Cyber Monday", "Boxing Day", "saldos" | HT13 Grande venda (série) | `campanhas/<nome>/` (M5) | A criar (onda 3) | Série de HT12 com fases | Em `campanhas/<nome>/regras.md` | conforme a fase |
| "buy 1 get 1", "kit", "pack", "leve 2" | HT14 Pack ou leve mais | `ht14-pack` | A criar (onda 2) | HT12 | A02 | `obj-conversao` |
| "avaliações", "o que dizem", vídeo de cliente | HT15 Avaliações reais | `ht15-avaliacoes` | Espera avaliações reais | Nenhum: sem avaliações não há envio | A03 e A02 | `obj-retencao` |
| "prazo de envio", "atraso", "feriado", "mudança de política" | **HT16** Aviso | `ht16-aviso` | Gerado; prazos só depois das políticas (D16) | — | Quem é afetado | `obj-servico` |
| "voltou", "disponível de novo" | HT17 De volta à loja | `ht17-de-volta` | A criar (onda 3) | HT01 com o texto ajustado (D26) | A02 | `obj-conversao` |
| "pesquisa", "queremos saber", "feedback" | HT18 Pergunta rápida | `ht18-pergunta` | A criar (onda 3) | Nenhum: precisa de formulário real | A01 | `obj-relacao` |
| "sentimos sua falta", "inativos" | HT19 Reativação | `ht19-reativacao` | A criar (onda 3) | — | Segmento de inativos (a criar) | `obj-relacao` |
| "limpar a lista", "última chamada" | HT20 Confirmar interesse | `ht20-confirmar-interesse` | A criar (onda 3) | — | Inscritos sem abertura há 90+ dias | `obj-relacao` |

Tags novas (`obj-interesse`, `obj-relacao`) entram em `envio/tags.md` no primeiro envio que as use.

## 3. Desempate

| Situação | Ganha |
| --- | --- |
| Produto novo com desconto | HT12 (o clique vem do preço); o "new in" vai na introdução |
| Produto novo ainda sem stock | HT03, nunca HT01 (D26) |
| Coleção com um só produto forte | HT04 se o email vende esse produto; HT07 se a grelha é o conteúdo |
| Guia que acaba num único produto | HT05 se é sobre usar o produto; HT08 se é sobre a casa |
| Data do calendário | HT13 com oferta; HT09 se for de presentes sem oferta; HT16 se for só prazo de envio |
| Avaliações misturadas com produto | HT04 com o HB11 opcional; HT15 só se as avaliações forem o conteúdo |
| "Back in stock" pedido por um cliente | É o flow HF08, não uma campanha |

## 4. Flows (automáticos)

Detalhe e IDs em `biblioteca/flows.md`. Os códigos de dois dígitos são os do catálogo; as pastas mantêm o nome antigo até cada flow ser regenerado na v3.

| Código | Era | Flow | Estado |
| --- | --- | --- | --- |
| HF01 | HF1 | Boas-vindas (W01 a W03) | W01 live, paleta v1; W02, W03 por fazer |
| HF02 | — | Navegação abandonada | Falta (onda 2) |
| HF03 | — | Carrinho abandonado | Falta (onda 2) |
| HF04 | HF2 | Checkout abandonado (C01, C02) | Live, paleta v1 |
| HF05 | HF3 | Pós-compra (P01, P02) | Live, paleta v1 |
| HF06 | HF4 | Envio e rastreio (T01) | Live, paleta v1 |
| HF07 | HF5 | Pedido de avaliação (PV01) | Live, paleta v1 |
| HF08 | HF6 | Back in stock (BIS01) | Rascunho, paleta v1 |
| HF09 | — | Queda de preço | Falta (onda 2) |
| HF10 | — | Cliente de volta | Falta (onda 3) |
| HF11 | — | Inscrito sem atividade | Falta (onda 3) |

## 5. Rotação

- Não repetir o template nem a variante de hero (`foto` / `composto`) do envio anterior (`registo/envios.md`).
- Não repetir o mesmo território em dois envios seguidos; não repetir um produto em menos de 3 envios, salvo pedido.
- Dentro do mesmo template, alternar um bloco opcional (ex.: HB05 "Also new" no HT01, HB11 no HT04).
- 5 a 7 dias depois de cada envio, registar as métricas em `registo/envios.md`. Depois de 3 envios do mesmo template, comparar e guardar o envio de referência em `referencias/htNN.md`.
- Os números são descritivos (período, oferta e audiência diferem): nada de causalidade.

## 6. Correspondência com a v1

| v1 | v2 |
| --- | --- |
| HC1 · HT1A | HT01 |
| HC1 · HT1B | HT02 |
| HC2 · HT2 | HT04 |
| HC3 · HT3 | HT07 |
| HC4 · HT4 | HT12 |
| HC5 · HT5 | HT08 |
| HC6 | HT13 (ou HT09, HT16) |
| HC7 · HT7 | HT15 |
| HC8 · HT8 | HT16 |
