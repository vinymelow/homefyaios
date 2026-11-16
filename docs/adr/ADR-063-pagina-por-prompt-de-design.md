# ADR-063 — A camada visual da página nasce de um prompt de design; a página aprovada do Curlify é o mestre

- **Status:** Aceita
- **Origem:** o dono testou em 16/11/2026 um método novo (um prompt de design por produto, construído no Claude Design) com o Curlify, aprovou o resultado ("queremos que atue assim") e pediu que vire a base dos próximos produtos. RECONCILIATION G-228, G-229, Q-32. ADR-060, ADR-061, ADR-062; INV-001, INV-004, INV-005, INV-011.
- **Data:** 2026-11-16

## Contexto

O construtor A4 monta a descrição em marcação com estilo inline (ADR-061). O teto disso ficou claro nos testes do Musclefy: o dono achou a página amadora duas vezes e não gostou do primeiro template de tema. A página feita pelo Claude Design a partir de um prompt estruturado ficou no nível que ele quer: 15 blocos independentes, sistema de cores e de movimento, e um protocolo de marcadores para tudo o que ainda não é fato.

## Decisão

1. **Mestre.** A página aprovada do Curlify é o mestre de design: os 15 blocos, os tokens, o movimento e o protocolo de marcadores estão em `knowledge/frameworks/pdp-design-master.md`; o arquivo original fica em `docs/formacoes/referencias/`.
2. **O prompt de design é o novo artefato do A4.** O prompt aprovado virou molde com lacunas (`knowledge/frameworks/pdp-design-prompt.md`): a parte fixa não muda; as lacunas vêm dos fatos (A1), da cópia (A3) e do kit de imagens. Lacuna sem fato vira marcador visível, nunca valor inventado. Na app, o A4 entrega um brief validado por schema e o código monta o texto do prompt (INV-005): contrato e ligação são os tickets T-1511 e T-1512.
3. **Quem leva o prompt à ferramenta.** O dono cola no Claude Design e devolve o HTML (caminho A, já funciona). Em paralelo testa-se o mesmo prompt pela API, lado a lado (caminho B, T-1513); só vira automático se ficar tão bom quanto. **Nunca um navegador automatizado na conta do Claude do dono** (G-228: termos de consumidor da Anthropic, credenciais, fragilidade).
4. **O HTML aprovado vira seções do tema**, num rascunho, pelo modo manual (`clone-page-to-theme`, com a nossa própria página como fonte), ligado aos dados reais da loja (preço, variantes, carrinho). A descrição do produto fica curta e factual.
5. **Marcadores.** Nenhuma página vai ao ar com valor de amostra: cada `data-ph` é trocado por valor real com fonte, ou o elemento sai. Avaliações, nota, garantia e prazo de entrega de amostra nunca chegam ao cliente. O Auditor (A5) passa a conferir isso na página do tema (T-1514).
6. **O que sai de cena.** O template de tema do Musclefy (rascunho de 15/11) fica arquivado como experiência; `product-page-base.md` continua como vocabulário e kit de imagens. O `render_page` continua existindo para a descrição factual.

## O que NÃO está provado

- Só um produto (Curlify) passou pelo método, e a página aprovada ainda tem valores de amostra.
- O caminho pela API não foi testado.
- A conversão do HTML em seções do tema não foi feita; o tema da loja é antigo (Online Store 1.0).
- O contrato do brief e a ligação ao pipeline não existem ainda.

## Reversão

`git revert`: saem os dois arquivos de conhecimento, a referência e esta ADR; o `prompts.lock.json` volta junto. Não há migração.
