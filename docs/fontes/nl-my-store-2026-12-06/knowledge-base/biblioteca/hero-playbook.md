---
doc: biblioteca/hero-playbook.md
versao: 1
data: 05/12/2026
dono: Claude (mantém) · Vinycius (aprova)
fonte: método (claude/metodo.md) + claude/marca-brandbook.md. Nenhuma cor, fonte, símbolo, texto ou exemplo de outra marca.
---

# Hero playbook · Homefy

O hero decide se a pessoa continua a ler. Este doc diz como se constrói, como se gera a foto e como se escolhe. Ferramenta: `biblioteca/gerador/compor_hero.py` (v3). Bloco: HB02 variante `composto`.

## 1. Formato (D36, pedido do Vinycius 05/12)

- **A foto ocupa o hero inteiro.** Eyebrow, título, linha de facto e botão ficam **desenhados por cima**, no lado calmo da foto.
- **1200 × 1250** (mostra a 600 × 625), como o brand book 2.14.6. Até 1200 × 1500 quando a foto pede (pessoa, gesto de cima a baixo).
- O texto lê-se porque a zona do texto é escurecida por um degradê **navy deep** `#131C52`; nunca contorno ou sombra no tipo (brand book 2.14.3).
- Sem logotipo na imagem: o HB01 (barra navy) já o mostra por cima do hero.
- JPG final ≤ ~400 KB; `alt` = o título, palavra por palavra.
- O botão desenhado leva ao mesmo destino que a imagem inteira (a imagem é um link). Logo a seguir no email vem o texto vivo e, quando o template o tem, o botão vivo (HB13), para quem tem as imagens desligadas.

**Alternativa `painel`:** fundo navy deep com arcos, texto em cima, foto do produto num painel em baixo (o exemplo do brand book). Para produto recortado ou quando não há foto ambiente boa.

## 2. Camadas (de cima para baixo, centradas)

| Camada | Estilo (a 1200 px) | Função | Exemplo |
| --- | --- | --- | --- |
| Eyebrow (opcional) | Montserrat SemiBold 28 px, maiúsculas, tracking +4, **periwinkle** `#A3AFEF` | Território (Organize, Comfort, Care, Little joys) ou o nome do produto como no Shopify | ORGANIZE · CURLIFY™ |
| Título (1 a 3 linhas) | **Montserrat Light**, maiúsculas, tracking +2%, branco, 104 px a descer até caber | A promessa: o problema resolvido | MAKE ROOM FOR BETTER. · YOUR NIGHTS JUST GOT QUIETER |
| Linha de facto (opcional) | Montserrat Regular 34 px, periwinkle | O facto concreto, lido e datado (P1) | Fridge boxes, drawers and racks from $13.99. |
| Botão (quase sempre) | Verde `#66BF01`, texto ink `#1A1A1A` SemiBold 34 px, raio 24, altura 96 | Verbo + o quê, sentence case | Shop storage · See how it works |

Usa eyebrow **ou** linha de facto quando o hero tem pouco ar; os dois juntos só com espaço.

## 3. Onde vai o texto: `--zona`

1. **Onde está o motivo da foto?** Em cima → texto em **baixo** (por omissão). Em baixo (mãos a usar, produto pousado, pessoa) → texto em **cima**.
2. A zona do texto tem de ser **calma**: sem objetos legíveis, sem cara, sem o produto. Se a foto não deixa essa zona, pede-se outra foto ou usa-se o layout `painel`.
3. Foto muito clara: o degradê navy deep resolve; nunca se troca para texto preto (a marca é branco sobre navy no hero, brand book 2.2).

## 4. O copy do hero

- O título **não repete o assunto**: o assunto abre a curiosidade, o hero responde.
- Título = o problema resolvido (fórmula do brand book 1.0.6.3): "Make clutter disappear".
- A linha de facto traz o número que o brief ou o Shopify dão (preço "from", conteúdo da caixa). Sem facto, sai a linha; **nunca** um número inventado.
- Eyebrow com o nome do produto: igual ao título do Shopify (com ™ se o tiver).
- Proibido: escassez, contadores, "ends tonight" sem prazo real, promessas de saúde (brand book 1.0.6.2). Sem travessões.
- Cadeia de coerência: **assunto → preview → foto → título → linha → botão → 1.ª frase do corpo → destino.** Teste: tapa o título e vê se a foto aponta para o tema; tapa a foto e vê se o título faz sentido com o corpo.

## 5. A foto: de onde vem

Por ordem:
1. **Fotos e vídeos das páginas de produto** (os 7 com página própria: `*-lifestyle`, `*-problem`, `*-travel/handbag/bedside`, frames dos `*-hero-loop.mp4`). São reais e da marca.
2. Fotos do Shopify ou do fornecedor do **produto que se envia** (mesma cor e acabamento).
3. **Cenário gerado por IA** só para o ambiente (D02, brand book 2.12.1): a sala, a cozinha, a luz. O produto entra depois a partir da foto real; pessoas reconhecíveis nunca.

Registo da foto (brand book 2.12): divisões reais, luz natural, **tons neutros frios**, espaço livre para o tipo.

## 6. Prompts para cenário (IA), 4 estilos

Para cada campanha escreve um prompt por estilo; diz a zona que cada um deixa livre.

| # | Estilo | O que mostra | Zona livre típica |
| --- | --- | --- | --- |
| E1 | Divisão real | A divisão onde o problema vive (cozinha, quarto, casa de banho), vazia do produto | Baixo |
| E2 | Superfície para o produto | Bancada, mesa de cabeceira, prateleira, preparada para pousar o produto real | Cima |
| E3 | Momento | A luz da hora certa: noite calma, manhã de domingo, fim de tarde | Baixo |
| E4 | Detalhe | Textura de casa em macro: lençol, madeira, azulejo, vapor | Baixo |

Ordem do prompt: tipo ("Photograph") → cena concreta → ponto de vista e lente → luz → cor → **bloco da zona** → proibições.

**Bloco zona baixo:**
> Portrait composition (24:25). Main subject in the upper 50% of the frame. Lower 45% calm, low-detail and slightly darker, with no readable objects, so a headline and a button can sit there. Cool natural light, neutral tones. No text, no letters, no numbers, no logos, no brand names, no labels, no people, no faces.

**Bloco zona cima:**
> Portrait composition (24:25). Main subject in the lower 50% of the frame. Upper 45% calm and empty (soft wall or ceiling, out of focus), with no readable objects. Cool natural light, neutral tones. No text, no letters, no numbers, no logos, no brand names, no labels, no people, no faces.

Gera em quadrado ou retrato; o `compor_hero.py` recorta a 1200 × 1250. Confere a nitidez a 100%.

## 7. Escolher (1 a 5)

| Critério | Pergunta |
| --- | --- |
| Conceito | A foto nasce do produto e do problema, ou é genérica? |
| Coerência | Foto, título, linha, botão e 1.ª frase contam a mesma história? |
| Zona | A zona do texto está livre e calma? |
| Marca | Luz natural, tons frios, produto real, nada fora da paleta? |
| Risco | Pouca probabilidade de texto inventado, mãos estranhas, caras, marcas alheias, ar "de IA"? |
| Variedade | Diferente do hero do envio anterior (`registo/envios.md`)? |

Apresenta as opções com a pontuação e recomenda uma; o Vinycius decide.

## 8. Revisão antes de compor

- [ ] Sem letras, números, logotipos nem etiquetas (amplia a 100%).
- [ ] Zona do texto limpa; nada legível atrás do título.
- [ ] O produto é o que se envia (cor, tamanho, acabamento).
- [ ] Sem caras geradas; sem marcas de terceiros.
- [ ] Nítida depois do recorte; JPG ≤ ~400 KB.

## 9. Compor

```
# principal: foto inteira, texto em baixo
python3 biblioteca/gerador/compor_hero.py --foto cena.jpg --titulo "Make room for better." \
  --eyebrow "Organize" --linha "Fridge boxes, drawers and racks from $13.99." --botao "Shop storage" --saida hero.jpg

# texto em cima (motivo em baixo)
python3 biblioteca/gerador/compor_hero.py --foto cena.jpg --titulo "Your nights just got quieter" \
  --eyebrow "Comfort" --botao "See how it works" --zona cima --saida hero.jpg

# painel (produto recortado)
python3 biblioteca/gerador/compor_hero.py --layout painel --foto produto.png --titulo "Curls, without the wand" --saida hero.jpg
```

Fontes: `Montserrat-Light.ttf`, `-Regular`, `-SemiBold` na raiz da KB ou numa pasta `fonts/` (`--fontes`). A **Light ainda não está na KB**: o Vinycius carrega o ficheiro enviado no chat de 05/12.

## 10. Quando o Vinycius faz o hero

Mesmas regras: 1200 × 1250, foto inteira, texto na zona calma sobre navy deep, título em Montserrat Light maiúsculas branco, eyebrow e linha em periwinkle, botão verde `#66BF01` com texto `#1A1A1A`. O Claude revê com o §8 e escreve o `alt`.
