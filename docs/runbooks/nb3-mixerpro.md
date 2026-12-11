# MixerPro: estáticos com Nano Banana 3

Método e regras: `nb3-estaticos.md`. Produto: MixerPro, $38.90, nas cores Pink e White. Fatos da loja:
- 4 lâminas de aço inox;
- bebe-se na própria garrafa;
- carrega numa base sem fio.

**Não usar:**
- "crushes ice in seconds" nem tempo medido;
- "waterproof";
- capacidade em mL no título enquanto a página não confirmar;
- "in seconds", por causa do título da loja.

## Fotos de referência (anexar antes do prompt)

Base: `https://cdn.shopify.com/s/files/1/0619/5721/0250/`

| Uso | Arquivo |
|---|---|
| Principal | `files/Untitleddesign_10.png` |
| Ângulos e detalhes | `products/S3961be3032714ff196aa9248c5d136788.jpg`, `products/S1435ad27d6b04bf1ad559707437b25b0o.jpg` |
| Em uso e base de carga | `products/S1352e2140e7646edbdf3317a33086a751.jpg`, `products/S94c9f8838a1e495ea40a49e4a63b0e0fA.jpg`, `products/Sebdad2fe50614edc8215b1915e8ec7c5s.jpg` |

**Como anexar:**
- Imagem de uma cor só: só fotos **dessa cor**, 2 ou 3.
- Peça com as duas cores: anexe uma de cada.

## PRODUCT LOCK (colar no início de todo prompt)

```
PRODUCT LOCK (highest priority, overrides every other instruction):
The product is the exact portable bottle blender in the attached reference photos. Reproduce it as a faithful
photograph of that same object, not a redesign.
- Shape: a clear, see-through bottle shaped like a classic milk bottle, wide body narrowing to a short neck. Same
  proportions and height-to-width ratio as the reference.
- Base: the same colored ribbed sleeve around the lower part (pink or white, matching the variant's reference), with
  its printed text exactly as in the reference ("FRESH JUICE" and the small lines under it), same position, same size,
  same font. Do not rewrite, translate, add or remove any printed text.
- Handle: the same solid ring loop in the sleeve's color, attached at the neck, same size and position.
- Top: the same metallic silver cap as in the reference. No straw, no flip lid, no spout unless the reference shows it.
- Inside: the same small stainless steel blade assembly at the bottom of the bottle. Blades only at the bottom.
- Charging: when shown, the same flat white round wireless charging pad from the reference, with its cable. No other
  charger, no plug on the bottle.
- Do not turn it into a countertop blender, a shaker cup or a tumbler. Do not add, remove, merge, stretch, mirror,
  resize or restyle any part. Add no logo or brand name.
- Color fidelity: pink stays the reference pink, white stays white. Never recolor one variant into the other.
- Show it only from the side or a slight three-quarter angle, as in the references.
- Scale: its size relative to the hand and to fruit must match the reference photos.
If anything below conflicts with how the product looks, keep the product exactly as in the references and change the
scene instead.
```

**Lista de conferência** (um item falhou: descarte o candidato):
1. Garrafa transparente em forma de garrafa de leite.
2. Manga com nervuras e "FRESH JUICE" igual à foto.
3. Alça em anel no pescoço.
4. Tampa prateada.
5. Lâminas só no fundo.
6. Sem canudo, tampa nova ou fio na garrafa.
7. Cor certa.
8. Nenhum texto inventado.

## SCENE BIBLE (colar depois da trava, igual em todas as imagens)

```
SCENE BIBLE (identical in every image of this set):
Setting: a bright small US apartment kitchen in the morning. Light oak butcher-block counter, white subway tile
backsplash slightly out of focus, a small wooden cutting board, a ceramic bowl of fresh strawberries and banana slices,
a glass of plain milk, a linen dish towel in soft terracotta.
Light: morning daylight from a window on the right, soft shadows falling to the left, no studio light.
Camera: shot on a 35mm lens at counter height, f/2.8, shallow depth of field, slight natural grain.
Palette: warm oak, white tile, fruit red and the product's own color.
Person (when present): one adult, hands and forearms only, natural short nails, a light grey cotton sleeve rolled up.
Face not shown.
Small sign of real life: a few drops of juice on the cutting board, a strawberry top left on the board.
```

## Fecho (colar no fim de todo prompt)

```
Photographic realism: real surface texture, natural imperfections, real liquid behavior. No glossy CGI look, no
plastic skin, no extra fingers, no warped edges, no brand logos on any object, no text in the image except the headline
layer and the text printed on the product in the reference.
Aspect ratio 4:5. Generate 2 variations.
```

---

## Imagem única 1: "a mesma garrafa" (dor)

- **Ângulo:** bater e beber na mesma garrafa.
- **Título:** `Blend it. Sip it. Same bottle.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: the pink MixerPro stands on the counter, full of a freshly blended pink strawberry-banana smoothie with a light
foam line near the top, cap on. The bowl of fruit and the cutting board sit behind it, slightly blurred. Product sharp,
centered in the lower two thirds, sleeve print facing the camera and fully readable.
Leave the top 25% clean (soft tile blur) for the headline.
Headline: separate editable text layer "Blend it. Sip it. Same bottle." top left, clean bold sans-serif, #2B2B2B,
about 7% of image height, not overlapping the product.
[FECHO]
```

## Imagem única 2: "na rua" (uso)

- **Ângulo:** o smoothie vai junto.
- **Título:** `Your smoothie goes where you go.`

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene change for this image only: the bottle sits on a light wood desk next to a closed plain grey laptop with no logo,
a set of keys and a canvas tote bag with no print. Same daylight from the right, same 35mm camera. A hand holds the
bottle by its ring handle, lifting it slightly. Bottle full of green smoothie, cap on.
Leave the top 25% clean for the headline.
Headline: separate editable text layer "Your smoothie goes where you go." top left, clean bold sans-serif, #2B2B2B.
[FECHO]
```

## Imagem única 3: "duas cores" (aposta)

- **Ângulo:** a dupla para dividir com alguém.
- **Título:** `Pink or White?`
- **Anexar:** uma foto de cada cor.

```
[PRODUCT LOCK]
[SCENE BIBLE]
Scene: two MixerPro bottles side by side on the counter, the pink one and the white one, each exactly matching its own
reference, both empty and clean, caps on, sleeve prints facing the camera. One strawberry between them.
Leave the top 25% clean for the headline.
Headline: separate editable text layer "Pink or White?" top center, clean bold sans-serif, #2B2B2B.
[FECHO]
```

---

## Carrossel (5 cards, 4:5)

- **Card 1** vem do prompt completo.
- **Cards 2 a 5:** na mesma conversa, use o modelo de edição e anexe de novo as fotos da cor.

**Modelo de edição** (cards 2 a 5):

```
Edit the previous image. Keep the same kitchen, same light from the right, same 35mm camera and height, same palette,
same headline position, font, size and color.
The product stays exactly as in the attached reference photos: same clear bottle shape, ribbed sleeve with the same
printed text, ring handle, silver cap and bottom blades. Do not redesign it or add any part.
Change only: [MUDANÇA]. New headline text: "[TÍTULO]".
[FECHO]
```

| Card | Mudança (MUDANÇA) | Título |
|---|---|---|
| 1 | Prompt completo da imagem única 1, com a garrafa **vazia**, sem tampa, ao lado da tigela de fruta | `One bottle. Blend and sip.` |
| 2 | `a hand drops strawberry slices into the open bottle; banana slices and milk already inside, filling it about halfway` | `Add fruit and milk.` |
| 3 | `cap on, the bottle standing on the counter, the contents swirling into a smooth pink blend` | `Blend.` |
| 4 | `the hand lifts the full bottle by its ring handle, cap removed, ready to sip; smoothie inside` | `Sip straight from it.` |
| 5 | `the empty clean bottle standing on its white round wireless charging pad from the reference, cable running off frame` | `Charges on its wireless pad.` |

**Antes de subir:**
- Dono confere na página os fatos dos cards 3 e 5: bater na garrafa e base sem fio.
- Sem gelo na cena: gelo puxa a alegação proibida.
- Rótulo de IA ligado.
- Auditoria (A5).
