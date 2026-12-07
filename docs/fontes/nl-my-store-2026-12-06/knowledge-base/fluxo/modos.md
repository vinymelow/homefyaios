---
doc: fluxo/modos.md
versao: 1.1
data: 04/12/2026
dono: Claude (propõe) · Vinycius (aprova)
revisao: quando um modo falhar duas vezes ou o Vinycius mudar a forma de pedir
---

# Modos de trabalho

Cada pedido escolhe um modo. Todos os modos passam pelos mesmos portões (P0 a P5, em `qa/checklist.md`). Se o pedido não deixar claro o modo, o Claude escolhe o mais provável e diz qual escolheu na linha de estado.

## Linha de estado (topo de cada resposta)

`Resposta N de 2 · modo · campanha · envio (data) · template · próximo: …`

Exemplo: `Resposta 1 de 2 · M1 · Fridge organizers · envio 12/12 · HT3 Coleção · próximo: imagens e OK no copy`

## Escolher o modo

| O Vinycius manda… | Modo |
| --- | --- |
| Brief, link de produto ou coleção, tema e data | M1 |
| Um hero já feito + tema | M2 |
| "Muda o preço / a imagem / o link / esta frase" num email existente | M3 |
| A mesma mudança para vários emails | M4 |
| Uma série com regras próprias (Black Friday, Natal, Dia da Mãe) | M5 |
| "Atualiza a KB" ou fim do chat | M6 |

## M1 · Do brief à newsletter (o normal)

**Entrada mínima:** tema ou produto, objetivo, data de envio. O resto o Claude lê sozinho (Shopify, site, KB).

**Resposta 1 (ficha):**
1. Ficha da campanha: objetivo, categoria HC e template HT (`biblioteca/categorias.md`), público (`envio/audiencias.md` §4), tom, fontes lidas com data, contradições com o local exato.
2. Lista de blocos HB, de cima para baixo (`biblioteca/templates.json`; opcionais incluídos ou não, e porquê).
3. Três direções de hero, cada uma com a variante (`foto` ou `composto`), prompt de imagem e origem prevista (Shopify, fornecedor, foto real; IA só para cenários).
4. Copy em inglês dos EUA, bloco a bloco, cada frase com a fonte: [BRIEF], [SITE], [SHOPIFY], [VINYCIUS], [ADAPTADO], [NOVO].
5. Lista única do que falta (ficheiro, tamanho, bloco de destino).
6. Uma pergunta, com recomendação.

**Mensagem 2 do Vinycius:** imagens, dados e correções, ou "OK".

**Resposta 2 (entrega):** HTML gerado com `biblioteca/gerador/` (dados do email por bloco + `montar_templates.py`; hero `composto` com `compor_hero.py`), render 600 e 375 px, assets, tabela de QA com evidência, nota de aprovação (produtos, preços e data da leitura) e a linha proposta para `registo/envios.md`.

**Atalho:** se a mensagem 1 já traz tudo, uma só resposta, com a nota "copy sem revisão".

Exemplo de copy na resposta 1:
- Subject: `Your fridge, finally organized` [NOVO]
- Preview: `Stackable boxes, free shipping on orders over $19.99.` [ADAPTADO · envio/configuracao.md]
- Hero: `Make clutter disappear` [NOVO]

## M2 · Corpo com hero pronto

**Entrada:** o hero (imagem final ou link) + tema. **Saída:** ficha curta, blocos, copy com fonte, HTML do corpo, QA e nota.

Regras: o hero não se altera (nem recorte nem texto), a não ser a pedido. O Claude lê a origem e os metadados da imagem (P2); se parecer gerada por IA e mostrar o produto ou uma pessoa, para e pergunta.

## M3 · Edição pontual

**Entrada:** o email (ficheiro ou rascunho no Klaviyo) + a mudança. **Saída:** só a mudança feita, relida, com o antes e o depois.

Regras: muda o mínimo. Se a mudança tocar preço, link ou oferta, relê a fonte (P1) e refaz os itens de QA afetados. Se tocar o layout de um bloco, muda o bloco no gerador e regenera (D30). Um email aprovado volta ao estado "Pronta para revisão" até novo OK. No Klaviyo, só se edita o template ligado à campanha, só em rascunho e depois de reler a versão atual.

## M4 · Lote

**Entrada:** o critério + a lista de emails. **Saída:** piloto, aprovação, depois o resto, e um relatório com uma linha por email (OK, falha, motivo).

Regras: o piloto é 1 email; nada avança sem o OK nele. Se usar agentes em paralelo, cada um recebe o checklist inteiro no próprio pedido. Em erro de escrita, para à 1.ª falha e lista o que existe antes de repetir.

## M5 · Campanha sazonal

**Entrada:** plano da campanha (datas, oferta real, produtos). **Saída:** pasta `campanhas/<nome>/` criada no início com `regras.md` (oferta, datas, tom, exceções) e, no fim, uma retrospetiva de uma página e o arquivo em `arquivo/`.

Regras: as regras da campanha valem só dentro dela e nunca entram no núcleo. Prazos e ofertas só se forem reais e lidos na loja; nada de contadores nem "ends tonight" sem prazo real. Tag de época (`epoca-…`) criada no início (`envio/tags.md`).

## M6 · Consolidar

**Quando:** no fim de cada chat ou quando o Vinycius pede "atualiza a KB".
**Saída:** lista de mudanças propostas, doc a doc, e as linhas para `registo/decisoes.md`. Nada muda sem OK; depois de mudar, o Claude diz que docs mudaram.

## Flows

Os flows (índice em `biblioteca/flows.md`, detalhe na pasta de cada flow) seguem o M1 por email do flow, com uma diferença: o copy não pode depender de datas, preços ou stock fixos. Preço e produto vêm de variáveis do Klaviyo (`biblioteca/blocos.md` §4).

## O que o Claude decide sozinho e o que pede

| Decide sozinho | Pede OK |
| --- | --- |
| Escolha de blocos e ordem dentro do template | Copy final |
| Curadoria de imagens dentro do lote enviado | Qualquer escrita no Klaviyo ou no Shopify |
| Divisão de linhas e pequenos ajustes de layout | Mudanças em docs da KB e no gerador |
| Qual modo usar (e diz qual) | Tudo o que não se desfaz |

Agendar e enviar é sempre do Vinycius (P5).
