# Atores

Todos os apresentadores são personagens inventadas e adultas. Nunca o nome, a cara ou a voz de uma pessoa real.

## Regra de casting

- Um ator novo por vídeo, salvo num teste de hooks.
- Ao gerar uma persona nova, passa a `--exclude` todas as tags e look_keys desta tabela, para nunca repetir um rosto.
- Varia dentro de cada lote: idades, géneros e cenários diferentes.
- LIÇÃO do lote 1: o Jake saiu com ar de modelo profissional. Para parecer UGC, pedir na imagem do ator "an ordinary, everyday look, not a model" e traços menos simétricos.

## Elenco

| Tag | look_key | Nome | Descrição | Cenário | Produto | Imagem do ator (Seedream 5.0 Pro) | Voz |
| --- | --- | --- | --- | --- | --- | --- | --- |
| tessa-2bb0 | f-late30s-copperfringe-bedroom | Tessa | Mulher, fim dos 30, cabelo cobre com franja, pele oliva clara, top canelado verde-oliva e camisa de flanela aberta | Quarto | Curlify | https://gcdn.picsart.com/editing-temp/04174775-363b-4826-8b6a-e55370a00e5c.jpeg | Gerada pelo Wan: "warm, slightly low woman's voice in her late thirties, friendly and a little amused" |
| cole-b4f0 | m-late30s-slickback-park | Cole | Homem, fim dos 30, cabelo preto para trás, barba de dois dias, pele oliva, t-shirt cinzenta desportiva | Cozinha (o look_key original dizia parque; mudado à mão) | MixerPro | https://gcdn.picsart.com/editing-temp/29809ebf-c84c-441e-8798-3744a8ff245f.jpeg | Gerada pelo Wan: "calm, soft-spoken man's voice in his late thirties, mid-low pitch" |
| sierra-a906 | f-early30s-auburnpony-car | Sierra | Mulher, início dos 30, rabo-de-cavalo ruivo, pele castanha escura, sardas, t-shirt branca e fio de ouro | Banco do condutor do carro | Vacuum Turbo | https://gcdn.picsart.com/editing-temp/c5cb8e72-dc03-48e3-8899-476afaecb4f8.jpeg | Gerada pelo Wan: "clear, confident woman's voice in her early thirties, dry and matter-of-fact" |
| jake-604c | m-mid20s-wavyear-hallway | Jake | Homem, meados dos 20, cabelo escuro ondulado até às orelhas, olhos verdes, henley azul-marinho | Sala com sofá cinzento (o look_key original dizia corredor; mudado à mão) | LiftPro | https://gcdn.picsart.com/editing-temp/910f3bd3-4df6-47fc-8964-21620e83e5c7.jpeg | Gerada pelo Wan: "soft, calm young man's voice in his mid twenties" |

As imagens estão também no Picsart Drive, pasta `picsart-genai-mcp`. Os endereços "editing-temp" podem expirar; se falharem, procura o ficheiro no Drive.

Para `--exclude` no próximo casting:

```
tessa-2bb0,f-late30s-copperfringe-bedroom,cole-b4f0,m-late30s-slickback-park,sierra-a906,f-early30s-auburnpony-car,jake-604c,m-mid20s-wavyear-hallway
```

## Reutilizar um ator vencedor

1. Usa a mesma imagem do ator, sem a gerar de novo.
2. Extrai 8 a 10 segundos de fala do vídeo aprovado dele e passa-os como referência de áudio.
3. Escreve um guião novo; mantém a mesma descrição de roupa e cenário.
