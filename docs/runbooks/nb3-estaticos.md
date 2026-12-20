# Criativos estáticos com Nano Banana 3: método

Fundamento: pedido do dono em 11/12/2026 (imagem única e carrossel consistente para os produtos com página). Regras da casa: skills
`photoreal-stills`, `concept-matrix`, `ads-creative-specs`, `creative-audit` e `ai-ugc-disclosure`; `knowledge/brand/voice.md`,
`knowledge/brand/forbidden_claims.md`, `knowledge/compliance/meta-ad-policies.md` e `ftc-endorsements-ai.md`.

**Decisões do dono (11/12/2026):**
- Gerar à mão no Gemini ou no AI Studio.
- Título numa **camada de texto editável** do Nano Banana 3.
- Produtos: Curlify, MixerPro e LiftPro primeiro. Depois Glowfy, Spoon, Musclefy, Browfy, Pedify e Sleepfy; o Vacuum Turbo fica fora.

Prompts por produto: `nb3-curlify.md`, `nb3-mixerpro.md` e `nb3-liftpro.md`.

## O que sabemos do modelo (notícias de 08/12/2026, não testado)

- O modelo é melhor a **editar a partir de referências** do que a gerar do zero. Por isso a foto real vai sempre junto.
- Tem camadas e texto editável. Se o Gemini não oferecer a camada, o texto sai desenhado na imagem: confira letra por letra, ou gere sem texto e escreva no Canva.
- Toda imagem leva marca d'água SynthID e C2PA. No anúncio, ligar o rótulo de IA da Meta.

## Regra n.º 1: o produto não muda

O produto do anúncio tem de ser **o mesmo que o cliente recebe**. Um produto deformado:
- engana o comprador;
- é motivo de rejeição de anúncio;
- vira devolução.

Por isso cada prompt começa pela **trava do produto** (`PRODUCT LOCK`), escrita para cada produto a partir das fotos da loja.

**Como usar a trava:**
1. **Anexe as fotos de referência listadas** no arquivo do produto, todas, antes do prompt.
2. **Cole o prompt inteiro.** A trava vem primeiro e manda sobre o resto.
3. **Mostre o produto só de ângulos que as fotos mostram:** frente, três quartos, deitado ou de cima, conforme o produto. Um ângulo
   nunca visto obriga o modelo a inventar a parte de trás.
4. **Mãos e cenário podem mudar. O produto, não.**
5. **Gere 2 candidatos.** Compare cada um com a foto, peça por peça, com a lista de conferência do produto.
6. **Um item da lista falhou: descarte o candidato.** Nunca corrija o produto numa edição. Pode editar só o cenário ou o texto.

**Modelo da trava** (cada produto tem a sua, já preenchida):

```
PRODUCT LOCK (highest priority, overrides every other instruction):
The product is the exact object in the attached reference photos. Reproduce it as a faithful photograph of that same
object, not a redesign or an interpretation.
- Same silhouette and proportions, same number of parts, each part in the same place.
- Same colors and finishes: [cores e acabamentos].
- Same details: [detalhes visíveis].
- Markings: only the ones printed on the reference, [quais], in the same place and size. Add no other text, logo,
  brand name or icon anywhere on the product.
- Do not add, remove, merge, stretch, mirror, resize or restyle any part. [O que o modelo costuma inventar neste produto].
- Show the product only from viewpoints visible in the references.
- Real-world scale: [referência de tamanho].
If anything below conflicts with how the product looks, keep the product exactly as in the references and change the
scene instead.
```

## A "bíblia de cena" (consistência do carrossel)

Cada produto tem um bloco `SCENE BIBLE`: paleta, superfície, luz com direção nomeada, câmara e altura, 3 a 5 objetos e quem
aparece. O mesmo bloco vai **palavra por palavra** em todas as imagens do produto.

**Carrossel:**
1. **O card 1 sai do prompt completo.**
2. **Os cards 2 a 5 são pedidos na mesma conversa, como edição do card anterior:** "mesmo cenário, mesma luz, mesma câmara, título no mesmo
   lugar e na mesma fonte; muda só X". Anexe de novo as fotos do produto em cada card.
3. **Se um card mudar a luz ou o cenário,** gere de novo a partir do card 1, não do anterior.

## Formatos

| Peça | Proporção | Observação |
|---|---|---|
| Imagem única | 4:5 vertical | Versão 9:16 para Stories: estender o fundo, sem esticar o produto |
| Carrossel | 4:5, 5 cards | Mesma proporção em todos |

**Antes de subir:** confira no preview do Ads Manager onde a interface cobre a imagem. As medidas de cada posicionamento ficam
`[spec:unverified]` até essa conferência.

## Texto na arte

- **Camada de texto editável,** separada da imagem. Fonte sem serifa, limpa, em 1 cor, sempre no mesmo lugar do carrossel.
- **Em inglês dos EUA**, curto, com uma ideia por card. Graus em °F com °C entre parênteses.
- **Todo título é uma alegação de texto (copy claim)** e passa pela auditoria (A5) antes de ir para anúncio.
- **Proibido:** "Only N left", preço riscado, promessa de entrega, "#1", "viral", marcas de terceiros, antes e depois no corpo e depoimento.

## Pessoas

- **Mãos, antebraços, ombros e cabelo.** Rosto não precisa aparecer; quando aparecer, cortado ou desfocado.
- **Nunca** um menor ou a aparência de uma pessoa real.
- **Ninguém posa de cliente.** A imagem é demonstração, não depoimento.
- **Imagem fotorrealista feita por IA leva rótulo de IA** no anúncio (`ftc-endorsements-ai.md`, regra 5).

## Fecho de todo prompt (craft)

```
Photographic realism: real surface texture, natural imperfections, one small sign of real life in the scene. No glossy
CGI look, no plastic skin, no extra fingers, no warped edges, no text or logo except the headline layer and the markings
the product really has.
```

## Fluxo até o anúncio

1. Gerar 2 candidatos e conferir o produto pela lista de conferência.
2. Escolher e anotar porquê.
3. Auditoria (A5): título, alegações e marcas.
4. Dono aprova.
5. Anúncio nasce pausado (INV-006), com o rótulo de IA ligado e a página de destino com o mesmo produto e o mesmo preço.

Nada é publicado ou gasto sem o "sim" do dono.
