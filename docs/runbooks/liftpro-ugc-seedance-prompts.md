# LiftPro: 12 prompts UGC refeitos (Seedance 2.6, 9:16, 20 s)

Pedido do dono em 23/12/2026: nos testes, as bases saíram **sem rodas** e a alavanca não estava a ser usada na ordem certa. Substitui os 12 prompts de LiftPro de [anuncios-ugc-videos.md](anuncios-ugc-videos.md). Fundamento: `knowledge/frameworks/ugc-video-production.md` §9, `knowledge/frameworks/ugc-studio-picsart.md` §3, `knowledge/brand/forbidden_claims.md` §8.

**Estado:** rascunho. Nenhum vídeo gerado com esta versão e nenhum passou pelo A5.

## Como usar

1. Seedance 2.6 no Dreamina, 9:16, 20 s, áudio ligado.
2. Anexar as **3 imagens nesta ordem** (`anexos/liftpro-referencias/`):
   - `1-folha-produto.jpg` = `@image1`
   - `2-base-rodas.jpg` = `@image2`
   - `3-alavanca-em-uso.jpg` = `@image3`
3. Colar um prompt inteiro por vídeo. **Testar o vídeo 1 antes de gerar os outros.**

## Como o produto funciona (lido nas fotos)

| Peça | O que é |
|---|---|
| Alavanca | Barra vermelha, manopla preta. Na ponta, chapa que entra debaixo do móvel e 3 rodinhas de apoio |
| Base (4) | Disco preto em cima, **4 rodas pretas em baixo** (16 no total) |

**Ordem:** alavanca levanta um canto → base entra → repete nos 4 cantos → **alavanca sai** → empurra o móvel com a mão.

## Deitar o vídeo fora se

- alguma base aparecer sem rodas, ou lisa por baixo;
- a alavanca continuar debaixo do móvel enquanto ele anda;
- houver mais de 4 bases ou mais de 1 alavanca;
- o móvel inclinar, ou a pessoa fizer força.

## O que mudou no texto

- Saiu a fala "wheels turn in any direction": nas fotos as rodas são fixas e paralelas (ver C-35 em `docs/RECONCILIATION.md`).
- Saíram o tapete dos vídeos 3 e 5 (o móvel rola em piso liso) e as mesas altas dos vídeos 9 e 10 (viraram armários baixos, onde a alavanca encaixa na borda de baixo).
- Continua proibido: peso, costas ou lesão, "no scratches", preço.

## Prompts

### 1. Apartamento vazio, sofá no meio
**Ficheiro:** `liftpro_moving_emptyapartment_marcus_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Moving day, and the help's a no-show?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Black man in his early thirties with deep-brown skin, a short fade haircut and a short beard, an ordinary everyday look, wearing a plain heather-grey T-shirt and dark joggers, all plain. He is the only person in the video. Place: an empty living room on moving day: bare white walls, light laminate floor, a bare window, a stack of plain unprinted cardboard boxes, and a charcoal two-seat sofa on four short wooden legs in the middle of the room. The lever and the pads are ready beside the sofa.

VOICE
One voice only, his own: low, even, deadpan, early thirties, natural American English, recorded on the phone microphone. He says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a cardboard box at waist height. He is already crouched at the left end of the sofa, both hands open under the arm in a ready-to-lift pose, looking at the other end, where nobody is. He drops his hands, straightens up and picks the red lever up from the seat cushion. He looks at the lens and says: "Moving day. Nobody showed up to help."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, his face and hands behind the product. He holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. He rolls one wheel with his thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside him. He says: "This is LiftPro. One lever, four roller pads."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the sofa, his hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the sofa staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole sofa in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the sofa, for the whole shot. He stands upright and relaxed and pushes with one open hand: the sofa rolls level and smooth, about four feet straight across the floor toward the window wall, the black wheels turning in plain view under each red pad. It glides to a stop. He looks left, then right, across the empty room and shrugs. He says: "Couch moved. Still nobody here. Fine."

SHOT 5 (17-20 s), same framing as shot 1, the sofa in its new spot on the four red pads. He stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: flat midday daylight from the bare window. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: his voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and slightly echoey empty-room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 2. Corredor do aluguel novo
**Ficheiro:** `liftpro_moving_rentalhallway_priya_v2` · **Palavras faladas:** 24
**Gancho B (trocar só a frase do Shot 1):** "This couch is not staying in the hallway."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A South Asian woman in her late twenties with medium-brown skin and long black hair in a low braid, an ordinary everyday look, wearing an oversized faded-green sweatshirt and black leggings, all plain. She is the only person in the video. Place: the entry hallway of a rental apartment opening onto a bright living room: white walls, light wood floor, two plain unprinted boxes against the wall, and a mustard-yellow loveseat on four short black legs standing lengthwise in the hallway, blocking most of it. The lever and the pads are ready beside the loveseat.

VOICE
One voice only, her own: dry, quick, late twenties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a box at the living-room end, at knee height. She is already squeezing sideways between the loveseat and the wall, back flat to the wall, holding the red lever high above her head. She pops out at the front and lowers the lever to chest height. She looks at the lens and says: "New place. Zero helpers. One couch."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. Four wheels under every pad."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the loveseat, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the loveseat staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole loveseat in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the loveseat, for the whole shot. She stands upright and relaxed and pushes with one open hand: the loveseat rolls level and smooth, about five feet straight down the hallway into the living room, the black wheels turning in plain view under each red pad. It glides to a stop. She sweeps her free palm toward the open hallway. She says: "And it's through. Hallway's clear again."

SHOT 5 (17-20 s), same framing as shot 1, the loveseat in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft daylight spilling from the living room. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 3. Sala, aspirador trava no sofá
**Ficheiro:** `liftpro_deepclean_livingroomvacuum_dana_v2` · **Palavras faladas:** 26
**Gancho B (trocar só a frase do Shot 1):** "Nobody's vacuumed under this couch in months."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A white woman in her mid forties with fair skin and shoulder-length wavy light-brown hair with a few grey strands, an ordinary everyday look, wearing a chambray shirt with rolled sleeves and jeans, all plain. She is the only person in the video. Place: a lived-in living room: white wall, warm oak floor with no rug, a potted snake plant, a plain matte-grey stick vacuum, and an oatmeal two-seat sofa on four short wooden legs against the wall. The lever and the pads are ready beside the sofa.

VOICE
One voice only, her own: warm, bright, playful, mid forties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone low on the floor. The vacuum head is already gliding toward the sofa; it bumps the low sofa base and stops. She switches it off, crouches beside the red lever and peers into the dark gap under the sofa. The vacuum is silent before she speaks. She looks at the lens and says: "What's been living under that couch?"

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. The lever lifts each corner slightly."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the sofa, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the sofa staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole sofa in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the sofa, for the whole shot. She stands upright and relaxed and pushes with one open hand: the sofa rolls level and smooth, about three feet straight out from the wall, the black wheels turning in plain view under each red pad. It glides to a stop. Where it stood there is a light line of dust and one odd sock; she picks the sock up between two fingers. She says: "Oh. So that's where the socks went."

SHOT 5 (17-20 s), same framing as shot 1, the sofa in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: warm afternoon sun from a window on the left. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 4. Quarto, canto atrás da cômoda
**Ficheiro:** `liftpro_deepclean_bedroomdresser_mei_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "That corner hasn't seen a duster in years."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Chinese American woman in her mid thirties with light skin and a chin-length black bob, an ordinary everyday look, wearing a plain navy sweatshirt and grey joggers, all plain. She is the only person in the video. Place: a bedroom: soft-white walls, light wood floor, a made bed with plain linen bedding, and a low, wide white dresser with six drawers on four short legs in the corner, a narrow gap between its side and the wall. The lever and the pads are ready beside the dresser.

VOICE
One voice only, her own: clear, cheerful, mid thirties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone low on the floor. She is already kneeling beside the dresser, pulling a fluffy duster out of the narrow gap with a grey dust bunny on its tip. She holds it up with one raised eyebrow, her other hand on the red lever. She looks at the lens and says: "What's been living behind that dresser?"

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. One roller pad under each corner."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the dresser, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the dresser staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole dresser in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the dresser, for the whole shot. She stands upright and relaxed and pushes with one open hand: the dresser rolls level and smooth, about three feet straight along the wall, away from the corner, the black wheels turning in plain view under each red pad. It glides to a stop. In the bare corner lies one small gold earring; she picks it up and holds it between two fingers. She says: "Found the corner. And one earring."

SHOT 5 (17-20 s), same framing as shot 1, the dresser in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft morning daylight from a window on the right. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 5. Domingo, sala nova
**Ficheiro:** `liftpro_rearrange_sundaymakeover_sofia_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Does the couch look better over there?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Latina woman in her late thirties with light-tan skin and dark curly hair in a high bun, an ordinary everyday look, wearing a plain white linen shirt and rust-coloured wide trousers, all plain. She is the only person in the video. Place: a living room mid-makeover: white walls, light wood floor, a floor lamp, a rolled-up cream rug against the wall, throw pillows piled on a side chair, and a sage-green two-seat sofa on four short tapered wooden legs in the middle of the bare floor. The lever and the pads are ready beside the sofa.

VOICE
One voice only, her own: warm, wry, late thirties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a low stool at knee height. She is already standing with her head tilted, looking from the sofa to the window and back. She sighs, bends down and picks the red lever up from the floor. She looks at the lens and says: "Third couch layout this week. Still wrong."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. Every pad rolls on four wheels."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the sofa, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the sofa staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole sofa in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the sofa, for the whole shot. She stands upright and relaxed and pushes with one open hand: the sofa rolls level and smooth, about four feet straight across the bare floor toward the window, the black wheels turning in plain view under each red pad. It glides to a stop. She steps back, one hand on her hip, and tilts her head, not convinced. She says: "New layout. Ask again tomorrow."

SHOT 5 (17-20 s), same framing as shot 1, the sofa in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: bright Sunday daylight from a window on the right. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 6. Estante para outra parede
**Ficheiro:** `liftpro_rearrange_bookshelfwall_renee_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Is that bookshelf on the right wall?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Black woman in her early fifties with deep-brown skin, short natural curls flecked with grey and round tortoiseshell glasses, an ordinary everyday look, wearing a long-sleeved terracotta top and wide-leg jeans, all plain. She is the only person in the video. Place: a reading corner: warm-white walls, mid-brown wood floor, a window with a linen curtain, and a low, wide two-shelf walnut bookcase on four short legs, holding one trailing plant and two woven baskets. The lever and the pads are ready beside the bookcase.

VOICE
One voice only, her own: rich, calm, dry, early fifties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a chair seat at knee height. She is already stepping backwards, making a rectangle with her fingers and squinting through it at the bookcase. She swings the finger-frame toward the window, nods once and takes the red lever from the side of the bookcase. She looks at the lens and says: "Bookshelf's on the wrong wall. Again."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. A lever and four roller pads."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the bookcase, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the bookcase staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole bookcase in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the bookcase, for the whole shot. She stands upright and relaxed and pushes with one open hand: the bookcase rolls level and smooth, about four feet straight along the wall toward the window, the black wheels turning in plain view under each red pad. It glides to a stop. She straightens one basket and steps back to look it over. She says: "Much better wall. For now, anyway."

SHOT 5 (17-20 s), same framing as shot 1, the bookcase in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft afternoon daylight through the linen curtain. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 7. Dia de pintura
**Ficheiro:** `liftpro_painting_paintingroom_daniel_v2` · **Palavras faladas:** 27
**Gancho B (trocar só a frase do Shot 1):** "You can't paint a wall you can't reach."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Korean American man in his mid forties with light skin and short black hair with grey at the temples, an ordinary everyday look, wearing an old white T-shirt with a few dried paint flecks and khaki work trousers, all plain. He is the only person in the video. Place: a room on painting day: old pale-yellow walls, one wall edged with plain blue tape, bare wood floor, a step stool, a clean dry paint roller on a pole, and an oak sideboard on four short legs against the taped wall. The lever and the pads are ready beside the sideboard.

VOICE
One voice only, his own: steady, practical, friendly, mid forties, natural American English, recorded on the phone microphone. He says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on the step stool at knee height. The dry paint roller on its pole is already reaching for the wall above the sideboard and stops short. He lowers the pole, breathes out and picks the red lever up from the floor. He looks at the lens and says: "Painting day. Furniture everywhere in the way."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, his face and hands behind the product. He holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. He rolls one wheel with his thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside him. He says: "This is LiftPro. One roller pad goes under each corner."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the sideboard, his hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the sideboard staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole sideboard in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the sideboard, for the whole shot. He stands upright and relaxed and pushes with one open hand: the sideboard rolls level and smooth, about four feet straight out from the wall into the room, the black wheels turning in plain view under each red pad. It glides to a stop. He taps the dry roller once against the bare wall. He says: "Wall's clear. Now, the actual painting."

SHOT 5 (17-20 s), same framing as shot 1, the sideboard in its new spot on the four red pads. He stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: even daylight from an uncovered window on the left. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: his voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 8. Garagem, armário na frente
**Ficheiro:** `liftpro_painting_garagecabinet_luis_v2` · **Palavras faladas:** 26
**Gancho B (trocar só a frase do Shot 1):** "If one cabinet is blocking the whole wall..."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Latino man in his mid fifties with tan skin, short salt-and-pepper hair and a moustache, an ordinary everyday look, wearing a faded navy work shirt with rolled sleeves and worn jeans, all plain. He is the only person in the video. Place: a home garage with the door closed: smooth concrete floor, a scuffed off-white wall, a workbench softly out of focus, and a plain grey waist-high wooden cabinet on four short legs against the wall. The lever and the pads are ready beside the cabinet.

VOICE
One voice only, his own: warm, gravelly, practical, mid fifties, natural American English, recorded on the phone microphone. He says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on an upturned plain bucket at knee height. He is already crouched at the baseboard running a strip of plain blue tape along it; his hand bumps the side of the cabinet and the tape stops. He taps the cabinet twice, stands and takes the red lever from its top. He looks at the lens and says: "Painting the garage. Cabinet's in the way."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, his face and hands behind the product. He holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. He rolls one wheel with his thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside him. He says: "This is LiftPro. The lever lifts it just slightly."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the cabinet, his hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the cabinet staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole cabinet in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the cabinet, for the whole shot. He stands upright and relaxed and pushes with one open hand: the cabinet rolls level and smooth, about four feet straight out from the wall, the black wheels turning in plain view under each red pad. It glides to a stop. Behind it the wall shows a clean rectangle of older paint; he waves at it with the tape roll. He says: "There's the wall. Hello, old paint."

SHOT 5 (17-20 s), same framing as shot 1, the cabinet in its new spot on the four red pads. He stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: cool daylight from a small side window plus one plain garage light. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: his voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet garage ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 9. Sala de jogos, cabo caído
**Ficheiro:** `liftpro_setup_gameroomdesk_kenji_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Where do cables go behind the cabinet?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Japanese American man in his early twenties with light skin and shaggy black hair, an ordinary everyday look, wearing a plain black oversized T-shirt and grey joggers, plain black headphones around his neck, all plain. He is the only person in the video. Place: a small game room: dark-grey walls, dark laminate floor, half-open blinds, a soft purple-blue glow on the back wall, and a low black media cabinet on four short legs against the wall, with one switched-off monitor on it. The lever and the pads are ready beside the cabinet.

VOICE
One voice only, his own: soft, flat, deadpan, early twenties, natural American English, recorded on the phone microphone. He says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a shelf at cabinet height. A plain black cable is already sliding off the back edge of the cabinet. He lunges after it and misses; it drops behind with a soft tap. He turns to the lens with a flat face and lifts the red lever. He looks at the lens and says: "Cable fell behind the cabinet. Of course."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, his face and hands behind the product. He holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. He rolls one wheel with his thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside him. He says: "This is LiftPro. Four wheels under every pad."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the cabinet, his hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the cabinet staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole cabinet in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the cabinet, for the whole shot. He stands upright and relaxed and pushes with one open hand: the cabinet rolls level and smooth, about two feet straight out from the wall, the black wheels turning in plain view under each red pad. It glides to a stop. He reaches into the open gap and comes up holding the black cable with a small clump of dust on it. He says: "There it is. With some dust."

SHOT 5 (17-20 s), same framing as shot 1, the cabinet in its new spot on the four red pads. He stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: daylight through half-open blinds plus a plain desk lamp. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: his voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 10. Escritório, a caneta atrás do móvel
**Ficheiro:** `liftpro_setup_homeofficewindow_amira_v2` · **Palavras faladas:** 27
**Gancho B (trocar só a frase do Shot 1):** "Why is the cabinet in the darkest corner?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A Middle Eastern woman in her early thirties with olive skin and long dark-brown hair in a loose low ponytail, an ordinary everyday look, wearing a cream knit sweater and black trousers, all plain. She is the only person in the video. Place: a small home office: warm-white walls, light oak floor, a bright window with a sheer curtain, and a low white storage cabinet on four short wooden legs pushed into the dim corner, a plain ceramic pen cup on top. The lever and the pads are ready beside the cabinet.

VOICE
One voice only, her own: smooth, even, deadpan, early thirties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a low shelf at knee height. She is already on her knees, one arm stretched into the gap behind the cabinet up to the shoulder. She pulls it out, shows the lens her empty hand and takes the red lever from the top of the cabinet. She looks at the lens and says: "Pen rolled behind the cabinet. Of course."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. No tools needed, just the lever."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the cabinet, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the cabinet staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole cabinet in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the cabinet, for the whole shot. She stands upright and relaxed and pushes with one open hand: the cabinet rolls level and smooth, about four feet straight along the wall toward the window, the black wheels turning in plain view under each red pad. It glides to a stop. She picks up a single plain pen from the bare corner and holds it up. She says: "Pen's back. Cabinet gets the window now."

SHOT 5 (17-20 s), same framing as shot 1, the cabinet in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft daylight from the window across the room. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 11. Aluguel, piso de madeira
**Ficheiro:** `liftpro_renters_rentallivingroom_noah_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Rental floors and dragged couches don't mix."

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A white man in his late twenties with fair skin, short sandy-brown hair, wire-frame glasses and light stubble, an ordinary everyday look, wearing a plain oatmeal crewneck sweater and dark jeans, all plain. He is the only person in the video. Place: the living room of a rental: off-white walls, honey-coloured wood floor, a tall potted plant, a plain floor lamp, and a navy two-seat sofa on four short wooden legs in the middle of the room. The lever and the pads are ready beside the sofa.

VOICE
One voice only, his own: calm, clear, factual, late twenties, natural American English, recorded on the phone microphone. He says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a low shelf at knee height. He is already bent at the end of the sofa with both hands on the arm, about to drag it. He stops before it moves, looks at the wood floor, shakes his head once and picks up the red lever. He looks at the lens and says: "Dragging the couch across rental floors? Nope."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, his face and hands behind the product. He holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. He rolls one wheel with his thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside him. He says: "This is LiftPro. Rubber on top, wheels underneath."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the sofa, his hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the sofa staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole sofa in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the sofa, for the whole shot. He stands upright and relaxed and pushes with one open hand: the sofa rolls level and smooth, about four feet straight across the floor toward the wall, the black wheels turning in plain view under each red pad. It glides to a stop. He gestures once, palm down, across the clear floor. He says: "Couch moved. No dragging at all."

SHOT 5 (17-20 s), same framing as shot 1, the sofa in its new spot on the four red pads. He stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." He ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft daylight from a window on the left. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: his voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```

### 12. Estúdio, lugar para o tapete de ioga
**Ficheiro:** `liftpro_renters_studioyogamat_zoe_v2` · **Palavras faladas:** 25
**Gancho B (trocar só a frase do Shot 1):** "Where does a yoga mat even fit here?"

```text
Vertical 9:16, exactly 20 seconds. A phone-filmed creator video, the phone propped up, edited into five shots with four jump cuts.

REFERENCES
@image1 is the product sheet of ONE furniture mover set, LiftPro. @image2 is the underside of one roller pad with its four black wheels. @image3 shows the lever and the pads in place under furniture. Use their exact shapes, colours and proportions. The room, the furniture and the hands come only from this text; the sheet layout stays out of the video.

THE SET: one lever and four identical roller pads, bright red and black, the same in every shot.
LEVER: a slim straight red metal bar about as long as a forearm. Hand end: black ribbed grip with a small black loop. Other end: a bent red lifting plate and, just behind it, a short row of three black rubber wheels on one axle, which stand on the floor as the pivot.
PAD: a red rectangle about the size of a hand, one rounded tab with a round hole, a round black rubber disc on top. Underneath, an open red tray with four compartments, one black cylindrical wheel on a metal axle in each: FOUR BLACK WHEELS UNDER EVERY PAD, as in @image2. On the floor the pad stands on its wheels, the red body slightly raised, the black wheels showing in the gap below its edge. The wheels are fixed and parallel; the pad rolls straight, in the direction of its tab.

ORDER OF USE
The lever only lifts one corner slightly so that a pad can go under it. When all four pads are in place, the lever comes out and lies on the floor, away from the furniture. Then one hand pushes the furniture and it rolls on the pads alone.

PRESENTER AND PLACE
A mixed-race woman in her mid twenties with light-brown skin and shoulder-length dark curly hair held by a plain headband, an ordinary everyday look, wearing a plain sage-green tank top, black leggings and plain white sneakers, all plain. She is the only person in the video. Place: a small rented studio: white walls, pale wood floor, a bed with plain bedding softly out of focus, and a rust-orange armchair on four short wooden legs in the only open patch of floor. The lever and the pads are ready beside the armchair.

VOICE
One voice only, her own: soft, calm, factual, mid twenties, natural American English, recorded on the phone microphone. She says the product name LIFT-pro.

SHOT 1 (0-3.5 s), medium-wide shot, phone on a low stool at knee height. A plain teal yoga mat is already unrolling across the floor; it bumps into the armchair's legs and curls back. She looks at the mat, at the armchair, then picks up the red lever from the floor. She looks at the lens and says: "Dragging the armchair across rental floors? Nope."

SHOT 2 (3.5-7.5 s), close shot, phone low on the floor, her face and hands behind the product. She holds one red pad close to the lens with its underside facing the camera, exactly like @image2: the red tray and its four black wheels fill the middle of the frame in sharp focus. She rolls one wheel with her thumb, then turns the pad over so the black rubber disc faces up. The lever and the other three pads lie on the floor beside her. She says: "This is LiftPro. For hardwood, laminate, and carpet."

SHOT 3 (7.5-12 s), close shot at floor level on one front corner of the armchair, her hands and forearms in frame. The lever's red plate is under the bottom edge beside the leg, its three black wheels on the floor, as in @image3. One hand presses the black grip down and the corner rises slightly, the armchair staying level. The other hand rolls one red pad in under that leg on its four black wheels, black disc up. The grip comes up, the leg settles on the centre of the black disc, and the lever slides out. Only the soft clunk of the lever and the light sound of small wheels.

SHOT 4 (12-17 s), wide shot, phone low on the floor, the whole armchair in frame. One red pad stands under each of the four legs, black wheels on the floor, all four tabs pointing the same way. The lever lies on the floor at the edge of the frame, well away from the armchair, for the whole shot. She stands upright and relaxed and pushes with one open hand: the armchair rolls level and smooth, about three feet straight across the floor toward the corner, the black wheels turning in plain view under each red pad. It glides to a stop. She flicks the yoga mat flat over the open floor with one hand. She says: "Armchair's over there. Mat fits now."

SHOT 5 (17-20 s), same framing as shot 1, the armchair in its new spot on the four red pads. She stands beside it, holding the lever upright by its black grip at chest height, and says: "Shop now at Homefy." She ends on a small smile.

LOOK AND SOUND
Relaxed unhurried speech, lips matching every word. Lighting: soft morning daylight from a window on the right. Ordinary phone image, natural skin texture, the phone still on its prop. Audio: her voice, the lever's clunk in shot 3, the rolling wheels in shots 3 and 4, and quiet room ambience. A clean picture, free of text, captions, logos, mirrors and music.
```
