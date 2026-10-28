# Runbook: criativos UGC com avatar na Dreamina (modo manual, Fase 0)

Fundamento: G-182 (RECONCILIATION), `knowledge/frameworks/ugc-structure.md` (seção "Modular avatar ad"),
AGENTS-MANUAL §11 (A6) e §10 (A5). Vale enquanto a Dreamina não for um provedor do sistema: aqui o
agente de código opera a CLI da Dreamina na conta do dono, com o dono aprovando cada teto de crédito.
Nenhum agente do produto (A0–A9) tem acesso a esta conta (INV-001).

## Antes de começar

- **Instalar:** `curl -fsSL https://dreamina.capcut.com/canvas-cli/install.sh -o install.sh`, **ler o
  script**, depois `bash install.sh`. Instala `~/.local/bin/dreamina-canvas` e a skill em
  `~/.agents/skills/dreamina-canvas-cli` (fora do repositório).
- **Rede da sessão na nuvem** (Allowed domains, nível Custom com os padrões incluídos):
  `dreamina.capcut.com`, `*.capcut.com`, `*.capcutcdn-us.com`, `*.capcutcdn.com` (instalar e entrar),
  `*.ibyteimg.com` (baixar imagens), `*.tiktokcdn.com` (baixar vídeos), `homefyshop.online` (fatos do produto).
- **Subir imagem pela CLI não funciona na nuvem:** o envio resolve DNS direto
  (`imagex-ap-singapore-1.bytevcloudapi.com`) e ignora o proxy. O dono arrasta a imagem para a tela no
  navegador; a CLI a encontra com `node find`.
- **Entrar:** `dreamina-canvas --format json --non-interactive auth login` devolve link e código; o dono
  autoriza no navegador; depois `auth wait --device-code <deviceCode>`. A sessão na nuvem é temporária: o
  login some quando ela é reciclada.
- **A Dreamina não tem chave de API**, só o login da CLI. Integrar ao executor de vídeo do sistema pede uma
  ADR antes (a CLI e o login morariam só no `alfred-executor`).

## Ordem de produção (cada passo é um portão)

1. **Fatos (A1):** só de fontes do dono (página e fotos da loja, foto do fornecedor). Nada inventado.
2. **Benefícios e CTA (A3):** 3 benefícios, cada um preso a um fato; CTA sem preço nem urgência.
3. **Ganchos e encenação (A6):** 3 ganchos de tipos diferentes + corpo + CTA (método modular).
4. **Auditoria (A5):** prompts e legendas; publicação só depois de auditar a página de destino.
5. **Imagens fixas primeiro (~10 créditos cada, Seedream):** avatar e quadros iniciais com o produto real
   como referência; o dono compara com a foto do produto e aprova.
6. **Vídeos:** a partir das imagens aprovadas. Orçar é grátis (`node quote`); gerar exige
   `node confirm --credit-ceiling <teto aprovado pelo dono>` e `node run --credit-token`.
7. **Baixar e conferir** (`resource download`): produto igual à foto, mãos com 5 dedos, pele sem
   mudança, lábios acompanhando a voz.
8. **Editar:** legendas no editor, zonas seguras do 9:16, rótulo de IA da Meta no envio.

## Referência de custo (medido em 28/10/2026, conta Standard)

| Item | Modelo | Créditos |
| --- | --- | --- |
| Imagem 9:16 2K | Seedream 4.7 | 10 (bom para produto; rosto sai liso, com cara de 3D) |
| Retrato de avatar realista 9:16 2K | GPT Image 2.5 Flare | 52 (o mais "selfie de celular" no teste) |
| Retrato de avatar realista 9:16 2K | Seedream 5.0 Pro | 60 |
| Retrato de avatar realista 9:16 2K | Nano Banana Pro | 210 |
| Vídeo 6 s 720p | Seedance 2.0 Mini | 168 |
| Vídeo 6 s 720p | Seedance 2.0 Fast | 240 |
| Vídeo 6 s 480p | Seedance 2.5 Draft | 408 |
| Vídeo 6 s 720p | Seedance 2.5 | 1.110 |
| Vídeo falando (m2v) 5 s 720p | Seedance 2.0 Fast / Mini / 2.5 | 200 / 140 / 925 |
| Voz (TTS) por fala, voz única | Seed TTS | 1 |
| Voz (TTS) com voz escolhida, por geração (qualquer tamanho) | SeedAudio 1.0 | 89 |
| Vídeo falando (m2v) por segundo | Seedance 2.0 Fast | 40 |

## Vídeo com várias apresentadoras (feito em 28/10/2026, Pedify)

- Uma voz SeedAudio por mulher. Os 3 ganchos da mulher A vão num áudio e num vídeo só, cortados na montagem.
- O áudio do SeedAudio termina com uma frase falada de aviso de IA. O vídeo m2v regenera a fala a partir da
  referência e não a carrega, mas confira sempre o áudio final.
- Em selfie, uma mão segura o celular: o roteiro nunca pede gesto com as duas mãos.
- Conferir quadro a quadro o produto (faixa, rolo, LED) contra as fotos da loja. Cobrir trechos com
  defeito com a foto real do produto.
- Montagem local com ffmpeg: legendas ASS, "AI-generated presenter" fixo no topo, -14 LUFS, 9:16 720p.

## Erros conhecidos

- `node quote` com vários nós às vezes devolve `cli.invalid_service_response`: orçar um nó por vez.
- `cli.upload_state_unknown`: não repetir em laço; usar o caminho do navegador acima.
- Título de nó com `+` é recusado (`service.2`).
- `cli.download_transport_failed`: falta liberar o domínio da CDN (veja a lista de rede).
