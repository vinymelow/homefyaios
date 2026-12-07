---
doc: propostas/catalogo-templates.md
versao: 1.1
data: 05/12/2026
dono: Claude (propõe) · Vinycius (aprova)
estado: aprovado a 05/12/2026 (D41); onda 1 feita. A tabela operacional é `biblioteca/categorias.md`
---

# Catálogo de templates da Homefy · proposta

O objetivo é que cada pedido de newsletter caia num template com nome claro, e que o projeto saiba qual escolher só de ler o brief. A lista cobre o que uma loja de e-commerce costuma precisar ao longo do ano, adaptado à Homefy (dropshipping, casa, 5 mercados, sem stock próprio). Não copia nada da Piranha: só a ideia de "um template por objetivo, com um nome que diz o que é".

## 1. Como o sistema escolhe o template

1. **Ler o objetivo do clique**, não o tema. Se o brief tiver dois sinais, ganha o do clique (produto novo com desconto → Oferta).
2. **Procurar o sinal** na tabela da §3 (palavras que o Vinycius costuma escrever no brief, em PT-BR).
3. **Ver a família e o template**. Se houver mais de um, a §4 desempata.
4. **Dizer a escolha na linha de estado** da resposta 1 ("template HT04 produto em destaque"). Sem sinal claro, escolher o mais provável e perguntar.
5. **Ver a rotação**: não repetir o template nem o tipo de hero do envio anterior (`registo/envios.md`).

## 2. Nomes

- **Campanhas:** `HT` + 2 dígitos + nome curto. Ficheiro `biblioteca/templates/ht04-produto-em-destaque.html`. O número diz a família (01–06 produto, 07–11 descoberta, 12–14 oferta, 15 prova social, 16–18 serviço, 19–20 relação).
- **Flows:** `HF` + 2 dígitos + nome; cada email dentro do flow com o código que já usa (W01, C01…). Pasta `biblioteca/flows/hf03-checkout-abandonado/`.
- **Categorias** deixam de ser um código à parte: a família do template já é a categoria. Os códigos HC1 a HC8 de `biblioteca/categorias.md` passam a ser sinónimos (tabela da §7).

## 3. Campanhas (newsletters)

Estado: **existe** = gerado na v3 (brand book) e à espera de OK; **novo** = só com blocos que já existem; **novo + bloco** = precisa de um bloco local; **espera** = depende de algo que ainda não há.

### Família A · Produto (01–06)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT01 | New in · 1 produto | "chegou", "novo produto", "lançamento" + 1 produto | Apresentar um produto novo e vender | HB01 · HB02 foto · HB03 · HB06 · HB07 cartões · HB04 · HB05 (opc.) · HB12 · HB14 · HB15 | Existe (era HT1A) |
| HT02 | New in · vários | "novidades", "chegaram" + 2 a 6 produtos | Mostrar vários produtos novos | HB01 · HB02 foto · HB03 · HB05 · HB05 (opc.) · HB13 · HB12 · HB14 · HB15 | Existe (era HT1B) |
| HT03 | Coming soon | "em breve", "pré-lançamento", "vem aí", produto ainda sem stock | Criar expectativa sem prometer data que não existe; recolher interesse | HB01 · HB02 composto (faixa "Coming soon") · HB03 · HB06 · HB13 ("Get notified", só se o back in stock estiver ativo no produto) · HB12 · HB15 | Novo |
| HT04 | Produto em destaque | Produto que já existe + "problema", "resolve", "por que comprar" | Vender um produto pelo problema que resolve | HB01 · HB02 composto · HB08 · HB09 · HB06 · HB11 (opc.) · HB04 · HB12 · HB14 · HB15 | Existe (era HT2) |
| HT05 | Como funciona | "como usar", "passo a passo", "tutorial" de 1 produto | Tirar dúvidas de uso; reduzir devoluções; vender a quem hesita | HB01 · HB02 foto · HB03 · HB09 fotos (kit `*-step`) · HB07 ficha · HB04 · HB12 · HB15 | Novo (usa os kits do Klaviyo) |
| HT06 | Comparativo | "vs", "diferença", "com e sem", "qual escolher" | Ajudar a escolher entre 2 versões, ou mostrar o antes e o depois de um uso | HB01 · HB02 foto · HB03 · tabela comparativa (bloco local) · HB08 imagens · HB04 · HB12 · HB15 | Novo + bloco |

### Família B · Descoberta (07–11)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT07 | Coleção | Território (Organize, Comfort, Care, Little joys), divisão da casa, "coleção" | Levar a uma página de coleção | HB01 · HB02 foto · HB03 · HB05 · HB05 (opc.) · HB13 · HB14 · HB15 | Existe (era HT3). Espera as coleções no Shopify |
| HT08 | Guia de dicas | "dicas", "3 ways to", "ideias para", "organizar a cozinha" | Conteúdo útil com produtos no fim (retenção) | HB01 · HB02 composto · HB03 · HB09 (3 dicas) · HB06 · HB05 · HB13 · HB12 · HB15 | Novo (era HT5 "a criar") |
| HT09 | Guia de presentes | "presentes", "gift", "para a mãe", época de dar | Ajudar a escolher presentes por perfil ou preço | HB01 · HB02 composto · HB03 · HB05 por grupo (ex. "Under $20", "For cozy nights") · HB13 · HB12 · HB15 | Novo. Preços do dia; nada de "best gift" sem dados |
| HT10 | Mais vendidos | "mais vendidos", "favoritos", "top" | Prova pela escolha dos outros | HB01 · HB02 foto · HB03 · HB05 · HB13 · HB12 · HB15 | Espera dados reais de venda no Shopify (o "mais vendido" tem de ser verdade) |
| HT11 | Marca | "quem somos", "abertura", "manifesto", "nova identidade" | Apresentar a Homefy e o "Make room for better." | HB01 · HB02 composto · HB03 longo · HB06 (3 promessas reais: envio, apoio, pagamento) · HB05 (4 produtos que mostram a marca) · HB13 · HB12 · HB15 | Novo. Bom para o 1.º envio da loja |

### Família C · Oferta (12–14)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT12 | Oferta com data | "promoção", "desconto", "cupom", "%", "até dia" | Vender com uma oferta real que acaba numa data | HB01 · HB02 composto · HB10 · HB03 · HB05 · HB12 · HB14 · HB15 | Existe (era HT4) |
| HT13 | Grande venda (série) | "Black Friday", "Cyber Monday", "Boxing Day", "saldos" | Série de 3 a 5 envios: aviso → abre → lembrete → último dia | Variações do HT12 com faixa no hero por fase; regras em `campanhas/<nome>/` (M5) | Novo (série, não template único) |
| HT14 | Pack ou leve mais | "buy 1 get 1", "kit", "pack", "leve 2" | Vender uma oferta de quantidade que existe no Shopify | HB01 · HB02 composto · HB03 · HB07 cartões (o que vem no pack) · HB04 · HB12 · HB15 | Novo. Só com a oferta configurada no Shopify (ex.: Sleepfy™ "Buy 1 Get 1 Free") |

### Família D · Prova social (15)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT15 | Avaliações reais | "avaliações", "o que dizem", "clientes", vídeo de cliente | Mostrar o que clientes reais disseram | HB01 · HB02 foto · HB03 · HB11 ×2 ou 3 · HB04 · HB12 · HB15 | Espera avaliações reais com fonte (era HT7) |

### Família E · Serviço (16–18)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT16 | Aviso | "prazo de envio", "atraso", "feriado", "mudança de política", "último dia para receber" | Informar sem vender; texto primeiro | HB01 · HB03 (sem hero) · HB07 ficha (datas por mercado) · HB13 (link para a política) · HB15 | Novo (era HT8). Prazos só depois das políticas (D16) |
| HT17 | De volta à loja | "voltou", "disponível de novo" | Avisar a base quando um produto pedido volta | HB01 · HB02 foto · HB03 · HB04 · HB05 (opc.) · HB12 · HB15 | Novo. Só com disponibilidade confirmada no dia (D26); o caso individual é o flow HF08 |
| HT18 | Pergunta rápida | "pesquisa", "queremos saber", "feedback" | Ouvir a base e segmentar por interesse | HB01 · HB03 · 3 a 4 opções em botões de texto que levam a um formulário real (bloco local) · HB15 | Novo + bloco. Cada opção tem de funcionar |

### Família F · Relação (19–20)

| Código | Nome | Sinal no brief | Para quê | Blocos | Estado |
| --- | --- | --- | --- | --- | --- |
| HT19 | Reativação | "sentimos sua falta", "inativos" | Voltar a falar com quem não abre há meses | HB01 · HB03 · HB05 (o que mudou na loja) · HB13 · HB12 · HB15 | Novo. Pode virar flow (HF11) |
| HT20 | Confirmar interesse | "limpar a lista", "última chamada" | Pedir a quem nunca abre que diga se quer continuar | HB01 · HB03 · HB13 ("Keep me on the list") · HB15 | Novo. Protege a entrega antes de cortar contactos |

## 4. Desempate entre templates

| Situação | Ganha |
| --- | --- |
| Produto novo com desconto | HT12 (o clique vem do preço); o "new in" vai na introdução |
| Produto novo ainda sem stock | HT03, nunca HT01 (D26) |
| Coleção com um só produto forte | HT04 se o email vende esse produto; HT07 se a grelha é o conteúdo |
| Guia que acaba num único produto | HT05 se é sobre usar o produto; HT08 se é sobre a casa |
| Data do calendário | HT13 (série) se houver oferta; HT09 se for de presentes sem oferta; HT16 se for só prazo de envio |
| Avaliações misturadas com produto | HT04 com o HB11 opcional; HT15 só se as avaliações forem o conteúdo |

## 5. Flows (automáticos)

Os flows vêm antes das campanhas: numa loja nova, a maior parte da receita de email vem deles.

| Código | Flow | Gatilho | Emails | Estado |
| --- | --- | --- | --- | --- |
| HF01 | Boas-vindas | Inscrição (popup ou rodapé) | W01 código 10% · W02 a marca e os mais vistos · W03 lembrete do código | W01 live (paleta v1); W02, W03 por fazer |
| HF02 | Navegação abandonada | Viu um produto e não pôs no carrinho | B01 (o produto visto + 2 relacionados) | **Falta** |
| HF03 | Carrinho abandonado | Pôs no carrinho e não começou o checkout | K01 | **Falta** |
| HF04 | Checkout abandonado | Começou o checkout e não pagou | C01 (2 h) · C02 (24 h) | Live (paleta v1) |
| HF05 | Pós-compra | Encomenda feita | P01 obrigado · P02 ideias (14 dias) | Live (paleta v1) |
| HF06 | Envio e rastreio | Encomenda enviada | T01 | Live (paleta v1) |
| HF07 | Pedido de avaliação | Encomenda entregue + X dias | PV01 | Live (paleta v1); X por definir com os prazos reais |
| HF08 | Back in stock | Pediu aviso num produto esgotado | BIS01 | Rascunho (paleta v1) |
| HF09 | Queda de preço | O preço de um produto visto ou no carrinho desceu | D01 | **Falta** (o Klaviyo tem o gatilho) |
| HF10 | Cliente de volta | 60 a 90 dias sem comprar | R01 · R02 | **Falta**; depois de haver clientes |
| HF11 | Inscrito sem atividade | 90 a 120 dias sem abrir | S01 (HT20) | **Falta** |

Opcionais para mais tarde: aniversário (só se o popup pedir a data), segunda compra (agradecimento), reposição (para consumíveis; a Homefy tem poucos).

## 6. O que já está na identidade nova (brand book v1.0, D36)

| Peça | Estado |
| --- | --- |
| Gerador e blocos HB01 a HB15 | **Na v3**, a 05/12 |
| Templates HT1A, HT1B, HT2, HT3, HT4 (futuros HT01, HT02, HT04, HT07, HT12) | **Na v3**, gerados; à espera do teu OK (P3) |
| Hero (`compor_hero.py`) | **Na v3** |
| Universal Content no Klaviyo (barra do logotipo, factos de confiança, rodapé) | Paleta antiga (bege e verde); o de confiança já com $9 |
| Emails dos flows no Klaviyo (W01, C01, C02, P01, P02, T01, PV01, BIS01) | Paleta antiga; texto já com $9 |
| Popup de inscrição `RUDGxC` | Paleta antiga |
| Ícones dos factos de confiança | Verdes (v1); refazer em navy |
| NI01 e NI02 | Histórico, não se atualizam |
| `marca-email.md` | Texto da v1 |

Ou seja: o que sai do gerador já está na marca nova; o que está gravado no Klaviyo ainda não. A passagem faz-se regenerando cada flow com os blocos HB e gravando com o mesmo ID.

## 7. Correspondência com os códigos de hoje

| Hoje | Passa a |
| --- | --- |
| HC1 · HT1A | HT01 new in 1 produto |
| HC1 · HT1B | HT02 new in vários |
| HC2 · HT2 | HT04 produto em destaque |
| HC3 · HT3 | HT07 coleção |
| HC4 · HT4 | HT12 oferta com data |
| HC5 · HT5 (a criar) | HT08 guia de dicas |
| HC6 sazonal | HT13 série (ou HT09, HT16) |
| HC7 · HT7 | HT15 avaliações reais |
| HC8 · HT8 | HT16 aviso |
| HF1 a HF6 | HF01, HF04, HF05, HF06, HF07, HF08 |

## 8. Ordem sugerida

| Onda | Templates | Porquê |
| --- | --- | --- |
| 1 · antes do 1.º envio | Renomear os 5 que existem; criar HT11 marca, HT16 aviso, HT03 coming soon | O lançamento da loja, os avisos de prazos e os produtos por chegar são os primeiros envios prováveis |
| 2 · primeiro mês | HT05 como funciona, HT08 guia, HT14 pack; flows HF02, HF03, HF09; W02 e W03 | Usam os kits do Klaviyo; os flows de abandono são os que mais recuperam vendas |
| 3 · com histórico | HT06 comparativo, HT09 presentes, HT10 mais vendidos, HT13 série sazonal, HT15, HT17 a HT20; HF10, HF11 | Precisam de dados de venda, avaliações, base com meses ou uma data do calendário |

Cada onda: gerar com `montar_templates.py`, render a 600 e 375 px, mostrar para aprovação (P3), e registar em `registo/decisoes.md`.
