# Produção: modelos, definições e prompts

Definições testadas no lote 1, a 5 de dezembro de 2026. Onde a skill picsart-ugc-ads disser outra coisa, este ficheiro ganha.

## Modelos e custos

| Passo | Modelo | Definições | Créditos (lote 1) |
| --- | --- | --- | --- |
| Imagem do ator | Seedream 5.0 Pro (`seedream-5.0-pro`) | 9:16, 2K, 1 imagem | 2 por imagem |
| Vídeo | Wan 3.0 (`wan-3.0-video`) | 9:16, 720P, 20 s, áudio ligado | 60 por vídeo |
| Vídeo final de um vencedor | Seedance 2.5 (`seedance-2.5`) | 9:16, 720p ou 1080p, 20 s | cerca de 140 ou mais |

O preço real sai sempre do preflight do Picsart, nunca desta tabela. O Seedream ganhou ao GPT Image 2.6 na comparação lado a lado do lote 1; o Vinycius preferiu os quatro do Seedream.

Os planos Picsart dão créditos que renovam no fim de cada ciclo. Confirma o saldo antes de propor um lote.

## Voz

- O Wan 3.0 gera a voz junto com o vídeo, numa só passagem.
- Por predefinição, o Wan escolhe a voz a partir de uma linha "Voice:" no prompt, que descreve idade, tom e energia a condizer com o ator.
- Para reutilizar um ator com a mesma voz, extrai 8 a 10 segundos de fala de um vídeo dele já aprovado e passa-os em `audioUrls` como referência de timbre. Não gastes créditos em amostras de voz separadas.

## Fotos do produto

- As fotos da Shopify têm de ser alojadas no Picsart antes de entrarem num modelo (upload de URLs). O endereço devolvido expira.
- Passa duas fotos por produto: uma de frente, limpa, e uma segunda vista.
- Se a foto tiver texto ou fundo carregado, diz no prompt "not the backgrounds or any text in those images".

## Ordem das referências (fixa)

1. Imagem do ator.
2. Foto 1 do produto.
3. Foto 2 do produto.
4. Referência de áudio, só quando se reutiliza um ator.

## Modelo de prompt Wan 3.0

Este é o modelo usado no lote 1, com as correções aprendidas já incluídas (marcadas "LIÇÃO").

```
A phone-filmed creator video, front camera, handheld, shot {LOCAL} in one session and edited into five jump cuts.

References: the first reference image is the presenter - use {POSS} face, hair, clothing and the {ROOM_OR_CAR}. The second and third reference images are the product, {PRODUCT_NAME} - use its exact shape, colours and details, not the backgrounds or any text in those images.

The presenter is a {GENDER_WORD} {AGE_BAND} with {HAIR}, wearing {WARDROBE}, in {SETTING}. {SUBJ} is the only person in the video and is the same person in every shot. There is one {PRODUCT_NOUN} and it never changes: {PRODUCT_DETAIL_LOCK}.

Voice: {VOICE_DESCRIPTION}. It is the same single voice in every shot, recorded on the phone microphone, with natural American English pronunciation.

Shot 1: {FRAMING}. {ACTION}. {SUBJ} says in American English, {DELIVERY}: "{HOOK}"
Shot 2 (jump cut): {FRAMING}. {ACTION}. {SUBJ} says in American English: "{SHOW_LINE}"
Shot 3 (jump cut): {CLOSE_FRAMING}. {DEMO_ACTION}. {SUBJ} does not speak; only the clear sound of {DEMO_SOUND}.
Shot 4 (jump cut): {FRAMING}. {RESULT_ACTION}. {SUBJ} says in American English, {DELIVERY}: "{PAYOFF_LINE}"
Shot 5 (jump cut, same framing as shot 1): {ACTION}. {SUBJ} says in American English: "{CTA}" {SUBJ} ends on a small smile with the product in hand.

Every shot shows the presenter or the presenter's hands with the product; no empty establishing shots, no shots from outside the {ROOM_OR_CAR}.

{ENERGY}. {SUBJ} talks at a relaxed, unhurried pace with a short breath between sentences, and the lips match every word. {LIGHT}. Ordinary phone image quality, not colour graded, natural skin texture, slight handheld shake. Audio is only {POSS} voice and quiet room tone: one voice, no narrator, no music. No subtitles, no captions, no on-screen text, no logos.
```

### Como preencher

- `{PRODUCT_DETAIL_LOCK}`: a parte do produto que tende a mudar, descrita em concreto. LIÇÃO do lote 1: o bocal do aspirador mudou entre planos. Exemplo: "a clear transparent nozzle on a white body, the same nozzle in every shot".
- `{DEMO_SOUND}`: diz o som em concreto e pede-o claro. LIÇÃO: o plano de mistura do MixerPro saiu quase mudo.
- Linha "Every shot shows the presenter...": LIÇÃO: o vídeo do aspirador meteu um plano de 2 s do banco visto de fora do carro, que não estava no guião.
- `{VOICE_DESCRIPTION}`: idade, altura da voz, energia, por exemplo "a warm, slightly low woman's voice in her late thirties, friendly and a little amused".
- Duração, proporção, resolução e áudio são definições da chamada, não texto do prompt.

### Planos difíceis

- Movimentos de objetos pesados (LiftPro) funcionaram com o telemóvel "propped low on the floor" e um plano largo para o deslize. Manter.
- Não pedir ao modelo para desenhar legendas ou texto: sai ilegível. Legendas entram no acabamento.

## Quando algo corre mal

| Sintoma | Menor correção |
| --- | --- |
| Rosto muda entre cortes | 4 cortes em vez de 5; reforçar "same person in every shot" |
| Produto muda de forma | Foto mais limpa; descrever a parte que muda em `{PRODUCT_DETAIL_LOCK}` |
| Fala apressada ou cortada | Cortar palavras; nunca aumentar a duração primeiro |
| Sotaque errado | Repetir "American English" em cada fala |
| Segunda voz | Confirmar "one voice, no narrator"; usar referência de áudio |
| Texto desenhado no ecrã | "No subtitles, no captions, no on-screen text"; legendas na pós-produção |
| Música por baixo da voz | "No music"; música só na pós-produção |
| Planos fora do guião | Linha "Every shot shows the presenter..." |
