# Furniture LiftPro: estáticos com Nano Banana 3

Método e regras: `nb3-estaticos.md`. Produto: LiftPro, $35.99. Fatos da loja: 1 alavanca e 4 plataformas com rodinhas que
giram 360°, com ponteiras de borracha. **23/12/2026: não usar "360°" até a Q-41 (`docs/RECONCILIATION.md`); a foto mostra rodas fixas.**

**Não usar:**
- limite de peso ou peça pesadíssima, como piano ou geladeira cheia;
- "easy on your back" ou qualquer alegação sobre costas e lesões;
- "no scratches" ou proteção do piso;
- pessoa fazendo força.

## Fotos de referência (anexar antes do prompt)

Base: `https://cdn.shopify.com/s/files/1/0619/5721/0250/`

| Uso | Arquivo |
|---|---|
| Kit completo (canônico) | `files/Untitleddesign_5.png` |
| Em uso | `products/mover2pic.webp`, `products/mover3pic.webp`, `products/mover1pic.webp` |
| Detalhes | `products/S3e3b7fc71e1c4c1cb0e4e1d1ac00461dg.jpg`, `products/S7400bc727b314689989aad9f500ebf52P.jpg` |

**Atenção:**
- **Não anexe** `products/S279515f01ca14b32b420bd856b832feab.jpg`: mostra outra versão, com 2 plataformas e cabo vermelho.
- O kit certo é o de 5 peças. **Confirme com o fornecedor qual versão é enviada** [A CONFIRMAR].

## PRODUCT LOCK (colar no início de todo prompt)

```
PRODUCT LOCK (highest priority, overrides every other instruction):
The product is the exact furniture mover set in the attached reference photos: one lever and four roller platforms.
Reproduce it as a faithful photograph of that same set, not a redesign.
- Lever: one straight red bar with the same black ribbed rubber grip at the top end and the same small hanging loop,
  and at the bottom the same angled red lifting plate with the same black roller wheel. Same length, same angle, same
  proportions as the reference.
- Platforms: exactly four, identical, red, rectangular with rounded corners, each with the same round black textured
  rubber pad on top and the same small hole near one corner, and black swivel wheels underneath as in the reference.
- Colors: the same red and black as the reference. No other colors on the set.
- Count: exactly one lever and four platforms when the full set is shown. Never more, never fewer.
- Do not turn it into a dolly, a hand truck, a furniture slider pad or a jack. Do not add, remove, merge, stretch,
  mirror, resize or restyle any part. Do not make the platforms round or square. Add no logo, brand name, text or
  weight marking.
- Show the parts only from the viewpoints visible in the references.
- Scale: the platform size relative to a sofa leg and the lever length relative to a person's hand must match the
  in-use reference photos.
If anything below conflicts with how the product looks, keep the product exactly as in the references and change the
scene instead.
```

**Lista de conferência** (um item falhou: descarte o candidato):
1. Alavanca vermelha com manopla preta, alça, placa inclinada e roda.
2. Plataformas retangulares de cantos arredondados, com pad redondo e furo.
3. Quantidade certa: 1 alavanca e 4 plataformas.
4. Só vermelho e preto.
5. Escala coerente com o móvel.
6. Nenhum texto nem número de peso.

## SCENE BIBLE (colar depois da trava, igual em todas as imagens)

```
SCENE BIBLE (identical in every image of this set):
Setting: a lived-in US living room, afternoon. Light oak hardwood floor, a three-seat sofa in oatmeal fabric on
short wooden legs, a jute rug half pulled back, a potted snake plant, a plain white wall with a framed abstract print
with no text.
Light: warm afternoon sun from a window on the left, long soft shadows to the right, no studio light.
Camera: shot on a 35mm lens at knee height, f/4, natural depth of field, slight natural grain.
Palette: oak, oatmeal, soft green, the product's red as the only strong color.
Person (when present): one adult, hands, forearms and jeans-clad legs only, white sneakers with no logo. Relaxed
posture, no strain. Face not shown.
Small sign of real life: a light line of dust and one lost hair tie on the floor where the sofa used to stand.
```

## Fecho (colar no fim de todo prompt)

```
Photographic realism: real surface texture, natural imperfections. No glossy CGI look, no plastic skin, no extra
fingers, no warped edges, no brand logos on any object, no text in the image except the headline layer.
Aspect ratio 4:5. Generate 2 variations.
```

---

## Imagem única 1: "a poeira de baixo do sofá" (dor)

- **Ângulo:** afastar para limpar embaixo.
- **Título:** `When did you last clean under the sofa?`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: the sofa has been rolled about two feet away from the wall on the four red platforms, one under each leg,
clearly visible. The floor where it stood shows the light dust line and the lost hair tie. The lever leans against the
sofa arm. Product parts sharp in the lower half of the frame.
Leave the top 25% clean (plain wall) for the headline.
Headline: separate editable text layer "When did you last clean under the sofa?" top left, clean bold sans-serif,
#2B2B2B, about 6% of image height, not overlapping the product.
[FECHO]
```

## Imagem única 2: "mudar a sala" (desejo)

- **Ângulo:** reorganizar a sala por conta própria, sem pedir ajuda.
- **Título:** `Rearrange the room on your own.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: one hand gently pushes the sofa arm while the sofa rolls on the four red platforms toward the center of the
room, a faint motion blur only on the floor reflection. Relaxed stance, no strain. Platforms visible under the legs.
Leave the top 25% clean for the headline.
Headline: separate editable text layer "Rearrange the room on your own." top left, clean bold sans-serif, #2B2B2B.
[FECHO]
```

## Imagem única 3: "o que vem na caixa" (aposta)

- **Ângulo:** prova pelo kit.
- **Título:** `1 lever + 4 rollers.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: top-down flat lay on the oak floor. The lever lies diagonally across the frame; the four platforms sit in a neat
row below it, rubber pads facing up, evenly spaced. Corner of the jute rug at the lower edge. Camera directly overhead
for this image only. Exactly one lever and four platforms.
Leave the top 25% clean floor for the headline.
Headline: separate editable text layer "1 lever + 4 rollers." top center, clean bold sans-serif, #2B2B2B.
[FECHO]
```

---

## Carrossel (5 cards, 4:5)

- **Card 1** vem do prompt completo.
- **Cards 2 a 5:** na mesma conversa, use o modelo de edição e anexe de novo as fotos.

**Modelo de edição** (cards 2 a 5):

```
Edit the previous image. Keep the same living room, same light from the left, same 35mm camera at knee height, same
palette, same headline position, font, size and color.
The product stays exactly as in the attached reference photos: same red lever with black grip and roller wheel, same
four red rectangular platforms with round black pads. Do not redesign it, change the count or add any part.
Change only: [MUDANÇA]. New headline text: "[TÍTULO]".
[FECHO]
```

| Card | Mudança (MUDANÇA) | Título |
|---|---|---|
| 1 | Prompt completo da imagem única 3 (flat lay do kit), com o título do card | `Move furniture with this.` |
| 2 | `camera back at knee height: a hand presses the lever grip down, the lifting plate under one sofa corner raises that corner slightly off the floor` | `Lift one corner with the lever.` |
| 3 | `that corner held up by the lever while the other hand slides a red platform under the sofa leg` | `Slide a roller under each leg.` |
| 4 | `all four sofa legs on platforms; the hand pushes the sofa arm and it rolls sideways` | `Roll it. Wheels turn 360°.` |
| 5 | `the sofa in its new spot by the window, the lever leaning on its arm, the four platforms in view under the legs` | `New layout. Same afternoon.` |

**Antes de subir:**
- Dono confere na página os 360° e as 5 peças.
- Peça a imagem só com sofá ou móvel médio, nunca geladeira.
- Rótulo de IA ligado.
- Auditoria (A5).
