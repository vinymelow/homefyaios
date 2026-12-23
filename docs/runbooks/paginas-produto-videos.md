# Páginas de produto: vídeos a gerar (Seedance 2.6)

Documento único dos **vídeos das páginas de produto** (10 páginas). Imagens: `paginas-produto-imagens.md`. Anúncios: `anuncios-ugc-videos.md`.

Preparado em 19/12/2026 (pedido do dono). Fonte: tema ao vivo lido em 19/12/2026 e os runbooks de prompts. Nada foi alterado na loja. Fundamento: `knowledge/frameworks/pdp-template.md` e ADR-064.

## Como usar

1. **Modelo:** Seedance 2.6 no Dreamina. 5 s, sem som, loop.
2. **Formatos:** abertura 4:5 (ou 3:4), passos 1:1, demonstrações 9:16.
3. **Referência:** anexar a folha de referência do produto (`anexos/folhas-referencia/`) ou, onde não há folha, a foto limpa da loja.
4. **Nome do ficheiro:** devolver com o nome (ou o código do slot) indicado. Assim a troca na página é direta.
5. **Capa (poster):** exportar o primeiro quadro do vídeo aprovado. Não precisa de prompt.
6. **Conferir** o vídeo inteiro: o produto mantém forma e cor, e o movimento faz sentido (linha "Conferir" de cada produto).

- Browfy, Glowfy Ball e Spoon: prompts originais (slots G1, S1, S2, S3). As outras 7 páginas: prompts novos, porque os de 29–30/11 não ficaram guardados.
- Não ajustei os prompts a parâmetros próprios do Seedance 2.6: não tenho documentação desse modelo.
- Browfy: G1 e S2 usam hoje o mesmo ficheiro; agora dá para ter um vídeo em cada.


## Índice

| Produto | Secção do tema | Prompts |
|---|---|---|
| Browfy | `pdp-browfy` | 4 |
| Glowfy Ball | `pdp-glowfy` | 4 |
| Digital Spoon Scale | `pdp-spoon` | 4 |
| Vacuum Turbo | `pdp-vacuum` | 7 |
| Curlify | `curlify-pdp` | 5 |
| LiftPro | `pdp-liftpro` | 4 |
| MixerPro | `pdp-mixerpro` | 4 |
| Pedify | `pdp-pedify` | 4 |
| Sleepfy | `pdp-sleepfy` | 4 |
| Musclefy | `pdp-musclefy` | 1 |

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

**G1 — vídeo de abertura: a caneta desenhando os fios**
```
Extreme close-up of a woman's natural eyebrow, slightly sparse at the front. A slim matte brown brow pen with a four-prong fine tip draws short upward flicks along the brow, leaving fine hair-like strokes in medium brown. Slow, steady hand, three strokes, then the pen lifts away. Soft window light from the left, real skin texture with visible pores and fine vellus hair, one tiny stray hair. Shot on a Sony A7 IV with a 90mm macro lens, shallow depth of field. No text, no logo on the pen, no makeup glitter. 5 seconds, seamless loop, no sound.
```

**S1 — escolher a cor**
```
Top-down close-up of a hand picking one slim brow pen out of a row of five pens in different brown and black shades on warm cream paper, then drawing one short test stroke on the paper. Soft daylight from the top left. Real skin texture on the hand, short natural nails. Shot on a Sony FX3, 50mm macro. No text, no logo. 5 seconds, seamless loop, no sound.
```

**S2 — os fios (o principal)**
```
Extreme close-up of an eyebrow as a four-prong brow pen draws short upward flicks in the direction of hair growth, each movement leaving four fine hair-like lines, the brow gradually looking fuller. Steady hand, slow motion feel, soft window light from the left, real skin with pores and fine hairs. Shot on a Sony A7S III with a 90mm macro. No text, no logo. 5 seconds, seamless loop, no sound.
```

**S3 — tampar**
```
Close-up of hands putting the cap back on a slim matte brown brow pen with a soft click, then setting it down on a cream marble bathroom counter. Morning light from the right. Real skin texture, short natural nails. Shot on a Canon C70, 50mm. No text, no logo. 5 seconds, seamless loop, no sound.
```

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

**G1 — vídeo de abertura: drible sob o flash**
```
Night outdoor basketball court, a player seen from behind dribbles a holographic basketball with a hexagon pattern; a phone held by a friend in the foreground shines its flash on the ball, and where the light hits, the ball reflects bright rainbow colours. Dark surroundings, a dim street lamp in the distance. Handheld phone-video look, slight motion blur. Plain unbranded ball, no logo, no letters, no text. The ball only reflects the flash, it does not glow by itself. 5 seconds, seamless loop, no sound.
```

**S1 — Light (acender a luz)**
```
Close-up of a hand turning on a phone flashlight and pointing it at a holographic basketball resting on a dark court; the moment the light hits, the cover flashes rainbow colours. Night, calm movement. Plain unbranded ball and phone case, no logo, no text on the screen. 5 seconds, seamless loop, no sound.
```

**S2 — Play (jogar)**
```
Low-angle close-up of a holographic basketball being dribbled on asphalt at night, lit by a car's headlights from the side; the ball flashes rainbow colours each time it bounces through the light. Plain unbranded ball, unbranded shoes, no logo, no text. The ball only reflects the headlights. 5 seconds, seamless loop, no sound.
```

**S3 — Film (gravar)**
```
Over-the-shoulder view of a phone recording a friend spinning a holographic basketball on one finger at night; the phone's flash is on and the ball shows bright rainbow colours on the phone screen and in real life. Plain unbranded ball and phone, no logo, no app interface, no text. 5 seconds, seamless loop, no sound.
```

---

## Digital Spoon Scale (`pdp-spoon`)

- **Referência:** use a foto limpa da colher preta do produto (fundo branco, primeira foto da loja). Para a branca, a foto das duas colheres na tábua.
- Acrescente sempre: `plain unbranded handle, no logo, no text except the small number on the display`.
- O visor mostra **só um número curto** (ex.: 12.5). Se aparecer texto embaralhado, descarte.
- Sem marcas de terceiros (embalagens, rótulos de farinha, café etc.).
- Sem pessoa inteira: só mãos ou mãos e antebraço.
- Modelo de imagem: Muse, 2K. Vídeo: Seedance 2.6, 5 s, sem som, loop.

**G1 — vídeo de abertura: colher pesando farinha**
```
Close-up of a hand scooping white flour with a black digital spoon scale from a ceramic bowl, the small LCD display on the handle lights up with a short number. Slow, steady motion, the spoon lifts and holds still so the display is readable. Warm morning window light from the left, light oak countertop, soft shadows. Shot on a Sony A7 IV, 50mm, shallow depth of field. Plain unbranded handle, no logo, no text except the small number on the display. 5 seconds, seamless loop, no sound.
```

**S1 — Tare (ligar e zerar)**
```
Top-down close-up of a thumb pressing the first round button on the handle of a black digital spoon scale lying on a light oak counter; the small display lights up and shows 0.0. Calm, slow movement, the hand stays in frame. Soft daylight. Plain unbranded handle, buttons without labels, no text except the number on the display. 5 seconds, seamless loop, no sound.
```

**S2 — Scoop (pegar)**
```
Close-up of a black digital spoon scale scooping dried beans from a ceramic bowl, lifting slowly and holding still; the display on the handle shows a short number. Soft daylight, light countertop. Plain unbranded handle, no logo, no text except the number on the display. 5 seconds, seamless loop, no sound.
```

**S3 — Read or hold (ler ou travar)**
```
Close-up of a thumb pressing a round button on the handle of a white digital spoon scale holding sugar; the number on the display stays still, then the spoon tips the sugar into a mixing bowl. Soft daylight, marble counter. Plain unbranded handle, buttons without labels, no text except the number on the display. 5 seconds, seamless loop, no sound.
```

---

## Vacuum Turbo (`pdp-vacuum`)

**Conferir:** a sujidade anda num só sentido, da superfície para dentro do bocal e para o copo transparente. Nada sai do bocal. O bocal é o mesmo do início ao fim.

**`vac-hero-loop.mp4` — abertura (4:5)**
```
A hand holds the exact handheld cordless vacuum from the reference photo and moves it slowly along a light fabric sofa cushion. A small trail of crumbs lies ahead of the nozzle; as the nozzle passes, the crumbs are pulled into the nozzle and appear inside the clear dust cup, leaving the fabric clean behind it. Suction only: nothing is blown out, no particles leave the nozzle. Same nozzle shape in every frame. Soft daylight from a window, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-step-1.mp4` — Click: encaixar o bocal (1:1)**
```
Close-up of two hands on a light wooden desk: one holds the exact handheld cordless vacuum from the reference photo, the other pushes the nozzle attachment straight onto the front until it sits firmly. One clean push, then the hands hold still. The vacuum is switched off, no dust in the scene. Soft daylight, static camera, no zoom. Same shape and colour as the reference in every frame. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-step-2.mp4` — Switch on: aspirar (1:1)**
```
Close-up, side view: a thumb presses the side button of the exact handheld cordless vacuum from the reference photo. The nozzle rests next to a small pile of crumbs and pet hair on a dark car mat. Once the button is pressed, the crumbs and hair travel in one direction only, into the nozzle, and collect inside the clear dust cup. Nothing is blown away, nothing comes back out. Static camera, no zoom, soft daylight. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-step-3.mp4` — Rinse: esvaziar e lavar o filtro (1:1)**
```
Close-up over a white kitchen sink: hands hold the clear dust cup of the exact handheld vacuum from the reference photo, tip the dust into a small bin beside the sink, then hold the filter under a thin stream of tap water. Calm, slow movement. The vacuum body lies dry on the counter, away from the water. Soft daylight, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-demo-sofa.mp4` — demonstração: sofá (9:16)**
```
Vertical phone-style shot of a hand running the exact handheld cordless vacuum from the reference photo along the gap between two grey sofa cushions. Crumbs and a few pet hairs sit in the gap; they are pulled into the nozzle as it passes and show up inside the clear dust cup. The gap is clean behind the nozzle. Suction only, nothing is blown out. Same nozzle in every frame. Living-room daylight, static camera. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-demo-desk.mp4` — demonstração: secretária (9:16)**
```
Vertical phone-style shot of a hand moving the exact handheld cordless vacuum from the reference photo, with its brush attachment, across a plain black keyboard on a wooden desk. Dust and crumbs between the keys are pulled into the brush and nozzle and appear inside the clear dust cup. The keys stay in place and unmarked, no letters readable. Suction only, nothing is blown out. Soft daylight, static camera. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`vac-demo-car.mp4` — demonstração: banco do carro (9:16)**
```
Vertical phone-style shot inside a parked car: a hand moves the exact handheld cordless vacuum from the reference photo along the seam of a dark fabric car seat. Sand and crumbs in the seam are pulled into the nozzle in one pass and collect inside the clear dust cup, leaving the seam clean. Suction only, nothing is blown out. Same nozzle in every frame. Daylight through the window, static camera, unbranded car interior. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## Curlify (`curlify-pdp`)

**Conferir:** entra **uma** madeixa e sai **um** caracol. O resto do cabelo não aparece encaracolado de repente. O cabelo não enrola por fora do aparelho. Sem fio ligado ao aparelho.

**`curlify-hero-loop.mp4` — abertura (4:5)**
```
A woman in her 30s at a bathroom mirror, seen from the side, holds the exact cordless automatic hair curler from the reference photo upright beside her head. One section of her straight hair is drawn into the barrel opening, stays a moment, then is released as one finished curl that drops beside her face. The rest of her hair stays straight. No cord on the device. Soft morning window light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`curlify-step-1.mp4` — Section: separar a madeixa (1:1)**
```
Close-up of a woman's hands combing through straight shoulder-length hair with a plain comb, then separating one section about one inch wide and holding it away from the rest. The exact cordless hair curler from the reference photo rests on the bathroom counter in the background, switched off. Soft window light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`curlify-step-2.mp4` — Press: o tubo enrola sozinho (1:1)**
```
Close-up of a hand holding the exact cordless hair curler from the reference photo, thumb pressing and holding its single button. One section of straight hair is wound into the rotating barrel by itself, smoothly, without tangling. The hand stays still and only the barrel turns. No cord on the device, no steam, no smoke. Soft window light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`curlify-step-3.mp4` — Release: sai o caracol (1:1)**
```
Close-up of a hand holding the exact cordless hair curler from the reference photo next to a woman's shoulder. The thumb lets go of the button and one finished, springy curl slides out of the barrel and settles on her shoulder. Only that one section is curled, the hair around it stays straight. No cord, no steam. Soft window light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`curlify-demo-white.mp4`, `curlify-demo-rose.mp4`, `curlify-demo-black.mp4` — demonstração por cor (9:16)**

Um vídeo por cor. Anexar a foto da cor certa e trocar `[COLOUR]` por `white`, `rosé pink` ou `black`.
```
Vertical phone-style shot of a woman in a bedroom holding the exact cordless automatic hair curler from the reference photo in [COLOUR]. She feeds one section of straight hair into the barrel, the barrel winds it in by itself, and she releases one finished curl. Only that section is curled. No cord on the device. Natural daylight, static camera, face partly visible. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## LiftPro (`pdp-liftpro`)

**Como o produto funciona (a ordem certa, vale para todos os vídeos):**

1. **Alavanca** levanta um canto do móvel, só um pouco.
2. Com o canto no ar, **uma base com rodas** entra debaixo desse canto. A alavanca baixa o móvel em cima da base.
3. Repetir nos outros cantos, até as **4 bases** estarem debaixo do móvel.
4. **Tirar a alavanca** e pô-la de lado. Ela não fica presa ao móvel.
5. **Empurrar o móvel com as mãos.** Ele rola só sobre as 4 bases.

**Conferir:** o móvel sobe pouco. As 4 bases ficam debaixo dos cantos, com o disco preto para cima. No vídeo de empurrar, a alavanca não toca no móvel. Nenhuma base é usada virada. Se a parte de baixo aparecer, tem 4 rodas pretas em 2 eixos, como na folha (montagem em 3D, não é foto real; confirmar com o produto na mão). O móvel rola, não é arrastado. Lição de 30/11: câmara baixa, no chão, e plano largo no deslize.

**`lp-hero-loop.mp4` — abertura (4:5)**
```
Low camera at floor level on an oak floor: the exact furniture lifting lever and four red roller pads from the reference sheet. One hand presses the lever's handle down, its lifting plate under the bottom edge of one corner of a wooden sideboard; the corner rises slightly, and the other hand slides one roller pad, black rubber disc facing up, flat along the floor under that corner. The other three pads wait flat on the floor nearby. No pad is turned over; the wheels stay underneath, on the floor. If a wheel shows, it matches the underside in the reference sheet: four small black wheels per pad, on two axles. Same shape and colour as the reference in every frame. Soft daylight, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`lp-step-1.mp4` — Lift: a alavanca levanta (1:1)**
```
Low side view at floor level: the red lifting plate at the end of the exact lever from the reference sheet goes under the bottom edge of one corner of a heavy wooden cabinet on a hardwood floor. A hand presses the black ribbed grip down, the small black roller of the lever acts as the pivot on the floor, and the corner lifts slightly and stays up. The four red roller pads lie flat on the floor beside it, black discs facing up, not yet used. The floor is unmarked. Static camera, no zoom, soft daylight. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`lp-step-2.mp4` — Slide in: base debaixo do canto (1:1)**
```
Low side view at floor level: one corner of a heavy wooden cabinet is held slightly up by the exact lever from the reference sheet. A hand slides one red roller pad from the reference sheet flat along the floor, black rubber disc facing up, until it sits centred under that corner. Then the hand on the lever eases the handle up and the cabinet comes down to rest on the pad. The pad is not turned over; its wheels stay underneath, on the floor. If a wheel shows, it matches the underside in the reference sheet: four small black wheels per pad, on two axles. Static camera, no zoom, soft daylight. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`lp-step-3.mp4` — Move: empurrar (1:1)**
```
Wide shot from a phone propped low on the floor: a wooden sideboard stands on the four red roller pads from the reference sheet, one under each corner, only their red edges visible under it. The lever is no longer in use: it lies flat on the floor at the side of the frame, away from the sideboard, touching nothing. A person, seen from the waist down, pushes the sideboard with both hands and it rolls smoothly sideways across the hardwood floor on the four pads alone. The floor stays unmarked, the sideboard stays level. Static camera, no zoom, living-room daylight. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## MixerPro (`pdp-mixerpro`)

**Conferir:** é a mesma garrafa do início ao fim (com a pega em argola), não vira um copo liso. Sem texto impresso na garrafa, salvo o que a foto real tiver (em aberto: "FRESH JUICE"). A mistura acontece com a tampa posta.

**`mx-hero-loop.mp4` — abertura (4:5)**
```
A hand holds the exact portable bottle blender from the reference photo, full of a pink strawberry smoothie, in front of a bright kitchen window. The hand tilts the bottle slightly and the smoothie moves inside. Same bottle, same ring handle, same colour in every frame. No printed text on the bottle. Soft morning light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`mx-step-1.mp4` — Load: encher (1:1)**
```
Close-up on a kitchen counter: milk is already in the exact portable bottle blender from the reference photo, and a hand drops frozen strawberries and a few ice cubes in on top, stopping below the handle level. The bottle stands still and open, the blades are not spinning. Same bottle shape and ring handle as the reference. Soft daylight, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`mx-step-2.mp4` — Press: misturar (1:1)**
```
Close-up of the exact portable bottle blender from the reference photo, lid closed, standing on a kitchen counter with milk, frozen strawberries and ice inside. A finger presses the power button twice; the blades spin and the contents turn into a smooth pink vortex inside the bottle. Nothing leaks, the lid stays on, the bottle keeps its shape and ring handle. Soft daylight, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`mx-step-3.mp4` — Drink: beber da garrafa (1:1)**
```
A person in a grey t-shirt, face seen from the nose down, lifts the exact portable bottle blender from the reference photo, full of pink smoothie, and takes a sip straight from the bottle, then lowers it. Same bottle, same ring handle. Kitchen daylight, static camera, no zoom. No printed text on the bottle, no logo. 5 seconds, seamless loop, no sound.
```

---

## Pedify (`pdp-pedify`)

**Conferir:** o rolo gira. Pé saudável, cinco dedos, sem pele a soltar-se em excesso. Sem "antes e depois".

**`ped-hero-loop4.mp4` — abertura (4:5)**
```
Close-up of a hand holding the exact electric callus remover from the reference photo and gliding its spinning roller over the heel of a clean, healthy foot resting on a white towel in a bathroom. Slow small circles. The roller visibly spins, the built-in light is on. Same shape and colour as the reference in every frame. Soft window light, static camera, no zoom. Only the front window with the roller touches the skin; the closed pink back of the head never touches the foot and the device is never turned around. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`ped-step-1.mp4` — Switch on: ligar (1:1)**
```
Close-up of a hand holding the exact electric callus remover from the reference photo above a white towel. The thumb switches it on: the built-in LED light turns on and the roller starts to spin. The hand holds still. Soft bathroom daylight, static camera, no zoom. Only the front window with the roller touches the skin; the closed pink back of the head never touches the foot and the device is never turned around. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`ped-step-2.mp4` — Glide: passar no calcanhar (1:1)**
```
Side close-up of a heel resting on a white towel: the spinning roller of the exact electric callus remover from the reference photo moves over the heel in small slow circles. Clean healthy skin, five natural toes, no flakes flying, no redness. The LED light is on. Soft window light, static camera, no zoom. Only the front window with the roller touches the skin; the closed pink back of the head never touches the foot and the device is never turned around. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`ped-step-3.mp4` — Clean: limpar e tampar (1:1)**
```
Close-up over a bathroom counter: one hand holds the exact electric callus remover from the reference photo, switched off, while the other brushes the roller with a small cleaning brush, then clicks the clear protective cap back on. Calm movement. Soft daylight, static camera, no zoom. Only the front window with the roller touches the skin; the closed pink back of the head never touches the foot and the device is never turned around. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## Sleepfy (`pdp-sleepfy`)

**Conferir:** a máscara cobre os olhos e mantém a forma. Ecrã do telemóvel sem texto legível nem interface de app. Nada sobre insónia.

**`sl-hero-loop.mp4` — abertura (3:4)**
```
A woman lying on her back in bed in a dim bedroom, wearing the exact Bluetooth sleep mask from the reference photo over her eyes. Her chest rises and falls slowly, she settles her head slightly into the pillow. Calm, warm bedside lamp light. The mask keeps its shape and colour in every frame. Static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`sl-step-1.mp4` — Pair: ligar ao telemóvel (1:1)**
```
Close-up on a bedside table: the exact Bluetooth sleep mask from the reference photo lies next to a plain phone. A hand picks up the phone and taps the screen once, then sets it down beside the mask. The phone screen shows only a soft plain glow, no readable text, no app interface. Warm lamp light, static camera, no zoom. No logo. 5 seconds, seamless loop, no sound.
```

**`sl-step-2.mp4` — Play: pôr a máscara (1:1)**
```
A woman sitting up in bed lifts the exact Bluetooth sleep mask from the reference photo with both hands and puts it on over her eyes, then lowers her hands. A plain phone lies on the duvet beside her, screen glowing softly with no readable text. Warm lamp light, static camera, no zoom. The mask keeps the shape and colour of the reference. No text, no logo. 5 seconds, seamless loop, no sound.
```

**`sl-step-3.mp4` — Sleep: ajustar (1:1)**
```
Close-up of a woman lying on a pillow wearing the exact Bluetooth sleep mask from the reference photo. One hand adjusts the strap at the side of her head for a comfortable fit, then rests on the pillow. Calm, dim warm light. The mask stays over her eyes and keeps its shape. Static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## Musclefy (`pdp-musclefy`)

**Conferir:** a cabeça da pistola faz o movimento de vaivém (percussão). Sem expressão de dor nem de alívio de dor. Nesta página os 3 passos são imagens, não vídeos.

**`mf-hero-loop.mp4` — abertura (4:5)**
```
A man in a t-shirt sitting on a sofa at home after a workout holds the exact percussion massage gun from the reference photo and moves it slowly over his shoulder. The massage head pulses in and out in a steady rhythm and the gun keeps moving, never staying on one spot. Relaxed, neutral expression. Same shape and colour as the reference in every frame. Soft evening light, static camera, no zoom. No text, no logo. 5 seconds, seamless loop, no sound.
```

---

## Depois de gerar

A troca na página segue a ADR-064: os ficheiros entram numa cópia em rascunho do tema e só vão ao ar com o sim do dono. Reversão: voltar aos ficheiros atuais, que continuam nos Ficheiros da loja.
