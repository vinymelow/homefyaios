# ADR-069 — O Painel: vendas, margem de contribuição, anúncios e custo do sistema, ao vivo

- **Status:** Aceita
- **Origem:** pedido do dono em 05/12/2026: um ícone novo no Jarvis com um "dashboard em tempo real" das métricas principais (vendas, anúncios, custo, margem de lucro e os produtos que vão para anúncio). Escolha dele: **margem de contribuição** (já descontado o anúncio), não margem bruta.
- **Data:** 2026-12-05

## Contexto

Os números já existem, mas espalhados: os pedidos e os reembolsos estão no Ledger (`shopify.order.paid`, `shopify.refund.created`). A margem da semana tem motor próprio (`insights/week-margin.ts`, G-177), mas só aparece na retro de segunda. O gasto de anúncio está em `metrics_daily` (coleta a cada 3 h) e o custo do sistema em `cost_ledger`. A tela Anúncios mostra só os anúncios. Nada responde "como estamos hoje?" numa tela só.

## Decisão

1. **Uma tela nova, `/painel` ("Painel")**, com ícone próprio na barra (modo voz: Jarvis, Painel, System Control, Ajustes; modo clássico: logo depois do Núcleo). A tela do Jarvis (conversa e círculo) não muda.
2. **Uma rota de leitura, `GET /api/dashboard?period=today|7d|30d`** (contrato `@homefy/contracts/dashboard`), com o papel `api_rw`, que já lê todas as tabelas envolvidas. Nenhum privilégio novo, nenhuma migração.
3. **O período é contado no fuso da LOJA** (o dia de vendas segue a loja, IMPLEMENTATION §1). `today` vai do começo do dia até agora. `7d` e `30d` terminam hoje.
4. **A margem de contribuição usa o mesmo motor da retro** (`computeWeekMargin`): receita sem reembolso, menos custo do produto, frete, taxas e gasto de anúncio. A leitura dos pedidos foi extraída para `readSalesInputs`, usada pelos dois. **Diferença deliberada:** no Painel o gasto conta também os dias ainda abertos (a última leitura deles). O período inclui hoje, e deixar o gasto de hoje de fora poria a receita de hoje sem o custo dela. O número aberto só cresce, então a margem mostrada é a conservadora, e a tela avisa quantos dias ainda podem mudar.
5. **Sem dado, sem número (INV-011):** faltou custo, frete ou taxa de algo vendido, a margem vem `missing` com a lista do que falta, e a tela diz o que preencher. Nunca vira zero.
6. **Anúncios:** gasto, compras, ROAS e CPA pelo nível do conjunto (o anúncio repete o gasto), filtrados pelo dia de calendário da conta. A tela mostra "dado velho" depois do mesmo prazo da tela Anúncios (`ads.ingest.stale_after_minutes`). Sem conta conectada, mostra "não conectado" em vez de zeros.
7. **Produtos:** os do caminho do anúncio (página publicada em diante), mais qualquer um que vendeu ou gastou no período, com vendidos, receita, gasto e o CPA contra o equilíbrio do E2.
8. **"Tempo real" sem webhook novo:** o SSE já avisa cada evento. A consulta `['dashboard']` é relida a cada pedido pago, reembolso, coleta de métricas, sincronização de conta, custo novo, mudança de estágio, catálogo e teto (`lib/invalidate.ts`), e a cada 60 s como reserva (o dia aberto muda sem evento).
9. **Só mostra.** Nada nesta tela muda a loja, os anúncios ou os tetos.

## O que NÃO está provado

- Os números com a loja real: a Shopify ainda não está conectada (pendência do dono). Até lá, o Painel mostra "Nenhum pedido chegou ainda".
- A Meta real: o gasto depende da conta de anúncio conectada (pendência P1).

## Reversão

`git revert`: saem a rota, o contrato, a tela e o item da barra. `readWeekMargin` volta a ler os pedidos sozinho, com o mesmo resultado (os testes da retro cobrem). Nada foi gravado.
