# ADR-055 — "Aprovar ou Ajustar": automação dentro dos limites, certo de primeira e retenção com o dono (M12)

- **Status:** Aceita
- **Origem:** Respostas do dono em 29/10/2026 à proposta "Jarvis e System Control" (P4 a P6; RECONCILIATION Q-23 e G-190). Substitui D-20 (porta dos concorrentes como aprovação do dono) e D-10 (cartão por rodada de criativos antes de gerar vídeo), ambas de 20/10/2026, e completa a ADR-054. ADR-043, ADR-049, INV-002, INV-005, INV-006, INV-011.
- **Data:** 2026-10-29

## Contexto

O dono quer "diminuir ao máximo as atualizações a cada construção do agente": o agente deve saber o ofício (ser o melhor construtor de página e de UGC para e-commerce) sem perguntar o que pôr na página; ele só aprova ou ajusta. "Rejeitar" não faz sentido para a entrega de um produto que ele já aprovou. Cada ajuste tem de virar aprendizado, para o próximo pedido vir certo de primeira (o ciclo da ADR-049). Para a retenção, ele aprova cada resposta a cliente na app, e o sistema registra.

## Decisão

1. **D-20 e D-10 revertidas.** A escolha de concorrentes passa a automática: até `research.max_competitors` (padrão 8) entre os que anunciam há `research.min_ad_days` (padrão 30) ou mais, com o cartão virando aviso. A rodada de criativos passa a automática dentro dos tetos de IA e de vídeo (P8, `LIM-AI-*`), com a amostra de revisão da ADR-041 mantida e o cartão da porta 4 (ADR-043) virando aviso com "Desfazer" enquanto nada foi gerado. As políticas `POL-COMPETITORS-001` e `POL-ROUND-001` passam a `ALLOW` dentro dos limites e `notify`.
2. **Dois botões para entregas: Aprovar e Ajustar** (e Adiar). "Rejeitar" fica só para a escolha de produto (porta 1) e para decisões de dinheiro (ativar anúncio, orçamento). **Ajustar** é o mesmo caminho de "Reportar falha" (ADR-049): o dono diz o que mudar, o agente refaz, e a aprovação da versão refeita dispara o Instrutor (A10), que propõe a lição. Nenhum cartão novo: é o botão do cartão que já existe.
3. **Certo de primeira é um número.** Cada entrega registra `adjust_rounds` (quantos "Ajustar" até aprovar). O System Control mostra, por departamento, a média dos últimos 30 dias e a meta (parâmetro `quality.target_adjust_rounds`, padrão 0). A retro semanal do A8 lista os agentes acima da meta e as lições aplicadas desde então.
4. **O agente sabe o ofício antes de pedir.** Antes de entregar, o agente roda a autoauditoria do seu ofício (as skills `pdp-assembly`, `ugc-video-production`, `creative-audit` já descrevem a régua) e o Auditor (A5) audita; o que falhar volta ao agente sem passar pelo dono (já é assim no M2 e no M5; esta ADR fixa que vale para toda entrega). Perguntas ao dono só quando falta um **fato** (preço, custo, foto real), nunca sobre "como fazer".
5. **Regra teste→escala com parâmetros vazios.** O motor da regra entra no M12 (T-1210) com `ads.test_window_days`, `ads.test_daily_budget_cents` e o corte (`ads.test_cutoff`: CPA ou ROAS) **vazios**: sem valor, nenhum veredito é emitido e, no primeiro produto com dados reais, o dono recebe o cartão "Defina o corte do teste" com os números medidos (INV-011). Os estágios `TESTING`, `LEARN` e `KILLED` passam a ser escritos pelo motor quando o corte existir. O laço "descartar e testar o próximo" propõe o próximo candidato recomendado da descoberta.
6. **Retenção: o dono aprova cada resposta a cliente.** Respostas a dúvidas pré-venda nascem como rascunho e só saem com a aprovação dele na app (ou por voz com prova falada, ADR-054). O parâmetro `retention.auto_reply_after_approved` (padrão vazio) permite, mais tarde, liberar respostas de um mesmo tipo depois de N aprovações sem ajuste; até o dono preenchê-lo, nada é automático. Reembolso, cancelamento e qualquer dinheiro continuam sempre com o dono (POL-DENY-001, INV-006).

## Consequências

- Novo no M12: parâmetros `research.max_competitors`, `research.min_ad_days`, `quality.target_adjust_rounds`, `ads.test_window_days`, `ads.test_daily_budget_cents`, `ads.test_cutoff`, `retention.auto_reply_after_approved` em `knowledge/ops/*.yaml`; coluna/evento `delivery.adjusted` com `adjust_rounds`; botão "Ajustar" nos cartões de entrega (tela, WhatsApp "3 Ajustar", voz); o motor da regra de teste e o cartão "Defina o corte"; a entrada dos sinais da loja para a retenção (T-1211) com respostas em rascunho.
- As políticas `POL-COMPETITORS-001` e `POL-ROUND-001` mudam de nível 4 para `ALLOW` + `notify` dentro dos limites; teste de política comprova que fora dos limites continuam exigindo o dono.
- **Risco aceito e mitigado:** gerar vídeos sem aprovação prévia gasta créditos; mitigado pelos tetos por vídeo, por dia e por produto (P8) e pelo "Desfazer" antes de gerar.
- **Não está provado até os dados reais:** o corte do teste e a taxa real de "certo de primeira".
- **Reversão:** voltar as duas políticas ao nível 4 devolve os cartões; os parâmetros vazios param o motor da regra.

## Alternativas descartadas

- **Manter os cartões das portas 2 e 4.** O dono pediu menos aprovação manual onde não há dinheiro.
- **Rejeitar como botão padrão.** Rejeitar uma entrega não ensina nada; ajustar ensina.
- **Respostas a clientes automáticas desde o início.** O dono quer aprovar; o parâmetro permite liberar depois.
