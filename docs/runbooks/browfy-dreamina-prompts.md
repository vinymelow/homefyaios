# Browfy — prompts do Dreamina (página de vendas)

> **Para gerar, usar os documentos únicos:** `paginas-produto-videos.md` e `paginas-produto-imagens.md` (os prompts foram copiados para lá em 19/12/2026). Este ficheiro fica como histórico do estado da página.

Página: seção `sections/pdp-browfy.liquid` no tema rascunho **"WAREHOUSE + Browfy (rascunho 2026-12-08)"**. Cada arquivo entra num campo da seção (editor do tema → Browfy page). Campo vazio = some da página.

## Como fazer (para todos)

1. No Dreamina, anexe como **referência** a foto do produto com fundo branco (a caneta marrom com 4 pontas). Ela fixa o formato da caneta.
2. Cole o prompt (em inglês, é a língua que o modelo entende melhor).
3. Baixe e mande o arquivo aqui com o código do slot no nome (ex.: `G3.png`).

Regras que valem para todos (já estão nos prompts):

- **Sem logo nem texto na caneta** (a foto do fornecedor tem a marca SUAKE: não pode aparecer).
- Nada de "antes e depois" de pele, nada que pareça tatuagem ou microblading.
- Rosto: só parte do rosto (sobrancelha e olho), nunca uma pessoa "dando depoimento".
- Vídeos: 5 s, sem som, loop.

## Galeria (topo da página)

| Slot | Tipo | Formato |
|---|---|---|
| G1 | vídeo loop | 4:5, 5 s |
| G2 | foto | 4:5 |
| G3 | foto | 1:1 |
| G4 | foto | 4:5 |
| G5 | foto | 4:5 |
| G6 | foto | 4:5 |

**G1 — vídeo de abertura: a caneta desenhando os fios**

```
Extreme close-up of a woman's natural eyebrow, slightly sparse at the front. A slim matte brown brow pen with a four-prong fine tip draws short upward flicks along the brow, leaving fine hair-like strokes in medium brown. Slow, steady hand, three strokes, then the pen lifts away. Soft window light from the left, real skin texture with visible pores and fine vellus hair, one tiny stray hair. Shot on a Sony A7 IV with a 90mm macro lens, shallow depth of field. No text, no logo on the pen, no makeup glitter. 5 seconds, seamless loop, no sound.
```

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

## Página (abaixo da galeria)

| Slot | Tipo | Formato | Onde aparece |
|---|---|---|---|
| P1 | foto | 16:9 | "A pencil draws one line" |
| S1 | vídeo loop | 1:1, 5 s | Passo 1: escolher a cor |
| S2 | vídeo loop | 1:1, 5 s | Passo 2: os fios |
| S3 | vídeo loop | 1:1, 5 s | Passo 3: tampar |
| L2 | foto | 1:1 | "Lives in your makeup bag" (opcional) |

**P1 — o problema (lápis comum)**

```
Wide shot on a bathroom counter: a worn wooden brow pencil with a blunt tip, pencil shavings and a small sharpener on a white ceramic tray, next to a makeup mirror. Soft overcast daylight from a window behind, slightly cool tones. Shot on a Canon EOS R6, 35mm, f/4. Real textures, a little powder dust on the tray. No faces, no text, no logos.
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

**L2 — na necessaire (opcional)**

```
An open linen makeup bag on a bed with a slim matte brown brow pen, a small mirror and a lip balm peeking out, warm afternoon light from a window on the right, soft wrinkles in the bedsheet. Shot on a Fujifilm X-T5, 33mm, f/2.8. No text, no logos on any item.
```

## Amostras das cores (guia de tonalidade, opcional)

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
