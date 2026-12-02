# Runbook: voz (M4, a conversa com o Jarvis)

Quando usar: ligar a voz do Jarvis (chave da Ultravox, teto diário de minutos, primeira conversa), entender por que o botão de
voz não deixa começar, ou testar a voz em desenvolvimento. Fontes: `docs/IMPLEMENTATION.md` §10.5 e §12.4,
`docs/adr/ADR-040-voz-sessao-criada-no-servidor-token-por-chamada-e-decisao-com-prova-de-fala.md` e
`docs/RECONCILIATION.md` (G-86 a G-89, G-94 a G-96).

O que está pronto **em falso**: a criação da chamada no servidor, o token por chamada, as ferramentas de voz, o `decide` com
prova de fala, o teto diário de minutos, o custo estimado, o cliente do Jarvis (botão, painel, microfone aberto ou ao segurar) e a Ultravox
falsa de rede. O que **só você** consegue fazer está marcado com **[dono]**: a conta e a chave da Ultravox, o teto de minutos e a
primeira conversa de verdade. **Nenhuma chamada de voz de verdade jamais foi feita nesta construção.**

## 1. As regras que não se negociam

- **A chamada nasce no servidor, para o dono autenticado, e só com teto** (INV-026, INV-011). O navegador nunca recebe a chave da
  Ultravox: só o endereço para entrar na chamada (`joinUrl`). Sem teto diário de minutos definido por você, não há sessão.
- **Um token por chamada**, guardado só como HMAC, que vale até o fim da chamada e nunca abre outra. A Ultravox o devolve no
  cabeçalho `X-Voice-Token` a cada ferramenta que o modelo chama (`POST /voice/tools/:nome`, a rota pública que o Caddy expõe).
- **O modelo não decide por conta própria.** `decide` tem duas fases: a ferramenta devolve a frase que você precisa dizer
  (`confirmo 214`, `rejeito 214` ou `adio 214`) e só decide depois de o **Jarvis autenticado** relatar que ouviu essa fala (a prova
  de fala, que não passa pelo modelo). A conferência é de igualdade: "não confirmo 214" ou "confirmo 214 e 215" não valem. Acima de
  US$ 100 em risco a voz **não aprova** (manda você para o Jarvis); rejeitar e adiar ela faz.
- **A voz só sobe o kill switch** ("pedido do dono por voz"), nunca o baixa e não muda limite nenhum (INV-015).
- **O microfone começa fechado** e só abre enquanto você segura o botão (um toque curto o trava aberto; outro toque o fecha).
- **A chave da Ultravox existe só no `api.env`** (INV-026): o boot dos outros processos a recusa.

## 2. Em desenvolvimento: a Ultravox falsa

`pnpm infra:init && pnpm infra:up` sobe, junto da pilha, o serviço `fake-ultravox` (`infra/compose.fake.yml`; só local e testes,
ADR-040 ponto 8). O `alfred-api` cria as chamadas nela (`ULTRAVOX_FAKE_URL`) e ela faz o papel do modelo, chamando as ferramentas
de voz do `alfred-api` com o token da chamada. Não há áudio nem chave de verdade: o Jarvis mostra "Voz simulada" e usa um
transporte falso, que só um `joinUrl` `fake:` aciona. O serviço **não existe** em `infra/compose.prod.yml` e recusa subir fora de
`ALFRED_ENV=local`.

Para a conversa de teste, siga os passos abaixo; o teto de minutos precisa ser definido primeiro, como no real:

1. No Jarvis, abra **Voz**. O painel diz "Antes da primeira conversa, defina quantos minutos de voz o Alfred pode gastar por dia".
   Digite um número (por exemplo 30) e confirme com a passkey.
2. **Começar conversa.** O microfone abre sozinho (mãos livres, ADR-066): fale à vontade. O botão do meio só **silencia** e reabre o microfone. Para terminar, toque em **Finalizar conversa**: a tela mostra a duração e o custo estimado. Quem prefere "segurar para falar" escolhe em "Prefiro segurar para falar" (vale só neste aparelho).
3. Quem faz o papel do modelo é a Ultravox falsa. Rotas (só na rede interna do Compose; no e2e a porta é publicada em
   `127.0.0.1:4130`): `GET /__fake/calls` (as chamadas, sem os tokens) e
   `POST /__fake/calls/:id/invoke` (chama a ferramenta pelo endereço, método e cabeçalho que a **definição** da chamada manda, com o
   token da chamada; `omitAuth` e `token` provam a recusa). `POST /__fake/faults` faz a criação da próxima chamada falhar.
4. Quem faz o papel de **você** (a fala que prova o `decide`) é o transporte falso do Jarvis, que expõe `globalThis.__homefyVoiceFake`
   (`say('confirmo 214')`, `agentSays(...)`, `callClientTool('show_card', { code: 214 })`, `drop()`); é como os testes de componente e
   o e2e dizem "confirmo 214" sem áudio.

## 3. Ligar a voz de verdade **[dono]**

1. **Conta e chave da Ultravox.** Crie a conta, gere uma chave de API e guarde-a no cofre. Ela vai só em `infra/secrets/api.env`:
   `ULTRAVOX_API_KEY=<a chave>` (cifrada com sops, `infra/secrets/README.md`). Opcionais: `ULTRAVOX_MODEL`, `ULTRAVOX_VOICE` (sem
   eles valem os padrões da Ultravox), `VOICE_MAX_CALL_SECONDS` (600; 60 a 3600), `VOICE_CONFIRM_SECONDS` (60; 15 a 300) e
   `VOICE_COST_PER_MINUTE_MICROS` (50000, ou seja, US$ 0,05; a fatura da Ultravox é que manda).
2. **O destino é fixo.** A chave só viaja para `https://api.ultravox.ai`, só em `POST /api/calls`, sem redirecionamento. Qualquer outro
   endereço derruba o boot. A API da Ultravox não leva versão na URL: o que se fixa é a **forma** do pedido, conferida por um schema
   estrito antes de sair.
3. **A primeira conferência contra a Ultravox de verdade é sua.** As formas de `maxDuration`, de `temporaryTool` e do requisito
   `headerApiKey` (por onde o token da chamada volta) foram escritas a partir da documentação, com fixtures em
   `apps/alfred/test/fixtures/ultravox`. Se a Ultravox recusar o pedido, o painel diz "A Ultravox não respondeu agora" e **nada fica
   aberto**: a chamada que chegou a nascer é encerrada. Registre o resultado e, se a forma divergir, ajuste o schema e as fixtures
   num pull request (INV-007).
4. **Defina o teto diário** no Jarvis (Voz → "Teto diário de voz, em minutos"; de 0 a 600; **zero desliga a voz**) com a passkey. Depois de definido, o campo continua no mesmo painel, atrás de "Mudar o teto diário".
   Nenhum teto vem pronto (P-08). Cada chamada aberta conta pelo prazo **inteiro** até ser encerrada, então o teto nunca é furado
   mesmo que o navegador suma; a chamada nova dura no máximo `min(VOICE_MAX_CALL_SECONDS, o que sobra do dia)` e pelo menos 30 s.
5. **O microfone** pede permissão do navegador e só funciona em página segura: o endereço da Tailscale (`https://hq.<sua-tailnet>.ts.net`)
   ou `http://localhost`. Conceda a permissão e teste o fone antes de depender da voz.
6. **A primeira conversa.** Toque em **Começar conversa** e diga "status". Confira, no Ledger, `voice.session.started` e, ao encerrar,
   `voice.session.ended`; no custo, a linha estimada (`ultravox`, `voice`). Compare a estimativa com a fatura da Ultravox e ajuste
   `VOICE_COST_PER_MINUTE_MICROS` se for preciso.
7. **Teste o `decide` com um cartão de baixo risco**: peça "decidir o cartão 214"; o Jarvis diz a frase ("confirmo 214"); diga-a. Sem a
   fala, o `decide` responde "ainda não ouvi a confirmação" e nada acontece.

## 4. Se algo não funciona

| Sintoma                                             | O que é e o que fazer                                                                                                                                                              |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O painel diz "A voz não está ligada neste ambiente" | Falta `ULTRAVOX_API_KEY` no `api.env` (ou o ambiente é só de teste sem a falsa). O resto do Jarvis funciona normalmente.                                                           |
| "Antes da primeira conversa, defina quantos minutos" | Falta o teto diário. Defina-o no próprio painel (passkey).                                                                                                                         |
| "O teto de hoje já foi usado"                       | O dia (no relógio do seu fuso) acabou. Volta amanhã, ou suba o teto (passkey). Uma chamada aberta que sumiu conta pelo prazo inteiro até a varredura (60 s) encerrá-la.          |
| "A Ultravox não respondeu agora"                    | A Ultravox recusou ou está fora do ar. Nada ficou aberto. Se persistir, é a conferência da forma do pedido (§3, passo 3).                                                          |
| O modelo diz "ainda não ouvi a confirmação"         | A fase 2 do `decide` só vale com a sua fala final relatada pelo Jarvis, **igual** à frase. Diga exatamente "confirmo 214" (o código do cartão), com o microfone aberto.            |
| O modelo diz que você precisa ir ao Jarvis          | O valor em risco passa de US$ 100: a voz não aprova. Rejeitar e adiar ela faz; para aprovar, use o cartão no Jarvis (com a passkey).                                              |
| A conversa cai sozinha                              | Fechar ou recarregar a aba encerra a chamada (a chamada que a mesma aba deixou aberta numa recarga é encerrada ao reabrir). Se a rede caiu, comece de novo: o dia só gasta o que valeu. |
| O microfone não abre                                | Permissão negada no navegador, ou a página não é segura (use o endereço HTTPS da Tailscale ou `localhost`).                                                                       |


## Caixa de texto e anexos (ADR-067)

Na tela de voz há uma caixa de texto e um clipe, para o que é difícil de falar (um link, por exemplo).

- **Texto:** só dentro de uma conversa. Digite ou cole e toque em enviar (Enter envia; Shift+Enter quebra a linha). O Jarvis recebe como texto.
- **Texto digitado nunca aprova nada.** Para aprovar um cartão, **diga** a frase (por exemplo, "confirmo 214"). Escrever não vale.
- **Texto colado (várias linhas ou longo):** o Jarvis só lê. Por segurança ele não executa pedidos escondidos nesse texto. A tela avisa. A próxima mensagem curta volta ao normal.
- **Link:** cole o link sozinho ou numa frase curta ("manda esse produto https://…").
- **Anexo:** toque no clipe. Aceita imagem **PNG, JPEG, WebP ou GIF** e vídeo **MP4, MOV ou WebM**. O iPhone converte a foto para JPEG sozinho. Não precisa estar numa conversa.
- **Limites:** 10 MB por imagem e 64 MB por vídeo (a tela mostra os números do servidor). Ajuste com `ATTACHMENT_MAX_IMAGE_BYTES`, `ATTACHMENT_MAX_VIDEO_BYTES` e `ATTACHMENT_MAX_TOTAL_BYTES` (`infra/secrets/api.env.example`).
- **O que acontece com o arquivo:** fica guardado no banco, sem o nome, e aparece nos anexos recentes. **Por enquanto os agentes ainda não usam o anexo** (T-1527): ele só fica guardado e visível para você.
- **Se não enviar:** a frase do servidor aparece no item ("formato não aceito", "limite é 10 MB", "o espaço acabou"). Um arquivo que muda de nome mas não é de verdade uma imagem é recusado (o servidor lê os bytes).
- **Na VPS:** o Caddy do domínio aceita até 70 MiB só em `POST /api/attachments`. Todo o resto continua em 2 MB.

Base: ADR-067.
