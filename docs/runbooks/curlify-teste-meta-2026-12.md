# Curlify: primeiro teste na Meta (modo manual)

16/12/2026. Saída do A7 (plano) e do A6 (criativos), pedida pelo dono. Fundamento: `docs/auditoria/2026-12-16-auditoria-operador.md` §4, §8, §9 e §10. **Nada foi gerado, publicado nem criado na Meta.** Os criativos ainda não passaram pelo Auditor (A5).

## 1. Estado: falta dado, não ativar ainda

| O que trava | Quem resolve |
| --- | --- |
| Nenhum criativo auditado | você produz (§3), o A5 audita |
| Pixel nunca recebeu evento | você liga só o "Dados da Homefy" e faz uma compra de teste |
| Taxa do euro por definir | você, no Painel |
| Página com preço "de" US$ 99, avaliações, garantia e prazo de exemplo | conferir a página ao vivo e limpar **antes** do teste |
| Taxa de pagamento e reembolsos por confirmar | você, na fatura da Shopify |
| Página do Facebook e Instagram dos anúncios | você diz quais são |

## 2. O teste (regras do dono de 16/12)

- Conta **1407258719146979** ("CT1 - HOMEFY"). Conferir o número antes de cada criação: o conector vê contas de outros clientes.
- `HF_TEST_202612` (vendas, ABO) com 2 conjuntos, `curlify_c1` e `curlify_c2`: público amplo EUA 18+, otimização para compra, **US$ 15 por dia cada**. `HF_SCALE_202612` criada vazia. Tudo pausado.
- Início à meia-noite de Denver (07:00 UTC), 5 dias, veredito na manhã do 6º. Nenhuma edição no meio.
- Valores em euro: só com a sua taxa.

| Resultado por conceito (US$ 75) | O que acontece |
| --- | --- |
| Gasto de US$ 30,48 sem compra na Shopify | pausar o conjunto (cai no dia 3) |
| Depois de US$ 45,72 gastos, CPA acima de US$ 19,81 | pausar |
| 10 compras ou mais (CPA até US$ 8), em 3 dias ou mais | candidato a escalar |
| 5 a 9 compras (CPA de 8 a 15) | repetir a rodada a US$ 49,90 |
| 4 ou menos, ou nenhuma | largar |

- Freio: US$ 150 na rodada. A Meta pode gastar acima do orçamento diário num dia; conferir todo dia.
- O teste dá **direção**, não prova. Comparar os dois conceitos só com 5 compras ou mais no total e vantagem clara (5-0, 7-1, 9-1).
- Se começar depois de 19/12 a janela cai na semana do Natal: o resultado vale só para esse período.

## 3. Os criativos: 2 conceitos × 3 ganchos

**Fatos usados:** sem fio; 6 níveis de calor, 150-200 °C (302-392 °F); carga USB-C; White, Black e Rosé; "press one button… draws your hair in, warms it and lets go of a finished curl"; até 60 minutos por carga.

**Fora de todos:** preço, US$ 99, avaliações, "salon-quality", "seconds", garantia, prazo, Natal, presente, urgência, oferta.

| | c1 "Watch it curl" | c2 "Curls without the cord" (a aposta) |
| --- | --- | --- |
| Ângulo | o aparelho faz o enrolar sozinho | liberdade do sem fio |
| Público | quem sofre para fazer cachos | quem já usa modelador com fio |
| Formato | demonstração muda, sem rosto | explicação com contraste fio × sem fio |
| Cenário | bancada do banheiro, manhã | canto da sala, espelho de chão, mala aberta |
| Prova | demonstração ao vivo e níveis de calor | cartão de dados: sem fio, 60 min, USB-C |
| Cor | White | Rosé |

### c1 — Watch it curl

| Anúncio | Imagem | Texto na tela |
| --- | --- | --- |
| `curlify_c1_h1_v1` | macro: uma mecha entra na fenda em V, polegar no botão | "Watch it curl itself." |
| `curlify_c1_h2_v1` | duas mãos torcem uma mecha nos dedos; o modelador branco em pé à direita | "Winding every curl by hand?" |
| `curlify_c1_h3_v1` | modelador em ângulo, visor e botões para a câmera, dedo perto do botão | "Press one button." (linha de apoio: "6 heat levels: 302-392 °F (150-200 °C).") |

- **Título:** "Curls that do themselves."
- **Texto principal:** "Press one button. Curlify draws your hair in, warms it and lets go of a finished curl. Cordless, with 6 heat levels in White, Black or Rosé."
- **Botão:** Shop now.
- **Corpo em vídeo (20 s, sem fala):** gancho 0-3 s → prende o resto do cabelo, sobra uma mecha ("One section at a time.") → a mecha entra e sai um cacho pronto, sem corte para a cabeça toda ("Draws in. Warms. Lets go.") → polegar passa pelos níveis, sem cabo ("6 heat levels", "302-392 °F (150-200 °C)") → modelador em pé na bancada, cartão final ("Curls that do themselves." / "Curlify · White · Black · Rosé").

### c2 — Curls without the cord

| Anúncio | Imagem | Texto na tela |
| --- | --- | --- |
| `curlify_c2_h1_v1` | modelador rosé em pé na mão, ao lado da cabeça, nenhum fio | "Curls without the cord." |
| `curlify_c2_h2_v1` | mala de fim de semana aberta no sofá, modelador ao lado, mulher de costas a fechar a mala | "Packing for the weekend?" |
| `curlify_c2_h3_v1` | mulher de costas no espelho de chão com o modelador; tomada ao fundo, longe, sem fio nem plugue | "Outlet too far from the mirror?" |

- **Título:** "Cordless curls that do themselves."
- **Texto principal:** "A cord only reaches so far. Curlify is cordless: charge it over USB-C, then curl for up to 60 minutes. 6 heat levels, 3 colors."
- **Botão:** Shop now.
- **Corpo em vídeo (20 s, uma voz, sem primeira pessoa):** gancho → modelador genérico com fio que não chega ao espelho ("A cord only reaches so far.") → "Meet Curlify. Press one button. It draws your hair in." → o modelador entra na mala ("Cordless. Up to 60 minutes per charge.", "USB-C charging") → "Shop Curlify at Homefy."
- **Cenário B (para as imagens do c2):** canto de sala num apartamento dos EUA, à tarde; espelho de chão encostado numa parede branca quente, sofá de linho, mala de lona aberta com um lenço verde-sálvia, copo de água a meio, livro virado para baixo, manta amarrotada. Luz, câmera, paleta e pessoa como no `nb3-curlify.md`. Rosto não aparece.

## 4. Como produzir

**Recomendado: imagens estáticas 4:5** (Nano Banana 3, no Gemini ou AI Studio).

- Prompt = TRAVA DO PRODUTO + cenário + cena do anúncio + título + fecho, tudo de `nb3-curlify.md` e `nb3-estaticos.md`. Dois candidatos por anúncio.
- Foto de referência da cor certa (White no c1, Rosé no c2) mais uma de detalhe. Nunca foto do fornecedor com rosto.
- Versão 9:16: estender o fundo, não esticar o produto.
- Rótulo de IA ligado na Meta.
- Porquê: não depende de licença de vídeo, não inventa como o aparelho se mexe, e cabe num início a 19/12.

**Vídeo só se as três forem verdade:** licença comercial confirmada; existe um clipe real do aparelho a enrolar cabelo; apresentadora de IA e tempo de rosto aprovados por você (Q-33). No Dreamina, antes de 27/12.

- Não misturar imagem e vídeo dentro do teste. Não acrescentar anúncio depois de começar.
- A linha "carrega o telemóvel" ficou de fora até o A5 a conferir.

## 5. O que o A5 confere

- Os 7 itens da lista do produto, imagem a imagem; Rosé contra a foto rosé; nenhum fio no produto.
- Nenhuma palavra das listas proibidas; nada de garantia, prazo ou oferta.
- A página ao vivo diz o mesmo que os anúncios: mesmo produto, mesmo preço, sem US$ 99 nem avaliações de exemplo.
- Os dois conceitos continuam distintos em imagem estática.
- "Sem tomada" não engana: o texto diz que carrega antes.

## 6. Ordem

1. Decidir: imagens (recomendado) ou vídeo.
2. Produzir as 6 peças.
3. A5 audita.
4. Pixel provado, página limpa, taxa do euro definida.
5. A7 escreve o plano final com as 6 peças.
6. Você cria pausado, confere e ativa à meia-noite de Denver.

## 7. Decisão do dono (16/12, noite): 6 conjuntos de €5

Substitui a estrutura do §2 (2 conjuntos de US$ 15) e os conceitos do §3 como plano de produção. O resto do §2 (conta, tudo pausado, início à meia-noite de Denver, 5 dias, sem edição no meio) continua.

**Método do dono** (experiência própria, mais de R$ 100 mil investidos em anúncio):

- Campanha de **€30 por dia**, 6 conjuntos de **€5 por dia**.
- Cada conjunto com **1 a 3 interesses** e criativo UGC no cenário que esse público frequenta.
- O CPA lê-se **na campanha inteira**, não por conjunto: €30 por dia com CPA de 8 dá 3 a 4 vendas por dia.
- Quando um público responde: mais criativos falando direto com ele, depois subir orçamento, depois subir o preço.

| Conjunto | Vídeos (2 por conjunto, `curlify-ugc-12-videos.md`) | Interesses (sugestão; conferir os nomes no Gerenciador) |
| --- | --- | --- |
| `curlify_wedding` | 1 noiva antes do altar, 2 convidada no jardim | casamentos, noivas |
| `curlify_date` | 3 cinema antes do encontro, 4 varanda de casa | encontros, cinema, restaurantes |
| `curlify_family` | 5 supermercado, 6 lateral do campo de futebol | casadas, mães |
| `curlify_travel` | 7 carro com o marido a conduzir, 8 portão de embarque | viagem, viagens de carro |
| `curlify_work` | 9 mesa do escritório, 10 café antes da entrevista | carreira |
| `curlify_active` | 11 tapete de ioga, 12 camping | ioga, fitness, camping |

Versão 2 de 16/12: cada vídeo é um momento de vida diferente (pedido do dono); os conjuntos anteriores (travel, camp, gym, office, mall, car) e os roteiros V1 a V6 ficam no histórico do git.

**Leitura em dois níveis** (proposta do agente de código, aguarda o sim do dono):

- Campanha (5 dias, €150): decide o produto, com as mesmas faixas do §2 lidas no total.
- Conjunto (€25 em 5 dias): não junta compras para comparar; lê-se por CTR, custo por carrinho e retenção dos 3 primeiros segundos.
- A regra "US$ 30,48 sem compra pausa o conjunto" deixa de servir: nenhum conjunto gasta isso. **Regra do dono (16/12):** conjunto com **2 dias sem adição ao carrinho** é pausado (cerca de €10 gastos). Pausar, nunca apagar. Os €5 vão para um **conjunto novo com outro interesse** (nasce pausado, o dono ativa), com o seu próprio relógio de 2 dias; o total da campanha fica em €30 por dia. O conjunto novo leva **vídeo novo** (o dono aceita não separar interesse de criativo).
- **2 criativos por conjunto** (pedido do dono, 16/12): o criativo 1 são os roteiros V1 a V6; o criativo 2 vem de uma segunda rodada do A6, um por conjunto.

**Em aberto:** taxa do euro (`ads.fx.eur_usd_milli`; €30 por dia é mais que os US$ 30 de Q-40a); licença comercial do Dreamina; sim do dono à apresentadora de IA (Q-33); demo do cacho é simulada por IA; os 6 vídeos ainda não passaram pelo A5.
