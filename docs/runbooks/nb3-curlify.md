# Curlify: estáticos com Nano Banana 3

Método e regras: `nb3-estaticos.md`. Produto: Curlify, $39.90, sem fio, 6 níveis de calor entre 150 e 200 °C, nas cores
White, Black e Rosé (fatos da loja).

**Não usar:**
- "salon-quality", "8 seconds per curl" e "in seconds", por causa do título da loja;
- o preço "de" $99;
- antes e depois no cabelo;
- promessa de presente "a tempo do Natal".

## Fotos de referência (anexar antes do prompt)

Base: `https://cdn.shopify.com/s/files/1/0619/5721/0250/`

| Uso | Arquivo |
|---|---|
| Variante White | `files/white-curly.png` |
| Variante Black | `files/black-curly.png` |
| Variante Rosé | `files/rose-curly.png` |
| Detalhe e ângulo | `files/Untitleddesign_51.png`, `products/curly-products.webp` |

**Como anexar:**
- Imagem de uma cor só: anexe a foto **dessa variante** e uma de detalhe.
- Peça com as 3 cores: anexe as 3.
- **Nunca anexe foto do fornecedor com rosto de modelo.**

## PRODUCT LOCK (colar no início de todo prompt)

```
PRODUCT LOCK (highest priority, overrides every other instruction):
The product is the exact cordless hair curler in the attached reference photos. Reproduce it as a faithful photograph
of that same object, not a redesign.
- Shape: one upright cylindrical handheld body with rounded ends. Same proportions, same length-to-width ratio as the
  reference.
- Top end: the same V-shaped notch with the narrow dark slot running down from it, where the hair goes in. Keep the
  notch shape, depth and slot width exactly as in the reference.
- Body: the glossy shell in the variant's own color (white, black or rose, as in that variant's reference), the same
  metallic accent rings at the ends, the same diamond/quilted embossed texture on the lower half.
- Controls: the same small display window, the same buttons, in the same number, size, shape and position as in the
  reference. Keep the small "START" marking only where the reference shows it. Do not invent icons, numbers or extra
  buttons.
- It is cordless: no power cord, no cable, no plug, no charging stand, no attachments, no barrel, no clamp, no comb.
- Do not turn it into a curling wand, a curling iron, a flat iron or a hair dryer. Do not add, remove, merge, stretch,
  mirror, resize or restyle any part. Add no logo, brand name or text to it.
- Color fidelity: each variant keeps its exact reference color and finish. Never recolor one variant into another.
- Show it only from the front or a slight three-quarter angle, as in the references.
- Scale: its size relative to the hand must match the reference photos.
If anything below conflicts with how the product looks, keep the product exactly as in the references and change the
scene instead.
```

**Lista de conferência** (um item falhou: descarte o candidato):
1. Entalhe em V no topo com a fenda escura.
2. Textura em losangos na metade de baixo.
3. Botões e visor no mesmo número e lugar da foto.
4. Nenhum fio nem acessório.
5. Cor certa da variante.
6. Proporção certa na mão.
7. Nenhuma marca nem texto inventado.

## SCENE BIBLE (colar depois da trava, igual em todas as imagens)

```
SCENE BIBLE (identical in every image of this set):
Setting: a real bathroom vanity in a US apartment, morning. Warm white quartz countertop with faint grey veining, a
round mirror edge just out of focus, a small ceramic dish with two hair ties, a folded sage-green hand towel, a
half-used unbranded hand cream tube with no label.
Light: soft window daylight from the left, gentle shadow falling to the right, no studio light.
Camera: shot on a 50mm lens at about chest height, f/2.8, shallow depth of field, slight natural grain.
Palette: warm white, soft sage, the product's own color as the only strong color.
Person (when present): one adult woman, seen from the shoulders down or from behind, long wavy brown hair, natural
nails with clear polish, a plain oatmeal knit top. Face not shown.
Small sign of real life: one loose hair on the counter, a faint water spot near the sink edge.
```

## Fecho (colar no fim de todo prompt)

```
Photographic realism: real surface texture, natural imperfections. No glossy CGI look, no plastic skin, no extra
fingers, no warped edges, no brand logos on any object, no text in the image except the headline layer.
Aspect ratio 4:5. Generate 2 variations.
```

---

## Imagem única 1: "sem fio" (dor)

- **Ângulo:** curl sem ficar preso à tomada.
- **Título (camada de texto):** `Curls without the cord.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: the woman stands at the vanity, seen from behind at shoulder level, holding the white curler upright in her
right hand at the side of her head, a section of hair going into the top slot. The product is sharp, in the right
third of the frame, controls facing the camera. No cord anywhere in the frame.
Leave the top 25% of the image clean and calm (soft wall and mirror blur) for the headline.
Headline: add a separate editable text layer reading "Curls without the cord." Top left, clean bold sans-serif,
color #2B2B2B, size about 7% of image height, left aligned, not overlapping the product or the hand.
[FECHO]
```

## Imagem única 2: "3 cores" (escolha)

- **Ângulo:** escolher a cor.
- **Título:** `Pick your color.` e, embaixo, menor: `White · Black · Rosé`.
- **Anexar:** as 3 fotos de variante.

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: top-down flat lay on the quartz countertop. The three curlers lie side by side with even spacing, white, black
and rose, each exactly matching its own reference photo, controls facing up, notches pointing to the top of the frame.
The sage towel and the dish with hair ties sit at the lower edge. Camera directly overhead for this image only.
Leave the top 25% clean countertop for the headline.
Headline: separate editable text layer "Pick your color." top center, clean bold sans-serif, #2B2B2B. Second
editable text layer below it, smaller, regular weight: "White · Black · Rosé".
[FECHO]
```

## Imagem única 3: "presente" (aposta)

- **Ângulo:** presente para quem você conhece. Sem prazo de entrega nem "Christmas".
- **Título:** `A gift for her morning routine.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: the rose curler stands upright on the countertop next to an open plain kraft gift box with crumpled cream
tissue paper and a loose linen ribbon. No brand, no tag text, no holiday symbols. The product is the hero, front
facing, filling about a third of the frame height, in the left half.
Leave the top 25% clean for the headline.
Headline: separate editable text layer "A gift for her morning routine." top right, clean bold sans-serif, #2B2B2B.
[FECHO]
```

---

## Carrossel (5 cards, 4:5)

- **Card 1** vem do prompt completo.
- **Cards 2 a 5:** na mesma conversa, use o **modelo de edição** e anexe de novo as fotos.
- **Título:** sempre no topo à esquerda, mesma fonte e cor.

**Modelo de edição** (cards 2 a 5):

```
Edit the previous image. Keep the same scene, same light from the left, same 50mm camera and height, same palette,
same headline position, font, size and color.
The product stays exactly as in the attached reference photos: same shape, notch, slot, texture, controls and color.
Do not redesign it, add a cord or add any part.
Change only: [MUDANÇA]. New headline text: "[TÍTULO]".
[FECHO]
```

| Card | Mudança (MUDANÇA) | Título |
|---|---|---|
| 1 | Prompt completo da imagem única 1, com o título do card | `Meet Curlify.` |
| 2 | `close-up of the hand guiding a small section of hair into the top slot of the curler; the curler sharp, hair slightly blurred at the edges` | `Feed a section into the slot.` |
| 3 | `close-up of the curler held at an angle so its display and buttons face the camera; a fingertip resting near the buttons, not covering them` | `6 heat levels: 302–392 °F (150–200 °C).` |
| 4 | `the curler lying in an open canvas toiletry pouch on the countertop next to a folded scarf; no cord, no charger` | `No cord. Take it anywhere.` |
| 5 | `the three curlers (white, black, rose) standing upright side by side on the countertop, each matching its own reference` (anexar as 3 fotos) | `White · Black · Rosé` |

**Antes de subir:**
- Dono confere os fatos dos cards 3 e 4 na página: graus e sem fio.
- Rótulo de IA ligado.
- Auditoria (A5) de cada título.
