# Runbook: WhatsApp (M4, o canal com o dono)

Quando usar: ligar o WhatsApp do Alfred (número dedicado, Evolution API, webhook), entender por que uma mensagem não chegou
ou não saiu, ou testar o canal em desenvolvimento. Fontes: `docs/IMPLEMENTATION.md` §10.4,
`docs/adr/ADR-039-canais-com-o-dono-caixa-de-entrada-e-saida-x3-e-planejador-de-cartoes.md` e `docs/RECONCILIATION.md`
(G-76 a G-85, G-90 a G-93).

O que está pronto **em falso**: o analisador de comandos, o receptor do webhook, a caixa de entrada e a de saída, o enviador X3, os
cartões com cota e horário silencioso, o briefing das 08:30 e 20:00, a gaveta da conversa no Jarvis e a Evolution falsa de rede.
O que **só você** consegue fazer está marcado com **[dono]**: o número dedicado, a Evolution API implantada, o pareamento e a
primeira conversa de verdade. **Nenhuma mensagem de verdade jamais foi enviada ou recebida nesta construção.**

## 1. As regras que não se negociam

- **Só o seu número dá ordens** (INV-025). Mensagem de outro número, de grupo, encaminhada, que não é texto ou velha demais
  (`WHATSAPP_MAX_COMMAND_AGE_SECONDS`, padrão 600) é ignorada, e o texto dela **nem é guardado**: o Jarvis mostra só o motivo.
- **O Alfred só fala com você** (INV-025). O enviador X3 manda **somente** para o `OPERATOR_WHATSAPP` que vem da configuração do
  processo, nunca de uma linha do banco.
- **Uma mensagem não é uma instrução** (INV-004). O que você escreve só vira ação se a mensagem **inteira** for um comando da
  gramática (`1`, `aprovar 214`, `PARAR`...). "1 obrigado" não aprova nada; "vou parar de olhar" não derruba o sistema.
- **Pelo WhatsApp só se sobe o kill switch** (INV-015), e só se aprova até o valor que dispensa a passkey
  (`APPROVAL_STRONG_ABOVE_CENTS`, padrão US$ 100). `RETOMAR` responde onde baixar (no Jarvis, com passkey) e nunca baixa.
- **Credencial de escrita só no executor** (INV-001): a chave da instância (`EVOLUTION_API_KEY_WRITE`) existe só no
  `executor.env`. O `alfred-api` recebe apenas o segredo do webhook de entrada.
- **O padrão é parar** (INV-011): sem resposta no prazo, o cartão vence e nada acontece; com o WhatsApp fora do ar, o aviso
  espera na caixa de saída e o Jarvis mostra `health.degraded`.

A gramática completa está em `packages/contracts/src/commands.ts` e na paleta do Jarvis (`ajuda`): `1`, `2`, `3` (aprovar,
rejeitar, adiar o cartão citado ou o único aberto), `aprovar|rejeitar|adiar <código>`, `CARTAO <código>`, `STATUS`, `CUSTOS`,
`PRODUTO <link> <notas>`, `SEM ESCALA`, `PAUSAR ANUNCIOS`, `PARAR`, `RETOMAR`, `AJUDA`.

## 2. Em desenvolvimento: a Evolution falsa

`pnpm infra:init && pnpm infra:up` sobe, junto da pilha, o serviço `fake-evolution` (`infra/compose.fake.yml`; só local e
testes, ADR-039 ponto 10). O `alfred-executor` envia por ela e o "celular do dono" responde por ela, entregando o webhook ao
`alfred-api` com o segredo, pelo mesmo caminho da produção. O serviço **não existe** em `infra/compose.prod.yml` e recusa subir
fora de `ALFRED_ENV=local` ou com conectores reais. O número do dono é o de desenvolvimento (a Evolution falsa o conhece).

O que ele oferece a quem testa (só na rede interna do Compose; no e2e a porta é publicada em `127.0.0.1:4120`):

| Rota                    | Para quê                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /__fake/phone`    | o celular do dono manda uma mensagem (`text`, e se quiser `quotedId`, `ageSeconds`, `forwarded`, `group`...) |
| `GET /__fake/sent`      | tudo o que o Alfred enviou (id, número, texto), do mais antigo ao mais novo                                   |
| `GET /__fake/deliveries` | as entregas do celular ao webhook e o que o Alfred respondeu                                                  |
| `POST /__fake/faults`   | a(s) próxima(s) tentativa(s) de envio falha(m): `http`, `network` ou `bad_body`                               |
| `POST /__fake/connection` | o estado da conexão: `open`, `connecting`, `close`                                                          |
| `POST /__fake/reset`    | limpa o que foi enviado e as faltas                                                                           |

Exemplo (dentro do Compose, como o dono respondendo "aprovar 214"):

```bash
docker compose -f infra/compose.yml -f infra/compose.fake.yml -f infra/compose.local.yml exec fake-evolution \
  node -e "fetch('http://127.0.0.1:4020/__fake/phone',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'aprovar 214'})}).then(r=>r.text()).then(console.log)"
```

Para ver o briefing sem esperar a hora (só com `ALLOW_TEST_INJECTION=1`, nunca em produção): `POST /api/test/briefing` com
`{ "kind": "morning" }`. O horário silencioso (23:00 a 08:00, fuso do dono) pode ser desligado só em `ALFRED_ENV=local` com
`CHANNELS_QUIET_HOURS_OVERRIDE=off`.

## 3. Ligar o WhatsApp de verdade **[dono]**

Tudo abaixo é seu: o repositório **não** leva a imagem da Evolution (G-85: imagem de terceiros exige digest conferido por quem
a implanta) e não há conta, chip nem bot nesta construção. Faça nesta ordem e só avance quando o passo anterior estiver confirmado.

1. **Número dedicado.** Um chip (ou eSIM) só para o Alfred, que **não** seja o seu número pessoal: é o número que a Evolution
   conecta ao WhatsApp. Seu número pessoal é o `OPERATOR_WHATSAPP` (E.164, ex.: `+351912345678`), o único que dá ordens.
2. **Implantar a Evolution API** num servidor seu (a rede da Tailscale ou um VPS), com HTTPS, fixando a imagem por digest depois
   de conferir a versão. Anote a URL (`EVOLUTION_URL`) e crie a chave da instância.
3. **Criar a instância** (`EVOLUTION_INSTANCE`, por exemplo `homefy`) e **parear** o número dedicado lendo o QR code no WhatsApp
   do chip. Confira: `GET {EVOLUTION_URL}/instance/connectionState/homefy` com o cabeçalho `apikey` devolve `open`.
4. **Segredos.** Em `infra/secrets/api.env`: `OPERATOR_WHATSAPP` e `EVOLUTION_WEBHOOK_SECRET` (`openssl rand -base64 24`). Em
   `infra/secrets/executor.env`: `EVOLUTION_URL`, `EVOLUTION_INSTANCE`, `EVOLUTION_API_KEY_WRITE` e o **mesmo**
   `OPERATOR_WHATSAPP`. Cifre com sops (`infra/secrets/README.md`). O boot recusa o número de desenvolvimento e o segredo de
   desenvolvimento fora de `ALFRED_ENV=local`.
5. **Registrar o webhook** na instância, apontando para o domínio público do Caddy (o único prefixo público de WhatsApp é
   `/webhooks/evolution/*`):

   ```bash
   curl -sS -X POST "$EVOLUTION_URL/webhook/set/homefy" \
     -H "apikey: $EVOLUTION_API_KEY" -H 'content-type: application/json' \
     -d '{"webhook":{"enabled":true,"url":"https://alfred.homefyshop.online/webhooks/evolution","headers":{"X-Evolution-Secret":"<o EVOLUTION_WEBHOOK_SECRET>"},"byEvents":true,"events":["MESSAGES_UPSERT"]}}'
   ```

   Com `byEvents`, o evento chega em `/webhooks/evolution/messages-upsert`. A forma exata do corpo e das respostas da Evolution
   foi escrita a partir da documentação (G-85); **a primeira conferência contra a de verdade é sua**: se o formato divergir, o
   conector recusa a resposta e o Jarvis mostra `health.degraded` no componente `evolution-contract`, em vez de agir às cegas.
6. **O teste de fumaça.** Mande `STATUS` do seu número. O Alfred responde com o estado; a gaveta "Conversa" do Jarvis mostra a
   mensagem entrando e a resposta saindo. Depois `PARAR` e, no Jarvis, baixe o kill switch com a passkey (o WhatsApp nunca baixa).
7. **Os três canais do kill switch** (portão do M0): `PARAR` por WhatsApp, o botão do Jarvis e a voz. Registre o resultado.

## 4. Se algo não funciona

| Sintoma                                              | Onde olhar                                                                                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Você escreve e nada acontece                         | A gaveta mostra a mensagem? Se aparece "Ignorada: não veio do seu número", o `OPERATOR_WHATSAPP` está diferente do número que a Evolution enxerga (cuidado com o `@lid`: sem o número, a mensagem é ignorada). Se não aparece, o webhook não chegou: confira o segredo, o registro (`GET /webhook/find/homefy`) e o Caddy (`/webhooks/evolution/*`). |
| O webhook responde `401`                             | O `X-Evolution-Secret` da instância não é o `EVOLUTION_WEBHOOK_SECRET` do `alfred-api`. Nada foi gravado (de propósito).                                                         |
| O Alfred não responde                                | Núcleo → saúde do WhatsApp: "Caixa de saída" com mensagens esperando e "Com problema (envio de mensagens)" = o X3 não consegue enviar (`connectionState` não é `open`, chave errada, Evolution fora do ar). O X3 tenta de novo com espera crescente e, esgotadas as tentativas, a mensagem fica `failed`. |
| Cartões só chegam às 18:30 e 20:00                   | É o desenho (G-79, D-12): você trabalha das 9h às 18h, então o briefing das 08:30 só informa e os cartões que pedem decisão saem a partir das 18:30 e às 20:00, no máximo 5 por dia; o crítico sai na hora. No horário silencioso (23:00 a 08:00) só o crítico é avisado. Os horários são `card_windows_owner` em `knowledge/ops/channels.yaml`. |
| Um cartão que você decidiu no Jarvis ainda aparece   | Se o cartão já tinha saído, o Alfred responde nele "Decidido no Jarvis"; se ainda esperava na fila (a janela dos cartões), ele nem sai: a gaveta mostra "Não enviada: o cartão já foi decidido ou venceu antes de sair". |
| Mensagem de um número desconhecido                   | Ignorada, sem texto guardado (INV-025). Nada a fazer.                                                                                                                           |

O `alfred-executor` (que envia) precisa estar no ar para as mensagens saírem; parar o executor é seguro (INV-011): o que estava
na caixa de saída espera e a varredura (`X3_SWEEP_SECONDS`) o reenvia ao voltar, sem duplicar (a `dedupe_key` de cada aviso é única).
