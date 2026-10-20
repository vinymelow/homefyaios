# Avaliação do projeto: estamos indo bem, e o sistema dos sete passos é viável?

**Data:** 20/10/2026. **Pergunta do dono (20/10):** "Estamos indo bem no projeto? Acreditas que vamos construir um sistema Jarvis de voz que pega minha informação e organiza para o Alfred destinar para os agentes da loja, cada um com system prompt, base de conhecimento, integrações e skills próprias?", e os sete passos: garimpar produtos, garimpar concorrentes, gerar ativos e copy, construir a página de venda (e até a home), criar os criativos UGC por ângulo, criar as campanhas e gerir (pausar o que falha, escalar o que vende).

**Como ler.** Cada afirmação diz de onde vem: o que está **medido** (teste, CI, arquivo do repositório), o que é **desenho** (escrito, ainda sem prova) e o que é **minha estimativa**. Nada aqui foi tocado no mundo real: nenhuma loja, conta de anúncio, vídeo pago ou mensagem de verdade.

## 1. A resposta curta

**Sim, o sistema que você descreveu é viável e o projeto está bem encaminhado, com uma ressalva que muda o jeito de medir o progresso:** o que falta não é principalmente código. É (1) provar com dinheiro e dados reais que o que os agentes produzem vende, (2) um tempo que não se comprime (14 dias de modo sombra e 30 dias sem incidente antes de qualquer autonomia sobre anúncios) e (3) as decisões, contas e licenças que só você pode dar. A parte de engenharia segura está adiantada e é a parte difícil de refazer depois; a parte de negócio ainda não foi posta à prova.

## 2. O que está feito e o que isso prova

**Medido (repositório e CI):** em onze dias, mais de 120 commits, 43 decisões de arquitetura escritas, 10 agentes com ficha e 45 skills, cerca de 250 arquivos de teste e perto de 5.800 testes automatizados verdes (5.610 unitários e de integração, 78 de ponta a ponta e 105 do Painel), incluindo ponta a ponta no Chromium com passkey e Postgres real. Os marcos M0 a M4 estão aceitos **em falso** (contra a Shopify, a Evolution e a Ultravox falsas de rede) e o M5 (criativos UGC) também está aceito em falso (T-501 a T-513 e T-515, o cartão da rodada, a porta 4): 30 vídeos para 2 produtos, 80% passando nas checagens e o custo por vídeo aprovado medido em US$ 1,0957 contra o teto de US$ 1,50 do teste. Falta o bake-off com contas reais (T-514, portão seu).

**O que isso prova de verdade:** que o sistema **não faz o que não deve**. Agentes propõem, a política decide, só o executor escreve; sem resposta no prazo nada acontece; aprovar um cartão não executa nada sozinho; todo gasto tem teto e fica no Ledger; o kill switch para tudo em segundos (testado em falso pelo WhatsApp, pela voz e pelo Jarvis). É a parte que costuma dar problema grave em sistemas assim, e aqui ela foi construída primeiro e é testada em toda mudança.

**O que isso NÃO prova:**

- que a **copy, a página e os roteiros** que um modelo de verdade escreve são bons. Os agentes rodaram em modo falso (roteiros determinísticos, sem modelo). A medida que importa (10 produtos reais, nota do avaliador, Auditor PASS) é o T-214 e depende da chave da Anthropic e de você.
- que a **Shopify de verdade** aceita e mostra as páginas como o teste da loja falsa mostra (o tema WAREHOUSE, o HTML permitido, o descritor).
- que os **vídeos de IA** ficam bons, custam o que o desenho supõe e passam nas regras das plataformas. O adaptador de Kling e o de Veo foram escritos a partir da documentação pública, com preço e duração marcados como não conferidos.
- que o **dinheiro de anúncio** rende. Não há código de Meta ainda (é o M6), e as regras de corte e escala ainda não têm números aprovados (D-18).

## 3. Os sete passos, um por um

| # | Passo | Quem faz | Hoje (em falso) | O que falta para o real | Depende de você |
| --- | --- | --- | --- | --- | --- |
| 1 | Garimpar produtos | A1 | Analisa o produto cujo link você manda: fatos com fonte, custo posto, nota de 0 a 100, decisão TEST, KIT_ONLY, ASK_OWNER ou REJECT (M2 aceito em falso) | Descoberta **proativa** com lote semanal e conector do WinningHunter só de leitura (M5a, D-04 e D-05 aprovadas); nada disso existe em código | Conta e crédito do WinningHunter, teto de pesquisa |
| 2 | Links dos concorrentes | A2 | Agente e skills prontos (anúncios longevos, páginas, avaliações); extrai padrões, nunca copia | Uma porta de aprovação da lista (D-20) e a decisão sobre imagens como referência (G-141); chamadas reais à Apify | Token e crédito da Apify; D-20 |
| 3 | Ativos e copy | A3 e A4 | Copy presa a fatos (frase sem fato é vetada pelo Auditor); ângulo e oferta decididos por nível de consciência | **Ativos** (imagens, infográficos, GIFs, vídeos da página) são o M5b, ainda só desenho (D-08 e D-09); modelo real | Chave da Anthropic; provedor de imagem e licença comercial |
| 4 | Página de venda (e home) | A4, A5 e X1 | Página em HTML da lista permitida, auditoria, publicação com cópia de segurança e reversão (M3 aceito em falso) | Página **por ângulo** (D-21) e **home como rascunho** (D-23): propostas esperando você; o tema continua intocado por regra | App de escrita na loja, loja de testes, sua aprovação em lotes de 5 |
| 5 | Criativos UGC por ângulo | A6, X5 e A5 | Matriz de conceitos (ângulo, formato, persona, cenário, prova), três ganchos, roteiro, **cartão da rodada antes de qualquer vídeo (porta 4)**, vídeo pedido e conferido, revisão por amostragem na tela Criativos (T-501 a T-513 e T-515, aceito em falso) | O primeiro vídeo **de verdade** (T-514) | Provedor de vídeo e licença (P3), os três tetos de gasto, conta do R2 |
| 6 | Campanhas | A7 e X2 | Ficha do agente e as skills do claude-ads; tudo nasce **pausado** (regra) | O M6 inteiro: conector da Meta com ferramentas travadas, métricas, X2. TikTok e Google só depois (D-22) | Token de leitura da Meta, fuso e moeda da conta, limite de gasto |
| 7 | Pausar o que falha, escalar o que vende | A8, E1 e E2 | Motor de políticas, tetos e kill switch prontos; regras de corte e escala só em rascunho (e simuladas no Painel) | E1 e E2 propondo em **modo sombra por 14 dias** (M6); depois nível 3 por 30 dias sem incidente (M7). Os números só depois do estudo D-18 | Seu tempo comparando as propostas com o que você decidiria |

**Voz e WhatsApp (o "Jarvis de voz" e o Alfred):** existem em falso e passam em ponta a ponta: a conversa por voz só decide com a sua fala confirmada, sobe o kill switch, e cada decisão do cartão chega nos dois canais. Falta o número dedicado, a Evolution implantada e a chave da Ultravox.

## 4. Os riscos, do maior para o menor

1. **O negócio ainda não foi validado.** Nada garante que os produtos, as páginas e os vídeos que o sistema produz vendem. Mais código não reduz esse risco; só dado real reduz. Por isso a primeira medida real (T-214, 10 produtos) vale mais do que qualquer marco novo.
2. **Orçamento de teste pequeno demais para decidir.** As regras do rascunho assumem testes de US$ 30 a US$ 75 por conceito. Uma pesquisa preliminar (só trechos de busca; **não abri as páginas oficiais**, então precisa de confirmação) diz que a Meta pede cerca de 50 eventos de otimização por semana por conjunto para sair do aprendizado, e o TikTok, 50 conversões e orçamento mínimo de US$ 20 por grupo por dia. Com US$ 30 a US$ 75 se compram de uma a nove vendas: o sistema vai quase sempre concluir "dados insuficientes". Isso não é defeito; é o que a regra de "sem dado, sem escala" (INV-011) manda. Mas obriga a decidir **o que se mede** (cliques, carrinho, vendas) e **o que se promete** (um teste barato dá sinal, não prova). É o assunto do estudo D-18.
3. **Qualidade e custo do vídeo de IA, e as regras das plataformas** (rótulo de conteúdo de IA, nada de depoimento falso). O desenho já impõe divulgação, proíbe o apresentador de IA fingir cliente e manda a maioria dos primeiros vídeos para revisão humana. O custo real por vídeo aprovado só se sabe no bake-off (T-514).
4. **Acesso e termos das plataformas.** TikTok Ads e Google Ads com escrita não estavam no Blueprint (G-142); a extração de páginas de concorrentes tem risco de termos e de direito autoral (G-141). Ficam atrás de decisões suas e de provas na Meta.
5. **Tempo e atenção do dono.** O sistema foi desenhado para esperar por você. O Painel tem 24 decisões: 19 você já respondeu (duas voltaram para ajuste, D-17 e D-18) e 5 são novas (D-20 a D-24); além delas vêm as portas de cada produto. Se as respostas demoram, tudo para (é a regra, não um defeito), então o ritmo do projeto passa a ser o das suas respostas.
6. **Escopo.** M5a (descoberta), M5b (ativos), M6, M7, M8 e agora M9 e M10 (TikTok e Google) somam mais trabalho do que cabe em um passo só. A ordem aprovada (D-03) é a certa; o risco é abrir uma frente nova antes da anterior provar valor.
7. **"Qualquer dor com profundidade"** é a frase que eu temperaria. Os agentes vão ser bons no que é repetível e verificável (analisar com fatos, escrever presa a fatos, auditar, estruturar um teste, ler números). Julgamento novo, estratégia e exceções continuam com você, e é para isso que existem as portas e os cartões. A profundidade vem do conhecimento que você e os dados reais acrescentam (as lições propostas depois de cada ciclo), não do prompt.

## 5. Quanto tempo leva (minha estimativa, com a conta à vista)

- **Construir** foi rápido porque os marcos em falso não esperam ninguém: M0 a M5 em onze dias (do M5, 14 dos 15 tickets: o que falta é o seu portão, o bake-off com contas reais). Se o ritmo se mantiver, M5a, M5b e a construção do M6 levam algumas semanas. É só uma extrapolação, sem garantia.
- **Provar** não se comprime: o critério do M6 é **14 dias** de propostas comparadas com as suas decisões, e o do M7, **30 dias** sem incidente de gasto. Contando do primeiro dia com dados reais de anúncio, o menor caminho até "o sistema pausa e ajusta orçamento sozinho, dentro dos tetos" passa de **seis semanas**, e nunca é antes disso por escolha de segurança.
- O que **você** pode adiantar: as contas e licenças dos portões (§4 do ROADMAP), responder os cartões (D-20 a D-24), definir os três tetos de vídeo (D-13) e autorizar a leitura da loja real (D-16).

## 6. O que eu recomendo

1. **O M5 está fechado em falso** (T-512 e T-513 prontos). O próximo passo na ordem que você aprovou (D-03) é o M5a, a descoberta de produtos; espero a sua leitura deste aceite antes de começar. O bake-off com contas reais (T-514) é o seu portão.
2. **Rodar a Fase 0 manual em paralelo, já.** Os mesmos agentes (`.claude/agents`) trabalham com você executando as escritas (`docs/OPERATING-PLAYBOOK.md`). Com **um ou dois produtos reais**, você vê a qualidade da análise, da copy, da página e dos roteiros antes de o app existir, e gasta um orçamento minúsculo de anúncio para ver o que o teste de verdade devolve. É a forma mais barata de transformar suposição em dado.
3. **Os portões que destravam o real, na ordem:** leitura da loja real (D-16, só leitura), chave da Anthropic com limite mensal e a rodada T-214, depois a escrita na loja de testes.
4. **Estudo D-18 antes de qualquer número do M6**, com o orçamento real que você pretende gastar por teste. Se for pequeno, o desenho do teste muda (menos conceitos por rodada, mais sinal intermediário), e é melhor saber agora.
5. **Segurar TikTok e Google Ads (M9 e M10)** até a Meta provar o ciclo de 14 dias em modo sombra.

## 7. O que eu não sei

- Se a Meta (o conector MCP) permite tudo o que o M6 precisa, incluindo marcar o criativo como feito com IA (P2).
- O preço, as durações e os termos reais do Kling e do Veo; o custo real de uma rodada de vídeo.
- A taxa de aprovação de um modelo de verdade no Auditor; o custo mensal de modelo.
- Como a Shopify de verdade renderiza as páginas no tema WAREHOUSE.
- Os limites da Meta e do TikTok citados no §4 vêm de trechos de busca, sem eu ter aberto as páginas oficiais; o ambiente em que trabalho não alcança esses sites. Quem quiser conferir antes de fixarmos números: o estudo D-18 lista o que verificar.
