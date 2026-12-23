# Glowfy Ball: prompts para o Dreamina

> **Para gerar, usar os documentos únicos:** `paginas-produto-videos.md` e `paginas-produto-imagens.md` (os prompts foram copiados para lá em 19/12/2026). Este ficheiro fica como histórico do estado da página.

Página: `sections/pdp-glowfy.liquid` no tema rascunho (ADR-064). Cada asset tem um lugar fixo (slot). Gere, baixe e devolva aqui com o nome do slot.

## Regras para todos

- **Referência:** use a foto limpa da bola holográfica da loja (padrão hexagonal). **Apague o logo "F"** do fornecedor: é marca de terceiro (V11).
- Acrescente sempre: `plain unbranded ball, no logo, no letters, no text`.
- **A bola não acende sozinha.** Toda cena com brilho mostra a fonte de luz (flash do celular, farol, refletor da quadra). Sem "glow in the dark", sem neon saindo da bola.
- Luz normal = roxo e azul. Sob luz = reflexo arco-íris.
- Tamanho 7 (bola de basquete adulto padrão).
- Sem marcas de terceiros (tênis, camisas, tabelas, quadras com logo).
- Pessoas: mãos, braços ou corpo sem rosto nítido (silhueta, costas, desfocado).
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

**G1 — vídeo de abertura: drible sob o flash**
```
Night outdoor basketball court, a player seen from behind dribbles a holographic basketball with a hexagon pattern; a phone held by a friend in the foreground shines its flash on the ball, and where the light hits, the ball reflects bright rainbow colours. Dark surroundings, a dim street lamp in the distance. Handheld phone-video look, slight motion blur. Plain unbranded ball, no logo, no letters, no text. The ball only reflects the flash, it does not glow by itself. 5 seconds, seamless loop, no sound.
```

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

## Faixa do problema

**P1 — bola comum some no escuro (16:9, largura total, sem texto na página)**
```
Outdoor basketball court at dusk, a regular orange basketball lying near the free-throw line, barely visible in the fading light, the hoop a dark silhouette against a deep blue sky. Calm, slightly melancholic mood. Shot on a Sony A7 IV, 35mm. Plain unbranded ball, no logo, no text, no holographic ball in the frame.
```

## Como funciona (3 vídeos 1:1, 5 s, loop)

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

## Cartões "Day and night" (1:1)

**C1 — luz normal**
```
Holographic basketball with a hexagon pattern on a light concrete floor in soft daylight, looking purple and blue with a gentle sheen. Shot on a Sony A7 IV, 50mm. Plain unbranded ball, no logo, no letters, no text.
```

**C2 — sob luz**
```
The same holographic basketball on a dark floor at night, lit by a phone flash from the camera side, reflecting vivid rainbow colours across the hexagons. Shot on a Sony A7 IV, 50mm. Plain unbranded ball, no logo, no letters, no text.
```

## "Where it fits" (4 fotos 1:1)

Sempre noite, sempre com a fonte de luz visível na cena:

- **U1 — Night games:** `two players on a court under a floodlight, one holding the holographic ball`
- **U2 — Street court:** `the ball on a street court by a car with headlights on`
- **U3 — Filming tricks:** `a hand holding a phone with flash on, filming the ball spinning on a finger`
- **U4 — Gift:** `the ball next to an open plain kraft gift box under a desk lamp, warm indoor light`

Base:
```
[CENA], holographic basketball with a hexagon pattern reflecting rainbow colours where the light hits it. Shot on a Sony A7 IV, 35mm, f/2. Plain unbranded ball, unbranded clothes, no logo, no letters, no text. The ball reflects the light, it does not glow by itself.
```

## Na câmera

**L2 — gravando com flash (1:1)**
```
A hand holding a phone with the flash on, filming a holographic basketball on a dark court; the phone screen shows the ball in bright rainbow colours, the real ball in front of it matches. Night, shallow depth of field. Shot on a Sony A7 IV, 35mm. Plain unbranded ball and phone, no app interface, no logo, no text.
```

## Prioridade

1. G2, G3, P1, S2 (sem eles a página fica com as fotos do fornecedor).
2. G1, S1, S3, C1, C2.
3. G4, G5, G6, U1–U4, L2.

## Estado dos assets (19/12/2026)

- **Recebidos (12):** G1 a G6, P1, S1 a S3, C1 e C2. Faltam U1 a U4 e L2: os cartões "Where it fits" mostram só o título e a secção "Na câmera" fica escondida.
- **Decisão do dono (G-241):** S1 (logo "F" na bola), S2 e G6 (logo de marca no ténis) e S3 (letras na bola) entram assim mesmo. Risco aceito pelo dono.
- **Ressalva:** no G1 o rosto aparece de perfil.
- **P1:** o ficheiro é vertical (3:4), por isso a faixa usa `object-position: center 78%` para a bola aparecer.
- **Fotos do fornecedor na galeria:** desligadas (`use_store_media: false`), porque têm o logo "F".
- **Publicado (19/12/2026):** os 12 ficheiros estão ligados à secção `pdp-glowfy` no tema ao vivo (commit do tema 61dd048). Conferido em `https://homefyshop.online/products/glowfyball?view=glowfy`. Modelo `glowfy` ligado ao produto em 19/12/2026 com o sim do dono (antes: `product`; reverter = voltar o templateSuffix para `product`).
- **Cadastro corrigido (19/12/2026, sim do dono):** título "Glowfy Ball Holographic Basketball, Size 7" (sai "Glowing"); fabricante "Homefy" (antes "Only 14 left in stock!"); descrição e SEO reescritos sem "patented", "52% off", escassez, "®" e garantia não confirmada; preço "de" 117.00 removido (preço 54.90 mantido). Conferido na loja ao vivo.
- **Devoluções confirmadas (19/12/2026, sim do dono):** "30-day returns" e "You have 30 days from delivery to send it back." ficam. Batem com a política de reembolso da loja (30 dias após a entrega; reembolso em até 14 dias). Sem mudança no tema.
- **"Where it fits" escondida (19/12/2026, sim do dono, publicado):** a secção só aparece quando houver pelo menos uma imagem U1–U4 (commit do tema d80afb6). Conferido ao vivo. Reverter = tirar o `{%- if … use_1 … -%}` / `{%- endif -%}` em volta da secção.
