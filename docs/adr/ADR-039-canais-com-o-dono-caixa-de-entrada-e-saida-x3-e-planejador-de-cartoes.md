# ADR-039 — Canais com o dono: caixa de entrada e de saída, X3 no executor e planejador de cartões

- **Status:** Proposta
- **Origem:** Especificação §9.4, §10.4, §11.2, §14.3, §16.1; Blueprint §5.3 e Anexo E; Manual dos Agentes §5 (A0); ADR-018; INV-001, INV-003, INV-004, INV-011, INV-014, INV-015; RECONCILIATION G-76 a G-85 e P-01
- **Data:** 2026-10-15

## Contexto

O M4 liga o Alfred ao celular do dono: cartões de decisão, briefing, `PARAR` e o resto dos comandos pelo WhatsApp. A Especificação descreve as pontas (o envio é do X3, no executor; a entrada chega ao `alfred-api` por webhook; a cota é de 5 cartões por dia; o horário silencioso existe) mas deixa em aberto o que liga uma ponta à outra e cinco perguntas que mexem em regras invioláveis:

- **(a)** como o `alfred-api` e o `alfred-scheduler` entregam ao executor o que ele deve enviar, sem que o executor receba pedido de ninguém que não seja o dono;
- **(b)** o que uma mensagem ao dono é para a INV-003 ("toda ação externa é idempotente, reversível e deixa evento"), já que `actions` exige uma proposta e uma mensagem de aviso não passa pela política;
- **(c)** como a entrada, que vem de fora, vira comando sem virar instrução (INV-004), e o que acontece com mensagem repetida, antiga, encaminhada, de grupo ou de outro número;
- **(d)** o que "agrupados nos horários de briefing", "cota" e "severidade crítica" querem dizer quando um cartão vence antes do próximo briefing;
- **(e)** o kill switch no nível 3 congela todo worker (INV-014), mas o §14.3 manda o WhatsApp confirmar o `PARAR`; as duas frases não cabem juntas sem uma exceção escrita.

## Decisão

Proposta:

1. **A tabela `messages` é a caixa de entrada e a de saída.** Entrada (`direction = 'in'`): só a rota do webhook, no `alfred-api`, grava. Saída (`direction = 'out'`): só o `alfred-api` grava, em `queued`; só o X3, no `alfred-executor`, a envia. Os estados e as transições são impostos por gatilho no banco, e o executor só consegue avançar o envio de uma linha que já existe (não cria mensagem, não muda o texto, não muda o destino). O `alfred-scheduler` não escreve mensagens: ele só marca a hora (o briefing é uma ocorrência diária enfileirada para o `alfred-api`).
2. **A entrada é dado, e só o dono dá ordens** (INV-004). `POST /webhooks/evolution/:slug` (a Evolution é configurada com `byEvents`, então o evento `MESSAGES_UPSERT` chega em `/webhooks/evolution/messages-upsert`, que o Caddy já publica; G-81):
   - exige o cabeçalho secreto (comparação em tempo constante) e responde `401` sem gravar nada se faltar ou errar;
   - descarta, gravando uma linha `ignored` **sem o corpo** e com o motivo: mensagem própria (`fromMe`), de grupo, de qualquer número que não seja o `OPERATOR_WHATSAPP`, que não seja texto, **encaminhada** (o Blueprint §5.3: encaminhada é dado, nunca comando) ou **antiga** (mais velha que `WHATSAPP_MAX_COMMAND_AGE_SECONDS`, padrão 600: a Evolution reentrega o atraso quando reconecta, e um "1" de horas atrás não pode aprovar nada);
   - deduplica pelo id da mensagem (a mesma entrega duas vezes gera uma linha e um evento);
   - o que sobra vira uma linha `received` e um `message.received` na MESMA transação. O receptor **só grava o evento**; o corpo bruto da Evolution (que traz a `apikey` da instância) nunca vai para o Ledger nem para o log.
3. **O comando é interpretado por código determinístico, depois.** O analisador (`parseOwnerCommand`, em `packages/contracts/src/commands.ts`: puro e isomórfico, para que a paleta de comandos do Jarvis fale o mesmo vocabulário) devolve um `ParsedCommand` (ou nada) e o resultado entra no `message.received`; o worker `channels.inbound`, no `alfred-api`, o cumpre pelos **mesmos serviços** que as rotas HTTP usam (o `PolicyEngine.decide` com `via: 'whatsapp'`, o envio de produto, `raiseKillswitch`), cada comando com no máximo um efeito, idempotente pelo id da mensagem. Nenhum modelo de linguagem lê mensagem de entrada no M4 (G-83).
   | Mensagem do dono | Efeito |
   | --- | --- |
   | `1`, `2`, `3` citando um cartão · `1 214` · `aprovar 214` | Aprovar, rejeitar ou adiar. A política roda de novo (§9.4); acima de `APPROVAL_STRONG_ABOVE_CENTS` o motor já exige passkey, então o WhatsApp responde "use o Jarvis" |
   | `1` sem citar nem código | Só vale se há **exatamente um** cartão aberto que foi empurrado ao WhatsApp; senão pergunta qual, listando os códigos (G-80) |
   | `CARTAO 214` | Reenvia o cartão (leitura) |
   | `STATUS` · `CUSTOS` | Resumos do banco, cada número com a comparação |
   | `PRODUTO <link> <notas>` | `product.submitted` pelo mesmo serviço da rota `POST /api/products`; sem custo unitário o produto fica marcado e não entra em teste de anúncio (§13.2) |
   | `SEM ESCALA` · `PAUSAR ANUNCIOS` · `PARAR` | Sobe o kill switch a 1, 2 ou 3, na hora (INV-015) |
   | `RETOMAR` | Nunca baixa: responde que baixar é no Jarvis, com passkey |
   | outra coisa | Resposta curta com a lista de comandos; nada é executado |
4. **A saída tem um planejador e um enviador.** O planejador é o worker `channels.outbound`, no `alfred-api`: ouve `approval.requested`, `approval.decided`, `approval.expired`, `killswitch.changed`, `limit.breached`, `health.degraded`, `health.recovered`, `action.succeeded`, `action.failed` e `action.rolled_back` e grava linhas `queued` (cartão, aviso ou resposta), cada uma com uma `dedupe_key` única (`card:<cartão>`, `decided:<cartão>:<canal>`, `alert:<evento>`...) e um job `executor.x3` enfileirado na mesma transação. O enviador é o X3 (`executors/x3.ts`): reivindica a linha por `FOR UPDATE SKIP LOCKED`, envia pela Evolution (`POST /message/sendText/{instância}`) **somente ao `OPERATOR_WHATSAPP`** (o destinatário vem da configuração do processo, nunca de uma linha do banco), grava o `external_id` devolvido e emite `message.sent`. Uma varredura reenfileira o que ficou `queued` sem job (a fila `executor.x3` é `short`: um job esperando por mensagem, então a varredura nunca empilha duplicata, G-100) e devolve a `queued` o que ficou `sending` parado: o envio é **pelo menos uma vez** (um aviso repetido é aceitável, um aviso perdido não), e a `dedupe_key` impede dois cartões iguais.
5. **Mensagem ao dono não é `actions`** (G-77). Uma ação (`actions`) é uma escrita no negócio que uma proposta liberou; uma mensagem de aviso não muda loja, anúncio nem cliente, e passá-la pela política criaria um cartão para avisar do cartão. Para a INV-003 ela vale como idempotência (`dedupe_key` única, estado gravado antes do efeito) e evento no Ledger (`message.received`, `message.sent`); "como desfazer" não se aplica (mensagem não se desfaz, a correção é outra mensagem). A INV-003 ganha essa frase, e o X3 **não envia a mais ninguém** (mensagem a cliente é do Klaviyo, M7; um teste prova que o destinatário não vem do banco).
6. **Cartões, cota, silêncio e "crítico"** (G-78, G-79; `knowledge/ops/limits.yaml`, `autonomy`, e as janelas do briefing em `knowledge/ops/channels.yaml`, G-93):
   - **Crítico** é o cartão de risco `high`, o aviso de kill switch que sobe, `limit.breached` e `health.degraded` de componente essencial. Crítico sai na hora e ignora cota e horário silencioso.
   - Os demais cartões **só saem quando o dono pediu `push: whatsapp` na regra**, agrupados nas janelas de briefing (`08:30` e `20:00` no fuso do dono; **a D-12 mudou isto: veja o Adendo no fim**), dentro da cota (`cards_per_day_max`, 5 por dia do relógio do dono) e fora do horário silencioso (`quiet_hours_owner`, 23:00 a 08:00, P-01). O que passa da cota fica **só no Jarvis** e entra no briefing seguinte como linha curta (código, pergunta, prazo).
   - Um cartão cujo prazo vence antes da próxima janela sai `CHANNELS_EXPIRY_LEAD_MINUTES` (60) antes de vencer, se couber na cota e fora do silêncio; senão fica só no Jarvis (INV-011: sem resposta, nada acontece).
   - O planejador e a varredura chamam a mesma função pura de decisão (`planCardPush`), que recebe o relógio: o tempo é testado sem esperar.
7. **Os canais ficam em paridade** (§13.3, "aceito quando"): decidir no Jarvis ou por voz responde, na mensagem do cartão no WhatsApp, "Decidido no Jarvis: aprovado" (e o inverso aparece no Jarvis, porque o cartão é o mesmo registro); decidir por mensagem responde "Aprovado #214" e, quando a ação termina, "Publicado" ou o motivo da falha. Essas respostas são aviso, não consomem a cota de cartões.
8. **O kill switch nível 3 não cala os canais** (G-82). Só as filas `channels.*` e `executor.x3` ficam fora do congelamento (`defineWorker(..., { freezeAtLevel: null })`, uma lista fechada conferida por teste); todo o resto continua congelando no nível 3. As razões: o §14.3 manda o WhatsApp confirmar o `PARAR`; o X3 só fala com o dono; o worker de entrada só cumpre o que o próprio dono pode (ler, subir o kill switch, decidir cartão, e a decisão passa pela política, que no nível 3 anula tudo com `KILL-3`). A INV-014 ganha essa frase.
9. **O briefing do M4 é determinístico** (G-83). O compositor monta o texto do banco no formato do Manual (§5.1), com cada número ao lado da comparação, e escreve "sem dados" onde ainda não há (vendas e gasto de anúncios chegam com o M6). O A0 com modelo só entra em texto livre, quando houver a chave da Anthropic (T-214), e continua sem poder aprovar nada.
10. **Evolution falsa, como a Shopify falsa** (ADR-037). `main.fake-evolution.ts` atende `POST /message/sendText/:instance`, `GET /instance/connectionState/:instance`, `POST /webhook/set/:instance` e `GET /webhook/find/:instance`, guarda o que recebeu e tem as rotas só de teste `POST /__fake/phone` (o celular do dono mandando uma mensagem, entregue ao webhook com o cabeçalho secreto) e `GET /__fake/sent`. Só em desenvolvimento e teste (INV-013).
11. **Evolution de verdade é do dono.** O repositório não leva a imagem da Evolution no Compose (imagem de terceiros exige digest conferido, e o projeto mudou de organização, §4.4): é pré-requisito do M4 no real. O runbook `docs/runbooks/whatsapp.md` traz a conferência da conexão e o comando que registra o webhook (executado no contêiner do executor, o único com a chave).

## Consequências

- Nenhuma mensagem sai sem uma linha em `messages`, e nenhuma linha sai sem passar pelo X3: dá para auditar tudo o que o Alfred disse ao dono, com a hora e o texto.
- A caixa de saída desacopla o envio da lógica: a Evolution fora do ar não perde cartão (a linha espera, tenta de novo e levanta `health.degraded`), e o kill switch não impede o aviso.
- O dono recebe poucas interrupções por desenho: cartão normal só nas janelas dos cartões (desde a D-12, 18:30 e 20:00; veja o Adendo), com teto de 5, e nunca no silêncio; o que falta fica no Jarvis.
- Quem aprova pelo WhatsApp aprova até o valor em risco que dispensa passkey (US$ 100 por padrão): é a parte que a Especificação marca como risco que sobra ("quem tiver o seu celular desbloqueado pode aprovar cartões"). Acima disso, só no Jarvis.
- O planejador e o compositor do briefing moram no `alfred-api` (que já tem o `PolicyEngine`, o papel `api_rw` e o acesso a tudo o que o cartão mostra). O `alfred-scheduler` fica sem privilégio novo.
- Custo: o envio é pelo menos uma vez; um aviso pode chegar repetido se o executor cair entre enviar e gravar. Aceito: o aviso repetido é inofensivo e o cartão repetido traz o mesmo código.
- **Não está provado até o dono entregar o número dedicado e a Evolution implantada:** o formato exato do corpo do webhook e da resposta de envio da versão v2.3 (os testes de contrato usam fixtures escritas a partir da documentação, e a primeira conferência real é do dono), o comportamento do Baileys com o ritmo de envio e o endereço `@lid` que o WhatsApp passou a usar em alguns contatos (o remetente que não se consegue ligar a um número é ignorado, INV-011).
- **Reversão:** desligar o X3 (parar o processo) e o webhook (apagar a rota no Caddy) devolve o sistema ao Jarvis puro; a tabela `messages` é só-acréscimo no que importa e pode ficar.

## Alternativas descartadas

- **Enviar do `alfred-api`.** Simples, mas a chave de escrita da Evolution passaria a viver no processo que recebe a internet (INV-001, §4.2).
- **Tratar o aviso como proposta e passá-lo pela política.** Circular (um cartão para avisar do cartão) e sem ganho: a política decide sobre mudar o negócio, não sobre falar com o dono.
- **Cartão como `approval.requested` mandando o envio direto.** Perde a cota, o silêncio e o agrupamento, que são o ponto do canal.
- **Interpretar o comando no receptor e executá-lo ali.** Rápido, mas mistura a recepção da internet com a mudança de estado; a latência da fila (≈ 1 s) cabe na meta de 10 segundos do `PARAR`.
- **Deixar um modelo ler a mensagem do dono para entender "texto livre".** É o M7 (com a chave da Anthropic e o conjunto de avaliação do A0); antes disso, quem não é comando recebe a lista de comandos.

## Adendo (T-411, D-12, 2026-10-20)

O dono respondeu a D-12 no painel: trabalha das 9h às 18h em Portugal, então o que pede decisão chega depois do expediente. Isto **substitui a parte do ponto 6 que juntava a janela dos cartões à do briefing** (G-79, alínea a; G-151); o resto da ADR fica como está.

1. **O briefing das 08:30 só informa.** Ele lista o que espera (código, o quê, prazo) e diz a partir de que horas os cartões chegam. Não pede decisão nem ensina o comando `1`/`2`/`3`. O das 20:00 é o que pede.
2. **Duas listas, dois propósitos** (`knowledge/ops/channels.yaml`): `briefing_times_owner` (`08:30`, `20:00`: quando o briefing é composto) e `card_windows_owner` (`18:30`, `20:00`: as únicas janelas em que um cartão normal que pede decisão vai ao WhatsApp). O planejador (`planCardPush`) lê só a segunda.
3. **O resto do ponto 6 não muda:** a regra tem de pedir `push: whatsapp`; a cota é de 5 por dia do relógio do dono; o silêncio é das 23:00 às 08:00; o cartão que vence antes da próxima janela sai `CHANNELS_EXPIRY_LEAD_MINUTES` antes, se couber na cota e fora do silêncio; o que não coube fica só no Jarvis (INV-011). Uma janela de cartão que cai DENTRO do silêncio é erro de arquivo e impede o boot (o cartão nunca sairia nela).
4. **O crítico segue o desenho de hoje até a D-24** (G-144): ignora cota e silêncio, porque o Alfred já parou o gasto sozinho; a D-12 disse que "só o urgente de verdade fura a janela, e nunca dentro do silêncio", e a dúvida "o alerta grave também espera até de manhã?" é o cartão D-24. Se o dono responder que espera, a mudança é só `plan.ts` (o crítico passa a respeitar o silêncio) e um teste; nada de contrato muda.
5. **Reversão:** voltar `card_windows_owner` para `["08:30", "20:00"]` e o texto do briefing da manhã para o de antes devolve o desenho original; nenhuma tabela, evento nem contrato muda.
