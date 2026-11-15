# ADR-061 — O visual da página de produto: estilos liberados dentro de uma lista fechada e a página montada por código

- **Status:** Aceita
- **Origem:** o teste real com o Musclefy (15/11/2026). O dono publicou a primeira descrição nova e disse que ela saiu "amadora": texto puro, sem blocos, sem imagem encaixada. RECONCILIATION G-223. ADR-035 (sanitizador), ADR-060 (formação do A4), ADR-024 (a ficha é a fonte). INV-004, INV-005, INV-011.
- **Data:** 2026-11-15

## Contexto

A descrição vai para o `descriptionHtml` da Shopify. Dois fatos tornavam o visual impossível:

1. O sanitizador (ADR-035) só deixava dez propriedades de `style` (largura, margem, preenchimento, alinhamento, tabela, negrito e itálico). Cor, fundo, borda, cantos arredondados, flex e grade eram removidos.
2. As classes `hf-*` que a página usa não têm CSS no tema da loja. Nada as estiliza.

O resultado: os blocos saíam como texto corrido. O defeito era do projeto, não do produto, e o A4 não tinha como contorná-lo. A formação do A4 (ADR-060) cuidou do texto e da estrutura; não do visual.

## Decisão

1. **O visual vai inline, dentro de uma lista fechada de estilos** (`packages/html/src/allowlist.ts`). Entram: cor e cor de fundo (só hexadecimal de 3 ou 6 dígitos), borda de 1 a 4 px (`solid` ou `dashed`, cor hexadecimal), cantos arredondados, sombra leve de formato fixo, tamanho de fonte de 11 a 40 px, altura de linha, espaçamento de letras, caixa alta, `display` (`block`, `inline`, `inline-block`, `flex`, `inline-flex`, `grid`), flex e grade simples, `gap`, `overflow` (`hidden`, `visible`), `object-fit`, `aspect-ratio`, `box-sizing`, margens e preenchimentos por lado. Cada valor tem formato fechado.
2. **O que continua proibido:** `position`, `z-index`, `display:none`, `opacity`, `transform`, `float`, `content`, `background` (a forma curta), qualquer `url()`, função, `calc`, variável ou `@`. Nada sobrepõe o tema, esconde texto por estilo ou carrega recurso de fora. Um teste trava essa lista.
3. **A página é montada por código.** `assemblePage` (`packages/html/src/assemble.ts`) ganhou o visual aprovado: o bloco da promessa em cartão colorido, imagens em molduras com a legenda dentro, benefícios em cartões com o destaque como título, passos num cartão, tabela de especificações em zebra dentro de um cartão arredondado, perguntas em cartões, frete e devolução em cartão. A cor de destaque é um parâmetro (hexadecimal de 6 dígitos, padrão verde-água sóbrio); o fundo suave sai misturando com branco.
4. **O A4 não escreve marcação nem estilo.** Ganhou a ferramenta `render_page`: recebe só o CONTEÚDO (as frases da cópia como estão, os fatos, as imagens do CDN) e devolve o HTML e o relatório do validador. Um modelo copiando estilo inline à mão erraria; o código não. A estrutura que o validador exige (seções `hf-*`, ordem, limites) não mudou.
4a. **A identidade (segunda rodada, 15/11/2026).** O primeiro desenho (cartões claros e suaves) foi recusado pelo dono ("horrível"): parecia um painel, não uma loja. O desenho de agora: abertura **escura** com a promessa, **fichas de número** (`highlights`, só valores que são FATO) e a imagem de abertura (`hero`) dentro do bloco; fotos **sem moldura** (uma sozinha ocupa a largura, duas lado a lado, três = uma grande e duas); benefícios em blocos de duas colunas; tabela de especificações; perguntas como lista com linha divisória; garantia (quando existe) em bloco escuro. A imagem de abertura e a das ponteiras foram geradas em estúdio escuro a partir da foto real, sem logo.
4b. **Terceira rodada: sem pilha de caixinhas (15/11/2026).** O dono achou o desenho escuro bem melhor, mas disse que havia "muito bloco de texto, cada bloco único, sem boa estética". Os benefícios com foto viram **reportagens** (foto, título, uma linha, sem caixa; até 3); os demais dividem **uma lista com divisórias**; os passos ganham o número num círculo, sem cartão. O template do que cada produto precisa (conteúdo e kit de imagens) e o diário das lições vivem em `knowledge/frameworks/pdp-template.md`, que o A3 e o A4 leem: cada rodada de feedback do dono vira uma linha lá.
4c. **O tema da loja contra o inline (15/11/2026).** Na loja de verdade, o tema do dono quebrou três coisas que a prévia não mostrava: `white-space: nowrap` nas células (texto cortado), margem de 32 px sobre toda tabela, e as bolinhas das listas desenhadas por `li::before` (CSS que o estilo inline não alcança). Correção: `white-space:normal` entrou na lista de estilos; os componentes levam `margin:0` na tabela, `white-space:normal` nas células e `overflow:hidden` com `list-style:none` em todo `li` (o recorte esconde a bolinha); as fichas de número ficaram em duas colunas. Lição: uma prévia fora do tema não prova o visual; a página se testa **no tema da loja, num produto em rascunho**, antes de chegar a um cliente (`pdp-template.md`, "Before a page goes live").
5. **Mais de uma imagem** (T-1507, antecipado): até 3 imagens na prova visual, cada uma na sua moldura com legenda, e uma imagem sob a tabela (o que vem na caixa). Imagem fora do CDN da Shopify continua sendo pulada.
6. **O sanitizador continua devolvendo exatamente o que `assemblePage` escreve** (teste de ida e volta), então o que o validador aceita é o que a loja recebe.

## O que NÃO entra

- **CSS no tema.** Seria o jeito mais limpo (um arquivo, `hf-*` estilizado, com consulta de largura e dark mode), mas o tema é do dono e nenhum agente o altera. Fica como opção: se o dono quiser, o mesmo desenho vira um arquivo de CSS para ele colar no tema, e o inline passa a ser só o mínimo.
- **Estados de passagem do mouse, animação e consulta de largura.** Não existem em estilo inline. Tudo em coluna, que é o que o celular pede; no desktop a coluna da descrição do tema limita a largura.
- **Modo escuro.** As cores são fixas e claras. Um tema escuro da loja mostraria cartões claros.
- **Seção nova no validador.** As fichas de número ficam DENTRO do bloco da promessa, como itens de lista (`li`), que o Auditor lê como qualquer linha da página. Não há classe nova nem ordem nova.

## O que NÃO está provado

- O visual foi conferido num celular simulado (412 px) e no tema da loja do dono, num produto. Outros temas podem sobrescrever margens ou tamanhos de fonte de `h2` e `h3`.
- O desempenho: as imagens vêm do CDN da Shopify com `?width=900`.

## Consequências

- Todas as páginas novas passam a ter o mesmo visual. Páginas já publicadas não mudam até serem refeitas.
- A lista de estilos é uma superfície de segurança maior. As defesas: formatos fechados, sem `url()` nem funções, sem `position` nem `display:none`, e o teste de lista exata.
- O A4 gasta menos (não escreve marcação) e erra menos.

## Reversão

`git revert`. A lista antiga de dez propriedades volta; páginas já publicadas com o visual novo ficam com os estilos inline que a Shopify guardou (inofensivos). O A4 volta a escrever a marcação à mão.
