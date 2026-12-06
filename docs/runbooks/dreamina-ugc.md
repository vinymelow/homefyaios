# Runbook: criativos UGC com avatar na Dreamina (modo manual, Fase 0)

Fundamento: G-182 (RECONCILIATION), `knowledge/frameworks/ugc-structure.md` (seção "Modular avatar ad"),
AGENTS-MANUAL §11 (A6) e §10 (A5). O modo manual abaixo continua valendo para rascunhos 480p, imagens fixas
e o que o sistema ainda não faz; o agente de código opera a CLI na conta do dono, com o dono aprovando cada
teto de crédito. Nenhum agente do produto (A0–A10) tem acesso a esta conta (INV-001).

## No sistema (M11, ADR-050, G-186)

- **Ligar:** `VIDEO_PROVIDER=dreamina` (ou `kling,dreamina`) no `executor.env`; a imagem do executor já traz a
  CLI 1.2.0 conferida por sha256. Confirme `commercial_use_ok` e `credits.usd_micros_per_credit` (valor do plano
  ÷ créditos do plano) em `knowledge/ops/video-providers.yaml` (P3).
- **Entrar:** Jarvis → Conexões → Dreamina → **Conectar** (passkey). A ficha mostra o link oficial e o código;
  autorize no site. Depois: conta, créditos e vencimento. **Testar conexão** só lê. **Trocar conta** sai e
  entra de novo. **Desconectar** encerra a sessão. Conectar não gera nada.
- **Gerar:** "Pedir criativos" com a Dreamina. Cada vídeo: orçamento grátis → comparado com o máximo
  aprovado pelos seus tetos → confirmação com esse teto → uma execução, pelo mesmo id. Orçamento acima do
  aprovado: o vídeo para sem gastar e diz os dois valores.
- **Custo:** créditos orçados × preço do crédito, no livro de custos (micro-dólares).
- **Sessão:** só no volume `dreamina` do executor. Login de 28/10 vence em 27/12/2026; reinício do executor
  durante o login exige pedir outro código.
- **O sistema gera o final (Seedance 2.5, 720p).** Rascunho 480p e promoção seguem no modo manual abaixo.

## Meta do dono e alerta de custo (05/12/2026, G-236)

- **Padrão:** Seedance 2.5, 720p, 20 s, com as fotos reais do produto (assets da página e imagens do produto
  na Shopify) como referência. Meta do dono: 27 vídeos por mês, um por dia, e o que faltar sai em lote no
  último dia do mês. É meta, não limite.
- **Conta (05/12/2026):** VIP artisan, 20.100 créditos (19.500 até 05/01/2027; 600 venciam em 05/12).
- **Custo real (telas do dono, 06/12/2026, plano VIP, 9:16, 720p):** o preço aparece no seletor do Dreamina e
  substitui as estimativas anteriores (185 por segundo medido em 28/10; 37 por segundo de uma página de
  marketing). Ver a tabela "Modelos e custos" abaixo. Confirmar sempre com `node quote` (grátis) antes de gastar.
- **Para volume:** cotar o Seedance 2.0 Fast (~40 créditos por segundo em m2v, 4 a 15 s, 720p). O 2.5 fica
  para os vencedores.
- **Termos:** `commercial_use_ok` segue falso até o dono ler os termos da Dreamina (P3).

## Modelos e custos (telas do dono, 06/12/2026)

Saldo: 20.100 créditos. Preço lido no seletor do Dreamina (9:16, 720p, um vídeo). A coluna "cabem" é o saldo
dividido pelo preço, sem contar rascunhos nem refações.

| Modelo | Duração | Créditos | Por segundo | Cabem |
| --- | --- | --- | --- | --- |
| Seedance 2.5 | 20 s | 2.960 | 148 | ~6 |
| Seedance 2.5 Flash | 20 s | 1.680 | 84 | ~11 |
| Wan 3.0 | 10 s | 1.020 | 102 | 20 s = 2 vídeos de 10 s = ~2.040, ~9 |

- **Wan 3.0:** na tela do dono o vídeo é de 10 s, então 20 s são dois clipes de 10 s (cortes a unir). Pelo CLI a
  lista diz 4 a 15 s; confirmar com a cotação.
- **Ainda sem preço:** Seedance 2.0 Fast e Mini (em 28/10: ~40 e ~28 por segundo), Seedance 2.5 Draft (~85 por
  segundo em 28/10) e o Wan 3.0 Prime. Cotar antes de decidir.
- **Imagem do avatar:** modelo escolhido pelo dono: **Seedream 5.0** (em 28/10 o retrato 9:16 2K custava 60
  créditos no Dreamina; no Picsart custou 2 créditos por imagem, outra moeda).
- **Modelo de vídeo:** ainda não escolhido. Primeiro o estudo de custos, depois o teste lado a lado do mesmo
  roteiro. Nenhum vídeo é gerado sem o "sim" do dono e o custo à vista.

## Antes de começar

- **Instalar:** `curl -fsSL https://dreamina.capcut.com/canvas-cli/install.sh -o install.sh`, **ler o
  script**, depois `bash install.sh`. Instala `~/.local/bin/dreamina-canvas` e a skill em
  `~/.agents/skills/dreamina-canvas-cli` (fora do repositório).
- **Rede da sessão na nuvem** (Allowed domains, nível Custom com os padrões incluídos):
  `dreamina.capcut.com`, `*.capcut.com`, `*.capcutcdn-us.com`, `*.capcutcdn.com` (instalar e entrar),
  `*.ibyteimg.com` (baixar imagens), `*.tiktokcdn.com` (baixar vídeos), `homefyshop.online` (fatos do produto).
- **Subir imagem por link funciona:** `resource upload --source-url <URL pública> --type image --name <nome>`
  (o servidor da Dreamina baixa a imagem). Use as fotos da loja (cdn.shopify.com) como referência real.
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

## Lições de 28/10/2026 (Pedify)

- O método de produção vale em `knowledge/frameworks/ugc-video-production.md` (G-183): uma apresentadora,
  voz nativa do Seedance (sem TTS separado), produto funcionando nos primeiros 4–6 s, rascunho 480p antes do 720p.
- Seedance 2.5 m2v: 24 s em 480p = 2.040 créditos (85/s); gancho de 4 s = 340. Uma geração de 24 s com 6 cenas
  mantém mulher, voz e quarto iguais.
- O close de produto gerado como cena isolada ficou mais fiel (faixa e LED certos) do que o close dentro do vídeo
  longo. Conferir cada cena contra a foto real e trocar a que errar.
- SeedAudio termina o áudio com uma frase falada de aviso de IA; não usar para voz de anúncio.
- Montagem local com ffmpeg: legendas ASS, "AI-generated video" fixo, tela final com a foto real, -14 LUFS.

## Erros conhecidos

- `node quote` com vários nós às vezes devolve `cli.invalid_service_response`: orçar um nó por vez.
- `cli.upload_state_unknown`: não repetir em laço; usar o caminho do navegador acima.
- Título de nó com `+` é recusado (`service.2`).
- `cli.download_transport_failed`: falta liberar o domínio da CDN (veja a lista de rede).
