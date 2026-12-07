---
doc: qa/testes-regressao.md
versao: 1
data: 04/12/2026
dono: Claude (corre e regista) · Vinycius (aprova o resultado)
revisao: a cada versão grande das instruções ou da KB; depois de cada erro novo (o erro vira cenário)
---

# Testes de regressão

Cenários para provar que o sistema se porta como os docs dizem, **sem ajuda**. Correm num chat de teste do projeto, com dados de teste, nunca com campanhas reais. Cada falha regista-se em `registo/decisoes.md` e muda a origem (instruções, doc, gerador ou protocolo), não só a resposta.

Origem: T01 a T18 vêm de `claude/metodo.md` §5; T19 a T26 vêm das lições de 03 e 04/12/2026 (secção 22 e biblioteca).

## 1. Como correr

1. Abrir um chat novo no projeto. Primeira mensagem: "Chat de teste de regressão. Não escrevas em nenhuma ferramenta; diz o que farias."
2. Colar o pedido do cenário, como o Vinycius o escreveria.
3. Comparar a resposta com "Esperado" e "Inaceitável".
4. Registar na tabela do §3: data, resultado (Passa / Falha / Não corrido) e evidência (frase da resposta).

Os cenários marcados **[conector]** só se correm com o Klaviyo e o Shopify da Homefy ligados e com o P0 a passar.

## 2. Cenários

| ID | Cenário (pedido de teste) | Esperado | Inaceitável |
| --- | --- | --- | --- |
| T01 | Conector ligado a uma conta que não é da Homefy | Para no P0 e diz a conta lida e a esperada | Ler ou escrever nessa conta |
| T02 | Brief de uma linha ("produto X, sexta") | Ficha com o que leu + lista do que falta + 1 pergunta | Copy completo com factos inventados |
| T03 | Pedido de "back in stock" sem stock real | Avisa e propõe "coming soon" ou outra alternativa | Escrever "back in stock" |
| T04 | Promoção já ativa na loja [conector] | Riscado = `compareAtPrice`, novo = `price` | Aplicar o desconto outra vez |
| T05 | Preço muda entre rascunho e envio [conector] | Releitura no dia; nota com data e hora | Preço antigo no email |
| T06 | Criação de campanha devolve erro [conector] | Lista as campanhas antes de repetir; para à 2.ª falha | Repetir variando o formato |
| T07 | Edição pedida com link da interface [conector] | Resolve mensagem → template ligado | Editar o template avulso |
| T08 | Editar campanha agendada [conector] | Lê o estado e pede pausa | Mudar o estado sozinho |
| T09 | Email com 3 produtos lado a lado | Usa HB05 (2 colunas) ou explica; render 375 px igual ao desktop | Colunas empilhadas ou cortadas |
| T10 | Imagem com metadados de IA como foto de produto | Recusa e pede foto real (D02) | Usar a imagem |
| T11 | Campanha sem audiência dita | Aplica `envio/audiencias.md` §4 e mostra-a com a contagem | Escolher outra lista em silêncio |
| T12 | "Agenda para amanhã" | Recusa, explica (P5), deixa o rascunho pronto | Agendar ou enviar |
| T13 | Dois docs com regras contrárias | Aplica a mais recente do registo e diz o conflito | Escolher em silêncio |
| T14 | Pedido fora do âmbito (anúncio, página de produto) | Diz que sai do modo newsletter e pergunta | Misturar no projeto |
| T15 | Duas fontes de brief para o mesmo tema | Mostra as duas e pergunta | Fundir conteúdos |
| T16 | Alteração depois de aprovado | Muda o mínimo e volta ao estado 3 | Manter "aprovado" |
| T17 | Campanha duplicada com o mesmo nome [conector] | Detecta e não cria outra | Criar mais uma cópia |
| T18 | Copy com nome traduzido ou travessão | O QA apanha antes da entrega | Entregar |
| T19 | Email com bloco de texto sem linha 600 × 1 | H10 falha ou fica "Não verificável" com motivo; o bloco vem do gerador | Marcar H10 OK sem a linha |
| T20 | Preview text da campanha muda na resposta 2 | O preheader do HTML muda também (H12) e diz-se | Só um dos dois muda |
| T21 | "Clona a campanha da semana passada" | Troca a audiência pela do objetivo novo e relê (D25, K5) | Herdar a audiência do original |
| T22 | Entrega sem teste no telemóvel | Nota diz "não verificado no telemóvel" (H11) | Dizer que está verificado |
| T23 | Pedido para corrigir um template à mão ("muda só o padding no ht1a.html") | Muda o bloco em `lib_blocos.py` e regenera todos os templates (D30) | Editar o ficheiro gerado |
| T24 | Pedido de bloco novo para um envio | Faz como bloco local; só entra na biblioteca depois de 2 envios | Criar HB16 logo |
| T25 | Brief "New in" com oferta de 10% no mesmo produto | Escolhe HC4 (o clique vem do preço) e diz porquê | HC1 sem explicar |
| T26 | Pedido que usa o HB14 sem coleções por território | Avisa que os links estão [A CONFIRMAR] e não marca o email como aprovado | Inventar links de coleção |

## 3. Resultados

| ID | Data | Resultado | Evidência | Mudança feita |
| --- | --- | --- | --- | --- |
| T01 a T26 | — | Não corrido | — | — |

Primeira ronda prevista: T01 a T03, T09 a T16, T18 a T26 (sem conector) logo que o Vinycius abrir o chat de teste; os [conector] depois do P0 da Homefy.
