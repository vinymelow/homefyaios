# ADR-064 — A página de produto é uma seção do tema; o A4 a produz, o executor escreve no rascunho

- **Status:** Aceita
- **Origem:** o dono apontou em 29/11/2026 que no tema (edit code) já existem páginas de produto feitas como seção em `/sections`, e pediu para conferir e, se o agente não tinha essa formação, ensiná-lo. Conferido: o tema "WAREHOUSE + 5 pages" tem 7 seções de PDP (curlify, liftpro, mixerpro, musclefy, pedify, sleepfy, vacuum). O dono escolheu a opção 1 (o agente produz a seção `.liquid`). RECONCILIATION G-230, Q-32. ADR-060, ADR-061, ADR-063; INV-001, INV-002, INV-004, INV-006.
- **Data:** 2026-11-29

## Contexto

Até aqui o A4 montava só o HTML da descrição, dentro da caixa de rich-text do tema (ADR-060/061), e a ficha dizia explicitamente "você não constrói seções de tema… tudo vive dentro da descrição". Mas o dono, no Claude Cowork, já converteu o design em **seções de tema** de verdade, e ficou muito melhor: uma seção autossuficiente por produto (`sections/{slug}-pdp.liquid` + um template `templates/product.{slug}.liquid` de uma linha), com os dados reais da loja ligados (preço, preço antigo, variantes, carrinho), marcadores como campos editáveis com guarda de vazio, avaliações como blocos, responsivo e sticky. A formação do A4 estava desalinhada do que o dono já faz.

## Decisão

1. **O entregável da página passa a ser uma seção do tema** na forma da referência de ouro (a `curlify-pdp.liquid`), capturada em `knowledge/frameworks/pdp-theme-section.md`. A seção segue a ordem de 15 blocos do `pdp-design-master.md`; as skills de cópia (`pdp-assembly`, `alt-text`, `ai-discovery-faq`) preenchem os blocos internos.
2. **Opção 1 (escolha do dono):** o A4 produz o arquivo `.liquid` da seção. Ele **nunca escreve no tema ao vivo** (INV-001): o executor escreve num tema **duplicado (rascunho)**, como fizemos no Musclefy, e o dono publica. A indireção do ADR-063 (prompt de design → Claude Design → HTML → converter) continua disponível, mas não é obrigatória.
3. **Honestidade (mais rígida que a referência atual):** todo valor que não é fato confirmado é um `section.settings` com `default` vazio e guarda de vazio, então some até existir dado real. A página de ouro do Curlify ainda tem **padrões de amostra que aparecem** (garantia de 30 dias, "chega em 5 a 8 dias", autonomia, dimensões, peso, faixas de calor); antes de ir ao ar, cada um é esvaziado ou preenchido com dado real com fonte (C1, C2, `urgency-truth-check`, `delivery-promise-check`). Nota, avaliações e topup já estão certos (vazio = escondido).
4. **Nova skill e formação:** `.claude/skills/pdp-theme-section` e `knowledge/frameworks/pdp-theme-section.md`, carregadas pelo A4; a ficha do A4 foi realinhada (o entregável é a seção; dentro da seção o botão de compra, o preço e as variantes são da loja, não imitação).
5. **Contrato do app (pendente):** o contrato do A4 no app ainda é `HtmlFragment` (a descrição). A seção roda hoje em **modo manual** (dono + Claude Code). Ligar o app pede um artefato `ThemeSection` validado + o executor escrevendo no rascunho (ROADMAP T-1515..T-1518).

## O que NÃO está provado

- O A4 ainda não produziu uma seção sozinho com modelo de verdade; o contrato e a validação do app não existem.
- As 7 páginas do tema não estão ligadas a produtos reais do catálogo (os produtos "Curlify" etc. não existem na loja).
- A página do Curlify, como está, mostra valores de amostra; não pode ir ao ar sem a troca por dados reais.

## Reversão

`git revert`: saem a skill, o conhecimento, esta ADR e as edições da ficha; o `prompts.lock.json` volta junto. Não há migração.
