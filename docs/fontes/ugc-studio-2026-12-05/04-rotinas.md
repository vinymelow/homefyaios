# Rotinas

Sete rotinas cobrem o ciclo: pesquisa, guião, produção, acabamento, teste, leitura de resultados e higiene da loja. As que não gastam dinheiro podem correr agendadas. Tudo o que gasta créditos, publica ou mexe em orçamento para e espera por um sim.

| # | Rotina | Quando | Gasta | Para à espera de |
| --- | --- | --- | --- | --- |
| 1 | Radar de hooks | Segunda-feira | Nada | Nada |
| 2 | Lote de guiões | Segunda-feira, depois do radar | Nada | Escolha dos guiões |
| 3 | Produção | Quando há guiões aprovados | Créditos Picsart | Ator, custo, vídeo final |
| 4 | Acabamento | Depois de cada vídeo aprovado | Pouco ou nada | Revisão das legendas |
| 5 | Subida para teste | Quando há um lote acabado | Nada (campanha pausada) | Ativação e orçamento |
| 6 | Leitura de resultados | Terça e sexta, com anúncios ativos | Nada | Qualquer mudança de orçamento |
| 7 | Higiene da loja | Segunda-feira | Nada | Qualquer escrita na loja |

## 1. Radar de hooks

1. Para cada produto em produção, pesquisa na biblioteca de anúncios da Meta (ferramenta de pesquisa da Ad Library do conector Meta Ads) anúncios ativos da mesma categoria nos EUA.
2. Anota os formatos que se repetem: tipo de abertura, primeira frase, cenário, duração.
3. Escreve 10 hooks novos por produto, nas palavras da Homefy, sem copiar frases nem nomes de marcas concorrentes.
4. Entrega uma tabela por produto: hook, ângulo, porque deve funcionar, e marca os 3 mais fortes.

## 2. Lote de guiões

1. Lê 06-guioes-e-hooks.md e 02-produtos.md.
2. Escreve guiões de 20 segundos em inglês dos EUA, segundo a matriz de teste do 09.
3. Verifica cada guião com o script de tempo da skill: no máximo 36 palavras faladas para 20 s com 4 cortes e 3 s de silêncio.
4. Verifica cada guião contra 03-regras-de-honestidade-e-anuncios.md.
5. Entrega os guiões numa tabela e pede a escolha.

## 3. Produção

Segue a skill picsart-ugc-ads com as definições do 05:

1. Casting: gera a persona com o script da skill, passando em `--exclude` todas as tags e look_keys do 07-atores.md.
2. Imagem do ator em Seedream 5.0 Pro. Mostra-a e espera pelo sim.
3. Aloja as fotos do produto no Picsart.
4. Monta o prompt Wan 3.0 com a descrição de voz, segundo o modelo do 05.
5. Preflight, orçamento, sim, geração.
6. Verificação com o 08 antes de mostrar como pronto.

## 4. Acabamento

1. Legendas queimadas a partir da fala real (transcrição do vídeo, com o guião como texto de referência), 3 a 5 palavras de cada vez, dentro da zona segura.
2. Versão 4:5 recortada do original 9:16 para o feed.
3. Nome de ficheiro segundo o 09.
4. Linhas para o 07-atores.md e o 10-registo-de-producao.md, prontas a colar.

## 5. Subida para teste

1. Carrega os criativos numa campanha de teste na conta Meta, com a campanha pausada.
2. Um conjunto de anúncios por produto, um anúncio por criativo, o nome do ficheiro como nome do anúncio.
3. Texto do anúncio: hook, um benefício factual, chamada à ação, 3 a 5 hashtags. Sem alegações proibidas.
4. Mostra-lhe a estrutura e o orçamento proposto. Nada é ativado sem confirmação.

## 6. Leitura de resultados

1. Puxa da Meta, por anúncio: impressões, retenção aos 3 s, retenção até ao fim, CTR de link, cliques, gasto, compras.
2. Puxa da Shopify as vendas por produto no mesmo período.
3. Aplica as regras do 09: pausar, refazer com novo ator ou escalar.
4. Entrega uma tabela e uma proposta. Qualquer mudança de orçamento espera por um sim.

## 7. Higiene da loja

1. Para cada produto com anúncios ativos, verifica na Shopify: está ativo, tem stock, o preço bate com o guião, a página tem descrição.
2. Lista os problemas. Não altera nada na loja sem confirmação.
