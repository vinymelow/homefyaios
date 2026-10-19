# Roteiro: marcos, portões e tickets

Este arquivo é o painel de controle da construção. Cada marco tem um **critério de aceitação** (de `docs/BLUEPRINT.md` §11 e `docs/IMPLEMENTATION.md` §18), **pré-requisitos que só o dono pode fornecer** e dois níveis de "pronto". Ele é atualizado no mesmo commit que muda o estado de um ticket.

## 1. Como lemos "pronto"

| Nível | Significa | Quem demonstra |
| --- | --- | --- |
| **Aceito em falso** | Critério demonstrado por testes automatizados e pela app rodando contra **conectores falsos** (`CONNECTORS_MODE=fake`, Especificação §15.2). Nada toca loja, anúncio ou cliente reais. | O agente de código, com evidência no commit |
| **Aceito no real** | O mesmo critério demonstrado com dados e contas reais. | O dono, com os pré-requisitos abaixo |

**Regra de avanço adotada.** O marco seguinte pode ser *construído* contra conectores falsos quando o anterior está **aceito em falso**. Nenhum marco pode *tocar o mundo real* (loja, anúncios, WhatsApp, clientes) antes de estar aceito no real e de ter os pré-requisitos marcados. Isso respeita a Especificação §1.1 ("não pode tocar dados reais da loja") sem parar a engenharia à espera de contas. Decisão Q-05 do dono em `docs/RECONCILIATION.md`.

Ordem de leitura do estado atual: seção 2 (marcos), seção 3 (tickets), seção 6 (pendências).

## 2. Marcos

| Marco | Entrega | Critério de aceitação | Em falso | No real |
| --- | --- | --- | --- | --- |
| **M0** Fundação | Monorepo, Ledger, autenticação, SSE, Jarvis mínimo, kill switch, infra | `docker compose up` sobe do zero e um evento de teste entra, é gravado e aparece no Jarvis | **Aceito** | Depende de VPS e do teste de passkey em aparelhos reais (você) |
| **M1** Catálogo | Leitura da Shopify, webhooks com HMAC, reconciliação noturna, tela Pipeline | Jarvis lista os 68 produtos com as pendências corretas e a reconciliação dá diferença zero | **Aceito** | Depende do app de leitura na loja real, do segredo no cofre e do DNS (você); a contagem real de páginas sem HTML só existe aí |
| **M2** Product Engine | Agentes A1 a A5, orquestrador, política, telas Pipeline e Decisões | 10 produtos reescritos em rascunho, ≥ 90% com Auditor PASS em até 2 rodadas, < 10 min do dono por produto, nenhum claim sem fato | **Aceito** (sem a medida do seu tempo, que só existe no real) | Depende da chave da Anthropic com limite mensal e da rodada real do T-214 (10 produtos do catálogo, nota do avaliador); os "< 10 min por produto" só se medem com você decidindo |
| **M3** Publicação | Executor X1 com snapshot e reversão | Páginas pendentes publicadas, 3 reversões testadas, nenhum arquivo de tema alterado | **Aceito** (contra a Shopify falsa de rede; nenhuma página foi enviada à loja real) | Depende do app de escrita (Q-06), da dev store (T-302) e da sua aprovação em lotes de 5 (T-304); só aí se vê como a Shopify de verdade reformata e responde |
| **M4** WhatsApp e voz | Cartões de decisão, briefing, kill switch por mensagem e por voz | 10 decisões reais só pelo celular; `PARAR` congela os executores em < 10 s | **Aceito** (contra a Evolution e a Ultravox falsas de rede; nenhuma mensagem nem chamada de verdade) | Depende do número dedicado, da Evolution implantada, da chave da Ultravox e do teto de minutos (Q-12); as 10 decisões reais só pelo celular só existem aí |
| **M5** Criativos UGC | A6, X5, checagens automáticas, revisão por amostragem, bake-off | 30 vídeos para 2 produtos, ≥ 70% passam nas checagens, custo médio por vídeo aprovado medido | Em andamento (T-501 a T-511 prontos em falso: a página vira brief auditado, vídeos pedidos, checados e auditados, a revisão do dono e a tela Criativos do Jarvis) | A fazer |
| **M6** Anúncios (sombra) | X2 (Meta, tudo pausado), métricas, E1 e E2 propondo sem executar | 14 dias com ≥ 80% de concordância e zero violação de limite | A fazer | A fazer |
| **M7** Autonomia limitada | L3 para pausar e ajustar orçamento dentro dos tetos; Klaviyo; retro semanal | 30 dias sem incidente de gasto; kill switch testado toda semana | A fazer | A fazer |
| **M8** Operações e canais | Exceções de pedido e estoque, TikTok, Google (leitura) | Exceções chegam como cartões e o tempo de resolução é medido | A fazer | A fazer |

Alguns critérios dependem de tempo (14 dias de modo sombra, 30 dias sem incidente) ou de dados reais. **Nenhum código os antecipa**, e este roteiro não os marca como aceitos até acontecerem.

## 3. Tickets

Fonte: `docs/IMPLEMENTATION.md` §18. Status: `A fazer`, `Em andamento`, `Pronto`.

### M0 — Fundação

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-001 | Monorepo pnpm + Turborepo, TypeScript estrito, ESLint, Vitest, CI básico | — | `tsc` e lint verdes no CI | Pronto |
| T-002 | `packages/core`: money, time, UUID v7, `Result`, erros tipados | T-001 | 100% de ramificações em money e time | Pronto |
| T-003 | `packages/db`: migrações do ledger (§5.1) e papéis (§5.6) | T-001 | UPDATE em `events` falha; `agents_rw` não insere em `actions` | Pronto |
| T-004 | `append_event` e despachante (LISTEN/NOTIFY + varredura) | T-003 | 1.000 eventos, dois despachantes em paralelo: zero jobs duplicados, zero perdidos | Pronto |
| T-005 | `alfred-api`: Fastify, `/healthz`, `/readyz`, `problem+json`, logger com redação | T-002 | `authorization` e `apikey` nunca aparecem no log | Pronto |
| T-006 | Autenticação: bootstrap, passkey, sessão, confirmação forte | T-005 | Login por passkey; ação sensível pede biometria | Pronto |
| T-007 | SSE `/api/stream` com `Last-Event-ID` e batimento | T-004, T-005 | Derrubar 30 s e reconectar recupera todos os eventos do intervalo | Pronto |
| T-008 | Jarvis: casca, tokens, `StatusStrip`, Núcleo mínimo com feed | T-006, T-007 | Evento de teste aparece no feed em menos de 2 s | Pronto |
| T-009 | Infra: Compose, Caddy interno e público, sops, build e push no GHCR | T-005 | `docker compose up` do zero sobe tudo | Pronto (em falso) |
| T-010 | Kill switch: tabela, rota, `KillSwitchControl`, checagem nos processos | T-008 | Nível 3 impede qualquer avanço e execução em teste | Pronto |

T-009: `docker compose up` do zero (Postgres 17, `migrate`, `alfred-api`, `alfred-scheduler`, Jarvis) sobe saudável a partir das imagens construídas do lockfile, e os mesmos 15 fluxos do Playwright passam contra elas (inclusive parar e religar o contêiner da API com o Jarvis aberto). O Caddy real é testado com as regras de produção (a internet só alcança os 3 prefixos), e o fluxo do sops/age foi exercitado. **Falta o que só o dono tem**: o VPS com Tailscale e DNS (pendência P9), a chave age do servidor e o repositório privado (Q-01) para o push no GHCR; o procedimento está em `docs/runbooks/deploy.md`.

T-008 e T-010: provados em navegador real (`pnpm e2e`, 15 fluxos contra Postgres 17, Alfred e Jarvis em build de produção): o evento injetado aparece no Núcleo em ~0,1 s (barra: 2 s); o kill switch sobe sem passkey, desce só com ela (e é recusado se o aparelho não verifica o dono, ou se um gatilho mudou o nível enquanto o dono decidia); a guarda de workers (`defineWorker`, INV-014) trava o nível 3. Ficam fora de propósito, sem mudar a interface quando entrarem: anel 3D do HUD, PWA/modo offline e voz (M4/M5). A aceitação do T-006 num celular e num notebook **reais** continua sendo sua (ver pré-requisitos do M0).

### M1 — Catálogo e leitura da Shopify

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-101 | Conector Shopify de leitura (`2026-10`, controle de custo, paginação) e validação das queries no CI | M0 | Query inválida quebra o CI | Pronto (em falso) |
| T-102 | Sincronizador, normalizador e snapshot inicial | T-101 | Banco mostra 68 produtos (66 ativos, 2 rascunhos) e a contagem sem HTML confere | Pronto (em falso) |
| T-103 | Rota de webhooks Shopify (HMAC, deduplicação) e registro das assinaturas | T-101 | HMAC errado devolve 401; entrega repetida não gera segundo evento | Pronto (em falso) |
| T-104 | Reconciliação noturna | T-102 | Três noites seguidas com diferença zero | Pronto (em falso) |
| T-105 | Tela Pipeline com o catálogo e pendências | T-102 | Filtro "sem HTML" lista exatamente os pendentes | Pronto (em falso) |

T-101 a T-105: o leitor, o sincronizador, os webhooks, a reconciliação noturna e a tela Pipeline estão **prontos contra a Shopify falsa** (68 produtos sintéticos: 66 ativos, 2 rascunhos, 26 sem HTML, 29 sem texto, um com 12 variantes). O leitor executa as queries de verdade (graphql-js) contra um subconjunto do schema; o teste de contrato as valida a cada commit e, todo dia, contra a introspecção oficial da `2026-10` (`shopify-schema.yml`). Em navegador real (`pnpm e2e`, 25 fluxos nas duas pilhas, 10 deles do M1) o agendador importa o catálogo sozinho; o Pipeline mostra 68 produtos, o filtro "Sem HTML" lista exatamente os 26, um HMAC errado ou ausente, a loja errada e o tópico trocado são recusados sem gravar nada, a entrega repetida não gera segundo evento, e um webhook assinado corrige um espelho atrasado **sem recarregar a tela** em ~3 s (Shopify → Alfred → Ledger → agendador → SSE → Pipeline). A reconciliação noturna com três noites de diferença zero é demonstrada em teste, sem esperar três noites: três reconciliações seguidas com diferença zero e registradas no Ledger (`apps/alfred/test/jobs/catalog-sync.test.ts`), e o agendador que as dispara às 03:00 da loja, com relógio virtual (`daily.test.ts`). **Falta o que só o dono tem** (`docs/runbooks/shopify.md`): o app de leitura instalado na loja real, o token e o client secret no cofre, o DNS do webhook (P9) e a decisão Q-06 (dois apps). Só então se mede a loja real, e o número de páginas sem HTML que ela tiver é o que vale (C-13). O Alfred nunca tocou a loja real nesta construção.

### M2 — Product Engine em rascunho

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-201 | Carregador de playbooks: validação, hash, detecção de ciclos | M1 | Playbook inválido impede o boot | Pronto (em falso) |
| T-202 | Orquestrador: `advance`, passos, retentativas, SLA | T-201 | Dois workers não criam passo duplicado | Pronto (em falso) |
| T-203 | Runtime de agentes: `query()` com env mínimo, orçamento, saída estruturada, custo | T-202 | Sem `*_WRITE` no ambiente; estouro de orçamento leva a BLOCKED | Pronto (em falso) |
| T-204 | Ferramentas em processo (leitura) e extrator de evidência | T-203 | Ferramentas só enxergam o produto da tarefa | Pronto (em falso) |
| T-205 | A1 Analista de Produto + avaliação | T-204 | Avaliação do A1 na barra | Pronto (em falso)¹ |
| T-206 | A2 Pesquisador + atores Apify permitidos + avaliação | T-204 | Avaliação do A2; injeção passa | Pronto (em falso)¹ |
| T-207 | A3 Estrategista e Redator + avaliação | T-205 | Avaliação do A3; zero frase sem fato | Pronto (em falso)¹ |
| T-208 | Sanitizador de HTML e `validate_html` | T-001 | Corpus malicioso 100% neutralizado | Pronto (em falso) |
| T-209 | A4 Construtor de Página + componentes + avaliação | T-207, T-208 | HTML de 10 casos passa sem perdas | Pronto (em falso)¹ |
| T-210 | `check_claims` e `copy_claims` | T-207 | Frase sem fato sempre detectada | Pronto (em falso) |
| T-211 | A5 Auditor + conjunto de violações plantadas | T-209, T-210 | ≥ 95% das violações, ≤ 10% de falsos alarmes | Pronto (em falso)¹ |
| T-212 | `@homefy/policy`, adaptador de fatos, aprovações pelo Jarvis | T-202 | 100% de ramificações; reavaliação coberta | Pronto (em falso)² |
| T-213 | Telas Decisões e detalhe do produto | T-212 | Ver a frase destacada e os fatos que a sustentam | Pronto (em falso)³ |
| T-214 | Rodada real: 10 produtos do catálogo em rascunho | todos | ≥ 90% PASS em até 2 rodadas; nada publicado | A fazer (portão do dono)⁴ |

¹ Pronto contra o **modo falso**: o agente, as ferramentas, o contrato de saída, as regras de domínio e a camada determinística da avaliação (corpus de violações plantadas do A5: 100% achadas, 0% de falso alarme; 12 casos de injeção do A2: zero vazamento) rodam em testes. A avaliação **com modelo real** (a "barra" do §15.3, a nota de um avaliador) exige a chave da Anthropic e é portão do dono, junto da rodada real do T-214.

² Pronto no servidor: `@homefy/policy` (100% de ramificações, inclusive a reavaliação da aprovação), o adaptador de fatos, o motor E3 no `alfred-api` (avalia, abre o cartão, recebe a resposta, vence o prazo) e as rotas de decisão. A tela de aprovação é o T-213.

³ Pronto em testes de componente e de API, e no navegador de verdade (e2e do M2, nas duas pilhas). Fora do T-213, e registrado em G-60: miniatura, custo de IA e próxima ação no cartão do quadro; e, em G-58, a diferença contra a versão atual da Shopify (entra com a publicação, M3).

⁴ A **forma** da rodada já roda em modo falso (`apps/alfred/test/agents/batch.test.ts`: dez produtos pelo motor inteiro, oito que seguem e dois que o Analista para). O que o T-214 acrescenta é só o que depende de você: modelo real (a chave da Anthropic com limite mensal, e uma imagem do `alfred-agents` com o Claude Agent SDK, `docs/runbooks/agents.md`), dez produtos do catálogo de verdade, a nota do avaliador (§15.3) e a medida dos "menos de 10 minutos seus por produto".

**Aceite do M2 em falso.** A cadeia inteira roda contra o motor de verdade e os agentes em modo falso (nenhum modelo, nenhuma chamada externa, nenhuma loja): o link enviado vira o Analista (A1), o Pesquisador (A2), o Estrategista e Redator (A3), o Construtor de Página (A4) e o Auditor (A5), depois uma proposta de publicar, a avaliação do motor de políticas (E3) e um cartão em Decisões. Em navegador real (`pnpm e2e`, 40 fluxos nas duas pilhas, 15 deles do M2): o produto enviado pelo modal aparece em Entrada em menos de 2 s numa segunda aba; o pipeline anda sozinho até o cartão em ~40 s, e o cartão aparece sem recarregar; a aba Página mostra a frase destacada com os fatos que a sustentam; confirmar um fato grava `fact.verified`; A + Enter aprova (duas decisões da política, a do pedido e a da aprovação) e R rejeita (a proposta fica bloqueada com o motivo); uma página devolvida pelo Auditor volta como tentativa 2; uma execução bloqueada é cancelada e o orquestrador responde (`run.control_resolved`). Em nenhum momento nasce um evento `action.*` nem `page.published`: o executor é do M3. A rodada em lote de dez produtos mede o critério na parte que a máquina prova: os oito que o Analista deixa seguir chegam ao Auditor com PASS em até 2 rodadas (100%, barra de 90%), os dois que ele para (vigilância velada e piso de preço) ficam no primeiro passo sem gastar com o resto, nenhuma frase de copy fica sem fato (INV-020) e todo custo está no livro-razão, em inteiros. O e2e achou cinco defeitos que os testes de componente e de API não pegavam (modal que não fechava ao navegar por link, resposta do orquestrador sem rastro, o mesmo link entrando duas vezes em corrida, texto de estado sem contraste no tema claro, imagem do Alfred sem a pasta de conhecimento); todos corrigidos, com teste. No total, `pnpm verify` fecha verde (tipos, lint, formatação, `check:rules`, 3.014 testes unitários e de integração contra Postgres 17 real e os de contrato), e o e2e passa nas duas pilhas.

**Falta o que só o dono tem** (§4): a chave da Anthropic com limite mensal, para as avaliações com modelo real (a barra do §15.3 e a nota do avaliador) e para o T-214; a revisão de `voice.md` e `forbidden_claims.md`; a garantia real (P7), a política de devolução e de frete, e as ofertas ativas (`knowledge/brand/guarantee.md`, `knowledge/ops/returns_policy.md`, `knowledge/ops/shipping_policy.md` e `knowledge/offers/active.yaml` ainda são `TODO(owner)`: por isso uma página não promete prazo, garantia, devolução nem oferta); a planilha de custo, frete e prazo dos 68 produtos; e as decisões Q-02 e Q-03. **Nenhuma página foi enviada à Shopify nesta construção.**

### M3 — Publicação com reversão

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-301 | Laço do executor: `mark_proposal`, idempotência, verificação, reversão automática | M2 | Mesma chave nunca escreve duas vezes | Pronto (em falso) |
| T-302 | X1 `update_description` e `publish_page` com snapshot | T-301 | 10 escritas e 10 verificações corretas na dev store | Pronto (em falso)¹ |
| T-303 | Reversão pelo Jarvis com confirmação forte | T-302 | 3 reversões devolvem o estado exato do snapshot | Pronto (em falso) |
| T-304 | Publicar as páginas pendentes na loja real, em lotes de 5, com aprovação | T-303 | Todas publicadas; nenhum arquivo de tema alterado | A fazer (portão do dono) |
| T-305 | Produto que já está na loja entra no motor ("Reescrever a página", G-63) e o orquestrador escolhe `update_description` ou `publish_page` (G-69) | M2 | Um produto do catálogo em `INTAKE` percorre o playbook até o cartão; o mesmo produto não entra duas vezes | Pronto (em falso) |
| T-306 | Shopify falsa como serviço de rede: `productUpdate`, registro de requisições e webhook (ADR-037) | M1 | O que o executor escreve é o que o scheduler lê; o registro só tem `productUpdate` | Pronto (em falso) |

¹ Pronto contra a **Shopify falsa**: cinco escritas e cinco verificações no e2e (duas pilhas), os casos de integração do executor (idempotência, reavaliação no instante, verificação que falha, reposição que falha, ação parada) e o teste de contrato da mutação `productUpdate`, validada contra o subconjunto do schema a cada commit e, todo dia, contra a introspecção oficial da `2026-10` (`shopify-schema.yml`). As **dez escritas na dev store** (a barra do ticket) e a confirmação de como a Shopify de verdade reformata o HTML (G-67) e devolve a página (G-72) são portão do dono.

**Aceite do M3 em falso.** A cadeia inteira roda contra o motor, o executor e a Shopify falsa de rede (ADR-037); nenhuma loja real foi tocada. Em navegador real (`pnpm e2e`, 52 fluxos nas duas pilhas, 12 deles do M3): um rascunho e quatro produtos ativos entram por "Reescrever a página" (o primeiro pela tela) e chegam ao cartão em Decisões; com o executor **desligado**, aprovar não escreve nada na loja (INV-002, INV-011); **ligado**, cada página é escrita uma vez e conferida pela releitura, e o espelho do catálogo se corrige sozinho pelo webhook assinado que a loja falsa entrega; o registro de requisições da loja só tem `productUpdate`, com o token de escrita (nenhum arquivo de tema, preço ou estoque); o cartão mostra o andamento e a aba Publicações guarda a foto de antes (`pre_write`); três reversões pelo Jarvis, com passkey, devolvem o estado exato dessa foto; uma página editada na loja depois da publicação (deriva) para a reversão e só segue com a segunda confirmação, e o que o dono escreveu fica guardado (INV-006); um produto com tag de exagero na loja para na hora, com a frase do que corrigir (G-74); toda escrita da loja tem a sua ação com "como desfazer" (INV-003). O e2e achou e corrigiu defeitos reais do produto (um segundo pedido de "Reescrever a página" que sobrescrevia o primeiro, G-63; um produto com tag vetada que girava três rodadas de agentes sem dizer o que fazer, G-74). `pnpm verify` verde: tipos, lint, formatação, `check:rules` (24 invariantes com mecanismo presente, 38 ADRs, 9 aguardando o dono), 3.749 testes (3.416 unitários e de integração contra Postgres 17 real e 333 de contrato). A CI do GitHub passou a rodar a cada push em `claude/**` e mostrou defeitos de teste (não de produto) que só uma máquina compartilhada e mais lenta mostrava; foram corrigidos (rastro duplo no Playwright, prazos de 5 s, uma condição de corrida no teste da borda, duas leituras do Ledger sem espera e o ruído do navegador sobre quadros em `sandbox`, agora filtrado e compensado por uma prova direta de que nenhum quadro leva script).

**Falta o que só o dono tem** (§4): o app de escrita da Shopify com `write_products` (Q-06) e uma dev store, para as dez escritas reais do T-302; a consulta jurídica de privacidade (P6); a cópia de segurança restaurada; o alerta do healthchecks.io testado; o kill switch acionado pelos três canais (go-live §19.1); as decisões Q-09 e Q-10; e a sua aprovação, em lotes de cinco, para publicar as páginas pendentes (T-304). **Nenhuma página foi enviada à Shopify nesta construção.**

### M4 — WhatsApp e voz

Conceito: ADR-039 (canais com o dono) e ADR-040 (voz), reconciliações G-76 a G-93, pergunta ao dono no Q-12. Tudo é construído contra a Evolution e a Ultravox falsas; nada toca o seu número, o WhatsApp real nem a chave da Ultravox.

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-401 | Analisador de comandos do dono (`parseOwnerCommand`, puro e isomórfico, em `packages/contracts/src/commands.ts`; o WhatsApp e a paleta do Jarvis falam o mesmo vocabulário) | M3 | 100% de ramificações; `1`, `1 214`, `aprovar 214`, `CARTAO 214`, `STATUS`, `CUSTOS`, `PRODUTO <link> <notas>`, `SEM ESCALA`, `PAUSAR ANUNCIOS`, `PARAR`, `RETOMAR`; maiúsculas, acentos e `#` tolerados; texto livre não vira comando | Pronto (em falso) |
| T-402 | Conector Evolution (envio, webhook, conexão) e a Evolution falsa de rede (`fake-evolution`) | M3 | O cliente fala com a falsa como falaria com a real; fixtures do webhook e do envio no teste de contrato; a falsa só sobe em desenvolvimento e teste | Pronto (em falso) |
| T-403 | Entrada: `POST /webhooks/evolution/:slug` e a caixa de entrada (`messages`) | T-402 | Segredo errado: 401 sem gravar nada. Outro número, grupo, `fromMe`, encaminhada, antiga, que não é texto e repetida: ignoradas (sem corpo). Uma linha e um `message.received` por mensagem válida, na mesma transação | Pronto (em falso) |
| T-404 | Comandos: decidir cartão, `CARTAO`, `STATUS`, `CUSTOS`, `PRODUTO`, kill switch, `RETOMAR` e ajuda (`channels.inbound`) | T-401, T-403 | `PARAR` sobe o kill switch a 3 em menos de 10 s; `RETOMAR` nunca baixa; aprovar acima de US$ 100 é recusado; decidir é idempotente pelo id da mensagem (os 10 s do `PARAR` são medidos no e2e, T-410) | Pronto (em falso) |
| T-405 | Saída: caixa de saída e o X3 no executor | T-402 | A mesma `dedupe_key` nunca envia duas vezes; só o número do dono; falha tenta de novo e levanta `health.degraded`; envio continua com o kill switch no nível 3 | Pronto (em falso) |
| T-406 | Cartões no WhatsApp (formato do Anexo E), cota de 5 por dia, horário silencioso, janela do briefing, crítico, paridade entre canais e avisos | T-405 | Cartão normal só na janela e até a cota, nunca no silêncio; crítico sai na hora; decidir no Jarvis responde "Decidido no Jarvis" na mensagem do cartão; vencimento e resultado da ação viram aviso | Pronto (em falso) |
| T-407 | Briefing das 08:30 e 20:00 (fuso de Lisboa) | T-406 | Duas ocorrências por dia; cada número com a comparação; "sem dados" onde falta; os cartões fora da cota entram como linha curta | Pronto (em falso) |
| T-408 | Voz no servidor: Ultravox (cliente e falsa), sessão, token por chamada, ferramentas, prova de fala, teto e custo | M3 | Sem teto de minutos não há sessão; o token de outra chamada não abre; `decide` só com a fala do dono relatada pelo Jarvis; `PARAR` por voz; custo no `cost_ledger` | Pronto (em falso) |
| T-409 | Jarvis: `VoiceButton`, `HudCore` 3D sob demanda, paleta de comandos, gaveta da conversa e saúde dos canais no Núcleo | T-406, T-408 | O orçamento de 250 KB de JavaScript da primeira carga se mantém; o anel cai para SVG sem WebGL; tudo funciona só com teclado | Pronto (em falso); o orçamento de 250 KB é medido no e2e do T-410 (Núcleo: 227,2 KB gzip com o anel em SVG; o pacote 3D, 231,7 KB, à parte) |
| T-410 | Aceite do M4 em falso (e2e nas duas pilhas) | T-401 a T-409 | 10 decisões só por mensagem; `PARAR` congela em menos de 10 s; uma decisão no Jarvis aparece como decidida no WhatsApp e o inverso; a voz decide só com a fala | Pronto (em falso) |

**Aceite do M4 em falso.** A cadeia inteira roda contra o motor, o executor, a Shopify falsa, a Evolution falsa (o WhatsApp) e a Ultravox falsa (a voz), todas de rede; nenhuma mensagem, chamada ou loja de verdade foi tocada. Em navegador real (`pnpm e2e`, 65 fluxos nas duas pilhas, 13 deles do M4): só o dono dá ordens (outro número, grupo, encaminhada, áudio, mensagem velha e segredo errado não fazem nada, e o texto de quem não é o dono nem é guardado); **dez decisões só por mensagem**, com os cartões esperando a janela do briefing (no máximo cinco por dia) e saindo quando ela chega, as dez gravadas como `whatsapp` na tabela e no Ledger, a aba do Jarvis aberta mostrando a decisão ao vivo, e o que foi aprovado executa e é avisado ("Pronto #N"); uma decisão no Jarvis vira "Decidido no Jarvis" na conversa do WhatsApp; **`PARAR` pelo WhatsApp leva o kill switch ao nível 3 em menos de 2 s** (0,8 a 1,6 s nas medidas das duas pilhas; o teto é 10 s), o Alfred continua respondendo, `RETOMAR` não baixa e só o Jarvis, com a passkey, baixa; **a voz decide só com a fala do dono** (a fala errada não vale, a certa vale uma vez), só sobe o kill switch e respeita o teto de minutos (teto zero desliga a voz, sem teto não há conversa); a gaveta da conversa, a saúde dos canais no Núcleo e a paleta de comandos funcionam só com o teclado; o anel 3D carrega sob demanda e o orçamento de 250 KB se mantém. O e2e achou e corrigiu quatro defeitos reais do produto: a varredura do enviador empilhava jobs duplicados e atrasava as mensagens novas (G-100); o painel de voz não deixava mudar o teto já definido; e dois textos pequenos (a etiqueta "Voz simulada" e o estado das mensagens ignoradas na gaveta) não passavam no contraste do tema claro. A CI do GitHub mostrou ainda dois defeitos de teste que só a máquina carregada mostrava e o job noturno `shopify-schema`, que nunca tinha rodado de verdade (o graphql 17 recusava o schema oficial antes de olhar uma consulta); tudo corrigido. `pnpm verify` verde: tipos, lint, formatação, `check:rules` (26 invariantes com mecanismo presente, 40 ADRs, 11 aguardando o dono), 4.558 testes (3.990 unitários e de integração contra Postgres 17 real e 568 de contrato; 9 deles só rodam contra o schema oficial da Shopify, no job noturno `shopify-schema`, que agora roda e passa: as consultas e a mutação do conector são válidas no schema real da versão fixada).

**Falta o que só o dono tem** (§4): o número de WhatsApp dedicado, a Evolution API implantada (o repositório não leva a imagem, G-85), pareada e com o webhook registrado, e a primeira conversa de verdade (a forma exata dos corpos da Evolution foi escrita a partir da documentação); a conta e a chave da Ultravox, o teto diário de minutos de voz e a primeira chamada de verdade (as formas de `maxDuration`, `temporaryTool` e `headerApiKey` foram escritas a partir da documentação); a confirmação das decisões G-78, G-79 e G-84 (Q-12); o kill switch acionado pelos três canais (go-live §19.1); e o que o M3 ainda espera (Q-06, T-304). **Nenhuma mensagem foi enviada nem recebida de verdade, e nenhuma chamada de voz de verdade foi feita nesta construção.** Sem esses portões o M4 fica aceito só em falso.

### M5 — Criativos UGC

Conceito: ADR-041, reconciliações G-101 a G-139, parâmetro P-10, perguntas ao dono em Q-13 a Q-15. Tudo é construído contra o provedor de vídeo, o R2 e o modelo falsos; nada gasta dinheiro, e a sua conta de provedor e o seu R2 não são tocados. **Sem os três tetos de IA e vídeo definidos por você, nenhum vídeo é gerado** (P-08, INV-011).

| ID | Ticket | Depende de | Aceito quando | Status |
| --- | --- | --- | --- | --- |
| T-501 | Conceito do M5: ADR-041, reconciliações G-101 a G-119, pergunta Q-13, contratos no IMPLEMENTATION e tickets | M4 | As fontes que se contradizem estão registradas e os nomes novos (tabelas, eventos, rotas, variáveis) estão escritos antes do código | Pronto |
| T-502 | Contratos: `CreativeBrief` (A6) com as regras de distinção e de limite de duração, proposta `video.generate`, os eventos novos e o `creative.ready` com `costUsdMicros`, DTOs da API e os três tetos em `PUT /api/limits/:key` | T-501 | Brief com dois conceitos que diferem numa dimensão só, gancho sem fato ou duração fora do limite é recusado; o payload de cada evento serializa e volta; chave de teto fora da lista é 400 | Pronto |
| T-503 | Banco: migração `0015_creatives` (`creatives`, `creative_reviews`), privilégios por coluna, gatilho de transições por papel, tipos de evento e fila `executor.x5` | T-502 | Cada papel só escreve as suas colunas; transição fora da tabela falha; `creative_reviews` só aceita acréscimo; migração reversível | Pronto |
| T-504 | Provedor de vídeo: porta `VideoProvider`, estimativa pura e `video-providers.yaml`, adaptadores Kling e Veo, `fake-video` de rede (os dois protocolos) e as fixtures de MP4 | T-502 | Contrato dos dois adaptadores contra a falsa; `commercial_use_ok` falso é recusado; resposta fora do contrato para sem gastar; o `ffprobe` confirma as fixtures | Pronto |
| T-505 | Mídia: porta `MediaStore`, adaptador S3/R2 (SigV4), `fake-r2` de rede e a sonda de MP4 em código puro | T-502 | `put`, `head` e `get` com `Range` contra a falsa; a sonda lê duração, dimensões, codec e áudio e recusa o que não é MP4 | Pronto |
| T-506 | X5 no executor: laço assíncrono (envio idempotente, poll, download, guarda, custo, `creative.ready`), retomada e varredura | T-503 a T-505, T-507 | Nenhum vídeo é pago duas vezes (queda no meio do envio, job repetido, dois workers); `commercial_use_ok` falso, kill switch 3 e teto estourado não gastam; o arquivo nunca é apagado | Pronto |
| T-507 | Política do vídeo: `POL-VIDEO-001`, tetos em `POL-LIMITS-001` (`ai.video_max_cents`, `ai.daily_cap_cents`, `ai.cost_per_product_cap_micros`), fatos (gasto do dia e do produto com o que está em voo) e o cartão `video.generate` | T-502 | Sem os três tetos, `DENY`; com eles, `ALLOW` dentro e `DENY` acima; quinze propostas ao mesmo tempo não passam pelo mesmo saldo | Pronto |
| T-508 | A6 e o playbook: ficha e lock do A6, ferramentas, A6 falso, `PLB-CREATIVE-001`, passo `engine` e os motores `creatives.produce` e `creatives.review`, `POST /api/products/:id/creatives` | T-502, T-507 | Um produto publicado vira brief auditado e 15 propostas; REWORK volta ao brief até 2 vezes; o mesmo pedido não abre duas execuções; as execuções do M2 e do M3 não mudam | Pronto (em falso) |
| T-509 | Checagens, Auditor de criativos e amostragem: `checks.ts`, `FrameInspector`, A5 por vídeo (`get_creative_brief`, `get_creative`, `audit_creative`), `decideReview` e o motor de criativos | T-506, T-508 | Cada checagem tem teste de passa e de falha; vale o pior do modelo e do determinístico; a amostragem é reproduzível e os 20 primeiros da categoria vão todos ao dono | Pronto (em falso) |
| T-510 | API de criativos: lista, detalhe, resumo por produto, opções do pedido, mídia (proxy com `Range`), revisão e recurso, relatório por provedor, e `GET /api/limits` para a tela dos tetos | T-509 | O vídeo só sai pelo proxy e como `video/mp4`; a revisão grava `creative_reviews` e o evento; o relatório dá o custo por vídeo aprovado | Pronto (em falso) |
| T-511 | Jarvis: tela Criativos (matriz e modo revisão), painel dos tetos, "Pedir criativos" no produto | T-510 | Revisar 15 vídeos em menos de 5 minutos só com o teclado ou no celular; axe nos dois temas; 250 KB na primeira carga | Pronto (em falso); o axe nos dois temas é medido no e2e do T-513, e os 5 minutos são tempo do dono (o teste prova as 21 teclas, G-137). Os 250 KB já eram medidos pelos orçamentos do M1 ao M4 e estouraram por 300 bytes em `/pipeline/:id` na CI do `3286cb3`; a aba Criativos passou a carregar sob demanda (244,2 KB) |
| T-512 | Infra e runbook: variáveis, segredos, imagens, `fake-video` e `fake-r2` no Compose e na pilha nativa, `docs/runbooks/creatives.md` | T-506 | O executor sobe sem as chaves reais e recusa gerar; só o `executor.env` tem `*_WRITE` | A fazer |
| T-513 | Aceite do M5 em falso (e2e nas duas pilhas) | T-501 a T-512 | 30 vídeos para 2 produtos, ≥ 70% passam nas checagens, custo médio por vídeo aprovado medido e abaixo do teto definido | A fazer |
| T-514 | Bake-off de 10 vídeos por caminho, com contas reais | T-513 | Relatório por provedor (custo, tempo, taxa de aprovação) e a licença comercial lida | A fazer (portão do dono) |

### M6 a M8 — tickets principais

Detalhados quando o marco anterior estiver aceito em falso (Especificação §18.5). O M5 está detalhado logo acima; M6 a M8 seguem como resumo.

- **M6:** conector MCP da Meta com `tools.lock.json`, ingestão de métricas a cada 3 h, E2, E1, X2 criando tudo pausado, tela Anúncios, relatório de concordância.
- **M7:** nível 3 para pausar e ajustar orçamento, fluxos do Klaviyo, A8 com retro semanal, A9, job de subida de nível com evidência.
- **M8:** exceções de pedido e estoque, TikTok com lock de ferramentas, leitura do Google Ads.

## 4. Portões: o que o dono precisa fornecer antes de cada marco tocar o real

Fonte: Especificação §1.2, §1.3, §19 e a lista de pendências P1 a P9.

| Marco | Pré-requisitos (só o dono pode) |
| --- | --- |
| M0 | Nenhum para construir. Para o deploy real: VPS (4 vCPU, 8 GB, 160 GB) com Docker e Tailscale. Para aceitar o T-006 no real: registrar e entrar com passkey em um **celular e um notebook reais** (os testes usam um autenticador de software que assina de verdade, e o navegador do T-008 usa o autenticador virtual do Chromium) |
| M1 | App Shopify **de leitura** (Dev Dashboard) com `read_products`, `read_inventory`, `read_orders`, `read_themes`, instalado na loja Homefy; token e client secret no cofre (sops); as cinco assinaturas de webhook na configuração do app; DNS `alfred.homefyshop.online` (**P9**); decisão **Q-06** (um segundo app, só de escrita, no M3). Conferir na loja real os números de páginas sem HTML e sem texto (C-13) |
| M2 | Chave da Anthropic com limite mensal; revisar `voice.md` e `forbidden_claims.md`; garantia real (**P7**); planilha de custo, frete e prazo dos 68 produtos; decisões **Q-02** e **Q-03** |
| M3 | Escopo `write_products` e dev store; consulta jurídica de privacidade (**P6**); cópia de segurança restaurada; alerta do healthchecks.io testado; kill switch acionado pelos três canais (go-live §19.1) |
| M4 | Número de WhatsApp dedicado; chave da Ultravox; Evolution API implantada |
| M5 | Provedor de vídeo e licença de uso comercial (**P3**: as duas APIs nascem com `commercial_use_ok` falso até você ler os termos); os tetos de IA e vídeo por vídeo, por dia e por produto (**P8**, definidos no Jarvis com a passkey; sem eles nada é gerado); conta do R2 com bucket e dois tokens (escrita para o executor, só leitura para a API). Os adaptadores do Kling e do Veo foram escritos a partir da documentação: a primeira chamada real e o bake-off de 10 vídeos por caminho são seus |
| M6 | Token Meta de leitura; fuso e moeda da conta (**P1**); limite de gasto na conta e regras do MCP; planilha de custos |
| M7 | Go-live §19.2 inteiro; Klaviyo; revisão jurídica de UGC com IA; divulgação de IA no MCP (**P2**) |
| M8 | App de fulfillment (**P4**); contas TikTok e Google |

## 5. O que não construir agora

Lista do Blueprint §11: os 16 agentes como LLMs separados; várias lojas; ligações telefônicas; mudança de preço ou reembolso automáticos; edição autônoma de tema; escrita no Google Ads; um clone do Paperclip.

## 6. Pendências do dono

Consolidadas em `docs/RECONCILIATION.md` §5 (decisões Q-02 a Q-13; a Q-01, repositório privado, foi resolvida em 15/10/2026) e Especificação §19.3 (P1 a P9).
