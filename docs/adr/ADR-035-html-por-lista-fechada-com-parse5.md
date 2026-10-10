# ADR-035 — HTML por lista fechada, com parse5

- **Status:** Aceita
- **Origem:** Especificação §10.2 e T-208; `docs/AGENTS-MANUAL.md` (skill `pdp-assembly`)
- **Data:** 2026-10-10

## Contexto

O HTML da página sai de um agente (que lê conteúdo não confiável) e vai para a loja (M3) e para a pré-visualização do Jarvis. A Especificação manda um sanitizador com **lista fechada** de tags, atributos e propriedades CSS, tamanho máximo de 60 KB e corpus malicioso 100% neutralizado. Sanitizar HTML com expressões regulares é o caminho clássico para a falha.

## Decisão

O pacote `@homefy/html` faz sempre **analisar → filtrar → serializar**: `parse5` (o analisador que segue a especificação do HTML, o mesmo algoritmo dos navegadores) produz a árvore; um percurso reconstrói só o que a lista fechada permite (tag, atributo, valor de `src`/`href`, propriedade e valor de `style`); o resultado é serializado de novo. Nada de regex sobre marcação. A função é **idempotente** (`sanitize(sanitize(x)) = sanitize(x)`) e nunca lança por conteúdo: entrada ruim vira saída segura.

`validate_html` é o mesmo sanitizador mais as regras do componente de página (classes `hf-*`, imagens só de `cdn.shopify.com` com `alt`, `width`, `height` e `loading="lazy"`, só `h2`/`h3`, tabelas de até duas colunas, seções obrigatórias na ordem, menos de 60 KB). Devolve erros com código estável, para o A4 se corrigir sozinho e o A5 citar a regra. O pacote é **só de servidor**: o Jarvis recebe o HTML já sanitizado da API e o exibe num `iframe` com `sandbox` sem scripts, nunca importa o pacote (orçamento de JavaScript, INV-023).

## Consequências

- Um novo vetor de ataque vira um caso no corpus de teste e uma linha na lista, não um remendo de regex.
- O sanitizador é uma barreira, não a única: o executor (M3) o roda de novo antes de escrever, e a verificação pós-escrita relê o que a Shopify guardou.
- `parse5` entra como dependência fixada, com a política de atualização do Renovate.
