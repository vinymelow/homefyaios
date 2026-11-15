# ADR-060 — Formação do A4: a descrição como respostas, texto curto, selo só com fonte e `theme_gaps`

- **Status:** Aceita
- **Origem:** documento do dono "Formação do Agente A4 — Página de Produto que Converte" (15/11/2026, `docs/formacoes/`), pedido do dono em 15/11/2026 ("quero que você melhore os nossos agentes") e a delegação de 10/11/2026. RECONCILIATION G-217, Q-30. ADR-024 (a ficha é a fonte), ADR-035 (sanitizador), ADR-046 (roteiro visual), ADR-059 (título do produto). INV-004, INV-005, INV-011, INV-019, INV-020.
- **Data:** 2026-11-15

## Contexto

A aula resumida no documento defende que a página que converte tem a mesma estrutura em qualquer nicho, e que a regra por trás das outras é: o essencial aparece na primeira tela; texto curto vence o bloco denso. Quase metade do que ela recomenda (navegação, galeria, título, estrelas, preço, botão fixo, selos sob o botão) é do **tema** e das apps, que nenhum agente altera. O A4 só controla o `descriptionHtml`.

O documento pede quatro coisas: (1) o A4 monta a descrição como uma sequência de respostas às perguntas do cliente; (2) o A4 relata o que falta no tema num campo novo, `theme_gaps`, sem o alterar; (3) o A3 recebe a regra do título e do subtítulo de 1 a 2 frases; (4) o A5 confere a página contra os nove erros da aula e os sinais de confiança verdadeiros.

## Decisão

1. **A descrição é uma sequência de respostas.** A ficha do A4 e a skill `pdp-assembly` ganham o mapa pergunta → seção. As oito seções e as duas ordens não mudam. O resumo da aula vira conhecimento: `knowledge/frameworks/pdp-structure.md` (A3, A4 e A5 leem).
2. **Texto curto, conferido por código** (`packages/html`):
   - `PROMISE_TOO_LONG`: o parágrafo da promessa (o subtítulo, abaixo do `h2`) passa de **2 frases** ou de **35 palavras**;
   - `PARAGRAPH_TOO_LONG`: qualquer `<p>` com mais de **3 frases**.
   São limites do formato do componente, ao lado dos que já existiam (3 a 6 benefícios, 3 a 8 perguntas, 60 KB). A contagem de frases é conservadora (decimal e abreviação no meio do texto não fecham frase).
3. **Quem conserta o quê.** O A4 não reescreve cópia. Um parágrafo longo ele **divide** em dois `<p>` com as mesmas palavras. O subtítulo longo ele **não corta**: a recusa acontece antes, na cópia (`copyStyleProblems`, no runtime do A3, com a mensagem do que corrigir). Se ainda assim chegar (cópia antiga), a página sai com o erro, o A5 o marca como `C9-promise_too_long` com o conserto apontado para o A3, e o retrabalho refaz cópia e página.
4. **`theme_gaps` no `HtmlFragment`.** Lista de `{missing, class_mistake (1 a 9, ou null), effect}`, no máximo 12, padrão vazio (páginas antigas leem como vazio). O runtime guarda o que o agente relatou; o Jarvis mostra na aba Página ("O que falta no tema da loja").
5. **De onde o A4 sabe o que falta: a checklist do dono.** `knowledge/ops/theme-checklist.yaml` tem os nove pontos da aula, cada um com o erro a que corresponde e um estado (`unknown`, `ok`, `missing`). O dono confere no editor de temas (`docs/runbooks/theme-checklist.md`) e marca. `get_theme_spec` devolve a checklist em `storefront`. **Só `missing` vira lacuna; `unknown` não é lacuna** (o agente diz quantos pontos faltam conferir). Um pedido do dono que pertence ao tema (preço no texto, botão) também vira uma linha, com `class_mistake` nulo. Arquivo ausente ou inválido não derruba nada: nenhuma lacuna é relatada (INV-011).
6. **Nunca imitar o tema na descrição.** Botão de comprar, preço, contagem regressiva, carrossel, estrelas, nota, selo: são do tema, das apps, ou proibidos.
7. **Sinal de confiança só com fonte.** Regra nova do léxico do Auditor, `C8-seal` (**bloqueia**): prêmio, "lab-tested", "safety tested", "tested by", "certified by", "approved by", "trusted by", "as featured in", "seal of approval". Vale só quando um fato do produto traz o documento do fornecedor com a mesma expressão. E `C2-returns-terms` (retrabalho): "no questions asked", "hassle-free returns", "free returns", "risk-free" não são as palavras da política. Fonte: `knowledge/brand/forbidden_claims.md` §3 e §6 (acrescidas).
8. **A3.** O subtítulo tem 1 ou 2 frases e até 35 palavras: o que é (o nome genérico que as pessoas pesquisam) e por que importa. O título de SEO usa as palavras que o comprador digita.
9. **Avaliação.** Os oito casos do documento entram em `evals/a4-page-builder/cases.yaml`, cada um com a parte que o código já garante.

## O que NÃO entra (e por quê)

- **Vídeo dentro da descrição.** O documento pede o vídeo em `visual_proof`. A biblioteca de componentes não tem vídeo, o sanitizador não o aceita e `list_product_media` não devolve vídeo hospedado na Shopify. Na própria aula o vídeo fica na **galeria** (do tema). Decisão: o A4 pede o vídeo em `missing_assets`, para a galeria. Um componente de vídeo na descrição fica para quando houver de onde tirar o arquivo (G-217).
- **O título do produto (o `h1` do tema).** Nenhum agente o escreve hoje: o produto nasce com o título do Alfred (ADR-059). A regra das palavras-chave foi para o subtítulo e o título de SEO. Reescrever o título do produto é escrita na loja e contrato novo: pergunta ao dono, **Q-30**.
- **Seção "missão da marca".** Fica de fora até existir `knowledge/brand/mission.md`, como o documento diz.
- **Os quatro erros do tema** (1, 2, 7 e 9) não são defeito da página: são a checklist do dono. O A5 não reprova a página por eles.
- **Certificação técnica** (`C1-cert`: "FCC certified", "waterproof", "BPA-free"...) continua retrabalho com aviso jurídico: a cópia remove a frase e a página não sai com ela. Só o selo (`C8-seal`) passa a bloquear.

## O que NÃO está provado

- A qualidade do A4 com modelo de verdade nos oito casos (ver `evals/a4-page-builder/cases.yaml`, campo `last_run`).
- A checklist do tema nasce toda `unknown`: nenhuma lacuna do tema aparece até o dono conferir os nove pontos.
- O contador de frases é de formato, não de língua: um caso raro (frase que começa com minúscula depois de ponto) conta a menos, nunca a mais.

## Consequências

- Uma cópia nova com subtítulo de 3 frases volta ao A3 antes de virar página (uma rodada a mais do A3, até US$ 0,60).
- Páginas antigas com parágrafo longo passam a falhar no validador **se forem refeitas**; o que já está na loja não muda.
- O dono vê, na aba Página, o que depende dele no tema.

## Reversão

`git revert` do commit. Atenção: o contrato é um objeto estrito, então uma página gravada COM `theme_gaps` não passa no contrato antigo; depois de reverter, refaça essas páginas (ou reverta tudo menos o campo do contrato). Não há migração.
