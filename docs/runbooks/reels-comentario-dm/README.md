# Reels "comenta I WANT e recebe o link": vídeos UGC de 30 s

Biblioteca de prompts para publicações **orgânicas** (Instagram Reels), 100 por produto, para os 10 produtos com página própria. Cada vídeo termina a pedir o comentário `I WANT`; a automação envia o link por mensagem direta.

- **Modelo:** Seedance 2.6 no Dreamina, 9:16, 30 s, um prompt por vídeo, com a folha de referência do produto anexada (`docs/runbooks/anexos/folhas-referencia/`).
- **Fundamento:** pedido do dono em 19/12/2026; formato em `knowledge/frameworks/ugc-studio-picsart.md` §3 e §4; proibições em `knowledge/brand/forbidden_claims.md`; aberturas M1 a M14 em `docs/runbooks/anuncios-ugc-videos.md`.
- **Estado:** prompts escritos, **nada gerado ainda e nada auditado pelo A5**. Publicar só depois do "sim" do dono.

## Como usar

1. Abrir o produto, copiar o bloco do prompt inteiro para o Dreamina e anexar a folha de referência desse produto.
2. Gerar em 30 s. Se o Seedance 2.6 não aceitar 30 s num só vídeo (não confirmado), gerar em duas partes de 15 s: Shots 1 a 3 e Shots 4 a 6, com o mesmo parágrafo de apresentador e de produto.
3. Na edição: pôr o **Texto na tela** indicado (gancho nos 3 primeiros segundos, `Comment I WANT` nos últimos 5 s) e legendas.
4. Publicar com a **Legenda do post** indicada e com o **rótulo de conteúdo feito com IA** ligado.
5. Nome do ficheiro: o campo **File** de cada vídeo.

## Antes de publicar o primeiro (obrigatório)

- **Automação ligada e testada.** Conta profissional do Instagram + ferramenta de comentário para DM (por exemplo ManyChat). A regra oficial da Meta permite **uma mensagem por comentário, até 7 dias depois**. Pôr o link já na primeira mensagem.
- Responder também em público ao comentário ("Sent!").
- **Rótulo de IA ligado.** Vídeo realista de IA sem rótulo perde recomendação no Instagram; no TikTok o rótulo também é exigido.
- **Risco de alcance.** O Instagram diz que pedir "comenta uma palavra" para gerar contactos não é isca de engajamento, mas há criadores a relatar menos alcance. Sem números confiáveis: medir nos nossos primeiros 10 posts antes de publicar os 100.
- **Apresentador de IA.** Depende do "sim" do dono (Q-33). O apresentador nunca diz que tem, usa ou teve resultado com o produto (regra C-18).

## A palavra: `I WANT`

A frase final é sempre: `Want one? Comment I WANT and I'll send you the link.`

- A palavra é a mesma em todos os produtos (decisão do dono, 20/12/2026). Por isso a automação tem de ser configurada **por publicação**: cada Reel ligado ao link do seu produto.
- Aceitar variantes na automação: `i want`, `I want it`, `want`, `iwant`.
- Folha de referência a anexar: `docs/runbooks/anexos/folhas-referencia/<produto>-folha-referencia.jpg` (MixerPro: a `mixerpro-white`). **LiftPro e Pedify:** também 1 só imagem, a `1-folha-produto.jpg` indicada no topo de cada documento.

## A forma dos 30 segundos

| Tempo | Shot | O que acontece |
|---|---|---|
| 0 a 3 s | 1 | Gancho: abertura da biblioteca M1 a M14 |
| 3 a 8 s | 2 | Problema concreto, o produto entra e é nomeado |
| 8 a 14 s | 3 | Demonstração principal, sem fala, só o som do produto |
| 14 a 20 s | 4 | Segundo facto em ação |
| 20 a 25 s | 5 | Resultado modesto e reação |
| 25 a 30 s | 6 | Pedido do comentário, dedo a apontar para baixo |

40 a 52 palavras faladas por vídeo.

## Índice

| Produto | Documento | Vídeos | Folha de referência |
|---|---|---|---|
| Curlify | [curlify.md](curlify.md) | 100 | `curlify-folha-referencia.jpg` |
| Browfy | [browfy.md](browfy.md) | 100 | `browfy-folha-referencia.jpg` |
| LiftPro (v2) | [liftpro.md](liftpro.md) | 100 | `anexos/liftpro-referencias/1-folha-produto.jpg` |
| MixerPro | [mixerpro.md](mixerpro.md) | 100 | `mixerpro-white-folha-referencia.jpg` |
| Pedify (v2) | [pedify.md](pedify.md) | 100 | `anexos/pedify-referencias/1-folha-produto.jpg` |
| Glowfy Ball | [glowfy.md](glowfy.md) | 100 | `glowfy-folha-referencia.jpg` |
| Sleepfy | [sleepfy.md](sleepfy.md) | 100 | `sleepfy-folha-referencia.jpg` |
| Musclefy | [musclefy.md](musclefy.md) | 100 | `musclefy-folha-referencia.jpg` |
| Vacuum Turbo | [vacuum.md](vacuum.md) | 100 | `vacuum-folha-referencia.jpg` |
| Digital Spoon Scale | [spoon.md](spoon.md) | 100 | `spoon-folha-referencia.jpg` |

Total: **1000 vídeos**.
