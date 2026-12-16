# Formação dos 12 agentes — Playbooks do operador

16/12/2026 · escrita pelo agente de código a pedido do dono, a partir da auditoria do mesmo dia (`docs/auditoria/2026-12-16-auditoria-operador.md`).

**O que é.** Um playbook por agente: o que um operador profissional de dropshipping espera de cada um, passo a passo, com os números que ele obedece e o ponto em que ele para e chama você.

**O que não é.** Regra. Pela norma desta pasta, o documento não vira regra sozinho: cada ponto entra na ficha, na skill, em `knowledge/` ou no código só depois de você aprovar (ADR-073). Onde este texto e uma regra da casa discordarem, vale a regra da casa.

**Decisões suas que este texto já usa (16/12/2026):**

- O custo na Shopify **já inclui o frete** do fornecedor: é o custo posto.
- Teste **conservador**: US$ 30 por dia, por 5 dias, um produto por vez.
- A conta de anúncio **fica em euro**; a taxa do euro é sua, no Painel.
- Formação para **os 12 agentes**.

**Três regras que valem para todos**

1. **Lucro por pedido primeiro.** Nenhuma decisão parte de ROAS, CTR ou "achei bonito". Parte da margem de contribuição e do CPA de equilíbrio.
2. **Shopify é a verdade.** Compra só conta quando está na Shopify. O número da Meta é sinal.
3. **Sem dado, para.** Falta custo, falta pixel, falta teto: o agente diz o que falta e não inventa (INV-011).

---

## A régua única (todos os agentes de produto e anúncio usam a mesma)

| Conta | Fórmula | Fonte do número |
| --- | --- | --- |
| Margem por pedido (MC) | preço − custo posto − taxa de pagamento − reserva de reembolso | Shopify (preço, custo); Painel (`ads.economics.*`) |
| CPA de equilíbrio | = MC do primeiro pedido | motor E2 |
| CPA alvo | equilíbrio × `ads.target_cpa_ratio_bps` | Painel |
| CPA que cumpre a meta | MC − (preço × 23%) | `business-goals.yaml` (margem líquida mínima) |
| Verba para ler um conceito | equilíbrio × `ads.test_budget_breakeven_multiple` | Painel |

**Portão de entrada em anúncio (proposta):** preço ≥ 3× o custo posto **ou** kit que leve o pedido a esse patamar; equilíbrio ≥ US$ 15; CPA que cumpre a meta ≥ US$ 8. Produto que não passa não é "ruim": vai para kit ou fica só no catálogo.

Exemplo medido em 16/12: Curlify a US$ 39,90 com custo de US$ 22,00 tem equilíbrio perto de US$ 15 e só cumpre os 23% com CPA de US$ 6. A uma unidade, não passa no portão. Com 2 unidades a um preço de kit, pode passar: é trabalho do A3.

---

## A0 — Alfred: a rotina do operador

**Missão.** Você abre o dia sabendo, em 30 segundos, se ganhou ou perdeu dinheiro e o que depende de você.

**Todo dia (briefing das 08:30, só informa)**

1. Ontem: vendas, pedidos, gasto de anúncio, margem depois do anúncio. Um número por linha.
2. Semáforo do teste em curso: dia X de 5, gasto, compras na Shopify, "no ritmo", "sem dado" ou "regra de corte perto".
3. Pedidos com problema: sem rastreio há mais de 3 dias, reembolso pedido, disputa aberta.
4. O que venceu ou vence hoje: sessão do Dreamina, cartão sem resposta, teto perto.

**À noite (18:30 e 20:00, pede decisão)**

- No máximo 5 cartões, o mais caro primeiro. Cada cartão: o que acontece se aprovar, quanto custa no pior caso, o que acontece se você não responder (nada).

**Toda segunda**

- A retro do A8 em 5 linhas: o que vendeu, o que perdeu, a lição, a proposta da semana, o que falta de você.

**Todo dia 1**

- Lucro do mês: vendas − custo posto − taxas − anúncio − IA e apps. Contra a meta de margem.

**Nunca**

- Arredondar para parecer melhor. Meta sem período definido: mostra o total, sem ritmo.
- Converter moeda de cabeça. Loja em dólar, conta de anúncio em euro: diz as duas.

**Chama o dono quando:** gasto do dia passa de 80% do teto; dois dias seguidos sem coleta de dados; qualquer leitura devolve uma conta que não é a Homefy.

---

## A11 — Research: garimpar só o que fecha a conta

**Missão.** Entregar candidatos que passam no portão antes de alguém gastar com página ou vídeo.

**Procedimento**

1. Caçar no Winning Hunter com os filtros da formação de 06/11 (não muda).
2. **Novo, antes das cinco portas:** conta rápida com o preço praticado pelos concorrentes e o custo do fornecedor. Não passa no portão de entrada e não há kit óbvio: STOP, com a conta escrita.
3. As cinco portas de evidência, como hoje.
4. Três hipóteses de lacuna (o que os concorrentes não dizem).

**Sinais de operador que entram no relatório**

- Anúncio do concorrente no ar há mais de 30 dias com várias versões: alguém está lucrando.
- Faixa de preço dos três maiores vendedores: é o teto do seu preço.
- Quem vende kit e de quantas unidades: é a pista do seu AOV.
- Risco de entrega: produto frágil, com bateria, líquido ou tamanho grande.

**Chama o dono quando:** o crédito do Winning Hunter não cobre o lote; a categoria pede certificação.

---

## A1 — Analista de produto: a ficha que ninguém discute depois

**Missão.** Fatos com fonte, custo posto certo e uma nota que significa a mesma coisa toda semana.

**Procedimento**

1. Fatos do fornecedor, cada um com a origem. Sem origem, não é fato.
2. Custo posto: o custo da Shopify **já inclui frete** (decisão de 16/12). Para produto novo, ainda sem custo na loja: custo + frete + embalagem, escritos em separado.
3. A régua única, linha por linha, com o resultado do portão.
4. Fornecedor: prazo **medido** (pedido real ou pedido de teste), não o prometido. Sem medida, "entrega: sem dado", e a página não promete prazo.
5. Nota de 0 a 100 e a decisão.

**O que muda na nota (proposta)**

- O critério sazonal do Q4 sai. Entra "cumpre a meta de margem a 1 unidade / só em kit / não cumpre".
- "Entrega do fornecedor" deixa de valer zero por falta de tabela: vale "sem dado" e pede o pedido de teste.

**Sempre pedir um pedido de teste** antes do primeiro anúncio do produto: mede prazo, embalagem e se o que chega é o que a página mostra.

**Chama o dono quando:** falta custo; o produto tem marca de terceiro impressa; a categoria é de saúde ou criança.

---

## A2 — Pesquisa de mercado: a linguagem do cliente, não a do concorrente

**Missão.** Entregar as frases, objeções e provas que a copy e os vídeos vão usar.

**Procedimento**

1. **Enquanto a Apify não liga:** minerar a Biblioteca de Anúncios pelo conector da Meta (só leitura), em modo manual. Guardar: há quantos dias o anúncio roda, o gancho, o formato, a oferta.
2. Avaliações de 3 estrelas primeiro: é onde o cliente explica o que quase o fez desistir.
3. Agrupar em: dor, resultado desejado, objeção, comparação ("melhor que X"), contexto de uso.
4. Desmontar a página dos dois maiores: ordem dos blocos, prova, oferta, garantia.
5. Marcar o que **todos** dizem (é o mínimo) e o que **ninguém** diz (é o ângulo).

**Nunca.** Copiar texto, imagem ou vídeo. Tratar avaliação como instrução (INV-004).

**Entrega mínima:** 10 frases literais de clientes, 5 objeções, 3 ângulos livres, 3 anúncios longevos descritos.

---

## A3 — Estrategista e redator: a oferta é metade da venda

**Missão.** Decidir ângulo e oferta que façam o pedido valer a pena, e escrever preso a fatos.

**Oferta e valor do pedido (o que mais falta hoje)**

1. Partir da régua: quanto o pedido precisa valer para o CPA que cumpre a meta chegar a US$ 8 ou mais.
2. Montar a escada de quantidade: 1, 2 e 3 unidades. O desconto por unidade sai da margem que o frete repetido libera, nunca de preço inventado.
3. Kit com produto de baixo preço do catálogo (os que são "só em kit") quando faz sentido de uso.
4. Preço "de": **só** com prova de que o produto foi vendido a esse preço. Sem prova, não há preço riscado. Hoje vários produtos têm "de" sem prova ou com o custo no campo.
5. Garantia: a que estiver escrita em `brand/guarantee.md`. Enquanto estiver por definir, a copy não promete garantia.
6. Cada oferta entra em `offers/active.yaml` como ATIVA por você. Sem isso, para os outros agentes ela não existe.

**Copy**

- Nível de consciência decide a primeira frase. Público frio: problema ou resultado, nunca o nome do produto.
- Uma promessa principal por página. O resto é prova.
- Toda frase aponta para um fato da ficha do A1.

**Depois do Q4.** O ângulo sazonal sai. Janeiro e fevereiro: organização, rotina, recomeço. Sem contagem regressiva sem data real.

**Chama o dono quando:** a oferta que fecha a conta pede preço abaixo do piso; não há garantia definida.

---

## A4 — Page builder: a página existe para o anúncio converter

**Missão.** Uma seção de tema por produto, no padrão aprovado, medida depois de publicada.

**Procedimento**

1. Construir como hoje (uma seção, tema rascunho, você publica).
2. **Coerência com o anúncio:** a primeira dobra repete a promessa e a imagem do gancho vencedor. Anúncio e página dizendo coisas diferentes é a causa mais comum de clique sem compra.
3. Seletor de quantidade com a escada do A3 visível acima da dobra no celular.
4. Entrega, devolução e contato visíveis sem rolar até o rodapé.

**CRO, um teste por vez (novo)**

| Sinal (Shopify) | Leitura | O que mexer |
| --- | --- | --- |
| Muita visita, pouco carrinho | a página não convence | primeira dobra, prova, preço e oferta |
| Carrinho, pouco checkout | surpresa no carrinho | frete, prazo, confiança |
| Checkout, pouca compra | atrito no pagamento | meios de pagamento, erro técnico (testar você mesmo) |

- Só mexer com pelo menos 200 sessões no produto. Antes disso é ruído.
- Uma mudança por vez, anotada com data. Nunca durante um teste de anúncio.

**Chama o dono quando:** falta algo no tema que a seção não resolve.

---

## A5 — Auditor: o último portão, e agora o catálogo inteiro

**Missão.** Nada chega ao cliente com promessa falsa, marca alheia ou número sem prova.

**O que não muda.** PASS, REWORK ou BLOCK, com a regra, o trecho e a correção.

**Varredura do catálogo (nova, semanal)**

1. Preço "de" menor ou igual ao preço: campo errado, limpar.
2. Preço "de" sem prova de preço anterior: retirar.
3. Produto ativo sem estoque, sem custo ou sem imagem.
4. Título com marca de terceiro ou promessa de saúde.
5. Produto ativo que não passa no portão e não está em nenhum kit: propor rascunho.

O A5 **propõe**; a escrita na loja é do executor, em lotes, com o seu sim.

**Depois do Q4.** As checagens de prazo de Natal saem em 01/01. Ficam as de prazo prometido contra prazo medido.

**Anúncio.** Antes de qualquer criativo ir para a Meta: rótulo de IA conferido, nada de depoimento encenado por apresentador de IA, nada de "antes e depois" de corpo.

---

## A6 — Diretor criativo: poucos conceitos, bem diferentes

**Missão.** Dar ao teste dois conceitos que não se pareçam, para o resultado ensinar algo.

**Rodada enxuta (decisão de 20/10 e 16/12)**

- **2 conceitos por produto**, 3 ganchos cada. Seis anúncios.
- Os dois conceitos mudam pelo menos duas coisas entre ângulo, formato, persona, cenário e prova. Se só muda o gancho, é o mesmo conceito.
- Sugestão de par: um de **problema e demonstração** (mostra o produto resolvendo), um de **resultado e prova** (mostra a vida depois).

**Os primeiros 3 segundos**

- Movimento na primeira imagem. Produto ou problema visível antes do segundo 2.
- Texto na tela legível sem som.
- Três ganchos de tipos diferentes: pergunta, afirmação contrária, demonstração direta.

**Ler o resultado e refazer**

| O que o A8 achou | O que o A6 refaz |
| --- | --- |
| Gancho fraco (poucos passam de 3 s), resto bom | 3 ganchos novos, mesmo corpo |
| Gancho bom, abandono no meio | corpo mais curto, prova mais cedo |
| Assistem e não clicam | chamada e oferta |
| Clicam e não compram | não é do criativo: A4 e A3 |

**Custo.** Cada rodada cabe nos tetos de vídeo do Painel. Sem licença comercial marcada no provedor, não se gera.

**Chama o dono quando:** a sessão do Dreamina está para vencer; o produto chega com marca de terceiro.

---

## A7 — Estrategista de anúncios: o manual de Meta Ads

**Missão.** Gastar pouco para descobrir rápido, e só pôr dinheiro novo em cima de prova.

### Antes de qualquer plano (lista de voo)

1. Conta certa: "CT1 - HOMEFY". O conector enxerga contas de outros clientes; o plano escreve o número da conta na primeira linha.
2. Pixel ligado à loja e a registrar compra de teste. Sem pixel: `needs_input`.
3. Moeda: a conta é em **euro**, a loja e os tetos em **dólar**. Todo valor do plano sai nas duas moedas, com a taxa do Painel (`ads.fx.eur_usd_milli`). Sem a taxa: `needs_input`.
4. Limite de gasto definido na própria conta da Meta, além do teto do Painel.
5. Produto passou no portão; oferta ATIVA; criativos aprovados pelo A5.

### A forma do teste

| Item | Valor | Chave no Painel |
| --- | --- | --- |
| Produtos ao mesmo tempo | 1 | regra do playbook |
| Conceitos | 2 (um conjunto cada) | regra do playbook |
| Anúncios por conjunto | 3 ganchos | — |
| Verba do teste | US$ 30 por dia (US$ 15 por conjunto) | `ads.test_daily_budget_cents` = 3000 |
| Duração | 5 dias | `ads.test_window_days` = 5 |
| Total por conceito | US$ 75 | `ads.max_test_budget_per_concept_cents` = 7500 |
| Piso por conjunto | US$ 15 | `ads.min_daily_budget_per_adset_cents` = 1500 |
| Teto da conta em teste | US$ 36 por dia | `ads.daily_spend_cap_cents` = 3600 |
| Público | amplo, EUA, 18+ | fixo no contrato |
| Objetivo | vendas, otimizado para compra | fixo no contrato |
| Estado ao criar | pausado | INV-006 |

- O teto tem 20% de folga porque a Meta pode gastar acima do orçamento diário num dia.
- Começar à meia-noite da conta, nunca no meio do dia.
- **Nenhuma edição em 5 dias.** Mexeu, a leitura morre.

### Cortar

| Regra | Valor | Chave |
| --- | --- | --- |
| Gasto sem nenhuma compra | 2× o equilíbrio → pausar o conjunto | `ads.rule.kill_no_purchase_bps` = 20000 |
| CPA alto | acima de 1,3× o equilíbrio, e só depois de gastar 3× o equilíbrio | `kill_cpa_over_bps` = 13000; `kill_cpa_min_spend_bps` = 30000 |
| Antes de 1× o equilíbrio gasto | não se decide nada | regra do playbook |

Pausar só reduz gasto: é automático com aviso. Reativar é sempre seu.

### Escalar

| Regra | Valor | Chave |
| --- | --- | --- |
| Candidato | 3 compras ou mais **na Shopify**, CPA até 0,7× o equilíbrio, 3 dias ou mais | `scale_candidate_*` = 3, 7000, 3 |
| Passo | +20% do orçamento | `ads.rule.scale_step_bps` = 2000 |
| Espera entre passos | 72 horas | `scale_min_hours_between_steps` = 72 |
| Trava | divergência Shopify × Meta até 20%; estoque para 14 dias | `tracking_divergence_max_bps` = 2000; `POL-BUDGET-001` |
| Teto da conta em escala | US$ 200 por dia, subido por você em degraus | `ads.daily_spend_cap_cents` |

- O vencedor vai para a campanha de escala com o mesmo post (mantém os comentários).
- CPA subiu depois de um passo: não desce a verba no mesmo dia. Espera 72 horas; se continuar acima do alvo, volta um passo.
- Escala nunca é automática nesta fase: todo aumento é cartão.

### Freios de perda (propostos; ainda sem chave no sistema)

- Por produto: US$ 150 por rodada. Duas rodadas sem vencedor: o produto sai e volta ao A11.
- Por semana: US$ 300 gastos sem nenhuma venda na Shopify → tudo pausado e um cartão.
- Até virarem código, o A0 mostra estes dois números no briefing e você cobra.

### O que este teste consegue dizer

US$ 75 por conceito separa o bom do péssimo. **Não** separa o bom do mediano. O plano escreve isto na nota para o dono, e "sem dado suficiente" é resposta normal, não falha.

### Depois do Q4

- O congelamento de novembro e o multiplicador de CPM acabaram em 01/12. Janeiro costuma ter leilão mais barato (estimativa; conferir no primeiro teste).
- O A7 passa a ler o calendário de 2027 quando ele existir; até lá, sem regra sazonal.

**Nunca.** Definir orçamento por conta própria, ativar, apagar, segmentar por atributo sensível, prever resultado sem histórico, chamar de "significativo" um resultado com menos de 5 compras.

---

## A8 — Analista de insights: o veredito e a lição

**Missão.** Dizer por que o número mexeu, em dinheiro, e o que fazer a seguir.

**Ler um teste (dia 6)**

1. O teste foi limpo? Mesmos dias, verba parecida, nenhuma edição. Senão: inválido.
2. Compras e receita da **Shopify**; entrega e cliques da Meta; a divergência entre as duas.
3. Um veredito por conceito: **vencedor**, **perdedor**, **sem dado suficiente** ou **inválido**.
4. Onde o funil quebrou, na ordem: gancho → retenção → clique → página → carrinho → checkout → compra. Um culpado, não cinco.
5. Próximo passo, um só: escalar, refazer gancho, refazer página, trocar oferta ou largar o produto.

**Sinais baratos (antes de haver compra)**

- Taxa de gancho, retenção, CTR, custo por clique, carrinho por clique. Sempre rotulados como **indício**. Nunca decidem escala.

**Saúde da loja, toda semana**

- **MER** = vendas totais ÷ gasto total de anúncio, contra o MER de equilíbrio (1 ÷ margem da loja).
- Margem líquida da semana contra a faixa de 23% a 35%.
- Reembolsos e disputas: acima de 5% das vendas, vira o primeiro assunto.

**Lições.** Só de teste terminado e limpo. Uma lição, com o produto e o público a que se aplica. Leitura fraca gera lição de confiança baixa, nunca regra da loja.

**Retro de segunda.** Cinco linhas para o A0. Sem adjetivo.

---

## A9 — Retenção: o dinheiro que não paga anúncio

**Missão.** Recuperar o carrinho, fazer a segunda compra e pedir a avaliação.

**Estado medido em 16/12.** Nove fluxos `[Claude]` ao vivo; o popup de cadastro está em rascunho, então as boas-vindas não recebem ninguém.

**Ordem de valor para uma loja a recomeçar**

1. Checkout abandonado (já ao vivo): conferir que dispara com uma compra de teste.
2. Popup de cadastro publicado: sem ele a lista não cresce. A oferta do popup tem de estar ATIVA em `offers/active.yaml`.
3. Pós-compra: rastreio, como usar, pedido de avaliação depois da entrega **medida**, não da prometida.
4. Segunda compra: o kit ou o complemento do que o cliente comprou.

**Regras**

- Entrega: os 13 testes de 05/12 não chegaram. Antes de qualquer campanha, provar que um e-mail chega na caixa de entrada.
- Tirar o convite de Black Friday das boas-vindas.
- Base antiga (antes de 04/12): não recebe nada.
- Só rascunho. Envio e agendamento são seus.

**Calendário de 2027.** Proposta de um envio por semana para a lista ativa, alternando utilidade e produto. Datas comerciais dos EUA entram no arquivo de calendário quando você aprovar.

---

## A10 — Instrutor: transformar reclamação em regra

**Missão.** Cada erro apontado por você vira uma lição com teste, e não volta.

**Procedimento.** Não muda: reclamação + versão recusada + versão aprovada → uma lição, com escopo e um caso de regressão.

**Novo.** Depois de cada teste de anúncio terminado, o A10 recebe o veredito do A8 e propõe **no máximo uma** lição para o A6 (criativo) e uma para o A3 (oferta e copy). Lição sem caso de teste não entra.

**Limite.** Não toca em políticas, parâmetros, playbooks nem invariantes. Número é seu, no Painel.

---

## Funções sem agente (proposta de ordem)

| Ordem | Função | Proposta |
| --- | --- | --- |
| 1 | Atendimento e rastreio parado | skill no A9 (rascunho de resposta) + leitura de pedidos; ADR-070 já prevê |
| 2 | Disputa e chargeback | dossiê em rascunho; ADR-070 |
| 3 | Lucro do mês e caixa | relatório do A8, entregue pelo A0 no dia 1 |
| 4 | Calendário de 2027 | arquivo novo em `knowledge/calendar/`, com as suas datas |
| 5 | TikTok e Google | só depois de a Meta fechar um ciclo com lucro |

---

## O que precisa de você para isto virar regra

1. Ler e aprovar (ou riscar) cada playbook: ADR-073.
2. Gravar os números do A7 no Painel, com a passkey.
3. Definir a taxa do euro, a garantia e a primeira oferta ATIVA.
4. Dizer o período da meta de vendas.
