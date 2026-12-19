# Páginas de produto: imagens a gerar (Muse)

Documento único das **imagens das páginas de produto** (10 páginas). Vídeos: `paginas-produto-videos.md`. Anúncios: `anuncios-ugc-videos.md`.

Preparado em 19/12/2026 (pedido do dono). Fonte: tema ao vivo lido em 19/12/2026 e os runbooks de prompts. Nada foi alterado na loja. Fundamento: `knowledge/frameworks/pdp-template.md` e ADR-064.

## Como usar

1. **Modelo:** Muse no Dreamina (antes Seedream), 2K.
2. **Referência:** anexar a folha de referência do produto (`anexos/folhas-referencia/`) ou, onde não há folha, a foto limpa da loja. Nas cenas de "problema", **não** anexar o produto (lição de 30/11: o modelo põe o produto na cena).
3. **Nome do ficheiro:** devolver com o nome (ou o código do slot) indicado.
4. Sem texto, sem logo, sem marca de terceiros, sem "antes e depois".

- Browfy, Glowfy Ball e Spoon: prompts originais. As outras 7 páginas: prompts novos.
- Não ajustei os prompts a parâmetros próprios do Muse: não tenho documentação desse modelo.
- Glowfy: faltam U1–U4 e L2 (a secção "Where it fits" fica escondida até chegarem). Spoon: U1–U4 nunca foram gerados como tal.


## Índice

| Produto | Secção do tema | Prompts |
|---|---|---|
| Browfy | `pdp-browfy` | 8 |
| Glowfy Ball | `pdp-glowfy` | 10 |
| Digital Spoon Scale | `pdp-spoon` | 10 |
| Vacuum Turbo | `pdp-vacuum` | 5 |
| Curlify | `curlify-pdp` | 4 |
| LiftPro | `pdp-liftpro` | 3 |
| MixerPro | `pdp-mixerpro` | 3 |
| Pedify | `pdp-pedify` | 5 |
| Sleepfy | `pdp-sleepfy` | 5 |
| Musclefy | `pdp-musclefy` | 5 |

---

## Browfy (`pdp-browfy`)

1. No Dreamina, anexe como **referência** a foto do produto com fundo branco (a caneta marrom com 4 pontas). Ela fixa o formato da caneta.
2. Cole o prompt (em inglês, é a língua que o modelo entende melhor).
3. Baixe e mande o arquivo aqui com o código do slot no nome (ex.: `G3.png`).

Regras que valem para todos (já estão nos prompts):

- **Sem logo nem texto na caneta** (a foto do fornecedor tem a marca SUAKE: não pode aparecer).
- Nada de "antes e depois" de pele, nada que pareça tatuagem ou microblading.
- Rosto: só parte do rosto (sobrancelha e olho), nunca uma pessoa "dando depoimento".
- Vídeos: 5 s, sem som, loop.

**G2 — foto de abertura (capa da galeria)**
```
Macro photo of a natural eyebrow mid-application: a slim matte brown brow pen with a four-prong tip touches the brow, the front half already filled with fine hair-like strokes, the tail still natural. Warm soft window light from the left, real skin texture, visible pores, a few uneven brow hairs. Shot on a Canon EOS R5, 100mm macro, f/4. Neutral warm cream background tones. No logo or text on the pen. Not microblading, not a tattoo: a makeup look.
```

**G3 — produto sozinho (fundo limpo)**
```
Product photo of a slim matte brown brow pen with its four-prong fine tip uncapped, the cap lying beside it, on a warm off-white seamless background (#F7F5F1). Soft overhead diffused light with a gentle shadow to the right. Shot on a Phase One, 80mm, f/11, everything sharp. Subtle real material texture on the matte barrel, one tiny speck of dust. Centered, generous empty space around it. No text, no logo, no brand name on the pen.
```

**G4 — macro das 4 pontas**
```
Extreme macro of the four-prong tip of a brow pen, four fine flexible bristle tips slightly separated, a tiny bead of brown ink at the ends, drawing four parallel fine lines on warm cream paper. Raking light from the right that shows the texture of the paper fibers. Shot on a Sony A7R V with a Laowa 100mm 2x macro, f/8. No text, no logo.
```

**G5 — as 5 cores lado a lado**
```
Flat lay of five identical slim brow pens, uncapped, lined up diagonally on warm cream paper, each with a short swatch of fine hair-like strokes drawn below its tip in its own shade: light caramel brown, dark brown, red brown (auburn), gray brown (taupe), soft black. Soft daylight from the top left, slight paper grain, one pen cap slightly out of line. Shot on a Fujifilm GFX 100S, 63mm, f/8. No text, no labels, no logo.
```

**G6 — no espelho (uso real)**
```
A woman in her late 20s, seen from the side at shoulder height, filling in her eyebrows with a slim matte brown brow pen in front of a small round bathroom mirror, morning light from a window on the left. Natural skin, minimal makeup, hair tied back loosely, a towel on the counter, a glass with a toothbrush slightly out of focus. Shot on a Leica Q3, 28mm, f/2.8, candid. Only part of her face visible in the mirror reflection. No text, no logo on the pen.
```

**P1 — o problema (lápis comum)**
```
Wide shot on a bathroom counter: a worn wooden brow pencil with a blunt tip, pencil shavings and a small sharpener on a white ceramic tray, next to a makeup mirror. Soft overcast daylight from a window behind, slightly cool tones. Shot on a Canon EOS R6, 35mm, f/4. Real textures, a little powder dust on the tray. No faces, no text, no logos.
```

**L2 — na necessaire (opcional)**
```
An open linen makeup bag on a bed with a slim matte brown brow pen, a small mirror and a lip balm peeking out, warm afternoon light from a window on the right, soft wrinkles in the bedsheet. Shot on a Fujifilm X-T5, 33mm, f/2.8. No text, no logos on any item.
```

#### Amostras das cores (guia de tonalidade, opcional)

Um arquivo por cor, formato 4:3. Sem arquivo, a página mostra a cor lisa. Troque só a cor no prompt:

| Slot | Cor |
|---|---|
| SW1 | light caramel brown |
| SW2 | dark brown |
| SW3 | red brown (auburn) |
| SW4 | gray brown (taupe) |
| SW5 | soft black |

```
Close-up of a short swatch of fine hair-like strokes drawn with a four-prong brow pen on warm cream paper, in [COR], the strokes slightly varied in length like real brow hairs. Soft daylight from the top left, visible paper grain. Shot on a Sony A7R V, 90mm macro, f/8. No text, no pen in frame.
```

Aviso: as amostras feitas por IA são uma ilustração da cor. Se a cor real do produto que chegar for diferente, troque pela foto real.

---

## Glowfy Ball (`pdp-glowfy`)

- **Referência:** use a foto limpa da bola holográfica da loja (padrão hexagonal). **Apague o logo "F"** do fornecedor: é marca de terceiro (V11).
- Acrescente sempre: `plain unbranded ball, no logo, no letters, no text`.
- **A bola não acende sozinha.** Toda cena com brilho mostra a fonte de luz (flash do celular, farol, refletor da quadra). Sem "glow in the dark", sem neon saindo da bola.
- Luz normal = roxo e azul. Sob luz = reflexo arco-íris.
- Tamanho 7 (bola de basquete adulto padrão).
- Sem marcas de terceiros (tênis, camisas, tabelas, quadras com logo).
- Pessoas: mãos, braços ou corpo sem rosto nítido (silhueta, costas, desfocado).
- Modelo de imagem: Muse, 2K. Vídeo: Seedance 2.6, 5 s, sem som, loop.

**G2 — foto de capa**
```
A holographic basketball with a hexagon pattern resting on an asphalt court at night, lit by a single bright flashlight beam from the left; the lit side reflects vivid rainbow colours, the far side falls into shadow. Real asphalt texture, a faded painted court line, a few small pebbles. Shot on a Sony A7 IV, 35mm, f/2. Plain unbranded ball, no logo, no letters, no text. The ball reflects the light, it does not glow on its own.
```

**G3 — produto em fundo limpo (1:1)**
```
Studio product photo of a holographic basketball with a hexagon pattern on a light grey seamless background, in normal soft light so the cover looks purple and blue with a subtle iridescent sheen. Gentle contact shadow. Shot on a Sony A7 IV, 90mm. Plain unbranded ball, no logo, no letters, no text.
```

**G4 — close no padrão hexagonal**
```
Macro photo of the surface of a holographic basketball: the hexagon pattern and the pebbled texture, a narrow beam of light crossing it so some hexagons flash rainbow colours and others stay purple-blue. Shallow depth of field, dark background. Shot on a Sony A7 IV, 90mm macro. No logo, no letters, no text.
```

**G5 — dia e noite lado a lado**
```
Split image of the same holographic basketball with a hexagon pattern: on the left, in daylight on a concrete court, purple and blue; on the right, at night, lit by a phone flash, reflecting bright rainbow colours. A clean vertical divide in the middle. Shot on a Sony A7 IV, 50mm. Plain unbranded ball, no logo, no letters, no text.
```

**G6 — quadra à noite**
```
Wide shot of an outdoor basketball court at night under a single tall floodlight; a player in dark clothes, face not visible, holds a holographic basketball that catches the floodlight and reflects rainbow colours. Chain-link fence, wet asphalt with soft reflections. Shot on a Sony A7 IV, 24mm, f/2. Plain unbranded ball, unbranded clothes and shoes, no logo, no text.
```

**P1 — bola comum some no escuro (16:9, largura total, sem texto na página)**
```
Outdoor basketball court at dusk, a regular orange basketball lying near the free-throw line, barely visible in the fading light, the hoop a dark silhouette against a deep blue sky. Calm, slightly melancholic mood. Shot on a Sony A7 IV, 35mm. Plain unbranded ball, no logo, no text, no holographic ball in the frame.
```

**C1 — luz normal**
```
Holographic basketball with a hexagon pattern on a light concrete floor in soft daylight, looking purple and blue with a gentle sheen. Shot on a Sony A7 IV, 50mm. Plain unbranded ball, no logo, no letters, no text.
```

**C2 — sob luz**
```
The same holographic basketball on a dark floor at night, lit by a phone flash from the camera side, reflecting vivid rainbow colours across the hexagons. Shot on a Sony A7 IV, 50mm. Plain unbranded ball, no logo, no letters, no text.
```

**L2 — gravando com flash (1:1)**
```
A hand holding a phone with the flash on, filming a holographic basketball on a dark court; the phone screen shows the ball in bright rainbow colours, the real ball in front of it matches. Night, shallow depth of field. Shot on a Sony A7 IV, 35mm. Plain unbranded ball and phone, no app interface, no logo, no text.
```

#### "Where it fits" (4 fotos 1:1)

Sempre noite, sempre com a fonte de luz visível na cena:

- **U1 — Night games:** `two players on a court under a floodlight, one holding the holographic ball`
- **U2 — Street court:** `the ball on a street court by a car with headlights on`
- **U3 — Filming tricks:** `a hand holding a phone with flash on, filming the ball spinning on a finger`
- **U4 — Gift:** `the ball next to an open plain kraft gift box under a desk lamp, warm indoor light`

Base:
```
[CENA], holographic basketball with a hexagon pattern reflecting rainbow colours where the light hits it. Shot on a Sony A7 IV, 35mm, f/2. Plain unbranded ball, unbranded clothes, no logo, no letters, no text. The ball reflects the light, it does not glow by itself.
```

---

## Digital Spoon Scale (`pdp-spoon`)

- **Referência:** use a foto limpa da colher preta do produto (fundo branco, primeira foto da loja). Para a branca, a foto das duas colheres na tábua.
- Acrescente sempre: `plain unbranded handle, no logo, no text except the small number on the display`.
- O visor mostra **só um número curto** (ex.: 12.5). Se aparecer texto embaralhado, descarte.
- Sem marcas de terceiros (embalagens, rótulos de farinha, café etc.).
- Sem pessoa inteira: só mãos ou mãos e antebraço.
- Modelo de imagem: Muse, 2K. Vídeo: Seedance 2.6, 5 s, sem som, loop.

**G2 — foto de capa**
```
Black digital spoon scale resting on a light oak countertop, the spoon bowl holding a level portion of ground coffee, the LCD display on the handle showing a short number. Morning window light from the left, a linen towel and a small ceramic bowl softly out of focus behind. Real wood grain texture, a few coffee grains on the counter. Shot on a Sony A7 IV, 50mm, f/2.8. Plain unbranded handle, no logo, no text except the small number on the display.
```

**G3 — produto em fundo limpo (preta e branca, 1:1)**
```
Studio product photo of two digital spoon scales, one black and one white, lying side by side at a slight angle on a warm off-white seamless background, displays facing the camera. Soft even light, gentle contact shadows. Shot on a Sony A7 IV, 90mm macro. Plain unbranded handles, no logo, no text except a small number on each display.
```

**G4 — close no visor e nos botões**
```
Macro photo of the handle of a black digital spoon scale: the small LCD display with a short number and the three round buttons below it. Shallow depth of field, the spoon bowl blurred in the background, warm side light, fine plastic texture and a tiny fingerprint smudge. Shot on a Sony A7 IV, 90mm macro. Plain unbranded handle, no logo, buttons without labels, no text except the number on the display.
```

**G5 — as duas cores juntas, cena de cozinha**
```
A black and a white digital spoon scale on a marble kitchen counter, one holding chickpeas and the other holding sugar, displays lit with short numbers. Soft daylight from a window, a wooden cutting board and a glass jar out of focus behind. Shot on a Sony A7 IV, 50mm, f/2.8. Plain unbranded handles, no logo, no text except the small numbers on the displays.
```

**G6 — cozinhando**
```
Hands weighing a spoonful of rice with a white digital spoon scale over a pot on the stove, steam softly rising, the LCD display showing a short number. Warm evening kitchen light, stainless steel pot, wooden spoon nearby. Natural skin texture on the hands, no rings. Shot on a Sony A7 IV, 35mm, f/2.8. Plain unbranded handle, no logo, no text except the small number on the display.
```

**P1 — "A spoonful is a guess." (4:5)**
```
Three ordinary metal measuring spoons on a light countertop, one heaped high with flour, one level, one half full, a little flour spilled around them, an open recipe notebook blurred in the background with no readable text. Soft daylight from the left. Shot on a Sony A7 IV, 50mm. No brand, no text, no digital scale in the frame.
```

**C1 — preta**
```
Black digital spoon scale lying diagonally on a warm off-white background, a small pile of coffee beans next to the spoon bowl, display with a short number. Soft studio light. Plain unbranded handle, no logo, no text except the number on the display.
```

**C2 — branca**
```
White digital spoon scale lying diagonally on a soft sage green background, a small pile of white sugar next to the spoon bowl, display with a short number. Soft studio light. Plain unbranded handle, no logo, no text except the number on the display.
```

**L2 — pendurada na cozinha (1:1)**
```
A black digital spoon scale hanging by the loop in its handle from a small brass hook on a kitchen wall rail, next to wooden spoons and a whisk. Soft daylight, white tiled wall. Shot on a Sony A7 IV, 50mm. Plain unbranded handle, no logo, no text, display off.
```

#### "What you can weigh" (4 fotos 1:1)

Mesma luz e fundo nas 4 (bancada clara, luz de janela à esquerda), colher **branca**:

- **U1:** `... spoon bowl filled with dried chickpeas ...`
- **U2:** `... spoon bowl filled with flour ...`
- **U3:** `... spoon bowl filled with olive oil ...`
- **U4:** `... spoon bowl filled with loose black tea leaves ...`

Base:
```
Close-up of a white digital spoon scale on a light countertop, spoon bowl filled with [INGREDIENTE], the display showing a short number. Window light from the left, soft shadows. Shot on a Sony A7 IV, 50mm, f/2.8. Plain unbranded handle, no logo, no text except the number on the display, no packaging in frame.
```

---

## Vacuum Turbo (`pdp-vacuum`)

**Conferir:** a sujidade anda num só sentido, da superfície para dentro do bocal e para o copo transparente. Nada sai do bocal. O bocal é o mesmo do início ao fim.

**`vac-hero.png` — capa da galeria (4:5)**
```
The exact handheld cordless vacuum from the reference photo held in one hand above a light fabric sofa cushion, nozzle pointing down at a few crumbs. Soft window light from the left, real fabric texture. Shot on a Sony A7 IV, 50mm, f/2.8. Same shape and colour as the reference. No text, no logo.
```

**`vac-shot-black.png` — produto preto, fundo limpo (1:1)**
```
Studio product photo of the exact handheld cordless vacuum from the reference photo in black, on a warm off-white seamless background, soft even light, gentle contact shadow. Shot on a Sony A7 IV, 90mm. Same shape and proportions as the reference. No text, no logo.
```

**`vac-lifestyle.png` — na secretária (4:5)**
```
The exact handheld cordless vacuum from the reference photo standing on a tidy wooden desk next to a plain keyboard and a mug, morning light from the left. Shot on a Sony A7 IV, 35mm, f/2.8. No screen content, no text, no logos on any item.
```

**`vac-car.png` — no banco do carro com o cabo USB (4:5)**
```
The exact handheld cordless vacuum from the reference photo lying on a dark fabric car seat beside a coiled plain USB cable. Daylight through the side window, unbranded car interior. Shot on a Sony A7 IV, 35mm, f/2.8. No text, no logo.
```

**`vac-problem.png` — problema (16:9, sem referência do produto)**
```
Close-up of the gap between a car seat and the centre console, filled with crumbs, sand and dust, a single coin half hidden. Flat daylight, slightly cool tones. Shot on a Canon EOS R6, 50mm macro. No vacuum, no hands, no text, no logos.
```

---

## Curlify (`curlify-pdp`)

**Conferir:** entra **uma** madeixa e sai **um** caracol. O resto do cabelo não aparece encaracolado de repente. O cabelo não enrola por fora do aparelho. Sem fio ligado ao aparelho.

**`curlify-shot-white.png`, `curlify-shot-black.png`, `curlify-shot-rose.png` — produto por cor (1:1)**
```
Studio product photo of the exact cordless automatic hair curler from the reference photo in [COLOUR], standing upright on a warm off-white seamless background, soft even light, gentle contact shadow. Shot on a Sony A7 IV, 90mm. Same shape and proportions as the reference. No cord, no text, no logo.
```

**`curlify-lifestyle.png` — caracóis prontos (4:5)**
```
Three women in their late 20s to 40s with finished, natural-looking curls, laughing together in a bright bedroom, different hair colours and lengths. Soft daylight, candid, real skin texture. Shot on a Canon EOS R5, 50mm, f/2.8. No device needed in frame, no text, no logos on clothes.
```

**`curlify-handbag.png` — na mala (4:5)**
```
An open leather handbag on a hallway bench with the exact cordless hair curler from the reference photo standing in an inside pocket, a plain phone and a set of keys beside the bag. Warm afternoon light. Shot on a Fujifilm X-T5, 33mm, f/2.8. No cord, no text, no logos on any item.
```

**`curlify-problem.png` — problema (16:9, sem referência do produto)**
```
A classic corded curling iron on a cluttered bathroom counter, its long cable tangled around a hairbrush and stretched tight towards a wall socket. Cool overcast daylight. Shot on a Canon EOS R6, 35mm, f/4. No people, no text, no logos, no cordless curler in the frame.
```

---

## LiftPro (`pdp-liftpro`)

**Conferir:** o móvel sobe pouco (no máximo 2 polegadas). As 4 bases com rodas ficam debaixo dos cantos. O móvel desliza, não é arrastado. Lição de 30/11: câmara baixa, no chão, e plano largo no deslize.

**`lp-hero.png` — capa da galeria (4:5)**
```
The exact furniture lifting lever and four red roller pads from the reference sheet laid out flat on an oak floor, black rubber discs facing up, next to the leg of a wooden sideboard. Low angle, soft daylight from the left, real wood grain. Shot on a Sony A7 IV, 35mm, f/2.8. Same shape and colour as the reference. No text, no logo.
```

**`lp-lifestyle.png` — a deslizar o aparador (4:5)**
```
A person, seen from the side and from the shoulders down, pushing a wooden sideboard across a living-room hardwood floor; the sideboard stands on the four red roller pads from the reference sheet, one under each corner, and rolls on the pads alone. The lever is not attached to the sideboard: it lies flat on the floor to one side. Daylight from a window, rug rolled aside. Shot on a Sony A7 IV, 24mm, f/2.8. No text, no logos.
```

**`lp-problem.png` — problema (16:9, sem referência do produto)**
```
A heavy wooden dresser being dragged by hand across a hardwood floor, seen from a low angle, with fresh scratch marks on the floor behind its legs. Only the person's arms and legs in frame. Cool daylight. Shot on a Canon EOS R6, 24mm, f/4. No tools, no roller pads, no text, no logos.
```

---

## MixerPro (`pdp-mixerpro`)

**Conferir:** é a mesma garrafa do início ao fim (com a pega em argola), não vira um copo liso. Sem texto impresso na garrafa, salvo o que a foto real tiver (em aberto: "FRESH JUICE"). A mistura acontece com a tampa posta.

**`mx-hero.png` — capa da galeria (4:5)**
```
A hand holding the exact portable bottle blender from the reference photo, filled with pink strawberry smoothie, in a bright kitchen, soft morning window light. Shot on a Sony A7 IV, 50mm, f/2.8. Same shape, ring handle and colour as the reference. No printed text on the bottle, no logo.
```

**`mx-lifestyle.png` — a servir na bancada (4:5)**
```
A hand pouring a pink smoothie from the exact portable bottle blender from the reference photo into a glass on a kitchen counter, with a few strawberries and a banana beside it. Warm daylight. Shot on a Sony A7 IV, 35mm, f/2.8. Same bottle as the reference. No text, no logos.
```

**`mx-problem.png` — problema (16:9, sem referência do produto)**
```
A messy kitchen counter after using a large countertop blender: the tall jug with smoothie residue, the heavy base, a lid, a spatula and splashes on the counter, dishes waiting in the sink behind. Flat daylight. Shot on a Canon EOS R6, 35mm, f/4. No people, no portable bottle, no text, no logos.
```

---

## Pedify (`pdp-pedify`)

**Conferir:** o rolo gira. Pé saudável, cinco dedos, sem pele a soltar-se em excesso. Sem "antes e depois".

**`ped-hero3.png` — capa da galeria (4:5)**
```
A hand holding the exact electric callus remover from the reference photo against the heel of a clean, healthy foot resting on a white towel, bathroom with soft window light. Shot on a Sony A7 IV, 50mm, f/2.8. Same shape and colour as the reference. No text, no logo.
```

**`ped-step-2.png` — a passar no calcanhar (4:5)**
```
Side close-up of the roller of the exact electric callus remover from the reference photo touching a heel, LED light on, white towel underneath. Real skin texture, no redness. Shot on a Sony A7 IV, 90mm macro. No text, no logo.
```

**`ped-lifestyle.png` — na prateleira da casa de banho (4:5)**
```
The exact electric callus remover from the reference photo with its clear cap on, standing on a wooden bathroom shelf next to a folded towel and a small plant. Soft morning light. Shot on a Fujifilm X-T5, 33mm, f/2.8. No text, no logos on any item.
```

**`ped-bedside.png` — com o cabo USB (4:5)**
```
The exact electric callus remover from the reference photo lying on a light bedside table next to a coiled plain USB cable and its small cleaning brush. Warm evening lamp light. Shot on a Sony A7 IV, 50mm, f/2.8. No text, no logo.
```

**`ped-problem.png` — problema (16:9, sem referência do produto)**
```
A grey pumice stone, a metal foot file and a folded towel on a bath mat beside a bathtub. Cool flat daylight. Shot on a Canon EOS R6, 35mm, f/4. No people, no electric device, no text, no logos.
```

---

## Sleepfy (`pdp-sleepfy`)

**Conferir:** a máscara cobre os olhos e mantém a forma. Ecrã do telemóvel sem texto legível nem interface de app. Nada sobre insónia.

**`sl-hero.png` (16:9) e `sl-hero-34.png` (3:4) — capa**

Gerar em 16:9 e recortar o 3:4, como em 30/11.
```
A woman asleep on her back in a dim, tidy bedroom, wearing the exact Bluetooth sleep mask from the reference photo over her eyes. Warm bedside lamp light from the right, soft linen bedding. Shot on a Sony A7 IV, 35mm, f/2. Same shape and colour as the reference. No text, no logo.
```

**`sl-shot-black.png` — produto preto, fundo limpo (1:1)**
```
Studio product photo of the exact Bluetooth sleep mask from the reference photo in black, lying flat on a warm off-white seamless background, strap folded behind. Soft even light, gentle contact shadow. Shot on a Sony A7 IV, 90mm. No text, no logo.
```

**`sl-bedside.png` — ao lado do telemóvel (16:9)**
```
The exact Bluetooth sleep mask from the reference photo on a wooden bedside table next to a plain phone lying face down and a glass of water. Warm lamp light. Shot on a Fujifilm X-T5, 33mm, f/2.8. No text, no logos, no screen content.
```

**`sl-travel.png` — no comboio (16:9)**
```
A man in his 30s resting in a train window seat, head against the headrest, wearing the exact Bluetooth sleep mask from the reference photo over his eyes. Soft daylight through the window, blurred landscape outside. Shot on a Sony A7 IV, 35mm, f/2.8. Unbranded clothes and seat, no text, no logos.
```

**`sl-problem.png` — problema (16:9, sem referência do produto)**
```
A bedroom window at night seen from the bed, thin curtains half open, bright city lights and a street lamp shining in across the pillow. Cool blue tones. Shot on a Sony A7S III, 35mm, f/1.8. No people, no mask, no text, no logos.
```

---

## Musclefy (`pdp-musclefy`)

**Conferir:** a cabeça da pistola faz o movimento de vaivém (percussão). Sem expressão de dor nem de alívio de dor. Nesta página os 3 passos são imagens, não vídeos.

**`musclefy-in-use.png` — capa e passo 3 "Move" (4:5)**
```
A man in a t-shirt sitting on a sofa at home, holding the exact percussion massage gun from the reference photo against his shoulder, relaxed neutral expression, a gym bag on the floor beside him. Soft evening window light. Shot on a Sony A7 IV, 35mm, f/2.8. Same shape and colour as the reference. No text, no logo.
```

**`musclefy-heads.png` — as 6 cabeças, passo 1 "Attach" (16:9)**

Anexar a foto real das cabeças como referência.
```
The six interchangeable massage heads from the reference photo lined up in a row on a dark matte surface: one soft air-cushion head, two round heads, one bullet head, one flat head and one U-shaped head. Soft side light, gentle shadows. Shot on a Sony A7 IV, 90mm, f/8. Exactly six heads, same shapes as the reference. No text, no logo.
```

**`musclefy-in-hand.png` — na mão, passo 2 "Choose" (4:5)**
```
Close-up of a hand holding the exact percussion massage gun from the reference photo, seen from the back so the round touch screen faces the camera, the other hand's finger about to tap it. Screen lit with a simple glow, no readable text. Soft daylight. Shot on a Sony A7 IV, 50mm, f/2.8. No logo.
```

**`musclefy-studio.png` — estúdio escuro (4:5)**
```
Studio photo of the exact percussion massage gun from the reference photo standing on a dark matte surface against a dark grey background, one soft light from the left with a thin rim light on the right. Shot on a Sony A7 IV, 90mm, f/8. Same shape and colour as the reference. No text, no logo.
```

**`musclefy-in-the-box.png` — tudo o que vem na caixa (4:5)**
```
Top-down photo of the exact percussion massage gun from the reference photo next to its six massage heads and its open carrying case, on a light wooden floor. Soft daylight. Shot on a Sony A7 IV, 35mm, f/5.6. Exactly six heads. No text, no logo.
```

---

## Depois de gerar

A troca na página segue a ADR-064: os ficheiros entram numa cópia em rascunho do tema e só vão ao ar com o sim do dono. Reversão: voltar aos ficheiros atuais, que continuam nos Ficheiros da loja.
