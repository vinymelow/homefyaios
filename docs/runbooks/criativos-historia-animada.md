# Criativos de história animada (3D dramático, voxel, 2D)

30/12/2026. Pedido do dono: estudar a tendência de anúncios em história feitos por IA, ligar os produtos da Homefy a
histórias e montar personagens, cenários, roteiro e cenas. Modo manual (Fase 0). **Nada foi gerado, publicado nem
criado na Meta.** Nenhuma peça passou pelo Auditor (A5).

Fundamento: `knowledge/frameworks/ugc-video-production.md` (gramática de cena, som, ritmo), `knowledge/compliance/
ftc-endorsements-ai.md`, `knowledge/compliance/meta-ad-policies.md`, `knowledge/brand/forbidden_claims.md`,
`docs/runbooks/nb3-curlify.md` (trava do produto), `docs/runbooks/dreamina-ugc.md` (custos), e a pesquisa na web
listada no fim.

## 1. O que a pesquisa mostrou

**O formato existe e está em anúncio pago, mas a prova de venda é fraca.**

| Achado | Fonte | Confiança |
| --- | --- | --- |
| "3D estilo filme de animação", claymation, drama curto e "objeto que fala" aparecem como formatos de anúncio de IA na Meta e no TikTok em 2026 | Arcads, AI Vidia | média (blogs de fornecedor) |
| Uma contagem na Biblioteca de Anúncios (17/11/2026) achou 21 anúncios 3D de história de 7 marcas, de 1 min 07 s a 9 min 15 s, quase todos de suplemento e café | Ghostfeed, via Rend.ai | média (fonte única, vende ferramenta) |
| Estrutura comum: **um** personagem, problema, o produto chega no meio como virada, "semana 1, 2, 4", garantia, chamada | Ghostfeed | média |
| A versão "drama" costuma abrir com a personagem humilhada por aparência, idade ou peso | Ghostfeed, via AI Vidia | média |
| Anúncios que contam história foram cerca de 2x mais eficazes em mudar comportamento (≈15 mil vídeos) | Ipsos, via imprensa | média (não achei o relatório original) |
| 36% dos anúncios de apps de drama abrem no meio do conflito | AI Vidia | baixa |
| Produção: travar personagem e produto em imagens paradas, uma imagem aprovada por cena, depois animar cena a cena (5 a 8 s, uma ação e um movimento de câmera) | vários guias | alta (bate com o nosso método) |
| O visual 3D "fofo" já mostra sinais de saturação; um híbrido 2D-em-3D segura mais público fiel | uma análise | baixa |

**O que não achei:**
- Nenhum dado independente de conversão de história animada contra UGC em e-commerce.
- **Nada sobre voxel como formato de história.** Só guias de prompt e vídeos de modelagem. Você vê isso no feed;
  preciso de 2 ou 3 links seus para estudar a estrutura real.
- Regra da Meta específica para desenho animado feito por IA. O rótulo "AI info" cobre conteúdo criado ou muito
  editado por IA; pessoa fotorrealista ganha rótulo ao lado de "Patrocinado".

**Minha leitura, com números:**
- Os exemplos achados são longos (1 a 9 min) e de produto com recompra. O Curlify é compra única de US$ 54, testado
  a €5 por conjunto. História longa não cabe: proponho **30 s**, com corte de 20 s.
- A história serve para o **topo**: parar o dedo e segurar. A venda ainda precisa do produto real a funcionar. Por
  isso todo roteiro aqui fecha com imagem real do produto.
- O teste dá direção, não prova. Primeiro se lê retenção (3 s e 15 s) e clique; venda só com volume.

## 2. As peças do formato (o que você listou e o que faltava)

| Peça | O que é | Você citou? |
| --- | --- | --- |
| Personagens | 1 protagonista, no máximo 1 coadjuvante, 1 "vilão" (aqui o vilão é o incômodo, nunca uma pessoa) | sim |
| Cenários | 2 ou 3 lugares, escritos uma vez e repetidos palavra por palavra | sim |
| História e roteiro | conflito aberto → virada (o produto) → momento ganho → produto real | sim |
| Cenas | 5 a 7 cenas de 3 a 6 s | sim |
| **Gancho** | a cena 1 já abre no meio do conflito, com movimento | faltava |
| **Bíblia de estilo** | um bloco de texto que fixa o visual (3D, voxel ou 2D) em todas as cenas | faltava |
| **Trava do produto** | o produto desenhado igual ao real; a demonstração de verdade é filmagem real | faltava |
| **Narração** | uma voz, terceira pessoa, uma tomada só | faltava |
| **Som e música** | som ambiente contínuo, som do produto, música licenciada na edição | faltava |
| **Legendas** | 1 a 3 palavras por vez; a história tem de funcionar sem som | faltava |
| **Fecho real** | 5 a 6 s de produto real + cartão final com os fatos e uma chamada | faltava |
| **Universo recorrente** | a mesma personagem em vários produtos barateia e cria reconhecimento | faltava |
| **Conformidade** | rótulo de IA, sem depoimento, sem promessa de resultado | faltava |

## 3. Regras da casa que mudam o formato

O que a tendência faz e a Homefy não faz:

| A tendência | A Homefy | Regra |
| --- | --- | --- |
| Abre com humilhação por aparência, peso ou idade | Conflito vem de **tempo, presença, distância, bagunça**. Nunca do corpo | meta-ad-policies (autopercepção negativa) |
| "Semana 1, semana 4" com resultado a crescer | Mostra a **ação** do produto e o momento que ela libera. Nenhum resultado prometido | forbidden_claims §2 |
| Personagem diz "mudou a minha vida" | Narrador em terceira pessoa. Personagem nunca dá depoimento | ftc-endorsements-ai, regra 3 |
| Produto redesenhado no estilo | Produto fiel dentro do desenho, e demonstração em **imagem real** no fecho | ai-ugc-disclosure (V1) |
| Garantia e escassez no fim | Só o que estiver em `offers/active.yaml` e `guarantee.md` | forbidden_claims §4 |
| Sem rótulo | Rótulo de IA ligado na Meta e "AI-generated video" na tela | regra da casa (G-183) |

**Lacuna a decidir (não decidi por você):** o `ai-ugc-disclosure` só tem três modos (REAL_UGC, AI_PRESENTER_DEMO,
PRODUCT_DEMO). História animada de ficção não é nenhum deles. Proponho um quarto modo, `ANIMATED_STORY`, com as
regras desta seção. Se você aprovar, registro no `RECONCILIATION.md` e levo ao A5 e ao A6.

## 4. Qual estilo para qual produto

| Estilo | Força | Fraqueza | Serve para |
| --- | --- | --- | --- |
| 3D dramático | emoção no rosto, luz de cinema, o mais provado em anúncio | o mais caro; visual a saturar | histórias de pessoas (mãe e filha, avô, casal) |
| Voxel | para o dedo por ser diferente; barato de manter igual | rosto quase sem expressão; **deforma o produto** | produto de forma simples, blocos, jogo, noite com luz |
| 2D | o mais barato; aguenta narração e silêncio | menos "uau" | histórias calmas, casa, noite, rotina |

## 5. Banco de histórias (8 conceitos)

Fatos só conferidos para o Curlify. Os outros são conceito: antes de roteiro, o A1 extrai os fatos e o A5 confere.
Ficaram de fora: itens abaixo de US$ 15 (não se anunciam sozinhos), Musclefy e Sleepfy com ângulo de saúde,
HomeSpy e fechadura portátil (medo e segurança).

| # | Produto (preço na loja) | Estilo | Título | História em uma linha | Virada (o produto) |
| --- | --- | --- | --- | --- | --- |
| 1 | Curlify (US$ 54) | 3D | **Tethered** | A manhã de Maya tem o tamanho de um fio; a filha chama da sala e ela nunca chega a tempo | Sem fio: ela se arruma no chão da sala, ao lado da filha |
| 2 | Octoplush 130 cm (US$ 108) | 3D | **Two Faces** | O pai viaja a trabalho; a menina vira o polvo para o lado triste na janela | Ele volta e encontra o polvo virado; desvira junto com ela |
| 3 | LiftPro Mover Rollers (US$ 39) | 3D | **The Armchair** | Um viúvo quer levar a poltrona da esposa para a janela onde ela lia; sozinho não consegue | A neta traz os rolos; a poltrona desliza até a luz |
| 4 | Glowfy Ball (US$ 60) | Voxel | **Last Light** | O irmão mais velho vai embora para a faculdade; o caçula fica sozinho na quadra ao anoitecer | A bola que ele deixou acende sob o farol do carro que parte |
| 5 | Puzzles Europe Famous Buildings (US$ 25) | Voxel | **The Trip We Never Took** | Avô e neto planejaram uma viagem que não aconteceu | Montam o monumento peça a peça na mesa da cozinha |
| 6 | Fridge Storage Rack (US$ 26) | Voxel ou 3D | **Back Row** | Um iogurte esquecido no fundo da geladeira vê todos serem escolhidos menos ele ("objeto que fala") | A prateleira desliza; o fundo vem para a frente |
| 7 | Crystal Lampfy (US$ 38) | 2D | **First Night** | Primeira noite numa cidade nova; apartamento vazio, caixas fechadas | Ela acende a lâmpada; o canto vira casa |
| 8 | Microfiber Dress Towel (US$ 44) | 2D | **Door Bell** | A campainha toca sempre no pior segundo do banho (comédia, não drama) | A toalha-vestido com alças: mãos livres para abrir a porta |

Universo recorrente: **Maya** (1) pode ser a moradora do 7 e a do 8. Uma personagem aprovada serve três produtos.

## 6. Piloto completo: Curlify, "Tethered"

**Fatos usados (da loja, os mesmos do teste de 16/12):** sem fio; um botão puxa a mecha, aquece e solta; 6 níveis de
calor, 302-392 °F (150-200 °C); carga USB-C; até 60 minutos por carga; White, Black e Rosé.

**Fora:** preço, "de US$ 99", avaliações, "salon-quality", "in seconds", garantia, prazo, oferta, antes e depois da
cabeça toda.

### 6.1 Ideia

- **Tema:** estar presente. O fio decide onde ela fica.
- **Vilão:** o fio (um objeto), nunca uma pessoa nem a aparência dela.
- **Público:** mulheres 24-55, EUA, Reino Unido e Canadá (o do teste atual).
- **Modo:** `ANIMATED_STORY` (proposto), narradora em terceira pessoa, `ai_disclosure = true`.

### 6.2 Personagens

| | Maya | Lily | O fio |
| --- | --- | --- | --- |
| Papel | protagonista | o que está em jogo | vilão |
| Idade | 34 | 6 | - |
| Aparência | cabelo castanho ondulado até o meio das costas, pele morena clara, olhos castanhos, sardas leves | cachos castanhos curtos num rabo de lado, falta um dente da frente | cabo preto grosso e espiralado, de um modelador genérico cinza, sem marca |
| Roupa (sempre igual) | suéter de tricô aveia, jeans claro, meias brancas | pijama amarelo-manteiga com estrelas brancas | - |
| Traço | apressada, carinhosa, cansada sem drama | paciente até deixar de ser | estica, treme, puxa de volta |
| Objeto | Curlify Rosé | torre de blocos de madeira; boneca de pano e escovinha de brinquedo | tomada branca ao lado do espelho |
| Limite | não fala; não tem rosto fotorrealista | **nunca toca no aparelho**; fica a um braço de distância | sem faísca, sem perigo |

### 6.3 Cenários

| Lugar | Descrição fixa |
| --- | --- |
| A. Banheiro | pequeno, azulejo branco, bancada de quartzo branco quente, espelho redondo, toalha verde-sálvia dobrada, **uma** tomada ao lado do espelho; porta aberta à direita dá para o corredor |
| B. Corredor | 3 metros, piso de madeira clara, tapete listrado; no fundo vê-se a sala |
| C. Sala | manhã, sol baixo pela janela à esquerda, tapete creme, sofá de linho, blocos de madeira espalhados, sem tomada à vista |

Luz: manhã quente. Paleta: branco quente, sálvia, aveia; o rosé do produto é a única cor forte. A partir da cena 4 a
luz abre e esquenta.

### 6.4 Roteiro (30 s, 9:16)

Narradora: mulher americana, cerca de 35 anos, calma, próxima, sem tom de anúncio. 51 palavras (cabe em 30 s a 2,4
palavras por segundo, com pausas). Uma tomada só para a narração inteira.

| # | Tempo | Lugar | Imagem | Narração (inglês) | Texto na tela | Som |
| --- | --- | --- | --- | --- | --- | --- |
| 1 Gancho | 0-3 | A | Close no fio que estica de repente e treme. Maya, a meio passo para a porta, é travada, modelador genérico na mão. Fora de quadro, Lily: "Mom! Come see!" | "Maya's mornings were exactly one cord long." | "One cord long." | fio a esticar, voz da criança ao longe |
| 2 Problema | 3-7 | A→C | Por cima do ombro de Maya, pela porta: na sala, a torre de Lily balança e cai. Maya inclina-se até onde o fio deixa | "Everything worth seeing happened just out of reach." | "Just out of reach." | blocos a cair |
| 3 Custo | 7-11 | B | Lily no fim do corredor, de costas, baixa os ombros e vai embora. Corte para Maya no espelho, olhar para o lado | "And six-year-olds don't wait." | "They don't wait." | passos pequenos, silêncio |
| 4 Virada | 11-14 | A | A mão de Maya tira a tomada; o fio cai mole numa gaveta. Na bancada, em pé, o Curlify Rosé. A luz abre | "So she cut the cord." | "So she cut the cord." | clique da tomada, a música vira |
| 5 Produto | 14-20 | C | Maya sentada no tapete ao lado de Lily. Polegar num botão; uma mecha entra no entalhe em V e sai enrolada. Lily imita na boneca com a escovinha | "Curlify is cordless. One button draws the hair in, warms it, and lets go." | "Cordless." → "One button." | zumbido leve do aparelho |
| 6 Momento | 20-24 | C | Lily ergue a torre refeita. Desta vez Maya está ali; as duas riem. Segurar 1,5 s | "This morning, she didn't miss a thing." | "Didn't miss a thing." | riso, música abre |
| 7 Fecho real | 24-30 | real | **Imagem real**: o aparelho a enrolar uma mecha (3 s), depois cartão final | "Curlify. Curls without the cord." | "Curlify · Cordless · 6 heat levels · USB-C · Up to 60 min per charge" / "Shop Curlify at Homefy" | música resolve |

"AI-generated video" no canto, do primeiro ao último segundo das cenas 1 a 6.

**Corte de 20 s:** cenas 1 (3 s), 3 (3 s), 4 (3 s), 5 (5 s), 7 (6 s). Narração: linhas 1, 3, 4, 5 e 7 (36 palavras).

### 6.5 Três ganchos (trocam só a cena 1)

| Gancho | Tipo | Imagem do segundo 0 | Linha |
| --- | --- | --- | --- |
| H1 (padrão) | surpresa visual | o fio estica e trava Maya | "Maya's mornings were exactly one cord long." |
| H2 | pergunta | o espelho com Maya; atrás, pela porta, Lily a acenar fora de foco | "Why does the mirror get the best part of the morning?" |
| H3 | afirmação | de cima: o fio desenha no chão um semicírculo, o único lugar onde Maya pode pisar | "The cord decides where she stands." |

### 6.6 Bíblia de estilo (colar no início de todo prompt)

Mesma história nos três estilos. Só este bloco muda.

**3D dramático**
```
STYLE BIBLE (identical in every image and clip):
Stylized 3D animated feature-film look: soft rounded character proportions, large expressive eyes, detailed hair
strands and knit fibers, subsurface skin shading. Cinematic lighting: warm morning key light from the left, soft
volumetric haze, gentle rim light, shallow depth of field, 35mm lens feel. Muted warm palette: warm white, sage,
oatmeal; the rose product is the only saturated color. Emotional, quiet, grounded. Original characters only: not in
the style of any studio, film or existing character. No text, no logos, no watermarks in the image.
```

**Voxel**
```
STYLE BIBLE (identical in every image and clip):
Voxel art diorama: the whole world is built from small cubic blocks, about 24 blocks tall for an adult. Blocky
characters with simple two-block eyes; emotion is carried by posture, head tilt and lighting, not facial detail.
Tilt-shift miniature look, soft global illumination, warm morning light from the left, gentle ambient occlusion
between blocks. Palette: warm white, sage, oatmeal; rose is the only saturated color. Original design: not in the
style of any existing game or brand. No text, no logos, no watermarks in the image.
```

**2D**
```
STYLE BIBLE (identical in every image and clip):
Hand-drawn 2D animation look: clean confident line art, flat color with soft gouache texture, simple shapes, limited
palette of warm white, sage, oatmeal and one rose accent. Painted backgrounds with visible brush grain, soft morning
light from the left as flat shapes of warm color. Subtle, restrained character animation. Original characters only:
not in the style of any studio, film or existing character. No text, no logos, no watermarks in the image.
```

### 6.7 Trava do produto na história

Colar depois da bíblia de estilo, com a foto `files/rose-curly.png` anexada (base em `nb3-curlify.md`):

```
PRODUCT LOCK (highest priority):
The pink device is the exact cordless hair curler in the attached reference photo, drawn in the scene's style but
with its real design unchanged: one upright cylindrical handheld body with rounded ends, the V-shaped notch with a
narrow dark slot at the top, glossy rose shell, metallic accent rings, diamond-quilted texture on the lower half,
the same small display and buttons in the same places. No cord, no cable, no plug, no stand, no barrel, no clamp.
Do not turn it into a curling wand or iron. No logo or text on it. Correct size in an adult hand.
If the style conflicts with the product's shape, keep the product's shape.
```

**Voxel:** o estilo de blocos apaga o entalhe e a textura. No voxel o produto aparece só de longe na cena 4 (em pé na
bancada) e a cena 5 é mais curta (4 s); o fecho real sobe para 8 s.

### 6.8 Prompts das fichas (imagem parada, uma vez por estilo)

```
[STYLE BIBLE]
Character sheet, plain light-grey background, even neutral light: MAYA, a 34-year-old woman, wavy brown hair to the
middle of her back, light olive skin, brown eyes, faint freckles, oatmeal knit sweater, light blue jeans, white
socks. Four views of the same character in one image: front, three-quarter, side, back. Full body, neutral standing
pose, same outfit in every view. Then two expression close-ups: a rushed half-smile, and a quiet guilty glance to
the side.
```

```
[STYLE BIBLE]
Character sheet, plain light-grey background, even neutral light: LILY, a 6-year-old girl, short brown curls in a
side ponytail, one missing front tooth, butter-yellow pajamas with small white stars, bare feet. Four views of the
same character in one image: front, three-quarter, side, back. Full body, same outfit in every view. Then two
expression close-ups: excited and calling out, and shoulders dropped, looking away.
```

```
[STYLE BIBLE]
Three empty location plates, no people, same morning light from the left:
A. small white-tiled bathroom, warm white quartz counter, round mirror, folded sage-green towel, a single white wall
outlet beside the mirror, open door on the right leading to a hallway.
B. short hallway, pale wood floor, striped runner rug, a living room visible at the far end.
C. living room, low morning sun through a window on the left, cream rug, linen sofa, scattered plain wooden blocks.
```

### 6.9 Prompts por cena (imagem-chave, depois vídeo)

Em todos: `[STYLE BIBLE]` + fichas da Maya e da Lily anexadas + placa do lugar. Vídeo: 9:16, sem fala nas cenas 2 a 6
(a narração entra na edição), **uma ação e um movimento de câmera por clipe**.

| Cena | Imagem-chave | Movimento (vídeo) |
| --- | --- | --- |
| 1 | `Bathroom A. Extreme close-up of a thick black coiled power cord pulled tight from a wall outlet, vibrating. Behind it, out of focus, Maya mid-step toward the open door, stopped, a plain grey unbranded curling iron in her hand.` | `The cord snaps taut and quivers. Maya is tugged half a step back. Static camera, tiny handheld drift. A child's voice from another room calls: "Mom! Come see!" Sound: cord stretching.` |
| 2 | `Over Maya's shoulder from Bathroom A through the doorway and Hallway B into Living room C: far away, Lily beside a tall wobbling tower of wooden blocks. Maya leans toward the door; the black cord behind her is stretched straight.` | `The block tower sways and falls. Maya leans as far as the cord allows, then stops. Slow push-in toward the doorway. Sound: wooden blocks tumbling.` |
| 3 | `Hallway B, seen from the bathroom door: Lily at the far end, back to camera, shoulders dropped, a single wooden block in her hand.` | `Lily lowers the block, turns and walks out of frame. Static camera. Sound: small bare footsteps, then quiet.` |
| 4 | `[PRODUCT LOCK] Bathroom A, counter level. Maya's hand pulls the grey iron's plug from the outlet; the black cord hangs limp over an open drawer. On the counter stands the rose cordless curler, upright, catching the warm light.` | `The plug comes out; the cord drops into the drawer. Focus racks from the cord to the rose curler. The light warms. Sound: plug click.` |
| 5 | `[PRODUCT LOCK] Living room C, low angle at rug height. Maya sits cross-legged on the cream rug holding the rose curler upright beside her head, one strand of hair resting in the V notch. Lily sits an arm's length away with a rag doll and a small toy brush. No cord anywhere.` | `Maya presses one button with her thumb; the strand is drawn into the notch, then released as one finished curl. Lily brushes her doll's hair, copying. Slow arc to the left. Sound: soft motor hum.` |
| 6 | `Living room C, medium two-shot. Lily holds up a rebuilt tower of wooden blocks with both hands, grinning, missing tooth showing. Maya beside her, looking at Lily, laughing. Warm sun flare from the left.` | `Lily lifts the tower higher; Maya claps once and laughs. Gentle push-in, then hold still. Sound: laughter.` |

### 6.10 Som

- Narração: uma tomada só, do início ao fim, e a cada geração ouvir até o fim (algumas ferramentas colam um aviso).
- Som ambiente contínuo por baixo de todos os cortes; som real do aparelho na cena 5 e no fecho.
- Música: biblioteca licenciada, piano simples; uma nota suspensa até a cena 3, abre na cena 4.
- Mistura: cerca de -14 LUFS; música 15 a 20 dB abaixo da voz.

### 6.11 O que o A5 confere

- [ ] Produto: os 7 itens da lista de `nb3-curlify.md`, quadro a quadro, nas cenas 4 e 5. Nenhum fio no Curlify.
- [ ] Cena 5 mostra **uma** mecha e a ação. Nenhum antes e depois da cabeça toda.
- [ ] O modelador com fio é genérico, cinza, sem marca.
- [ ] Lily nunca toca no aparelho.
- [ ] Narração em terceira pessoa; nenhuma personagem dá depoimento.
- [ ] "Up to 60 min per charge" e "6 heat levels" batem com a página ao vivo.
- [ ] Rótulo de IA ligado; "AI-generated video" na tela.
- [ ] Nada das listas proibidas; página ao vivo diz o mesmo que o anúncio.
- [ ] Personagens e estilo originais: nenhum estúdio, filme ou jogo citado ou imitado (`ip-terms.md`).

## 7. Como produzir (ordem)

1. Você escolhe: só 3D, ou a mesma história nos 3 estilos (recomendo os 3: o teste fica limpo, só o estilo muda).
2. Fichas: Maya, Lily e os 3 lugares, uma vez por estilo. Você aprova as imagens paradas.
3. Uma imagem-chave por cena. Conferir lado a lado antes de animar.
4. Animar cena a cena (6 clipes). Rascunho no modelo barato; o final só para o que você aprovar.
5. Narração, música, legendas, cartão final e o trecho real na edição.
6. A5 audita. Você sobe pausado.

**Custo estimado por estilo (24 s animados; preços de 06/12 em `dreamina-ugc.md`, confirmar com a cotação grátis):**

| Modelo | Por segundo | 24 s | Com uma refação por cena |
| --- | --- | --- | --- |
| Seedance 2.5 | 148 | ~3.550 créditos | ~7.100 |
| Seedance 2.5 Flash | 84 | ~2.000 | ~4.000 |
| Seedance 2.0 Fast (preço de 28/10, por confirmar) | ~40 | ~960 | ~1.900 |

Imagens: cerca de 10 por estilo a 60 créditos = ~600.

**Dois alertas de prazo (lidos em `dreamina-ugc.md`, conferir na conta):**
- 19.500 dos créditos venciam em **05/01/2027**.
- O login da Dreamina venceu em 27/12/2026; é preciso entrar de novo.

## 8. Como testar (parte do seu método)

Proposta, para discutir:

- Mesma campanha ABO, os conjuntos de €5 que responderam (GYM e TRAVEL deram as duas primeiras vendas).
- Cada conjunto: 1 UGC atual (controle) + 1 história. No máximo 3 anúncios por conjunto, como você faz.
- 3 a 5 dias, sem mexer no meio. Vendas conferidas na Shopify por anúncio.
- Leitura em ordem: retenção de 3 s → retenção até a cena 4 (11 s) → clique → compra.

| Sinal | Leitura |
| --- | --- |
| Retenção de 3 s da história acima do UGC, clique abaixo | o gancho funciona, a virada para o produto é fraca: encurtar até a cena 4 |
| Retenção até 11 s alta, sem compra | a história segura mas não vende: reforçar o fecho real |
| Clique e compra iguais ou melhores com custo de produção menor | virar formato fixo e levar aos conceitos 2 a 8 |

## 9. Perguntas para o dono

1. Existe um clipe **real** do Curlify a enrolar uma mecha? Sem ele não há fecho real, e sem fecho real eu não recomendo rodar.
2. Só 3D primeiro, ou os 3 estilos com a mesma história?
3. Aprova o modo `ANIMATED_STORY` (seção 3)?
4. Tem 2 ou 3 links de vídeos voxel que você viu? Não achei esse formato na pesquisa.
5. Nos seus testes antigos, anúncio de história já venceu UGC direto? Em que tipo de produto?

## Fontes

- Arcads, "New AI Ad Formats on Meta and TikTok in 2026": https://www.arcads.ai/blog/new-ai-ad-formats-meta-tiktok
- Ghostfeed, "Pixar-style 3D story ads: 21 real ads from 7 brands": https://ghostfeed.ai/blog/pixar-style-3d-story-ads-with-ai
- Ghostfeed, "Pixar-style drama ads": https://ghostfeed.ai/blog/pixar-drama-ads-with-ai
- Rend.ai, "Pixar-Style Ads": https://rend.ai/blog/pixar-style-ads
- AI Vidia, "Pixar-style ads" e "Micro-drama ads": https://ai-vidia.com/insights/pixar-style-ads , https://ai-vidia.com/insights/micro-drama-ads
- MakeLocalAds, "Pixar-style ads": https://makelocalads.com/blog/pixar-style-ads
- Communicate Online, estudo da Ipsos sobre anúncios com história: https://communicateonline.me/news/ads-that-tell-stories-outperform-feature-led-campaigns-ipsos-study-finds/
- DEV Community, fluxo "imagem parada primeiro": https://dev.to/turbogen_app/consistent-characters-in-ai-video-the-still-first-workflow-seedance-25-kling-40-grok-veo-2pme
- Meta, "Expanding GenAI Transparency for Meta's Ads Products": https://about.fb.com/news/2025/02/gen-ai-transparency-metas-ads-products/
- MIT Technology Review, dramas curtos de IA: https://www.technologyreview.com/2026/05/15/1137326/chinese-short-dramas-ai/amp/

As páginas acima foram lidas pelos resumos da busca; a rede desta sessão não abre esses sites. Os números são dos
autores e não foram auditados.
