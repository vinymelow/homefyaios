# Digital Spoon Scale: prompts para o Dreamina

> **Para gerar, usar os documentos únicos:** `paginas-produto-videos.md` e `paginas-produto-imagens.md` (os prompts foram copiados para lá em 19/12/2026). Este ficheiro fica como histórico do estado da página.

Página: `sections/pdp-spoon.liquid` no tema rascunho (ADR-064). Cada asset tem um lugar fixo (slot). Gere, baixe e devolva aqui com o nome do slot.

## Regras para todos

- **Referência:** use a foto limpa da colher preta do produto (fundo branco, primeira foto da loja). Para a branca, a foto das duas colheres na tábua.
- Acrescente sempre: `plain unbranded handle, no logo, no text except the small number on the display`.
- O visor mostra **só um número curto** (ex.: 12.5). Se aparecer texto embaralhado, descarte.
- Sem marcas de terceiros (embalagens, rótulos de farinha, café etc.).
- Sem pessoa inteira: só mãos ou mãos e antebraço.
- Modelo de imagem: Seedream, 2K. Vídeo: Seedance, 5 s, sem som, loop.

## Galeria (topo)

| Slot | Tipo | Formato |
|---|---|---|
| G1 | vídeo loop | 4:5, 5 s |
| G2 | foto | 4:5 |
| G3 | foto | 1:1 |
| G4 | foto | 4:5 |
| G5 | foto | 4:5 |
| G6 | foto | 4:5 |

**G1 — vídeo de abertura: colher pesando farinha**
```
Close-up of a hand scooping white flour with a black digital spoon scale from a ceramic bowl, the small LCD display on the handle lights up with a short number. Slow, steady motion, the spoon lifts and holds still so the display is readable. Warm morning window light from the left, light oak countertop, soft shadows. Shot on a Sony A7 IV, 50mm, shallow depth of field. Plain unbranded handle, no logo, no text except the small number on the display. 5 seconds, seamless loop, no sound.
```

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

## Bloco do problema

**P1 — "A spoonful is a guess." (4:5)**
```
Three ordinary metal measuring spoons on a light countertop, one heaped high with flour, one level, one half full, a little flour spilled around them, an open recipe notebook blurred in the background with no readable text. Soft daylight from the left. Shot on a Sony A7 IV, 50mm. No brand, no text, no digital scale in the frame.
```

## Como funciona (3 vídeos 1:1, 5 s, loop)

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

## Cartões das cores (1:1)

**C1 — preta**
```
Black digital spoon scale lying diagonally on a warm off-white background, a small pile of coffee beans next to the spoon bowl, display with a short number. Soft studio light. Plain unbranded handle, no logo, no text except the number on the display.
```

**C2 — branca**
```
White digital spoon scale lying diagonally on a soft sage green background, a small pile of white sugar next to the spoon bowl, display with a short number. Soft studio light. Plain unbranded handle, no logo, no text except the number on the display.
```

## "What you can weigh" (4 fotos 1:1)

Mesma luz e fundo nas 4 (bancada clara, luz de janela à esquerda), colher **branca**:

- **U1:** `... spoon bowl filled with dried chickpeas ...`
- **U2:** `... spoon bowl filled with flour ...`
- **U3:** `... spoon bowl filled with olive oil ...`
- **U4:** `... spoon bowl filled with loose black tea leaves ...`

Base:
```
Close-up of a white digital spoon scale on a light countertop, spoon bowl filled with [INGREDIENTE], the display showing a short number. Window light from the left, soft shadows. Shot on a Sony A7 IV, 50mm, f/2.8. Plain unbranded handle, no logo, no text except the number on the display, no packaging in frame.
```

## Guardar

**L2 — pendurada na cozinha (1:1)**
```
A black digital spoon scale hanging by the loop in its handle from a small brass hook on a kitchen wall rail, next to wooden spoons and a whisk. Soft daylight, white tiled wall. Shot on a Sony A7 IV, 50mm. Plain unbranded handle, no logo, no text, display off.
```

## Prioridade

1. G2, G3, P1, S2 (sem eles a página fica com as fotos do fornecedor).
2. G1, S1, S3, C1, C2.
3. G4, G5, G6, U1–U4, L2.

- **Modelo `spoon` ligado ao produto (19/12/2026, sim do dono):** produto 7579595309194; antes o templateSuffix estava vazio (modelo padrão). Conferido ao vivo em `/products/digital-spoon-scale`. Reverter = voltar o templateSuffix para vazio.
- **Preço "de" removido (19/12/2026, sim do dono):** 34.50 → vazio nas variantes Black e White; preço 19.99 mantido. Reverter = compareAtPrice 34.50 nas duas.
