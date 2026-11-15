# Checklist do tema da loja (WAREHOUSE)

Para: o dono. Quando: uma vez agora, e de novo a cada mudança de tema. Tempo: uns 15 minutos.
Fundamento: ADR-060; `docs/formacoes/2026-11-15-a4-pagina-de-produto-que-converte.md`, seção 8.

**Por que é sua.** O tema e as apps são seus: nenhum agente os altera. O A4 só escreve a descrição do produto. O que estiver faltando no tema ele **relata** (aba Página do produto, "O que falta no tema da loja"), mas só depois de você conferir.

## Como conferir

1. Abra na loja uma página de produto que já tenha a descrição nova do A4.
2. Confira os 9 pontos abaixo. Para simular outras telas: zoom do navegador (Cmd ou Ctrl com + e −) e o modo de dispositivo (F12).
3. Me diga o resultado de cada ponto (ok ou falta). Eu marco em `knowledge/ops/theme-checklist.yaml`.

## Os 9 pontos

| # | Ponto | Erro da aula |
| --- | --- | --- |
| 1 | **Desktop (1280 e 1440 px):** imagem principal, título, estrelas, preço e botão aparecem sem rolar | 1 |
| 2 | **Portátil e tablet (1024 e 768 px):** imagem, título, preço e botão sem rolar | 1 |
| 3 | **Nada alto acima do produto:** barra de anúncio, banner ou cabeçalho que empurre o produto para baixo | 1 |
| 4 | **Navegação:** menu simples; breadcrumbs ligados se houver muitas coleções; conta, busca e carrinho à direita | 2 |
| 5 | **Celular (375 px):** imagem, título e preço na primeira tela | 4 |
| 6 | **Botão de comprar fixo no celular**, numa cor que nada mais na página usa | 7 |
| 7 | **Galeria no celular:** pontos em vez de miniaturas, e a ponta da imagem seguinte visível | 4 |
| 8 | **Abaixo do botão:** prazo de entrega e até 3 selos de confiança, todos verdadeiros; gavetas para detalhes e devoluções | 8 |
| 9 | **Navegadores:** a página abre igual no Chrome e no Safari do iPhone | 9 |

## Regras dos selos (ponto 8)

Só entra o que é verdade e tem fonte:

- **Frete grátis:** só se a política de frete o der para aquele produto.
- **Prazo:** a faixa mais lenta do fornecedor, nunca a mais rápida.
- **Devolução:** as palavras da política. Sem "sem perguntas" se a política tem condições.
- **Estrelas:** só avaliações reais da app. Produto sem avaliação não mostra estrela.
- **Prêmio, certificado, teste:** só com o documento do fornecedor guardado.

## O que acontece depois

- Ponto marcado **falta**: o A4 passa a relatar na aba Página de cada produto, com o efeito para o comprador.
- Ponto **ok**: nada aparece.
- Ponto **não conferido**: nada aparece (o agente não relata o que ninguém mediu).
