# ANÚNCIOS Pedify: 13 vídeos UGC de 20 s (Seedance 2.6, 9:16)

> **Para anúncios pagos.** 20 s, final "Shop now at Homefy". Os Reels de 30 s para redes sociais ("Comment I WANT") estão em [reels-comentario-dm/pedify.md](reels-comentario-dm/pedify.md) e não servem como anúncio.

Pedido do dono em 23/12/2026: os vídeos encostavam o plástico rosa na pele. Substitui os 12 prompts de Pedify de `anuncios-ugc-videos.md` (branch `claude/keen-wright-9bj7gv`). Fundamento: `knowledge/frameworks/ugc-video-production.md` §9, `knowledge/frameworks/ugc-studio-picsart.md` §3, `knowledge/brand/forbidden_claims.md`.

**Estado (24/12/2026):** o dono gerou o vídeo 1 com esta versão e confirmou que funcionou. Os vídeos 2 a 13 ainda não têm resultado. Nenhum passou pelo A5. **Não mudar os Shots 3 e 4 sem novo teste.**

## Os 3 primeiros segundos

- **0 a 3,5 s:** uma cena estranha ou engraçada, em movimento desde o primeiro quadro. **O produto não aparece.**
- **3,5 s:** corte seco para o produto.
- A cena usa sempre algo do mesmo mundo do vídeo (sofá, mala, salto), para atrair quem pode comprar e não só curiosos.
- **Abertura B** = a antiga, mais calma e com o produto à vista. Gerar as duas no vídeo 1 e comparar na Meta: **visualizações de 3 s ÷ impressões**. Ver também compras, porque atenção sozinha não vende.
- Fundamento: abertura M14 e biblioteca em [anuncios-ugc-videos.md](anuncios-ugc-videos.md). É uma aposta nossa, ainda sem dados próprios.

## Como usar

1. Seedance 2.6 no Dreamina, 9:16, 20 s, áudio ligado.
2. Anexar **1 só imagem**, a ficha do produto: `anexos/pedify-referencias/1-folha-produto.jpg`.
3. Colar o prompt inteiro.
4. Gerar **primeiro só o vídeo 1**. Se o uso sair certo, gerar os outros.

## O produto, da ponta ao cabo

| Parte | O que faz |
|---|---|
| Ponta rosa fechada | Nada. Aponta para o ar |
| **Rolo cinza** | **Lixa. A única parte que toca na pele** |
| Luz branca | Entre o rolo e o anel. Ilumina a pele ao lado do rolo |
| Anel rosé | Decoração |
| Cabo rosa | Onde a mão segura |

## O que mudou

- **Teste do dono em 23/12/2026:** o vídeo 1 saiu com o rolo virado para a câmara e o plástico de trás na pele. Agora, nos Shots 3 e 4, a câmara vê **as costas rosa** e o **rolo fica do outro lado, encostado à pele**.
- No Shot 4 o aparelho saiu inclinado como um lápis, com a ponta rosa no pé. Agora fica **deitado, atravessado na planta do pé**, com a ponta no ar.
- Dois planos de uso em vez de um: calcanhar (Shot 3) e base do dedo grande (Shot 4).
- Saíram "shaped like a pen" e "roller end", que sugeriam usar a ponta.
- Saíram a escova e a tampa: menos plástico em cena para o modelo confundir.
- O turno longo passou do carro para o vestiário: no banco do condutor não há espaço para mostrar o uso.

## Conferir em cada vídeo

- [ ] Nos Shots 3 e 4 vê-se a parte de trás rosa. **Se a janela do rolo estiver virada para a câmara durante o uso, deitar fora**
- [ ] O aparelho está deitado no pé, não inclinado como um lápis
- [ ] Só o cinza toca na pele; a ponta rosa está no ar
- [ ] O uso é só no pé, nunca na mão
- [ ] O rolo gira e a luz está entre o rolo e o anel
- [ ] Um só aparelho, cinco dedos, a mesma pessoa em todos os planos
- [ ] Etiqueta de IA ligada ao publicar

**Se o Shot 3 ou o 4 falhar:** gerar esse plano sozinho, só com a foto de uso dele como referência, e montar na edição.

## Prompts

### 1. Convidada de casamento (refaz o vídeo do anexo)
**Ficheiro:** `pedify_wedding_armchair_v2` · **Palavras faladas:** 27

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a bright bedroom before a wedding, front camera propped on a side table, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Black woman in her mid thirties with deep-brown skin and short natural curls, an ordinary everyday look, wearing a sleeveless emerald-green dress and small gold stud earrings. She is the only person in the video and looks the same in every shot. Setting: a mustard-yellow armchair beside a pale curtain, a low footstool with a folded white towel, a pair of gold strappy heels on the floor, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: warm, brisk, mid thirties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already holding one gold strappy heel to her ear like a telephone, nodding seriously, one finger raised at the lens to wait. She looks straight at the lens and says, completely serious: "Hello, feet? Wedding's in two hours."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The grey roller does the work."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the footstool, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the armchair with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin. Heels, meet heels."

SHOT 5 (16-20 s), medium shot, face and hands, the gold heels beside her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: soft daylight from a window on the right. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet bedroom ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already swinging the pair of gold heels by their straps beside her face; she sets them down and lifts the foot file into frame with her other hand. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Wedding in two hours. Heels are ready."
```

### 2. Mala de praia
**Ficheiro:** `pedify_beach_carryon_v2` · **Palavras faladas:** 22

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a bedroom while packing for a trip, front camera propped on a dresser, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A white woman in her early thirties with fair freckled skin and a light-brown chin-length bob, an ordinary everyday look, wearing a plain coral T-shirt and light-grey lounge shorts. She is the only person in the video and looks the same in every shot. Setting: a bed with white bedding, an overfilled navy carry-on, tan sandals on top, a folded white towel at the edge of the bed, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: bright, amused, early thirties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already bouncing up and down on top of the overstuffed carry-on, wearing a snorkel mask on her face in the middle of the bedroom. She pushes the mask up onto her forehead. The mask is gone from shot 2 on. She looks straight at the lens and says, completely serious: "Already at the beach. Mentally."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. It charges by USB."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the edge of the bed, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the bed with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "Smooths rough, dry skin. Sandals approved."

SHOT 5 (16-20 s), medium shot, face and hands, the open carry-on beside her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: late-morning daylight from a window on the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet bedroom ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already pressing the overstuffed carry-on lid down with both hands; it springs back up and one tan sandal slides out. She laughs and picks up the foot file from the bed. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Beach trip Friday, sandals already packed."
```

### 3. Varanda do hotel
**Ficheiro:** `pedify_beach_hotelbalcony_v2` · **Palavras faladas:** 24

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on a hotel balcony on a sunny morning, front camera propped on a small balcony table, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
An Indian American woman in her late twenties with medium-brown skin and long black hair in a loose side braid, an ordinary everyday look, wearing a loose white linen shirt and plain denim shorts. She is the only person in the video and looks the same in every shot. Setting: a wicker chair, a low footstool with a folded white towel, blue flip-flops on the floor, blurred palm fronds beyond a white railing, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: light, playful, late twenties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She has a blue flip-flop on each hand and is already clapping them together right in front of the lens, slap, slap, slap. She stops and bows. She looks straight at the lens and says, completely serious: "Applause, please. Vacation started."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The roller spins, you guide it."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the footstool, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the wicker chair with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin. Hello, vacation."

SHOT 5 (16-20 s), medium shot, face and hands, the flip-flops by the chair. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: bright open shade, morning sun behind the railing. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet outdoor ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already stepping into one blue flip-flop when the other skids away across the floor; she shrugs, drops into the chair and lifts the foot file. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Vacation, day one. Flip-flops by the door."
```

### 4. Pedicure na borda da banheira
**Ficheiro:** `pedify_pedicure_bathtubedge_v2` · **Palavras faladas:** 25

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a small bright bathroom on a Sunday, front camera propped on the bathroom counter, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Chinese American woman in her mid thirties with light skin and black hair in a tortoiseshell claw clip, an ordinary everyday look, wearing a soft grey sweatshirt and black joggers rolled to the calf. She is the only person in the video and looks the same in every shot. Setting: a wide white bathtub edge with a folded white towel, white tiles, five small unlabelled polish bottles in a row, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: chatty, warm, mid thirties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. Five unlabelled polish bottles in a row are already toppling like dominoes, click, click, click, in the foreground. The last one tips over and she leans into frame behind it, chin on her hands. She looks straight at the lens and says, completely serious: "There goes my salon appointment."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The grey roller does the smoothing."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the wide tub edge, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the tub edge with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "Smooths rough, dry skin, right at home."

SHOT 5 (16-20 s), medium shot, face and hands, the polish bottles beside her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: soft daylight from a frosted window on the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet bathroom ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already setting the fifth polish bottle in the row when it tips and the whole row falls like dominoes; she laughs and picks up the foot file. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Salon pedicure? Booked out for weeks."
```

### 5. Sofá com kit de unhas
**Ficheiro:** `pedify_pedicure_couch_v2` · **Palavras faladas:** 24

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on a living-room couch in the evening, front camera propped on the coffee table, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Latina woman in her mid forties with light-tan skin and shoulder-length curly dark-brown hair, an ordinary everyday look, wearing an olive-green cardigan over a white T-shirt and beige lounge pants. She is the only person in the video and looks the same in every shot. Setting: a beige couch, a knitted throw, a low ottoman with a folded white towel, a plain fabric nail-kit pouch, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: dry, friendly, mid forties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already lying back with a cucumber slice on each eye. One slice slides off and drops into her lap; she looks at the lens with that one eye. The slices are gone from shot 2 on. She looks straight at the lens and says, completely serious: "This is the salon now."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The grey part spins."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the ottoman, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the couch with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin. From the couch."

SHOT 5 (16-20 s), medium shot, face and hands, the open pouch beside her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: warm lamp light from the right. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet living room ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already tipping the open pouch upside down; cotton pads, a buffer block and the foot file spill onto the cushion. She picks up the foot file. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Salon's booked for weeks? Couch it is."
```

### 6. Pós-corrida no degrau
**Ficheiro:** `pedify_runners_porchstep_v2` · **Palavras faladas:** 27

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on the front-porch steps after a long run, front camera propped low on the porch floor, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
He grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Black man in his late thirties with deep-brown skin, short cropped hair and a short beard, an ordinary everyday look, wearing a plain grey running T-shirt and black running shorts. He is the only person in the video and looks the same in every shot. Setting: the top step of a wooden porch, a folded white towel on the step, a steel water bottle, a potted plant, softly out of focus. His feet are bare from shot 3 on.

VOICE
One voice only, his own: calm, steady, late thirties, natural American English, recorded on the phone microphone. He says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. He is already holding a grey running shoe against his ear like a seashell, eyes closed, listening with a peaceful smile. He opens his eyes. He looks straight at the lens and says, completely serious: "I can hear the finish line."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, his face behind it. He holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. His other hand rests in his lap. He says: "This is Pedify. A built-in light shows the spot."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. His bare foot rests on the white towel on the step, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. He sits on the top step with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. His voice continues over the picture: "It smooths the rough, dry skin on feet."

SHOT 5 (16-20 s), medium shot, face and hands, the water bottle beside him. The roller is still and the light is off. He holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. He says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as his hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: cool early-morning daylight from the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: his voice, the roller's hum in shots 2, 3 and 4, and quiet outdoor morning ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. He is already pulling one grey running shoe off by the heel; it slips and tumbles down two steps. He watches it go and lifts the foot file. He holds it by the pink handle, tip up, grey roller toward the lens. He says: "Long run done. Feet next."
```

### 7. Dia de prova
**Ficheiro:** `pedify_runners_racedayfloor_v2` · **Palavras faladas:** 24

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on a living-room floor on race day, front camera propped low against a stack of books, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A white woman in her early fifties with fair skin and grey-blonde hair in a low ponytail, an ordinary everyday look, wearing a plain teal long-sleeve running top and black running tights rolled above the ankle. She is the only person in the video and looks the same in every shot. Setting: a cream rug against a grey couch, a firm floor cushion with a folded white towel, a low wooden table, a plain round bronze medal on a blue ribbon, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: calm, clear, early fifties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already biting the bronze medal like a champion on a podium. She stops, takes it out of her mouth and inspects it, disappointed. She looks straight at the lens and says, completely serious: "Not chocolate. Worth checking."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The roller spins, you guide it."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the floor cushion, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the rug with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "Smooths rough, dry skin. Easiest lap today."

SHOT 5 (16-20 s), medium shot, face and hands, the medal on the table beside her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: soft afternoon daylight from a window on the right. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet living room ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already lifting the bronze medal over her head; it lands on the low table with a clunk beside the foot file, and she picks the foot file up. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Race day. Medal off. Feet next."
```

### 8. Vestiário, pós-turno
**Ficheiro:** `pedify_shifts_lockerbench_v2` · **Palavras faladas:** 23

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a quiet staff locker room after a long shift, front camera propped on a shelf, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Black woman in her early thirties with medium-brown skin and long braids in a high bun, an ordinary everyday look, wearing a plain dark-green polo shirt and black work trousers rolled above the ankle. She is the only person in the video and looks the same in every shot. Setting: a long wooden bench with a folded white towel, plain grey lockers, white sneakers on the floor, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: low, deadpan, early thirties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already holding one white sneaker flat on both hands like a treasure, solemn. She lowers it slowly onto the locker shelf and gives it a small salute. She looks straight at the lens and says, completely serious: "Rest now, soldier. Twelve hours."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. Grey roller, built-in light."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the bench, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the bench with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin. Sitting down."

SHOT 5 (16-20 s), medium shot, face and hands, the sneakers under the bench. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: even soft ceiling light. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already pulling one white sneaker off by the heel and drops it on the floor with a thud without looking; still deadpan, she lifts the foot file. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Twelve-hour shift. Shoes finally off."
```

### 9. Sofá, de uniforme
**Ficheiro:** `pedify_shifts_scrubscouch_v2` · **Palavras faladas:** 27

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on a living-room couch after a long shift, front camera propped on the coffee table, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
He grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Filipino man in his early forties with light-brown skin and short black hair greying at the temples, an ordinary everyday look, wearing plain navy scrubs. He is the only person in the video and looks the same in every shot. Setting: a dark-grey couch with mustard pillows, a low ottoman with a folded white towel, a side table with a lamp, softly out of focus. His feet are bare from shot 3 on.

VOICE
One voice only, his own: dry, tired, early forties, natural American English, recorded on the phone microphone. He says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. The couch is empty for an instant as he tips into frame like a falling tree and lands face down on the soft cushions. He stays there, lifts his head and raises one thumb. He looks straight at the lens and says, completely serious: "Twelve hours. I live here now."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, his face behind it. He holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. His other hand rests in his lap. He says: "This is Pedify. The roller does the spinning."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. His bare foot rests on the white towel on the ottoman, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. He sits on the couch with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. His voice continues over the picture: "It smooths rough, dry skin. No effort left anyway."

SHOT 5 (16-20 s), medium shot, face and hands, the mustard pillow beside him. The roller is still and the light is off. He holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. He says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as his hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: warm lamp light from the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: his voice, the roller's hum in shots 2, 3 and 4, and quiet living room ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. He is already dropping backwards onto the couch and a mustard pillow bounces onto the floor; he reaches to the side table and lifts the foot file. He holds it by the pink handle, tip up, grey roller toward the lens. He says: "Twelve hours standing. The couch wins."
```

### 10. Noite de spa à luz de vela
**Ficheiro:** `pedify_spa_candletub_v2` · **Palavras faladas:** 25

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a dim warm bathroom in the evening, front camera propped on the bathroom counter, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Middle Eastern woman in her late thirties with olive skin and dark wavy hair in a loose bun, an ordinary everyday look, wearing a plain cream waffle bathrobe, closed and tied, over a T-shirt. She is the only person in the video and looks the same in every shot. Setting: a wide white bathtub edge with a folded white towel, one plain pillar candle on the counter, a small green plant, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: calm, soft, late thirties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already ringing a small brass bell at the bathroom counter like a receptionist, very formal, a folded towel over her arm. She looks left and right, then greets herself. She looks straight at the lens and says, completely serious: "Spa for one? Right this way."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. It has a built-in light."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the wide tub edge, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the tub edge with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin. Candle optional."

SHOT 5 (16-20 s), medium shot, face and hands, the candle glowing behind her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: warm candle glow plus a soft ceiling light, face clearly visible. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet bathroom ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already touching a long lighter to the pillar candle; the flame catches and warm light spreads over her face. She lifts the foot file. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Spa night at home, no appointment."
```

### 11. Cama, noite de série
**Ficheiro:** `pedify_spa_bed_v2` · **Palavras faladas:** 24

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot on a bed at home in the evening, front camera propped on a pillow at the foot of the bed, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A mixed-race woman in her mid twenties with light-brown skin and dark curly hair in a satin scrunchie, an ordinary everyday look, wearing an oversized lavender T-shirt and grey cotton lounge pants rolled above the ankle. She is the only person in the video and looks the same in every shot. Setting: sage-green bedding, two pillows, a folded white towel on a firm cushion at the edge of the bed, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: soft, relaxed, mid twenties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already wrapped from chin to toes in the sage-green duvet like a burrito, only her face showing, wiggling sideways across the bed toward the lens. She stops. She looks straight at the lens and says, completely serious: "I'm not leaving. Ever."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. The grey roller spins for you."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the firm cushion, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the bed with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "Smooths rough, dry skin. Stay in bed."

SHOT 5 (16-20 s), medium shot, face and hands, the pillows behind her. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: warm bedside lamp light from the right. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet bedroom ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already falling back into the pillows with a happy sigh, then sits straight up again and lifts the foot file from the duvet. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Spa night in bed. No appointment needed."
```

### 12. Pós-aula de dança
**Ficheiro:** `pedify_barefoot_dancebag_v2` · **Palavras faladas:** 24

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in an apartment entry hall, just home from dance class, front camera propped on a low shelf by the door, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
She grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Japanese American woman in her mid twenties with light skin and straight black hair in a high ponytail, an ordinary everyday look, wearing a loose grey sweatshirt and black leggings ending above the ankle. She is the only person in the video and looks the same in every shot. Setting: a low wooden bench with a folded white towel, a white wall with coat hooks, a black duffel bag, softly out of focus. Her feet are bare from shot 3 on.

VOICE
One voice only, her own: calm, light, mid twenties, natural American English, recorded on the phone microphone. She says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. She is already spinning through the front door on tiptoe, ponytail and black duffel bag flying around her. She lands in a wobbly final pose, arms up. She looks straight at the lens and says, completely serious: "Class ended. Nobody told my legs."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, her face behind it. She holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. Her other hand rests in her lap. She says: "This is Pedify. It recharges over USB."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. Her bare foot rests on the white towel on the low bench, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. She sits on the low bench with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. Her voice continues over the picture: "It smooths rough, dry skin before class."

SHOT 5 (16-20 s), medium shot, face and hands, the duffel bag at her feet. The roller is still and the light is off. She holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. She says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as her hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: soft evening daylight from a doorway on the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: her voice, the roller's hum in shots 2, 3 and 4, and quiet apartment ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. She is already letting the duffel bag slide off her shoulder; it thuds onto the floor. She drops onto the bench and lifts the foot file from the open bag. She holds it by the pink handle, tip up, grey roller toward the lens. She says: "Barefoot class tomorrow. Quick foot routine."
```

### 13. Tapete de ioga
**Ficheiro:** `pedify_barefoot_yogamat_v2` · **Palavras faladas:** 26

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video shot in a living room after a yoga flow, front camera propped low against a floor cushion, edited into five shots with four jump cuts.

REFERENCE
The reference image is the product sheet of ONE device, the Pedify foot file: use its exact shape, colours and proportions. It shows the FRONT (open window with the grey roller), the plain pink BACK, and the roller side against a heel and a toe; the people, feet, skin and backgrounds come only from this text. The sheet layout stays out of the video.

THE DEVICE
One slim cordless wand, about as long as a hand, identical in every shot. In order from top to bottom: a small closed pink tip; a long GREY gritty roller sitting in an open window on ONE side of the head; a small white light on the pink body just below the roller, between the roller and the ring; a polished rose-gold ring; a long smooth pink handle.
The grey roller is the only working part. It lies lengthwise along the head and spins around its own long axis. The pink tip, the pink back, the ring and the handle are plain casing.

HOW IT IS USED
He grips the pink handle below the rose-gold ring. The device has two sides. FRONT: the open window with the grey roller. BACK: closed smooth pink. In use the FRONT is pressed to the skin and the BACK faces the camera: the device sits between the camera and the foot, so the camera sees plain pink casing while the grey roller is hidden behind it, lying flat on the skin. The grey roller is the only contact. The device always lies parallel to the skin, and the closed pink tip stays past the foot in open air. The light, also on the front, leaves a soft glow on the skin. The device is used only on the foot.

PRESENTER
A Hispanic man in his mid fifties with tan skin, short grey hair and a trimmed grey beard, an ordinary everyday look, wearing a charcoal T-shirt and dark-blue joggers rolled above the ankle. He is the only person in the video and looks the same in every shot. Setting: a dark-green yoga mat on a light wooden floor, a firm bolster with a folded white towel, a large potted plant, softly out of focus. His feet are bare from shot 3 on.

VOICE
One voice only, his own: low, slow, warm, mid fifties, natural American English, recorded on the phone microphone. He says the product name PED-ih-fy.

SHOT 1 (0-3.5 s), THE SCROLL-STOPPER, medium shot, moving from the first frame. The foot file is out of frame until shot 2. He is already standing completely wrapped in the green yoga mat, only his face showing over the top. The mat springs open and he looks down at himself. He looks straight at the lens and says, completely serious: "Rolled up the wrong thing."

SHOT 2 (3.5-7 s), close shot, the device large in the foreground, his face behind it. He holds the device upright and still, tip up, the open window with the grey roller facing the lens. The roller starts spinning and the small white light below it turns on. His other hand rests in his lap. He says: "This is Pedify. Only the grey roller touches skin."

SHOT 3 (7-11.5 s), close-up, phone low behind the foot, THE PINK BACK OF THE DEVICE FACING THE CAMERA. His bare foot rests on the white towel on the bolster, toes pointing away from the camera, the back of the heel toward the camera. The device stands upright between the camera and the heel: hand and pink handle at the top, pink tip pointing down in open air. The camera sees its smooth closed pink back; the window with the grey roller is on the far side, turned away from the camera and pressed flat to the back of the heel, a thin grey edge showing where it meets the skin. The hand glides it slowly 3 cm up and 3 cm down, three times, always in contact. A soft white glow spills onto the heel around the device. Only the soft steady hum of the roller is heard.

SHOT 4 (11.5-16 s), close-up, THE PINK BACK OF THE DEVICE STILL FACING THE CAMERA. He sits on the mat with that ankle resting on the opposite knee, the sole turned toward the camera, toes pointing right, one hand steadying the foot. The device lies FLAT against the sole like a bar laid across it, at the ball of the foot just below the big toe, parallel to the skin: hand and handle above the foot, pink tip hanging past the lower edge of the foot in open air. The camera sees its smooth closed pink back covering that strip of skin; the grey roller is underneath, its whole length on the skin. It glides slowly left and right, twice. His voice continues over the picture: "It smooths rough, dry skin. Slow and light."

SHOT 5 (16-20 s), medium shot, face and hands, the green mat around him. The roller is still and the light is off. He holds the device upright at chest height by the pink handle, tip up, grey roller toward the lens. He says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Clean healthy feet with five natural toes, the same skin tone as his hands, the skin looking the same from start to end. Relaxed unhurried speech, lips matching every word. Lighting: soft morning daylight from a tall window on the left. Ordinary phone image, natural skin texture, slight handheld wobble. Audio: his voice, the roller's hum in shots 2, 3 and 4, and quiet living room ambience. A clean picture, free of text, captions, logos and music.
```

**Abertura B, a antiga (só para comparar): trocar a linha SHOT 1 por esta.**

```
SHOT 1 (0-3.5 s), medium shot, face and hands. He is already rolling the yoga mat up; he lets go and it springs open across the floor. He laughs quietly, sits down on it and lifts the foot file. He holds it by the pink handle, tip up, grey roller toward the lens. He says: "Barefoot flow tomorrow too. Quick foot routine."
```
