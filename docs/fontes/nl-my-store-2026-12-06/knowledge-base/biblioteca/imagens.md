---
doc: biblioteca/imagens.md
versao: 2.2
data: 05/12/2026
dono: Claude (mantém) · Vinycius (aprova)
revisao: a cada importação ou imagem nova na biblioteca do Klaviyo
---

# Biblioteca de imagens e Universal Content

Registo das imagens da Homefy na biblioteca do Klaviyo (conta `TJT57f`) e dos blocos de Universal Content que as usam. Num email usa-se sempre o URL do Klaviyo, nunca um caminho local nem o CDN do Shopify.

**A 05/12/2026 o Vinycius importou para o Klaviyo os ficheiros da loja Shopify (D40).** Lidas a 05/12/2026, 11:2x: **308 imagens**, das quais 302 importadas a 05/12 (284 JPG ou PNG e 18 GIF animados). Os vídeos não aparecem na API de imagens do Klaviyo: o Claude não os vê nem os lista (§6).

## 1. Regras

- **Origem (P2).** Tudo o que está na §3 veio da loja da Homefy. Fotos de produto: só deste inventário, do Shopify ou do fornecedor. IA só para cenários (D02): as 3 `ChatGPT_Image_*` contam como IA. Logotipos só dos ficheiros oficiais (`homefy-logo-*`).
- **Achar o URL.** Os URLs mudam a cada re-upload, por isso esta tabela guarda o **nome** e o grupo. No dia do email: `get_images` com `filter=equals(name,"<nome>")` (ou `starts-with(name,"curlify-")`) e copiar o `image_url`. Uma imagem que entra num bloco fixo (HB01, HB12, HB15, spacer) vai para o dicionário `IMG` de `lib_blocos.py` e regeneram-se os templates.
- **Peso no email.** JPG/PNG até **300 KB** (largura 1200 px, mostrada a 600); GIF até **1 MB** (ideal 600 px de largura, 2 a 4 s, poucas cores). Acima disso não entra: o Vinycius exporta uma versão leve e sobe-a com o nome `homefy-<produto>-<uso>-<largura>`. Muitas importadas passam destes limites (§4).
- **GIF:** o Outlook do desktop mostra só o 1.º quadro, por isso o 1.º quadro tem de contar a história sozinho (produto visível, sem texto a meio). Nunca um GIF que imite um botão ou um controlo de vídeo que não funciona. Texto importante nunca só dentro do GIF.
- **Composição de hero.** O Claude não consegue descarregar imagens do Klaviyo nem do Shopify neste ambiente (o proxy recusa os dois CDN, testado a 05/12). Para o `compor_hero.py`, o Vinycius envia a foto no chat, ou dá acesso à pasta no computador.
- **Nomes novos** (subidas feitas para email): `homefy-<uso>-<detalhe>-<largura px>`, minúsculas, sem espaços. Os nomes importados ficam como estão.
- O Klaviyo só importa por URL público (`protocolos/klaviyo.md` §4).

## 2. Imagens fixas dos blocos (ícones navy, spacer e logotipo fundo escuro subidos a 05/12/2026, D42)

| Nome | ID Klaviyo | Mostrada a | Origem | URL |
| --- | --- | --- | --- | --- |
| homefy-header-logo-280 | 415718679 | 140 px | `homefy-logo-fundo-claro`, redimensionado | https://cdn.klaviyomail.com/company/TJT57f/images/b2e55530-a1d5-4768-b36d-4460d6d7eac6.png |
| homefy-footer-logo-220 | 415718676 | 110 px | `homefy-logo-fundo-claro`, redimensionado | https://cdn.klaviyomail.com/company/TJT57f/images/72809c71-0dc5-4d66-ba05-b99e30c47c54.png |
| homefy-badge-shipping-navy-96 | 416508478 | 48 px | Lucide `truck` (ISC), navy, 1,75 px · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/86f7a0ae-b675-42d6-8630-d92422747eef.png |
| homefy-badge-tracking-navy-96 | 416508520 | 48 px | Lucide `map-pin` (ISC), navy · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/922409e6-064a-44e1-b1da-1139343d79fa.png |
| homefy-badge-secure-navy-96 | 416508440 | 48 px | Lucide `lock` (ISC), navy · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/9defcfb0-c265-494b-8f2b-0349e83e43a2.png |
| homefy-badge-support-navy-96 | 416508577 | 48 px | Lucide `message-circle` (ISC), navy · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/b6a329ab-fda9-4a3b-96b5-36907cbeb2f4.png |
| homefy-spacer-600x1 | 416508426 | 600 × 1, transparente, 101 bytes | Gerado pelo Claude · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/397776e3-88d1-410c-8712-1f26752ec10f.png |
| homefy-logo-fundo-escuro-280 (HB01 navy) | 416508780 | 140 px (ficheiro 280 × 86) | Ficheiro oficial `homefy-logo-fundo-escuro.png`, só redimensionado (D38) · 05/12/2026 | https://cdn.klaviyomail.com/company/TJT57f/images/7f6e206b-b5f6-49b0-bded-1296f4f3b8a8.png |
| (v1, fora de uso desde a D42) homefy-badge-*-96 verdes | 415718673 a 415718677 | 48 px | Lucide v1 | Ficam na biblioteca; não usar |

O HB01 usa o `homefy-logo-fundo-escuro-280` desde a D42; o `homefy-header-logo-280` (fundo claro) fica para blocos em fundo branco. O HB15 continua com o `homefy-footer-logo-220` (fundo claro sobre mist).

## 3. Inventário importado a 05/12/2026 (por grupo)

### 3.1 Kits de página de produto (o melhor material para email)

Fotos feitas para as páginas de produto, com o mesmo padrão de nomes: `hero`, `problem`, `step-1..3`, `lifestyle`, `shot-<cor>`. Encaixam direto nos blocos.

| Kit | Produto (Shopify) | Ficheiros | Usar em |
| --- | --- | --- | --- |
| `curlify-*` | Curlify™ Dream Curls in Seconds | hero-poster, lifestyle, handbag, problem, step-1..3, shot-white/black/rose; extra: white-curly, black-curly, rose-curly, beforecurly, howtocurls, curlspecifications, autohair, autohair1, descricaoemedicao1 (1,4 MB) | HB02 (hero-poster, lifestyle), HB08 (problem), HB09 fotos (step-1..3), HB05/HB06 (shot-*) |
| `vac-*` | Wireless Handheld Vacuum Cleaner Turbo [A CONFIRMAR] | hero, problem, step-1..3, lifestyle, car (690 KB), shot-black, shot-white | Idem |
| `ped-*` | Pedify™ Flawless Callus Remover | hero, hero2, hero3, problem, step-1..3, lifestyle, bedside; extra: callus-remover, callustop, calluspro, pedicure | Idem. Sem promessa de resultado (F9) |
| `sl-*` | Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free | hero, hero-34, bedside, travel, problem, shot-black, step-1..3; extra: Cosy_Bedside_Organiser_and_Sleep_Mask, S4d293…-Photoroom (recorte, 669 KB) | Idem |
| `mx-*` | MixerPro™ Shake in Seconds [A CONFIRMAR] | hero, problem, lifestyle, step-1..3; extra: gifmixer (PNG estático, não anima) | Idem |
| `lp-*` | [A CONFIRMAR] Furnitures LiftPro Mover Rollers ou Crystal Lampfy | hero, problem, lifestyle, step-1..3 | Idem, depois de confirmado o produto |
| `musclefy-*` | Musclefy Massage Gun | in-use, in-hand, in-the-box, studio, heads, hero-dark, lifestyle-home, lifestyle-training, scale-ref | HB02 (hero-dark, lifestyle-*), HB07 (in-the-box, heads), HB09 fotos |

Todos entre 30 e 690 KB: os `hero`, `lifestyle` e `step` (180 a 620 KB) pedem versão leve antes de entrar num email (§1).

### 3.2 Capas por produto (`Untitleddesign_N`)

A 1.ª imagem de cada produto ativo no Shopify (62 produtos a 05/12/2026) é uma capa feita no Canva, com nome `Untitleddesign_N` ou `Untitled_design_N`. São quadradas e leves (13 a 200 KB): servem na grelha HB05 e no HB04. Mapa lido no Shopify (`products.media`, 05/12/2026):

| Produto (título no Shopify) | Capa (nome no Klaviyo) | Fotos no Shopify |
| --- | --- | --- |
| Adjustable Drain Basket | `Untitleddesign_28` | 7 |
| Adjustable Laptop Desk | `Untitleddesign_37` | 9 |
| Bamboofy Premium Knee Sleeve | `Untitled_design` | 10 |
| Bedside Storage | `Untitleddesign_32` | 3 |
| Bottle Racks for refrigerators | `Untitleddesign_30` | 5 |
| Bouquet Puzzle | `Untitleddesign_63` | 12 |
| Bra Storage Box | `Untitleddesign_29` | 5 |
| Browfy - Eyebrow Microblanding | `Untitled_design_1` | 4 |
| Cablefy™ Rotating & Magnetic Charger | `Untitleddesign_2` | 4 |
| Cat Window Bed | `Untitleddesign_16` | 13 |
| Christmas LED Light Bulbs | `Untitleddesign_14` | 6 |
| Cloud Keys Magnetic Holder | `Untitleddesign_49` | 5 |
| Corner Bathroom Shelve | `Untitleddesign_31_ebc5325f-902a-424b-9c75-6594ccf3c340` | 3 |
| Crystal Lampfy 3 Colors | `Untitleddesign_59` | 7 |
| Cup Auto Mugfy 500ml | `Untitleddesign_57` | 8 |
| Curlify™ Dream Curls in Seconds | `Untitleddesign_51` | 5 |
| Digital Spoon Scale | `Untitleddesign_27` | 6 |
| Door Stopped | `Untitleddesign_36` | 5 |
| Double Sided Hanging Storage Organizer | `Untitleddesign_35` | 14 |
| Eletric Shoes Dryer | `Untitleddesign_21` | 11 |
| Europe Famous Buildings - Puzzles | `Untitleddesign_53` | 40 |
| Fridge Storage Box | `Untitleddesign_34` | 9 |
| Fridge Storage Drawer | `Untitleddesign_38` | 9 |
| Fridge Storage Rack | `Untitleddesign_39` | 8 |
| Furnitures LiftPro Mover Rollers | `Untitleddesign_5` | 7 |
| Glowfy Ball Holographic Glowing Basketball | `Untitleddesign_7` | 3 |
| Grocery Bag Holder | `Untitleddesign_42` | 10 |
| Hanging Basket Organizer | `Untitleddesign_41` | 10 |
| Hanging Closet Drawer | `Untitleddesign_40` | 15 |
| HomeLock Smart | `Untitleddesign_9` | 6 |
| HomeSpy Camera 360° Motion Sensor | `Untitleddesign_48` | 6 |
| Iron Holders | `Untitleddesign_43` | 9 |
| JetMax Portable High Pressure | `Untitleddesign_19` | 7 |
| Lemon Squeezer | `Untitleddesign_54` | 6 |
| Magic Multifunctional Storage Rack | `Untitleddesign_45` | 8 |
| Magnetic LED Table Lamp | `Untitleddesign_15` | 10 |
| Microfiber Dress Towel | `Untitleddesign_8` | 15 |
| MixerPro™ Shake in Seconds | `Untitleddesign_10` | 6 |
| Mobile Phone Holder | `Untitleddesign_50` | 9 |
| Multifunctional Storage Rack | `Untitleddesign_44` | 9 |
| Musclefy Massage Gun | `Untitleddesign_56` | 5 |
| Octoplush 130cm | Double Side Big Toy | `Untitleddesign_22` | 7 |
| Organizer Storage Box | `Untitleddesign_33` | 7 |
| Pedify™ Flawless Callus Remover | `Untitleddesign_3` | 5 |
| Petfy Ball Interactive | `Untitled_design_25` | 11 |
| Portable Door Lock | `Untitleddesign_47` | 3 |
| Rotating Hanger Hooks | `Untitleddesign_46` | 12 |
| Silicione Lid Coverfy | `Untitleddesign_52` | 3 |
| Silicone Sink Filter | `Untitleddesign_26` | 6 |
| Sleepfy™ Bluetooth Comfort Mask - Buy 1 Get 1 Free | `Untitleddesign_55` | 6 |
| Smart Sensor Alarm | `Untitleddesign_17` | 9 |
| Speaker 2 In 1 Bluetooth | `Untitleddesign_12` | 5 |
| Storage Pull, 2 Tier Under-Sink Drawer… | `Untitleddesign_6` | 17 |
| Thermal Socks 3Pairs: The Warmest Thermal Sock | `Untitleddesign_18` | 6 |
| Tiktok Remote Control | `Untitleddesign_13` | 4 |
| Toothbrush Dispenser | `Untitleddesign_60` | 6 |
| Wall Mounted Trash | `Untitleddesign_24` | 8 |
| Winter Baby Starfish Hooded Sleep Bag Newborn | `Untitleddesign_20` | 8 |
| Winter Warm Thermal Touch Gloves | `Untitleddesign_11` | 11 |
| Wireless Food Mixer 3 in 1 | `Untitleddesign_62` | 9 |
| Wireless Handheld Vacuum Cleaner Turbo | `Untitled_design_4` | 8 |
| Wireless Juice Maker | `Untitleddesign_23` | 2 |
Capas no Klaviyo que não aparecem nesta tabela podem ser de produtos arquivados ou cópias: confirmar no Shopify antes de usar.

### 3.3 Fotos do fornecedor (quase todas ficaram de fora)

A importação trouxe os ficheiros da área **Files** do Shopify (caminho `/files/`). As fotos de galeria mais antigas (caminho `/products/`, nomes `S…`, `H…`, `U…`, `HTB…`) **não vieram**, salvo exceções: lidas a 05/12, não existem no Klaviyo, por exemplo, `Sadbd0e5…` (Adjustable Drain Basket), `H20d7cc10…` (Adjustable Laptop Desk), `homelock*`, `homespy*`, `spycam`, `jetultra`, `massagegun`, `sleepmask`, `squeezer`, `curly-products`, `homesensor*` (muitas são `.webp`). Para usar uma destas num email, o Vinycius sobe-a ao Klaviyo (ou o Claude importa por URL público do Shopify, com pedido).

Vieram: as fotos `S…` do Bamboofy, do Browfy e da LiftPro (`S3e3b7fc…`, `S7400bc…`, `S279515f…`); `image_…` (Wireless Handheld Vacuum Cleaner Turbo); `YELLOWMUGY`, `WHITEMUG`, `PINKMUG`, `BLACKMUG` (Cup Auto Mugfy 500ml); `mover1..9`, `mover1pic..3pic` (LiftPro); `ft1.1`, `ft1.2`, `ft.3` (Cablefy™); `white-curly`, `black-curly`, `rose-curly` (Curlify™); `Red_Treat-Dispensing_Dog_Ball` (2,2 MB) e `BlueCloudKeyHolderwithKeys` (760 KB).

### 3.4 GIFs animados (18)

| Nome | Peso | O que parece | Estado para email |
| --- | --- | --- | --- |
| `jetmax`, `jet2gif` | 5,9 e 6,2 MB | JetMax Portable High Pressure em uso | Pesados: pedir versão ≤ 1 MB |
| `ezgif` | 9,5 MB | [A CONFIRMAR] | Pesado |
| `ptpt1` | 0,7 MB | [A CONFIRMAR] (série `pt`) | **Pode entrar** depois de ver o 1.º quadro |
| `pt1pt2novo_1`, `pt3_1`, `4` | 1,7, 4,5 e 1,8 MB | [A CONFIRMAR] | Pesados |
| `BANNER-HOMEFY1`, `BANNER-DESKTOP`, `BANNER-MOBILE` | 0,15 a 0,32 MB | Banners da loja (paleta antiga?) | Rever contra o brand book |
| `christmas-banner-homefy`, `xmas-homefy-desktop` (×2), `xmas-homefy-mobile` (×2) | 0,16 a 0,32 MB | Natal | Só em campanha sazonal (M5), depois de rever a marca |
| `presidentsday`, `presidentsday-mobile`, `presidentsdayhomefy` | 0,15 a 0,65 MB | Presidents' Day | Idem |

Atenção: `gif1curly` e `gifmixer` são PNG estáticos, não animam.

### 3.5 Banners e categorias antigos da loja

`banner1*`, `banner-v1*`, `banner-mobile*`, `banner_desktop`, `banner-desktop-azul`, `banner-2-v1`, `newyear-homefy-desktop`, `pt1`/`pt2`/`pt3` (e cópias, 370 a 640 KB), `CATEGORIA-KITCHEN/BATHROOM/BEDROOM/BACKYARD/ELETRONIC`, `Category_Discount_Square`, `COZINHA1`, `BANHEIRO1`, `BEDROOM1`, `BACKYARD`, `SHOEBOX`, `ELETRONICS` (PNG de 1 a 1,4 MB), `fruit`, `humidifiers`, `eletric`, `towel`, `flannel`, `down`, `blender1`, `blendermixer1`, `freshjuice*`. Feitos antes do brand book v1.0: **não entram tal como estão** (texto e cores antigos dentro da imagem). Servem de referência ou como foto de fundo, se não tiverem texto.

### 3.6 Landing do Browfy [A CONFIRMAR]

`lp_caneta-ENpt1` (3 cópias, 5,6 a 7 MB), `canetafotoperfil`, `1_EN` (5,6 MB ×2), `2_EN`, `3_COLOR1_EN` a `7_COLOR5_EN` (e cópias), `8_EN`, `8.1_EN`, `9_EN`, amostras de cor (`darkbrown`, `redbrown`, `LightBrownSolid`, `solidgreigegraybrown`, `blackcolor`), `dep1..3`. Parecem da página do Browfy - Eyebrow Microblanding. `dep1..3` parecem depoimentos: só entram no HB11 com a avaliação real e a fonte aberta.

### 3.7 Não usar sem confirmação do Vinycius

| Nome | Porquê |
| --- | --- |
| `bmw120d` | Foto de um carro; não é da Homefy |
| `ChatGPT_Image_*` (3) | Geradas por IA: só se forem cenário sem produto nem pessoa reconhecível (D02) |
| `BF26_OpenWater_HeroBanner_Desktop`, `BF26_Halloween_*`, `BF27_Halloween_*` | Nomes de outra marca ou de um modelo comprado; confirmar origem e direitos |
| `homefy_logo`, `homefy-instagram-logo` | Logotipo fora dos 6 ficheiros oficiais: não usar (D38) |
| `Untitleddesign_31` e cópia | Duplicado |

## 4. Peso: o que pede versão leve antes de entrar

Acima do limite (§1): todos os GIF menos `ptpt1` e os banners pequenos; `lp_caneta-*`, `1_EN*` (5 a 7 MB); `COZINHA1`, `BANHEIRO1`, `BEDROOM1`, `BACKYARD`, `SHOEBOX`, `ELETRONICS`, `descricaoemedicao1*` (1 a 1,4 MB); `Red_Treat-Dispensing_Dog_Ball`, `BF26_OpenWater…` (1,8 a 2,2 MB); nos kits, os `hero`, `lifestyle`, `step` e `car` acima de 300 KB. Pedido ao Vinycius por email, nunca em lote sem uso marcado.

## 5. Universal Content (criado a 03/12/2026; v3 gravada e relida a 05/12/2026, D43)

| Bloco (D28) | Era | Nome no Klaviyo hoje | Nome novo (renomear com pedido) | ID | Tipo |
| --- | --- | --- | --- | --- | --- |
| HB01 | H01 | Homefy · H01 Cabeçalho | Homefy · HB01 Barra do logotipo | c76aa91c8d664fc992576bd1a4429909 | html |
| HB12 | V01 | Homefy · V01 Value badges | Homefy · HB12 Factos de confiança | 806bd86f7ff642c9ba60366acb79189a | html |
| HB15 | R01 | Homefy · R01 Rodapé | Homefy · HB15 Rodapé | be3f56b2a3044445bcdab771cbb5814b | html |

- Mudar um bloco: mudar em `lib_blocos.py`, regenerar, mostrar o preview, gravar no Klaviyo com o mesmo ID e reler (P4). Uma mudança no Universal Content atualiza todos os emails que o usam.
- HB12 diz "On orders over $9" desde 05/12/2026 (D39); reler `envio/configuracao.md` §4 antes de cada envio.
- Desde 05/12/2026 (D43) os três estão na v3, gerados por `lib_blocos.py` v3.3: HB01 barra navy com `homefy-logo-fundo-escuro-280`; HB12 sobre mist com os 4 ícones navy; HB15 sobre mist com links navy. Todos acabam com a linha 600 × 1.
- HB15 usa `{% unsubscribe_link %}` e `{% manage_preferences_link %}`; não remover.

## 6. Vídeos

O Vinycius diz que a importação trouxe vídeos. A API do Klaviyo que o Claude usa só lista imagens, e os produtos ativos no Shopify não têm vídeo na galeria (lido a 05/12/2026). Até haver uma lista (nome e URL) dada pelo Vinycius, um vídeo entra no email só como **miniatura parada com link para a página do produto ou para o vídeo**; o símbolo de play só se o link abrir mesmo um vídeo. Nada de vídeo embutido.
