# Handoff de 19/10/2026: reconciliação com o código

**Fonte:** [`docs/HANDOFF-2026-10-19.md`](HANDOFF-2026-10-19.md), cópia exata do documento do dono (SHA-256 `69ff94338c6047315a92ba63efa2ad10198617066e653359e0450cef25b32910`). Este arquivo responde ao §22 do handoff: o que foi auditado, o estado real, as diferenças, as decisões que dependem do dono, o backlog e o primeiro marco pequeno. **Ele não muda código.** As decisões do dono entram no painel Homefy (um Artifact) e quem as aplica nos documentos e no roteiro é o agente de código. A lista de decisões (D-01 a D-24) e a matriz abaixo são geradas das mesmas fontes que alimentam o painel, para os dois nunca divergirem. D-18 e D-19 nasceram da avaliação do protótipo do dono (`docs/painel/AVALIACAO-PROTOTIPO.md`); D-20 a D-24 nasceram da nota do dono na D-17, em 20/10/2026. As respostas já dadas estão em §4.

## 1. O que foi auditado

- **Ramo e commit:** `claude/jarvis-ai-foundation-ruoget` em `77aa1be`.
- **Como:** leitura do código, dos contratos, dos testes e do registro de agentes, não da documentação escrita no presente (§0 do handoff). Cada linha da matriz cita onde olhar na coluna de notas.
- **Verificação desta data:** tipos, lint, formatação, `pnpm check:rules` e 6.143 testes verdes, rodados sem o cache do Turbo (8 pacotes de teste mais o do Jarvis; 9 testes só rodam à noite contra o schema oficial da Shopify).
- **Hierarquia adotada** (§1.1 do handoff): código e testes, depois ADRs e contratos aprovados, depois o Blueprint e a Especificação, depois o handoff, depois ideias novas. Registrada em `docs/RECONCILIATION.md` §1.
- **O que o handoff pede para repetir:** os achados da revisão anterior eram provisórios (§1.2). Foram repetidos aqui, e o principal mudou: os IDs de agente `A0` a `A9` já existem nos contratos.

## 2. Estado real por componente

Rótulos do §3 do handoff. **Pronto em falso** quer dizer que o código e os testes existem e passam contra conectores falsos de rede; nada disso foi provado com contas reais (§22: "não afirmar feito quando há apenas stubs, mocks ou fake connectors").

| Rótulo | Quantos |
| --- | ---: |
| Pronto em falso (`IMPLEMENTED`) | 18 |
| Parcial (`PARTIAL`) | 4 |
| Só especificado (`SPECIFIED_ONLY`) | 5 |
| Falta (`MISSING`) | 12 |
| Conflito (`CONFLICT`) | 0 |
| Decisão do dono (`NEEDS_OWNER_DECISION`) | 2 |


### Agentes de IA

| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A0 | Alfred, chefe de gabinete | Único ponto de contato: briefings, cartões de decisão, comandos e avisos. | Não aprova, não gasta e não publica. Só sobe o kill switch. | Parcial (`PARTIAL`) | M4 | — | Comandos, briefing e cartões são código determinístico, sem modelo. A ficha com modelo só roda no modo manual; o runtime com modelo cobre A1 a A6. |
| A1 | Analista de Produto, modo link | Fatos com fonte, custo posto, margem, nota de 0 a 100 e decisão TEST, KIT_ONLY, ASK_OWNER ou REJECT. | Só leitura. Sem decisão financeira. | Pronto em falso (`IMPLEMENTED`) | M2 | — | A rodada real de 10 produtos é portão seu (T-214). |
| A1 | Analista de Produto, descoberta proativa | Lote semanal de candidatos de fontes permitidas, com a mesma análise do modo link. | Só leitura. Respeita créditos e teto de custo. | Falta (`MISSING`) | M5a proposto | D-04 | Não existe `source_mode`, lote nem tela. |
| A2 | Pesquisador de Mercado | Evidence Pack dos candidatos escolhidos: concorrência, anúncios, avaliações, linguagem e objeções. | Não copia criativo. Fonte externa é dado não confiável. Não publica. | Pronto em falso (`IMPLEMENTED`) | M2 | — | Ferramentas `fetch_page` e `apify_run` com lista fechada de atores. Sem cliente Apify real. |
| A3 | Estrategista e Redator | Nível de consciência, ângulo, oferta real, copy da página e blocos de copy de anúncio. | Toda frase aponta para um fato. Nenhuma oferta ou urgência inventada. | Pronto em falso (`IMPLEMENTED`) | M2 | — | — |
| A4 | Construtor de Página | HTML da descrição (`descriptionHtml`) no tema WAREHOUSE, mobile first, com alt text e FAQ. | Não edita tema nem Liquid. | Pronto em falso (`IMPLEMENTED`) | M2 | — | — |
| A5 | Auditor | PASS, REWORK ou BLOCK independente: página, roteiro e cada vídeo. | Veto quando falta fato ou há violação crítica. | Pronto em falso (`IMPLEMENTED`) | M2 e M5 | — | Vale o pior entre o modelo e as regras de código (INV-019). |
| A6 | Diretor de Criativos | Conceitos, ganchos, roteiros UGC e brief de vídeo dos ANÚNCIOS (5 conceitos por 3 ganchos), com divulgação de IA. | Sem testemunho de cliente inventado. Não gasta nem publica. | Pronto em falso (`IMPLEMENTED`) | M5 | — | — |
| A7 | Estrategista de Anúncios | Estrutura de teste e de escala dentro do envelope de orçamento. | Só rascunho pausado. Não ativa nem aumenta orçamento. | Só especificado (`SPECIFIED_ONLY`) | M6 | — | Ficha e skills (claude-ads) existem no modo manual, e o ID já está nos contratos. Sem runtime. |
| A8 | Analista de Insights | Funil, fadiga, medição, experimentos e retro semanal. | Só leitura. Não muda regra financeira. | Só especificado (`SPECIFIED_ONLY`) | M6 e M7 | — | Mesma situação do A7. |
| A9 | Redator de Retenção | Rascunhos de e-mail e SMS no Klaviyo. | Não envia nem ativa fluxo. | Só especificado (`SPECIFIED_ONLY`) | M7 | — | Mesma situação do A7. |

### Motores determinísticos

| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E1 | Regras de mídia | Teste, fadiga, pausa e escala por regra. | Nenhum julgamento de modelo troca a regra. | Só especificado (`SPECIFIED_ONLY`) | M6 | — | — |
| E2 | Margem e estoque | Margem, CPA e ROAS de equilíbrio, envelope de orçamento, estoque e prazo. | Sem dado confiável, sem permissão de testar. | Só especificado (`SPECIFIED_ONLY`) | M6 | — | Hoje o A1 calcula custo posto e margem com validadores de aritmética. Não há motor próprio. |
| E3 | Motor de políticas | ALLOW, REQUIRE_APPROVAL ou DENY, e reavalia no instante da execução. | Falha fechado quando falta política ou dado. | Pronto em falso (`IMPLEMENTED`) | M2 | — | `packages/policy`, com 100% de ramificações. |

### Executores

| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X1 | Publicador Shopify | Escreve conteúdo autorizado, com foto do antes e reversão. | Só com política válida ou sua aprovação. Sem modelo. | Pronto em falso (`IMPLEMENTED`) | M3 | — | Contra a Shopify falsa. O real aguarda o app de escrita (Q-06). |
| X2 | Anúncios | Cria campanhas, conjuntos e anúncios. | Tudo nasce pausado. | Falta (`MISSING`) | M6 | — | — |
| X3 | Mensagens | Cartões e avisos no WhatsApp do dono. | Só o seu número. | Pronto em falso (`IMPLEMENTED`) | M4 | — | Contra a Evolution falsa. O real aguarda o número dedicado. |
| X4 | Operações | Exceções de pedido, estoque e fornecedor. | Reembolso e cancelamento continuam humanos. | Falta (`MISSING`) | M8 | — | — |
| X5 | Vídeo | Gera o vídeo de anúncio por adaptador, de forma assíncrona e idempotente, e guarda no R2. | Sem os três tetos não gera. Nunca apaga arquivo. | Pronto em falso (`IMPLEMENTED`) | M5 | — | Contra provedor e R2 falsos. Kling e Veo com `commercial_use_ok` falso (P3). |
| novo | Executor de imagens da página | Gera e guarda imagens, infográficos e GIFs da página de produto. | Mesmos tetos. Marca IA no registro. | Falta (`MISSING`) | M5b proposto | D-08 | — |
| novo | Pipeline de tema e homepage | Diagnostica e constrói tema e homepage num tema não publicado. | Publicação sempre com aprovação ligada ao hash da versão. | Falta (`MISSING`) | Fora do roteiro (D-14 rejeitada) | D-14 | Rejeitada pelo dono em 19/10/2026: nada é feito no tema nem na homepage. Volta a "O que não construir agora" (ROADMAP §5). |

### Conectores

| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Shopify | Leitura do catálogo e escrita de conteúdo. | Dois apps separados, um de leitura e um de escrita. | Pronto em falso (`IMPLEMENTED`) | M1 e M3 | — | Contra a Shopify falsa. O real aguarda os apps e o token no cofre. |
| — | WinningHunter MCP | Descoberta de produtos e de anúncios. | Só leitura na primeira fase. | Falta (`MISSING`) | M5a proposto | D-05 | — |
| — | Meta Ads | Dados e, depois, anúncios pausados. | Versão da API fixada. Leitura primeiro. | Falta (`MISSING`) | M6 | — | — |
| — | TikTok | Fonte de descoberta e, depois, anúncios. | Leitura primeiro. | Falta (`MISSING`) | M8 | D-06 | — |
| — | Apify | Coleta de dados por atores permitidos. | Lista fechada de atores e teto de custo. | Parcial (`PARTIAL`) | M2 | — | Existe a ferramenta do A2 com a lista fechada. Não há cliente real. |
| — | Klaviyo | Rascunhos e fluxos de retenção. | Consentimento e aprovação antes de ativar. | Falta (`MISSING`) | M7 | — | — |
| — | Ultravox, a voz | Voz no navegador. | Chave só no servidor. Valor e objeto são ditos antes de decidir. | Pronto em falso (`IMPLEMENTED`) | M4 | — | Falsa de rede. O real aguarda a chave e o teto de minutos. |
| — | Evolution, o WhatsApp | Mensagens e webhook. | Só o número do dono manda comando. | Pronto em falso (`IMPLEMENTED`) | M4 | — | Falsa de rede. O real aguarda o número e a Evolution implantada. |
| — | Vídeo (Kling, Veo) e R2 | Geração e armazenamento dos vídeos. | Licença comercial (P3) e tetos (P8). | Pronto em falso (`IMPLEMENTED`) | M5 | — | Falsos de rede. |
| — | Shopify CLI e Theme Check | Tema em desenvolvimento, preview e publicação. | Nunca o tema ao vivo por padrão. | Falta (`MISSING`) | Fora do roteiro (D-14 rejeitada) | D-14 | Só existiria para o pipeline de tema, que o dono rejeitou. |

### Jarvis, canais e governança

| ID | Componente | Papel | Limites | Estado | Marco | Decisão | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Ledger e tempo real | Registro só de acréscimo de tudo o que acontece, e SSE para as telas. | Se não está no Ledger, não aconteceu. | Pronto em falso (`IMPLEMENTED`) | M0 | — | — |
| — | Kill switch em três níveis | Pausar escala, pausar anúncios e congelar o Alfred. | RETOMAR por mensagem não baixa. Só o Jarvis, com passkey. | Pronto em falso (`IMPLEMENTED`) | M0 e M4 | — | — |
| — | Telas do Jarvis | Núcleo, Pipeline, Decisões e Criativos. | Sem dado vira 'sem dados', nunca zero inventado. | Parcial (`PARTIAL`) | M0 a M5 | — | Faltam Descoberta, Ativos, Conhecimento e parâmetros, Anúncios, Custos e Operações, cada uma no marco dela. |
| — | Voz e WhatsApp | Cartões, comandos, briefings e voz, com a mesma ID de decisão. | A voz só decide com a sua fala. O WhatsApp só aceita o seu número. | Pronto em falso (`IMPLEMENTED`) | M4 | — | Contra a Evolution e a Ultravox falsas. |
| — | Cinco portas de aprovação | Seleção do produto, ativos, oferta e página, criativos, campanha. | Sem resposta, nada acontece. | Parcial (`PARTIAL`) | M2 a M6 | D-10 | Duas das cinco existem (a página e o vídeo, este de outro jeito). |
| — | Roteamento por presença | O cartão vai ao Jarvis se você está ativo, e ao WhatsApp se não está. | Mesma ID nos dois, sem duplicar. | Falta (`MISSING`) | Proposto | D-11 | — |
| — | Horário silencioso | 22:00 às 08:00 (Blueprint e handoff) ou 23:00 às 08:00 (`limits.yaml`). | Crítico ignora o silêncio. | Decisão do dono (`NEEDS_OWNER_DECISION`) | M4 | D-12 | — |
| — | Base de conhecimento | 29 arquivos de marca, operação, categorias, conformidade e frameworks. | Cada ficha carrega só o que usa. | Pronto em falso (`IMPLEMENTED`) | M0 a M2 | — | — |
| — | Estratégia, design do tema e checklist do dono | Três documentos novos pedidos pelo handoff. | OWNER_DECISION_REQUIRED onde falta decisão. | Falta (`MISSING`) | Esqueletos no H0 (D-15 aprovada) | D-15 | Aprovada em 19/10/2026. A parte de tema da spec de design fica sem efeito (D-14). Só depois da resposta à D-01. |
| — | Decidir daqui: painel Artifact e conector MCP do Alfred | Aprovar, rejeitar e ajustar pelo painel e pela conversa. | Sem credencial na página. A passkey fica no Jarvis. | Decisão do dono (`NEEDS_OWNER_DECISION`) | Depois do VPS | D-02 | — |

## 3. Diferenças entre o handoff, os documentos e o código

| # | Assunto | O que o handoff diz | O que os documentos e o código dizem | Tratamento |
| ---: | --- | --- | --- | --- |
| 1 | IDs de agente | A revisão anterior achou os IDs restritos a um dígito e o runtime só até A6 (§1.2, §6.1). | `AGENT_IDS` já tem `A0` a `A9` (`packages/contracts/src/primitives.ts`) e o catálogo de eventos também. O runtime com modelo roda A1 a A6; A7 a A9 só têm ficha, skills e ID. | Resolvido, sem mudança. Um A10 para ativos exigiria mudar o contrato: D-08 recomenda não criar. |
| 2 | Descoberta do A1 | Dois modos (link e proativo), lote semanal de pelo menos 10 candidatos (§4.3). | Só o modo link. Não existem `source_mode`, lote, fila de candidatos, tarefa agendada de descoberta nem tela. | Requisito novo: D-04 (aprovada). |
| 3 | Estado NEEDS_DATA | Cinco recomendações, com `NEEDS_DATA` para custo ausente (§4.1, §4.4). | `PRODUCT_DECISIONS` = TEST, KIT_ONLY, ASK_OWNER, REJECT. Custo desconhecido é parada com pedido do custo (skill `product-scoring`). | Mudança de contrato: D-07 (aprovada). |
| 4 | Régua de pontuação | Pesos 20, 15, 10, 20, 10, 10, 5, 10 e cortes 70, 55, US$ 15 (§4.4). | Iguais na skill `product-scoring` e no A1. | Sem diferença. |
| 5 | Cinco portas de aprovação | Seleção, ativos, oferta e página, criativos, campanha (§7). | Existem a página (`POL-PAGE-001`) e o vídeo por teto com revisão por amostragem; seleção só em `ASK_OWNER`; ativos e campanha não existem. | Decisão: D-10 (aprovada); a porta dos concorrentes é a D-20. |
| 6 | Horário silencioso | 22:00 às 08:00 (§12.5). | Blueprint §5.3: 22:00. `limits.yaml`: 23:00, adotado até o dono decidir (P-01, Q-12 d). | Decisão: D-12 (aprovada na versão revista; ticket T-411). |
| 7 | Roteamento por presença | Cartão no Jarvis se o dono está ativo, senão no WhatsApp (§12.4). | O cartão vai nas janelas dos cartões (18:30 e 20:00, D-12), até 5 por dia, fora do silêncio (ADR-039, G-84). Não há detecção de presença. | Decisão: D-11. |
| 8 | Conector WinningHunter | Conector no servidor, só leitura, com lista de ferramentas (§5). | Não existe. O MCP da conta pessoal do dono não vale para o VPS. | Decisão: D-05 e D-06 (aprovadas: o TikTok vem só pelo WinningHunter). |
| 9 | Ativos da página | Capacidade separada do A6, com `PageVisualBlueprint` (§6.2, §10). | Não existe. O A4 usa a mídia que já existe; o A6 faz vídeo de anúncio (M5). | Decisão: D-08, D-09. |
| 10 | Pipeline de tema | Capacidade separada do A4 e do X1 (§9). | Não existe. O app Shopify de escrita do X1 não tem escopos de tema (Q-06). | Decisão: D-14, rejeitada (nada é feito no tema). |
| 11 | Base de conhecimento | 27 arquivos previstos e três documentos novos (§11). | 29 arquivos em `knowledge/` (incluem `meta-audit-controls.md`, `creatives.yaml`, `video-providers.yaml` e os playbooks). Os três novos não existem. | Decisão: D-15. |
| 12 | Foto da loja de 8/10 | 68 produtos, 66 ativos, 2 rascunhos; reauditar antes de agir (§17). | O projeto usa 68, 26 sem HTML e 29 sem texto como números históricos (C-13). Ninguém os conferiu na loja real. | Decisão: D-16. |
| 13 | Entrega em PRs pequenos | Implementar em pequenos PRs e commits coerentes (§22). | O repositório trabalha em commits pequenos no ramo de trabalho. Pedido de mesclagem só quando o dono pedir (CLAUDE.md). | Sem mudança. |
| 14 | Regras de teste, kill e escala | Heurísticas do Blueprint como parâmetros iniciais (§8.3). | Iguais às do Blueprint, em `knowledge/ops/limits.yaml`; os motores E1 e E2 chegam no M6. | Sem diferença. |
| 15 | Kill switch, voz e WhatsApp | Três níveis; voz V1 por Ultravox; WhatsApp com número autenticado (§12, §14.1). | Iguais ao M0 e ao M4 (ADR-039 e ADR-040). | Sem diferença. |
| 16 | Credenciais de escrita nos agentes | O build deve falhar se o processo de agentes herdar credencial de escrita (§18.6). | INV-001 já impõe isso com barreira de lint e testes de ambiente por processo. | Sem diferença. |

## 4. Decisões que dependem do dono

Agrupadas para não interromper o dono por detalhes (§21). Cada uma traz o que o handoff pede, o que existe hoje, a recomendação e o padrão seguro se ficar sem resposta. Sem resposta, nada é construído nem gasto: o desenvolvimento do resto segue.

**24 decisões: 24 respondidas no painel, 0 aguardando** ().

### Respostas do dono e o que foi feito com elas

| ID | Decisão | Resposta | Nota | Quando | O que foi aplicado |
| --- | --- | --- | --- | --- | --- |
| D-01 | O handoff entra como camada de atualização | Aprovada | — | 20/10/2026 07:29 (Lisboa) | Aprovada: o handoff vale como camada de atualização, abaixo do código, das ADRs, do Blueprint e da Especificação. Onde divergir, o conflito vira entrada em `docs/RECONCILIATION.md` e uma pergunta a você. Nada mais a construir. |
| D-02 | Jarvis no VPS, este painel com poder de decisão e a conversa aqui | Aprovada | — | 19/10/2026 22:56 (Lisboa) | Registrado em `docs/RECONCILIATION.md` (Q-15, Q-16, Q-17): este painel decide o PROJETO; o sistema vivo decide no Jarvis, no WhatsApp e na voz; o conector MCP do Alfred só vira ADR depois do VPS. Nada foi construído. |
| D-03 | Ordem dos marcos com as novidades | Aprovada | — | 19/10/2026 23:17 (Lisboa) | `docs/ROADMAP.md` ficou na ordem aprovada: terminar o M5 em falso (T-512, T-515 e T-513), depois o M5a (Descoberta) e o M5b (Ativos da página), depois o M6 (anúncios). M7 e M8 não mudaram. Com a D-14 rejeitada, não há marco de tema. Nenhum marco novo começou: um de cada vez. |
| D-04 | A1 em dois modos: link submetido e descoberta proativa | Aprovada | — | 20/10/2026 07:29 (Lisboa) | Aprovada: o marco M5a fica como descrito (A1 em dois modos, lote semanal de pelo menos 10 candidatos, disparo manual, sem agente novo, WinningHunter falso primeiro). O teto de créditos da pesquisa será um limite novo e, sem ele, nada roda. Começa depois do aceite do M5. |
| D-05 | WinningHunter MCP: ferramentas, credencial e custo | Aprovada | — | 19/10/2026 23:18 (Lisboa) | Registrado para o M5a: ao A2 ficam liberadas só as buscas e o `check_credits`; `get_ad_transcript` e `brief_competitor` ficam de fora; a credencial só no cofre e só no processo dos agentes (leitura); o que a fonte devolve é dado não confiável (INV-004). O conector nasce no M5a, falso primeiro. Nada foi construído nem gasto. |
| D-06 | Fonte de TikTok para a descoberta | Aprovada | — | 20/10/2026 07:29 (Lisboa) | Aprovada a recomendação: na descoberta, o TikTok vem só do que o WinningHunter já traz (D-05); a integração direta com o TikTok fica para o M8. Antes valia "sem TikTok na descoberta" porque a primeira resposta tinha sido uma rejeição sem nota; o roteiro e a reconciliação foram corrigidos. |
| D-07 | Estado NEEDS_DATA e o marcador OWNER_DECISION_REQUIRED | Aprovada | — | 20/10/2026 07:29 (Lisboa) | Aprovada: o contrato ganha NEEDS_DATA (mudança versionada, com teste), a precedência dos portões é escrita no código e no manual, e OWNER_DECISION_REQUIRED marca qualquer dado que só você pode dar. Entra no M5a. |
| D-08 | Ativos da página: capacidade do fluxo atual ou agente novo | Aprovada | — | 19/10/2026 23:19 (Lisboa) | Registrado para o M5b: ativos da página como capacidade do fluxo atual (o A3 define o roteiro visual, o A4 pede, o A5 audita e um executor de imagens, no molde do X5, gera e guarda), sem criar um A10. Sem referência real suficiente do produto, vira pedido a você. Nada foi construído. |
| D-09 | Provedor de imagem e divulgação de IA | Aprovada | — | 19/10/2026 23:20 (Lisboa) | Registrado para o M5b: provedor de imagem como adaptador trocável, falso até você escolher e ler a licença; os mesmos três tetos; todo ativo gerado por IA fica marcado; a ADR-041 passa a cobrir imagens quando o M5b abrir. Nada foi construído. |
| D-10 | As cinco portas de aprovação | Aprovada | Sim mas acho que apos selecionar produto podemos ter uma etapa de research de competidores do produto tanto atraves do winning hunter como atraves do google quando pesquisamos palavras chave do produto ou nome de algumas formas. e assim segue.. | 19/10/2026 23:29 (Lisboa) | `docs/ROADMAP.md`: as cinco portas são requisito, e a porta 4 nova (um cartão com os conceitos e roteiros que o Auditor aprovou, ANTES de gerar o vídeo) entrou como T-515 no M5, antes do aceite (T-513). Sua nota, a pesquisa de concorrentes depois de escolher o produto, por palavra-chave e pelo nome do produto no Google e no WinningHunter, já é o trabalho do A2 na fase 2 (o A2 já tem a busca do Google; o WinningHunter chega no M5a): deixei isso escrito na fase 2 do pipeline, logo depois da porta 1. O painel já mostra as cinco portas. |
| D-11 | Roteamento por presença entre Jarvis e WhatsApp | Aprovada | — | 19/10/2026 23:22 (Lisboa) | Registrado: fica para depois de você usar o fluxo atual por um tempo; então uma ADR de presença (sinal de vida do Jarvis) que só adia o envio ao WhatsApp. Nada a construir agora. |
| D-12 | Horário silencioso: 22:00 ou 23:00 | Aprovada | — | 20/10/2026 07:29 (Lisboa) | Aprovada a recomendação revista: o briefing das 08:30 só informa; os cartões que pedem decisão saem a partir das 18:30 e no briefing das 20:00 (no máximo 5 por dia); silêncio das 23:00 às 08:00; só o urgente fura a janela. Feito no ticket T-411: `card_windows_owner` (18:30 e 20:00) em `channels.yaml`, o planejador só lê essa lista e o briefing da manhã vira "Esperando você à noite", com teste. Ficou uma dúvida, que é o cartão D-24: o alerta grave também espera até de manhã? |
| D-13 | Tetos financeiros, moeda e fuso da conta de anúncios | Aprovada | — | 19/10/2026 23:24 (Lisboa) | Registrado: definir agora só os três tetos de vídeo (por vídeo, por dia e por produto), pequenos, para a primeira rodada real de dois vídeos. Você escreve os números na aba Autonomia e limites e eu os aplico em `knowledge/ops/limits.yaml`. Nenhum número foi escrito ainda, então nada que gasta roda. Os demais tetos entram com os marcos deles. |
| D-14 | Pipeline separado de tema e homepage | Rejeitada | — | 19/10/2026 23:26 (Lisboa) | Rejeitada sem nota. Vale o padrão seguro: nada é feito no tema nem na homepage. O tema saiu do roteiro (volta a ficar em "O que não construir agora") e a parte de tema da D-15 perde efeito. |
| D-15 | Estratégia da Homefy, spec de design e checklist do dono | Aprovada | — | 19/10/2026 23:26 (Lisboa) | Aprovada: criar o esqueleto da estratégia da marca (14 itens), das regras de design e da lista do que só você sabe (`OWNER_INPUTS`), com `OWNER_DECISION_REQUIRED` onde falta decisão e sem preencher nada por palpite; este painel é a lista editável. A parte de tema da spec de design fica sem efeito (D-14). Os esqueletos ainda não foram criados: entram no marco H0, que espera a sua resposta à D-01. |
| D-16 | Reauditar o catálogo real, só leitura | Aprovada | — | 19/10/2026 23:26 (Lisboa) | Você autorizou UMA leitura da loja real, só leitura. Tentei, e o ambiente bloqueou o acesso à loja de verdade (leitura de produção). Não contornei, e nada foi lido. Para eu ler, diga na conversa "pode ler a loja agora, só leitura" ou libere a permissão do conector. Até lá, 68 produtos, 26 sem HTML e 29 sem texto continuam sendo números históricos. |
| D-17 | Decisões antigas que esperam o seu de acordo | Devolvida para ajuste | O nosso objetivo com o sistema ser proativo consiste em:  1. Encontrar produtos para eu aprovar 2. Dos produtos aprovados fazer research para encontrarmos novos competidores que anunciam (atraves do winning hunter, biblioteca de anuncios do facebook, google) sendo as URLs da pagina do produto de cada competidor. enviar todos os resultados para eu aprovar quais irao para a proxima fase. 3. Extrair toda base de copy, estrutura de pagina, imagens e oferta de todos os URLs dos produtos que foram aprovados pela URL. 4. Construir a nossa estrutura para fase de teste sendo: gerar imagens/videos com IA para a pagina, copy, pagina de venda/descrição do produto HTML (nivel landing page). A ideia é criarmos paginas com angulos diferentes para testarmos. E nao esquecer de enviar todas as opções para eu aprovar as paginas 5. Construir a nossa estrutura de anuncios para rodar as campanhas direcionando para as paginas aprovadas acima, sendo assim focar em gerar criativos em UGC com IA em ingles para buscar anunciar esses criativos em campanhas no Tiktok ads, Meta Ads e Google Ads.  6. Alem de criar campanhas temos o trabalho na fase inicial de teste para rodar anuncios do produto durante X dias para depois realizar um processo de analise para perceber se o produto ta apto para continuar a investir ou descartar e sim seguindo a logistica de teste de produtos e escala de produtos. 7. Na fase de escala de produtos no caso seria campanhas que foram aprovadas (vendendo bem) o que precisamos fazer para sempre estarmos a escalar para obter mais resultad? Seja em aumentar numero de criiativos, testar novos publicos ou ate mesmo aumentar o budget do investimento em Ads. | 20/10/2026 12:09 (Lisboa) | Você deixou o objetivo do sistema em sete passos. Respondi no cartão com o mapa passo a passo (o que já existe, o que é do M5a, do M5b e do M6) e abri cinco cartões novos com o que é diferente do plano: D-20 (porta dos concorrentes), D-21 (página por ângulo), D-22 (canais de anúncio), D-23 (home como rascunho) e D-24 (alerta grave de madrugada). As decisões técnicas antigas continuam como propostas e o código já as segue. |
| D-18 | Regras de corte e de escala: fazer o estudo antes de fixar os números | Devolvida para ajuste | por produto eu tenho ideia de gastar uns 30-50 euros por dia por tres ddias numa fase de teste, caso aja vendas vamos escalando esse valor gradualmente com os resultados.. eu prefiro boas ideias que tragam venda independente se vem muito ou pouco investimento. e sim fique a vontade para entrar nos sites do meta e tiktok | 20/10/2026 23:07 (Lisboa) | Orçamento registrado: €30-50/dia por produto durante 3 dias na fase de teste (€90-150 por teste), 1 produto por vez, escalar com as vendas até ~€100-200/dia, e menos conceitos com mais verba cada. Você preferiu ideias que vendem, pouco ou muito investimento. O estudo (docs/estudos/D-18-regras-de-corte-e-escala.md) ganhou um §9 com esses números e a conta recomputada: €90-150 por teste já chega para separar um bom de um ruim quando o CPA de equilíbrio é baixo, e sempre separa o bom do péssimo. Você liberou a navegação nos sites da Meta e do TikTok; a rodada 2 (abrir as páginas oficiais) espera os domínios liberados no ambiente. Nenhum número de corte ou escala é fixado ainda. |
| D-19 | Adiar com data e dados velhos: quatro números novos do painel | Aprovada | — | 20/10/2026 12:13 (Lisboa) | Aprovada: os quatro números (adiar por 1, 3 ou 7 dias; no máximo 2 adiamentos nos cartões de operação; nunca além do prazo; dados de teste com mais de 48 horas não liberam escala) e os cinco cortes dos diagnósticos passam de proposta a parâmetro aprovado em `params.json`. Correção ao que o cartão dizia: eles NÃO entram em `knowledge/ops/limits.yaml` (G-93: agentes citam esse arquivo e mexer nele obriga a reavaliar A0, A7 e A8); quando existir o cartão de operação (M6), entram num arquivo que nenhum agente cita. |
| D-20 | Uma porta nova: aprovar os concorrentes antes de extrair as páginas deles | Aprovada | — | 20/10/2026 22:59 (Lisboa) | Porta dos concorrentes criada no roteiro: as portas de aprovação passam de cinco para seis. Entra na construção do M5a (a descoberta): depois de você escolher o produto, o A2 traz a lista (URL da página, há quanto tempo anuncia, formato dos anúncios, oferta) e a extração só roda nos concorrentes que você marcar. As imagens deles entram só como REFERÊNCIA (o A2 descreve, nós geramos com IA): copiar texto ou imagem é risco de direitos autorais (G-146). |
| D-21 | Uma página de venda para cada ângulo de marketing | Aprovada | — | 20/10/2026 23:00 (Lisboa) | Aceito o princípio: até 3 ângulos por produto (número configurável), cada um com a sua página e os seus criativos, e um cartão da porta da página que mostra os três lado a lado para você escolher quais publicar. Como guardar cada página na Shopify (a recomendação é um produto duplicado, escondido da vitrine, com noindex) é desenho do M5b, com uma ADR que você aprova antes de eu construir (G-145). |
| D-22 | Em quais canais criar campanhas, e em que ordem | Devolvida para ajuste | no google podemos tambem criar campanha de rede de pesquisa e display alem dessas que tu recomendou, mas de resto aprovo. | 20/10/2026 23:03 (Lisboa) | Ordem aprovada: Meta primeiro (M6 e M7), TikTok Ads depois (M9), Google Ads por último (M10), e cada canal só começa quando o anterior provou o ciclo de 14 dias. Ajuste seu registrado: no Google, além de Shopping e Performance Max, também campanhas de Rede de Pesquisa e de Display. M9 e M10 entram no roteiro como marcos; "escrita no Google Ads" sai da lista de fora. |
| D-23 | Design da home page: o A4 propõe, você aplica | Aprovada | — | 20/10/2026 23:00 (Lisboa) | O A4 passa a propor a home como RASCUNHO (seções, textos e imagens com os mesmos ativos e a mesma copy), num arquivo para você aplicar no editor da Shopify. Nada escreve no tema (a D-14 segue valendo), e valem a mesma porta de aprovação e o mesmo Auditor. É mais uma saída do A4, depois do M5b. |
| D-24 | Alerta grave de madrugada: avisa na hora ou espera até de manhã? | Devolvida para ajuste | na realidade se acontecer algo de madrugada podes mandar mensagem no whatsapp, mas eu so vou responder umas 8 horas da manha que eh o horario que eu ja estou de pe. | 20/10/2026 22:57 (Lisboa) | Resolvido. O alerta crítico — o que já parou dinheiro ou publicação sozinho (kill switch, limite de gasto estourado, serviço essencial quebrado) — PODE furar o silêncio e avisar de madrugada no WhatsApp, como o sistema já faz; você responde de manhã, por volta das 08:00. O cartão que pede decisão sua continua esperando as 18:30 (D-12, T-411). Isto fecha a dúvida que tinha ficado da D-12 (G-144), sem mudar código. |

Uma resposta de "ajustar" ou "rejeitar" não é aplicada como aprovação: vale o padrão seguro da decisão até o dono responder de novo. Quando o agente responde depois disso, o cartão volta à fila do dono. O que voltou para ele:

- **D-17** (devolvida para ajuste): o objetivo em sete passos, mapeado no sistema; cinco cartões novos; e uma pergunta simples sobre as decisões técnicas antigas.
- **D-18** (devolvida para ajuste): orçamento e preferências registrados (€30-50/dia por produto, 3 dias, 1 por vez, menos conceitos com mais verba); estudo atualizado no §9; rodada 2 das páginas oficiais espera os domínios liberados no ambiente.
- **D-22** (devolvida para ajuste): ordem Meta→TikTok→Google aplicada no roteiro (abre M9 e M10); o ajuste (Google também com Rede de Pesquisa e Display) fica registrado para o desenho do M10.
- **D-24** (devolvida para ajuste): resolvido no desenho atual (o crítico já avisa de madrugada e o dono responde de manhã); fecha a dúvida da D-12 (G-144), sem mudar código.


### D-01 · O handoff entra como camada de atualização

- **Área:** Governança
- **O que o handoff pede:** O documento se apresenta como camada de atualização sobre o que já existe, abaixo do código, das ADRs, do Blueprint e da Especificação (§1.1), e pede auditoria antes de qualquer mudança (§0).
- **O que existe hoje:** Registrei o handoff em `docs/HANDOFF-2026-10-19.md` (cópia exata, com hash) e esta matriz em `docs/HANDOFF-RECONCILIACAO.md`. Nenhum código mudou por causa dele ainda.
- **Recomendação:** Aceitar essa hierarquia. Onde o handoff divergir do código ou das ADRs, o conflito vira uma entrada em `docs/RECONCILIATION.md` e uma pergunta a você, nunca uma troca silenciosa.
- **Se não decidir:** Vale a regra de desempate que já existe: a fonte mais específica e mais recente; em empate, o que reduz risco financeiro.
- **Onde:** Handoff §0, §1.1, §22
- **Resposta do dono (20/10/2026 07:29 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada: o handoff vale como camada de atualização, abaixo do código, das ADRs, do Blueprint e da Especificação. Onde divergir, o conflito vira entrada em `docs/RECONCILIATION.md` e uma pergunta a você. Nada mais a construir.

### D-02 · Jarvis no VPS, este painel com poder de decisão e a conversa aqui

- **Área:** Canal e painel
- **O que o handoff pede:** Jarvis num VPS com voz; o painel Homefy como Artifact com poder de aprovar, rejeitar ou ajustar; conversa normal por aqui; o painel e a voz do Jarvis trabalhando com tudo do handoff.
- **O que existe hoje:** O Jarvis, o WhatsApp e a voz já decidem os cartões do sistema (M4, em falso). Uma página do Artifact não tem a sessão nem a passkey do Jarvis e não pode guardar credencial (INV-008). O VPS ainda não existe (P9).
- **Recomendação:** Dividir em três. (1) Este painel decide o PROJETO: estas decisões, as ADRs e o handoff. Ele grava aqui e eu aplico nos documentos. (2) As decisões do SISTEMA VIVO (página, vídeo, anúncio) ficam no Jarvis com passkey, no WhatsApp e na voz. (3) Depois do VPS, uma ADR para um conector MCP do Alfred (OAuth, mesma política, até US$ 100 sem passkey) para decidir também daqui e da conversa (Q-16).
- **Se não decidir:** Valem (1) e (2). O conector (3) não é construído.
- **Onde:** Q-15, Q-16; ADR-039 e ADR-040
- **Resposta do dono (19/10/2026 22:56 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado em `docs/RECONCILIATION.md` (Q-15, Q-16, Q-17): este painel decide o PROJETO; o sistema vivo decide no Jarvis, no WhatsApp e na voz; o conector MCP do Alfred só vira ADR depois do VPS. Nada foi construído.

### D-03 · Ordem dos marcos com as novidades

- **Área:** Governança
- **O que o handoff pede:** Prioridades P0 a P6: auditar; núcleo e conhecimento; descoberta com WinningHunter; ativos da página; anúncios; tema e homepage; canais, retenção e operações. Preservar M0 a M8 se forem o esquema oficial.
- **O que existe hoje:** M0 a M4 aceitos em falso. O M5 (vídeos de anúncio) tem 11 de 14 tickets prontos: faltam a infra (T-512), o aceite (T-513) e o bake-off com contas reais (T-514, portão seu). M6 anúncios em sombra, M7 autonomia e Klaviyo, M8 operações.
- **Recomendação:** Terminar o M5 em falso (T-512 e T-513). Depois, antes do M6, dois marcos pequenos: M5a Descoberta (A1 em dois modos) e M5b Ativos da página. O tema entra depois do M6, porque mexe na loja inteira e é o mais arriscado. M7 e M8 ficam como estão.
- **Se não decidir:** Segue M5, M6, M7, M8 como no roteiro, e as novidades ficam no backlog.
- **Onde:** Handoff §19; docs/ROADMAP.md
- **Resposta do dono (19/10/2026 23:17 (Lisboa)):** Aprovada.
- **O que foi feito:** `docs/ROADMAP.md` ficou na ordem aprovada: terminar o M5 em falso (T-512, T-515 e T-513), depois o M5a (Descoberta) e o M5b (Ativos da página), depois o M6 (anúncios). M7 e M8 não mudaram. Com a D-14 rejeitada, não há marco de tema. Nenhum marco novo começou: um de cada vez.

### D-04 · A1 em dois modos: link submetido e descoberta proativa

- **Área:** Descoberta
- **O que o handoff pede:** Mesma missão e mesmo contrato para os dois modos. Um lote semanal com pelo menos 10 candidatos (menos, se a qualidade não der, sem inventar). Disparo manual no Jarvis ou no WhatsApp. Sem agente novo.
- **O que existe hoje:** O A1 só analisa link (M2, em falso). Não existe `source_mode`, lote semanal, fila de candidatos nem tela de descoberta.
- **Recomendação:** Aceitar como marco M5a, em falso: contrato com `source_mode` (`owner_submission` e `proactive_discovery`), tarefa agendada semanal e comando manual, deduplicação entre fontes e lotes, tela Descoberta com o lote ordenado e as evidências, e um WinningHunter falso de rede até você conectar a conta. O teto de créditos e de custo da pesquisa vira um limite novo: sem ele, nada roda.
- **Se não decidir:** O A1 continua só com link e não há pesquisa automática.
- **Onde:** Handoff §4, §5.4, §18.1
- **Resposta do dono (20/10/2026 07:29 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada: o marco M5a fica como descrito (A1 em dois modos, lote semanal de pelo menos 10 candidatos, disparo manual, sem agente novo, WinningHunter falso primeiro). O teto de créditos da pesquisa será um limite novo e, sem ele, nada roda. Começa depois do aceite do M5.

### D-05 · WinningHunter MCP: ferramentas, credencial e custo

- **Área:** Descoberta
- **O que o handoff pede:** Conector no servidor, só leitura na primeira fase: busca de produtos e de anúncios do Facebook e do TikTok, lojas Shopify, kit de inspiração e `check_credits` antes de lotes grandes. Sem `track_brand`, `track_store` e `save_ad`. Sinal de anúncio não é prova de lucro.
- **O que existe hoje:** Nenhum conector existe, e o MCP da sua conta pessoal não vale para o VPS. O A2 só tem `fetch_page` e `apify_run`, com lista fechada de atores.
- **Recomendação:** Liberar só as buscas e o `check_credits`. `get_ad_transcript` e `brief_competitor` ficam para depois, porque têm custo e podem gravar do outro lado. A credencial fica no cofre, só no processo dos agentes (leitura). O que a fonte devolve entra como dado não confiável (INV-004).
- **Se não decidir:** Nenhuma ferramenta liberada.
- **Onde:** Handoff §5.1 a §5.3, §21.4, §21.12
- **Resposta do dono (19/10/2026 23:18 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado para o M5a: ao A2 ficam liberadas só as buscas e o `check_credits`; `get_ad_transcript` e `brief_competitor` ficam de fora; a credencial só no cofre e só no processo dos agentes (leitura); o que a fonte devolve é dado não confiável (INV-004). O conector nasce no M5a, falso primeiro. Nada foi construído nem gasto.

### D-06 · Fonte de TikTok para a descoberta

- **Área:** Descoberta
- **O que o handoff pede:** Confirmar se a fonte necessária é TikTok Shop, TikTok Ads, Creative Center ou uma combinação, sem presumir que uma conexão cobre tudo.
- **O que existe hoje:** Não há nada de TikTok no código. O roteiro prevê TikTok Ads e Shop em leitura só no M8.
- **Recomendação:** Na descoberta, usar só o que o WinningHunter já traz (anúncios e produtos do TikTok) e deixar a integração direta para o M8.
- **Se não decidir:** Sem TikTok na descoberta.
- **Onde:** Handoff §21.5
- **Resposta do dono (20/10/2026 07:29 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada a recomendação: na descoberta, o TikTok vem só do que o WinningHunter já traz (D-05); a integração direta com o TikTok fica para o M8. Antes valia "sem TikTok na descoberta" porque a primeira resposta tinha sido uma rejeição sem nota; o roteiro e a reconciliação foram corrigidos.

### D-07 · Estado NEEDS_DATA e o marcador OWNER_DECISION_REQUIRED

- **Área:** Descoberta
- **O que o handoff pede:** Recomendações TEST, KIT_ONLY, ASK_OWNER, NEEDS_DATA e REJECT. Sem custo posto, NEEDS_DATA e nada de anúncios. Precedência dos portões: risco bloqueante, custo ausente, regra de preço e kit, score.
- **O que existe hoje:** O contrato tem TEST, KIT_ONLY, ASK_OWNER e REJECT. Sem custo, o A1 para e pede o custo. A régua de 100 pontos (20, 15, 10, 20, 10, 10, 5, 10) e os cortes (70, 55 e US$ 15) já são os mesmos do handoff.
- **Recomendação:** Acrescentar NEEDS_DATA ao contrato (mudança versionada, com teste) e escrever a precedência dos portões no código e no manual. OWNER_DECISION_REQUIRED passa a ser o marcador de qualquer dado que só você pode dar.
- **Se não decidir:** Fica como está: custo ausente significa pedir o custo.
- **Onde:** Handoff §4.4, §21; skill product-scoring
- **Resposta do dono (20/10/2026 07:29 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada: o contrato ganha NEEDS_DATA (mudança versionada, com teste), a precedência dos portões é escrita no código e no manual, e OWNER_DECISION_REQUIRED marca qualquer dado que só você pode dar. Entra no M5a.

### D-08 · Ativos da página: capacidade do fluxo atual ou agente novo

- **Área:** Ativos da página
- **O que o handoff pede:** Imagem principal, imagens de uso, infográficos, GIFs e vídeo de demonstração da PÁGINA, separados do A6 (criativos de anúncio). Contrato `PageVisualBlueprint`, fidelidade ao produto, auditoria do A5 em cada ativo e aprovação própria.
- **O que existe hoje:** Não existe. O A4 só usa a mídia que já existe, e o A6 faz vídeo de anúncio (M5). Os IDs de agente vão de A0 a A9: um A10 pede mudar o contrato.
- **Recomendação:** Capacidade dentro do fluxo atual, sem A10: o A3 define o roteiro visual, o A4 pede os ativos, o A5 audita e um executor de imagens no molde do X5 gera e guarda. Marco M5b, depois da descoberta. Sem referência real suficiente do produto, vira pedido de ativo a você, nunca uma aproximação apresentada como fiel.
- **Se não decidir:** O A4 segue só com a mídia existente.
- **Onde:** Handoff §6.1, §6.2, §10, §18.2
- **Resposta do dono (19/10/2026 23:19 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado para o M5b: ativos da página como capacidade do fluxo atual (o A3 define o roteiro visual, o A4 pede, o A5 audita e um executor de imagens, no molde do X5, gera e guarda), sem criar um A10. Sem referência real suficiente do produto, vira pedido a você. Nada foi construído.

### D-09 · Provedor de imagem e divulgação de IA

- **Área:** Ativos da página
- **O que o handoff pede:** Política de divulgação de IA em imagens e vídeos, com os formatos exigidos por plataforma e mercado. Provedor trocável e custo máximo.
- **O que existe hoje:** Há provedores de vídeo (Kling e Veo) para os anúncios, com `commercial_use_ok` falso até você ler os termos (P3). Não há provedor de imagem. A ADR-041 cobre a divulgação no vídeo.
- **Recomendação:** Provedor de imagem como adaptador trocável, falso até você escolher e ler a licença. Mesmos três tetos (por item, por dia, por produto) em vez de um conjunto novo. Todo ativo gerado por IA fica marcado no registro, e a ADR-041 passa a cobrir imagens.
- **Se não decidir:** Nada é gerado.
- **Onde:** Handoff §10, §21.11; ADR-041
- **Resposta do dono (19/10/2026 23:20 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado para o M5b: provedor de imagem como adaptador trocável, falso até você escolher e ler a licença; os mesmos três tetos; todo ativo gerado por IA fica marcado; a ADR-041 passa a cobrir imagens quando o M5b abrir. Nada foi construído.

### D-10 · As cinco portas de aprovação

- **Área:** Aprovações
- **O que o handoff pede:** (1) selecionar o produto, (2) ativos da página, (3) oferta e página, (4) criativos de anúncio, (5) lançamento da campanha. O cartão traz ID, motivo, evidência, recomendação, riscos, dados em falta, custo e prazo. Sem resposta, nada acontece. A aprovação vale para uma versão.
- **O que existe hoje:** A (3) existe: é o cartão de publicar a página. A (4) existe de outro jeito: o vídeo sai dentro dos três tetos e você revisa uma amostra (20% depois dos 20 primeiros por categoria). A (1) só aparece nos casos ASK_OWNER. A (2) e a (5) não existem.
- **Recomendação:** Usar o mesmo motor de cartões (mesma ID no Jarvis, WhatsApp e voz) para as cinco. (1) cartão do lote da descoberta; (2) cartão de ativos (M5b); (3) o cartão de página de hoje, com oferta e CopyDoc no resumo; (4) cartão novo com conceitos e roteiros já aprovados pelo Auditor, ANTES de gerar vídeo, para não gastar com o que você recusaria, mantendo a amostragem dos vídeos; (5) no M6.
- **Se não decidir:** Ficam as portas de hoje.
- **Onde:** Handoff §7, §8.1; G-109, Q-13
- **Resposta do dono (19/10/2026 23:29 (Lisboa)):** Aprovada. Nota: "Sim mas acho que apos selecionar produto podemos ter uma etapa de research de competidores do produto tanto atraves do winning hunter como atraves do google quando pesquisamos palavras chave do produto ou nome de algumas formas. e assim segue.."
- **O que foi feito:** `docs/ROADMAP.md`: as cinco portas são requisito, e a porta 4 nova (um cartão com os conceitos e roteiros que o Auditor aprovou, ANTES de gerar o vídeo) entrou como T-515 no M5, antes do aceite (T-513). Sua nota, a pesquisa de concorrentes depois de escolher o produto, por palavra-chave e pelo nome do produto no Google e no WinningHunter, já é o trabalho do A2 na fase 2 (o A2 já tem a busca do Google; o WinningHunter chega no M5a): deixei isso escrito na fase 2 do pipeline, logo depois da porta 1. O painel já mostra as cinco portas.

### D-11 · Roteamento por presença entre Jarvis e WhatsApp

- **Área:** Canal e painel
- **O que o handoff pede:** Com o Jarvis aberto e a voz ligada, o cartão aparece ali; offline ou sem resposta, vai ao WhatsApp. Mesma decisão e mesma ID nos dois canais, sem mensagem duplicada.
- **O que existe hoje:** O cartão vai ao WhatsApp na janela do briefing (08:30 e 20:00), no máximo 5 por dia, nunca no silêncio, e fica também no Jarvis. Não existe detecção de presença.
- **Recomendação:** Deixar para depois de você usar o fluxo atual por um tempo. Então, uma ADR de presença (sinal de vida do Jarvis) que só ADIA o envio ao WhatsApp enquanto você está ativo, sem mexer nas regras de cota e de silêncio.
- **Se não decidir:** Segue como está.
- **Onde:** Handoff §12.4; ADR-039, G-84
- **Resposta do dono (19/10/2026 23:22 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado: fica para depois de você usar o fluxo atual por um tempo; então uma ADR de presença (sinal de vida do Jarvis) que só adia o envio ao WhatsApp. Nada a construir agora.

### D-12 · Horário silencioso: 22:00 ou 23:00

- **Área:** Parâmetros e dinheiro
- **O que o handoff pede:** Silêncio das 22:00 às 08:00, briefings às 08:30 e 20:00 e no máximo 5 cartões por dia (Europe/Lisbon).
- **O que existe hoje:** O Blueprint e o handoff dizem 22:00. O arquivo `limits.yaml`, que os agentes leem, diz 23:00, e é o valor adotado até você decidir (P-01). A cota e os briefings são iguais nas fontes.
- **Recomendação:** REVISADA depois da sua nota (você trabalha das 9h às 18h em Portugal e tem tempo para agir depois das 18h). (1) O briefing das 08:30 só informa, sem pedir decisão. (2) Os cartões que pedem decisão chegam a partir das 18:30 e no briefing das 20:00, no máximo 5 por dia. (3) Silêncio das 23:00 às 08:00: você fica mais livre à noite, e 23:00 é o valor que o `limits.yaml` já usa. (4) Só o que for urgente de verdade (parar tudo, algo quebrado) fura a janela, e nunca dentro do silêncio. São parâmetros em `knowledge/ops/channels.yaml`, com teste.
- **Se não decidir:** Fica 23:00 e as janelas de hoje (08:30 e 20:00).
- **Onde:** Handoff §12.5; P-01, Q-12 (d)
- **Resposta do dono (20/10/2026 07:29 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada a recomendação revista: o briefing das 08:30 só informa; os cartões que pedem decisão saem a partir das 18:30 e no briefing das 20:00 (no máximo 5 por dia); silêncio das 23:00 às 08:00; só o urgente fura a janela. Feito no ticket T-411: `card_windows_owner` (18:30 e 20:00) em `channels.yaml`, o planejador só lê essa lista e o briefing da manhã vira "Esperando você à noite", com teste. Ficou uma dúvida, que é o cartão D-24: o alerta grave também espera até de manhã?

### D-13 · Tetos financeiros, moeda e fuso da conta de anúncios

- **Área:** Parâmetros e dinheiro
- **O que o handoff pede:** Teto diário total de anúncios; orçamento por produto e por teste ou ângulo; custo de IA por produto; limites de imagem, vídeo e pesquisa; moeda e fuso da conta de anúncios (reconciliar com America/Denver).
- **O que existe hoje:** Os três tetos de vídeo (por vídeo, por dia, por produto) estão construídos e sem valor: nada é gerado até você definir (P8). Os demais valores estão como `TODO(owner)` em `limits.yaml`. Moeda e fuso da Meta só existem no M6.
- **Recomendação:** Definir agora só os três de vídeo, pequenos, para a primeira rodada real (dois vídeos). Os outros entram com os marcos deles, cada um com a regra de que sem teto nada roda. Você escreve os números na aba Autonomia e limites do painel; eu os aplico em `knowledge/ops/limits.yaml` e, no sistema vivo, pela rota de limites com a passkey.
- **Se não decidir:** Nada que gaste dinheiro roda.
- **Onde:** Handoff §16.1, §21.2, §21.3; P-08
- **Resposta do dono (19/10/2026 23:24 (Lisboa)):** Aprovada.
- **O que foi feito:** Registrado: definir agora só os três tetos de vídeo (por vídeo, por dia e por produto), pequenos, para a primeira rodada real de dois vídeos. Você escreve os números na aba Autonomia e limites e eu os aplico em `knowledge/ops/limits.yaml`. Nenhum número foi escrito ainda, então nada que gasta roda. Os demais tetos entram com os marcos deles.

### D-14 · Pipeline separado de tema e homepage

- **Área:** Tema e homepage
- **O que o handoff pede:** Capacidade `Theme Engineering` separada do A4 e do X1: brief, tema não publicado, Theme Check, testes visuais, preview com diff, aprovação ligada à versão exata, rollback, credenciais próprias, nada de `push` no tema ao vivo e nenhum script de terceiros sem revisão.
- **O que existe hoje:** Não existe. O A4 só monta `descriptionHtml`. Escrever tema pede escopos que o app de escrita do X1 não tem (Q-06).
- **Recomendação:** Aceitar o desenho como marco próprio depois do M6: um app e uma credencial Shopify só para tema, executor separado, política `POL-THEME-001` que sempre pede aprovação ligada ao hash, e uma primeira etapa só de diagnóstico do tema e brief da homepage, sem escrita. Antes, você define o objetivo da homepage e confirma o tema ativo.
- **Se não decidir:** Nada é feito no tema.
- **Onde:** Handoff §9, §18.4, §21.9
- **Resposta do dono (19/10/2026 23:26 (Lisboa)):** Rejeitada.
- **O que foi feito:** Rejeitada sem nota. Vale o padrão seguro: nada é feito no tema nem na homepage. O tema saiu do roteiro (volta a ficar em "O que não construir agora") e a parte de tema da D-15 perde efeito.

### D-15 · Estratégia da Homefy, spec de design e checklist do dono

- **Área:** Conhecimento
- **O que o handoff pede:** `knowledge/brand/homefy-strategy.md` com 14 itens, uma spec de design e tema versionada e um `OWNER_INPUTS.md` ou checklist editável no Jarvis. Onde falta decisão, `OWNER_DECISION_REQUIRED`, sem adivinhar.
- **O que existe hoje:** Há 29 arquivos em `knowledge/` (o handoff conta 27) e nenhum desses três. As pendências suas estão em `docs/ROADMAP.md` §4 e em `docs/RECONCILIATION.md` §5.
- **Recomendação:** Criar os três como esqueleto com `OWNER_DECISION_REQUIRED`, sem preencher nada por palpite, e usar este painel como o checklist editável, com as perguntas agrupadas. Nenhum agente carrega tudo: cada ficha cita só os arquivos que usa.
- **Se não decidir:** Nada é criado.
- **Onde:** Handoff §11.2, §11.4, §16
- **Resposta do dono (19/10/2026 23:26 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada: criar o esqueleto da estratégia da marca (14 itens), das regras de design e da lista do que só você sabe (`OWNER_INPUTS`), com `OWNER_DECISION_REQUIRED` onde falta decisão e sem preencher nada por palpite; este painel é a lista editável. A parte de tema da spec de design fica sem efeito (D-14). Os esqueletos ainda não foram criados: entram no marco H0, que espera a sua resposta à D-01.

### D-16 · Reauditar o catálogo real, só leitura

- **Área:** Loja real
- **O que o handoff pede:** A leitura de 8/10 (68 produtos, 66 ativos e 2 rascunhos) é histórica. O A5 deve reauditar o catálogo real e relatar produto, campo, evidência, gravidade, correção sugerida e se depende de você. Nenhuma alteração em lote.
- **O que existe hoje:** O A5 varre o catálogo em modo falso. Eu nunca conferi as contagens reais (68 produtos, 26 sem HTML e 29 sem texto vêm da leitura antiga). A Shopify está conectada aqui, mas o projeto só toca a loja real depois do portão.
- **Recomendação:** Autorizar UMA leitura somente de leitura pelo conector aqui, para conferir as contagens e montar o relatório do A5, sem escrever nada. Você recebe o relatório, e nenhuma correção sai sem cartão.
- **Se não decidir:** Não toco a loja real.
- **Onde:** Handoff §17; CLAUDE.md
- **Resposta do dono (19/10/2026 23:26 (Lisboa)):** Aprovada.
- **O que foi feito:** Você autorizou UMA leitura da loja real, só leitura. Tentei, e o ambiente bloqueou o acesso à loja de verdade (leitura de produção). Não contornei, e nada foi lido. Para eu ler, diga na conversa "pode ler a loja agora, só leitura" ou libere a permissão do conector. Até lá, 68 produtos, 26 sem HTML e 29 sem texto continuam sendo números históricos.

### D-17 · Decisões antigas que esperam o seu de acordo

- **Área:** Governança
- **O que o handoff pede:** O handoff pede uma lista única de decisões em aberto, para não interromper você por detalhes (§21).
- **O que existe hoje:** Estão propostas e sem resposta as 12 ADRs 028, 029, 031, 032, 033, 034, 036, 037, 038, 039, 040 e 041, e as perguntas Q-11 (claude-ads), Q-12 (canais e voz), Q-13 (criativos UGC) e Q-14 (bake-off por provedor).
- **Recomendação:** Tratar as decisões técnicas antigas como aceitas e só voltar a perguntar se alguma mudar dinheiro, segurança ou a sua rotina. Todas são reversíveis e nenhuma gasta dinheiro. Se alguma incomodar, use Ajustar e diga qual. O objetivo em sete passos que você escreveu está mapeado na resposta do agente neste cartão.
- **Se não decidir:** Continuam como propostas, e o código já segue o que elas dizem.
- **Onde:** docs/adr/README.md; docs/RECONCILIATION.md §5
- **Resposta do dono (20/10/2026 12:09 (Lisboa)):** Devolvida para ajuste. Nota: "O nosso objetivo com o sistema ser proativo consiste em: 
1. Encontrar produtos para eu aprovar
2. Dos produtos aprovados fazer research para encontrarmos novos competidores que anunciam (atraves do winning hunter, biblioteca de anuncios do facebook, google) sendo as URLs da pagina do produto de cada competidor. enviar todos os resultados para eu aprovar quais irao para a proxima fase.
3. Extrair toda base de copy, estrutura de pagina, imagens e oferta de todos os URLs dos produtos que foram aprovados pela URL.
4. Construir a nossa estrutura para fase de teste sendo: gerar imagens/videos com IA para a pagina, copy, pagina de venda/descrição do produto HTML (nivel landing page). A ideia é criarmos paginas com angulos diferentes para testarmos. E nao esquecer de enviar todas as opções para eu aprovar as paginas
5. Construir a nossa estrutura de anuncios para rodar as campanhas direcionando para as paginas aprovadas acima, sendo assim focar em gerar criativos em UGC com IA em ingles para buscar anunciar esses criativos em campanhas no Tiktok ads, Meta Ads e Google Ads. 
6. Alem de criar campanhas temos o trabalho na fase inicial de teste para rodar anuncios do produto durante X dias para depois realizar um processo de analise para perceber se o produto ta apto para continuar a investir ou descartar e sim seguindo a logistica de teste de produtos e escala de produtos.
7. Na fase de escala de produtos no caso seria campanhas que foram aprovadas (vendendo bem) o que precisamos fazer para sempre estarmos a escalar para obter mais resultad? Seja em aumentar numero de criiativos, testar novos publicos ou ate mesmo aumentar o budget do investimento em Ads."
- **O que foi feito:** Você deixou o objetivo do sistema em sete passos. Respondi no cartão com o mapa passo a passo (o que já existe, o que é do M5a, do M5b e do M6) e abri cinco cartões novos com o que é diferente do plano: D-20 (porta dos concorrentes), D-21 (página por ângulo), D-22 (canais de anúncio), D-23 (home como rascunho) e D-24 (alerta grave de madrugada). As decisões técnicas antigas continuam como propostas e o código já as segue.

### D-18 · Regras de corte e de escala: fazer o estudo antes de fixar os números

- **Área:** Testes e performance
- **O que o handoff pede:** O `limits.yaml` e o handoff §8.3 trazem números diferentes para parar e escalar um teste. Arquivo: corte rápido a 1,5× o CPA de equilíbrio sem compra; corte com CPA acima de 1,3× por 3 dias depois de 3 compras; sucesso com 3 compras a CPA até o alvo (0,7×). Handoff: corte a 2× sem compra; corte com CPA acima de 1,5× depois de gastar 3×; escala com CPA até 0,8× e 5 compras em 3 dias.
- **O que existe hoje:** O arquivo é o que os agentes leem e o padrão do painel. O handoff chama os seus números de iniciais e sujeitos à sua decisão (§8.3). O E1, o motor de regras de mídia, só nasce no M6. A aba Testes do painel julga os mesmos números pelos três conjuntos, lado a lado. Em 20/10 você respondeu que antes de escolher é preciso entender cada regra e estudar as grandes referências dos EUA e da Europa; a primeira rodada do estudo está pronta (`docs/estudos/D-18-regras-de-corte-e-escala.md`): o que as plataformas e os praticantes dizem (só trechos de busca, a confirmar) e a conta de quanto dinheiro um teste precisa para decidir. Faltam abrir as páginas oficiais, simular os conjuntos de regras e as suas respostas às três perguntas do cartão.
- **Recomendação:** REVISADA depois da sua nota. Fazer o estudo antes de fixar qualquer número: (1) o que Meta, TikTok e Google dizem oficialmente sobre aprendizado, mudança de orçamento e atribuição; (2) o que praticantes dos EUA e da Europa publicam com números e onde discordam; (3) a conta de decidir com pouco dado: com US$ 30 a US$ 75 por teste, quantas vezes cada conjunto de regras mata um produto bom ou escala um ruim (simulação); (4) uma proposta de regras com o porquê de cada número e o que só os dados reais da sua conta vão dizer, medido no modo sombra de 14 dias. Até lá vale o `limits.yaml` (parar cedo, gastar mais só com mais provas).
- **Se não decidir:** Vale o `limits.yaml` como está, e nada roda sozinho antes do M6.
- **Onde:** Handoff §8.3; knowledge/ops/limits.yaml; skill meta-test-structure; docs/estudos/D-18-regras-de-corte-e-escala.md (primeira rodada)
- **Resposta do dono (20/10/2026 23:07 (Lisboa)):** Devolvida para ajuste. Nota: "por produto eu tenho ideia de gastar uns 30-50 euros por dia por tres ddias numa fase de teste, caso aja vendas vamos escalando esse valor gradualmente com os resultados.. eu prefiro boas ideias que tragam venda independente se vem muito ou pouco investimento. e sim fique a vontade para entrar nos sites do meta e tiktok"
- **O que foi feito:** Orçamento registrado: €30-50/dia por produto durante 3 dias na fase de teste (€90-150 por teste), 1 produto por vez, escalar com as vendas até ~€100-200/dia, e menos conceitos com mais verba cada. Você preferiu ideias que vendem, pouco ou muito investimento. O estudo (docs/estudos/D-18-regras-de-corte-e-escala.md) ganhou um §9 com esses números e a conta recomputada: €90-150 por teste já chega para separar um bom de um ruim quando o CPA de equilíbrio é baixo, e sempre separa o bom do péssimo. Você liberou a navegação nos sites da Meta e do TikTok; a rodada 2 (abrir as páginas oficiais) espera os domínios liberados no ambiente. Nenhum número de corte ou escala é fixado ainda.

### D-19 · Adiar com data e dados velhos: quatro números novos do painel

- **Área:** Aprovações
- **O que o handoff pede:** O handoff manda que, sem resposta no prazo, nada aconteça, e que a falta de métricas por um tempo configurado impeça a escala (§7, §8.3), mas não dá os números.
- **O que existe hoje:** O protótipo deixa adiar sem limite. O painel já usa estes valores, que são propostas minhas e não estão em documento nenhum: adiar por 1, 3 ou 7 dias; no máximo 2 adiamentos por cartão de operação; nunca além do prazo do cartão; dados de teste com mais de 48 horas não liberam escala. As calculadoras e o modo sombra usam também cinco cortes meus que as skills e o handoff deixam sem número (10 compras para o percentual de divergência valer sozinho, 10% para dizer que o gancho caiu, 4 de 5 etapas do funil para dizer que tudo caiu, 20% de queda para dizer que uma etapa do funil quebrou, 10 decisões para o modo sombra deixar de ser amostra pequena). Eles só mudam o texto do diagnóstico e o aviso, nunca liberam gasto, e estão marcados como proposta em `params.json`.
- **Recomendação:** Aprovar os quatro como parâmetros configuráveis. Eles ficam em `params.json` com a fonte "aprovado pelo dono"; quando existir o cartão de operação do Alfred (M6) entram num arquivo que nenhum agente cita (G-93), não no `limits.yaml`.
- **Se não decidir:** Ficam como estão no painel e valem só aqui.
- **Onde:** Handoff §7, §8.3, §18.7; docs/painel/params.json
- **Resposta do dono (20/10/2026 12:13 (Lisboa)):** Aprovada.
- **O que foi feito:** Aprovada: os quatro números (adiar por 1, 3 ou 7 dias; no máximo 2 adiamentos nos cartões de operação; nunca além do prazo; dados de teste com mais de 48 horas não liberam escala) e os cinco cortes dos diagnósticos passam de proposta a parâmetro aprovado em `params.json`. Correção ao que o cartão dizia: eles NÃO entram em `knowledge/ops/limits.yaml` (G-93: agentes citam esse arquivo e mexer nele obriga a reavaliar A0, A7 e A8); quando existir o cartão de operação (M6), entram num arquivo que nenhum agente cita.

### D-20 · Uma porta nova: aprovar os concorrentes antes de extrair as páginas deles

- **Área:** Concorrentes
- **O que o handoff pede:** Depois que você escolhe um produto (porta 1), o A2 procura quem já anuncia esse produto (WinningHunter, bibliotecas de anúncios e Google) e traz a lista de páginas dos concorrentes. Você pediu para aprovar essa lista antes de o sistema extrair texto, estrutura, imagens e oferta de cada página (passos 2 e 3 da sua nota na D-17).
- **O que existe hoje:** O A2 já sabe pesquisar concorrentes (M2, em teste), mas o roteiro tem cinco portas e nenhuma é a dos concorrentes: a lista seguiria direto para a extração. Nada disso toca a internet de verdade ainda (Apify e WinningHunter só em falso).
- **Recomendação:** Criar a porta dos concorrentes. O cartão mostra, para cada concorrente, a URL da página do produto, há quanto tempo anuncia, o formato dos anúncios e a oferta, e você marca quais seguem. A extração só roda nos que você marcar. As imagens deles entram só como REFERÊNCIA (o A2 descreve o que mostram e nós geramos as nossas com IA): copiar texto ou imagem de concorrente é risco de direitos autorais e a Meta recusa. Entra no marco M5a, junto com a descoberta. As portas passam de cinco para seis e os números das seguintes mudam (as de hoje 2 a 5 viram 3 a 6); eu faço a renumeração nos documentos e no painel quando você aprovar.
- **Se não decidir:** Sem a porta, o A2 pesquisa e extrai tudo sozinho e você só vê o resultado resumido no cartão da página; custa mais em extração e você não escolhe os concorrentes.
- **Onde:** Nota da D-17 (passos 2 e 3); D-10; handoff §7; skills competitor-pdp-teardown e ip-terms-check
- **Resposta do dono (20/10/2026 22:59 (Lisboa)):** Aprovada.
- **O que foi feito:** Porta dos concorrentes criada no roteiro: as portas de aprovação passam de cinco para seis. Entra na construção do M5a (a descoberta): depois de você escolher o produto, o A2 traz a lista (URL da página, há quanto tempo anuncia, formato dos anúncios, oferta) e a extração só roda nos concorrentes que você marcar. As imagens deles entram só como REFERÊNCIA (o A2 descreve, nós geramos com IA): copiar texto ou imagem é risco de direitos autorais (G-146).

### D-21 · Uma página de venda para cada ângulo de marketing

- **Área:** Páginas
- **O que o handoff pede:** Na sua nota (passo 4), criar páginas com ângulos diferentes do mesmo produto para testar, e mandar todas as opções para você aprovar. Hoje o sistema faz uma página por produto (a pergunta Q-18).
- **O que existe hoje:** O A3 escolhe um ângulo principal e um de reserva, o A4 monta uma página e o X1 só atualiza a descrição de um produto que já existe (`productUpdate`). Criar mais de uma página por produto pede uma permissão nova na Shopify (criar produto) e uma regra para não confundir o catálogo nem o Google.
- **Recomendação:** Aceitar o princípio: até 3 ângulos por produto (número configurável), cada um com a sua página e os seus criativos, e um cartão da porta da página que mostra os três lado a lado para você escolher quais publicar. Como guardar cada página na Shopify eu desenho antes de construir (marco M5b) e você aprova o desenho. A opção que eu recomendo é um produto duplicado, escondido da vitrine, com noindex e alcançável só pelo anúncio, o que pede a permissão de criar produtos que hoje não existe (Q-06). O tema continua intocado.
- **Se não decidir:** Fica uma página por produto e os ângulos diferentes só nos anúncios.
- **Onde:** Nota da D-17 (passo 4); Q-18; Blueprint §11 (nada de edição autônoma de tema); IMPLEMENTATION §10.2 (X1)
- **Resposta do dono (20/10/2026 23:00 (Lisboa)):** Aprovada.
- **O que foi feito:** Aceito o princípio: até 3 ângulos por produto (número configurável), cada um com a sua página e os seus criativos, e um cartão da porta da página que mostra os três lado a lado para você escolher quais publicar. Como guardar cada página na Shopify (a recomendação é um produto duplicado, escondido da vitrine, com noindex) é desenho do M5b, com uma ADR que você aprova antes de eu construir (G-145).

### D-22 · Em quais canais criar campanhas, e em que ordem

- **Área:** Anúncios
- **O que o handoff pede:** Na sua nota (passo 5) você citou TikTok Ads, Meta Ads e Google Ads. O plano atual cria campanhas só na Meta (M6), lê TikTok e Google só para ler (M8) e deixa a escrita no Google Ads de fora (Blueprint §11).
- **O que existe hoje:** O M6 cria campanhas da Meta, sempre pausadas. O TikTok e o Google ficam em leitura no M8. Cada canal é um conector novo, com regras, conta de anúncios e política próprias.
- **Recomendação:** Ordem: Meta primeiro (M6 e M7); TikTok Ads depois, porque os vídeos UGC já nascem nesse formato; Google Ads por último e com outro desenho (Shopping e Performance Max usam o catálogo, não os vídeos UGC). Cada canal só começa quando o anterior provou o ciclo (14 dias em modo sombra). Se aprovar, eu abro os marcos M9 (TikTok Ads) e M10 (Google Ads) no roteiro e tiro "escrita no Google Ads" da lista de "não construir agora".
- **Se não decidir:** Só a Meta no plano; TikTok e Google ficam em leitura (M8).
- **Onde:** Nota da D-17 (passo 5); ROADMAP M6 a M8 e §5; Blueprint §11
- **Resposta do dono (20/10/2026 23:03 (Lisboa)):** Devolvida para ajuste. Nota: "no google podemos tambem criar campanha de rede de pesquisa e display alem dessas que tu recomendou, mas de resto aprovo."
- **O que foi feito:** Ordem aprovada: Meta primeiro (M6 e M7), TikTok Ads depois (M9), Google Ads por último (M10), e cada canal só começa quando o anterior provou o ciclo de 14 dias. Ajuste seu registrado: no Google, além de Shopping e Performance Max, também campanhas de Rede de Pesquisa e de Display. M9 e M10 entram no roteiro como marcos; "escrita no Google Ads" sai da lista de fora.

### D-23 · Design da home page: o A4 propõe, você aplica

- **Área:** Páginas
- **O que o handoff pede:** Na sua mensagem de hoje, o responsável pela página de venda poderia cuidar também do design da home page. Na D-14 você rejeitou um pipeline separado de tema e homepage.
- **O que existe hoje:** A home e o tema estão fora do roteiro (D-14 rejeitada; Blueprint §11: nada de edição autônoma de tema). O A4 monta o HTML da descrição do produto, que cabe dentro do tema sem alterá-lo.
- **Recomendação:** Manter o tema intocado. Se você quiser, o A4 passa a propor a home como RASCUNHO (seções, textos e imagens com os mesmos ativos e a mesma copy), em arquivo para você aplicar no editor da Shopify. Nada escreve no tema, e a mesma porta de aprovação e o mesmo Auditor valem. Não é pipeline novo: é mais uma saída do A4, depois do M5b.
- **Se não decidir:** Sem home no escopo.
- **Onde:** Mensagem do dono de 20/10; D-14; Blueprint §11; ROADMAP §5
- **Resposta do dono (20/10/2026 23:00 (Lisboa)):** Aprovada.
- **O que foi feito:** O A4 passa a propor a home como RASCUNHO (seções, textos e imagens com os mesmos ativos e a mesma copy), num arquivo para você aplicar no editor da Shopify. Nada escreve no tema (a D-14 segue valendo), e valem a mesma porta de aprovação e o mesmo Auditor. É mais uma saída do A4, depois do M5b.

### D-24 · Alerta grave de madrugada: avisa na hora ou espera até de manhã?

- **Área:** Canais
- **O que o handoff pede:** Na D-12 você aprovou "só o que for urgente de verdade fura a janela, e nunca dentro do silêncio". Falta saber se um alerta grave (limite de gasto estourado, algo quebrado) também espera até as 08:00.
- **O que existe hoje:** O desenho de hoje (ADR-039) deixa o alerta CRÍTICO passar pelo silêncio, porque o Alfred já para o gasto sozinho (kill switch) e o aviso é para você saber. Os cartões normais respeitam o silêncio e a cota. Ainda não há WhatsApp de verdade ligado.
- **Recomendação:** Manter o crítico passando pelo silêncio, mas só para o que parou sozinho dinheiro ou publicação (kill switch, limite estourado). Tudo o que pede decisão sua espera até as 18:30. Se quiser silêncio total, ligue o "não incomodar" do celular para esse número.
- **Se não decidir:** Vale o desenho de hoje (o crítico passa).
- **Onde:** D-12; ADR-039; RECONCILIATION G-78
- **Resposta do dono (20/10/2026 22:57 (Lisboa)):** Devolvida para ajuste. Nota: "na realidade se acontecer algo de madrugada podes mandar mensagem no whatsapp, mas eu so vou responder umas 8 horas da manha que eh o horario que eu ja estou de pe."
- **O que foi feito:** Resolvido. O alerta crítico — o que já parou dinheiro ou publicação sozinho (kill switch, limite de gasto estourado, serviço essencial quebrado) — PODE furar o silêncio e avisar de madrugada no WhatsApp, como o sistema já faz; você responde de manhã, por volta das 08:00. O cartão que pede decisão sua continua esperando as 18:30 (D-12, T-411). Isto fecha a dúvida que tinha ficado da D-12 (G-144), sem mudar código.

## 5. Backlog priorizado por dependência e risco

| Ordem | Item | Depende de | Risco | Marco |
| ---: | --- | --- | --- | --- |
| 1 | Terminar o M5 em falso: infra (T-512), a porta 4 como cartão ANTES de gerar vídeo (T-515, D-10) e o aceite (T-513) | T-501 a T-511 (prontos); D-03 e D-10 (aprovadas) | Baixo: só provedor, R2 e loja falsos | M5 |
| 2 | Esqueletos de conhecimento (estratégia da marca, regras de design sem o tema, lista do dono) e ADRs propostas (descoberta, ativos, presença, conector MCP) | D-01 e D-15 (aprovadas) | Nenhum: só documentos | H0 |
| 3 | Janela dos cartões do dono (D-12): o briefing das 08:30 só informa; os cartões saem a partir das 18:30 e no briefing das 20:00, até 5 por dia | D-12 (aprovada); D-24 para o alerta grave | Baixo: só o planejador de avisos e `channels.yaml` | T-411 |
| 4 | A1 em dois modos, `NEEDS_DATA`, lote semanal, tela Descoberta e WinningHunter falso | D-03, D-04, D-05, D-06 e D-07 (aprovadas); teto de pesquisa (limite novo); a porta dos concorrentes depende da D-20 | Baixo em falso; custo real só com a conta | M5a |
| 5 | Ativos da página: contrato, executor de imagens falso, auditoria do A5 e cartão de ativos; uma página por ângulo (D-21) e a home como rascunho (D-23), se aprovadas | D-08, D-09 e D-10 (aprovadas); D-21 e D-23 aguardam | Médio: fidelidade ao produto e IA | M5b |
| 6 | Estudo das regras de corte e escala (EUA e Europa; simulação com pouco dado) antes de fixar os números do E1 e do E2 | D-18 (devolvida: o estudo vem primeiro) | Nenhum: só pesquisa e documento | Antes do M6 |
| 7 | Anúncios em sombra: X2 pausado, E1, E2, A7, portão da campanha | M5, D-10, D-13, estudo da D-18 | Alto: dinheiro e conta da Meta | M6 |
| 8 | Tema e homepage: **não será feito** (a D-14 foi rejeitada em 19/10/2026; nada é feito no tema) | D-14 (rejeitada) | — | Fora do roteiro |
| 9 | Autonomia limitada, Klaviyo, operações e TikTok | M6 aceito | Alto | M7 e M8 |
| 10 | TikTok Ads e Google Ads com campanhas (e não só leitura) | D-22 aguarda; a Meta provar o ciclo primeiro | Alto: uma conta e uma política por canal | M9 e M10 (se aprovados) |
| 11 | Presença Jarvis e WhatsApp; conector MCP do Alfred; Jarvis no VPS com voz | VPS (P9), D-02, D-11 | Médio: nova superfície de entrada | Depois do VPS |

## 6. Primeiro marco pequeno depois do M5: M5a, A1 em dois modos (em falso; a ordem foi aprovada em D-03)

**Critérios de aceitação** (todos contra uma fonte falsa de rede; nenhuma conta real):

1. O contrato `IntelBrief` ganha `source_mode` (`owner_submission` ou `proactive_discovery`), `source_urls`, `retrieved_at` e `NEEDS_DATA`, com nova versão, teste e consumidores atualizados no mesmo commit.
2. O A1 analisa um link sem depender do agendador; o agendador abre um lote semanal e o comando manual abre outro, ambos com estado auditável no Ledger.
3. Deduplicação entre fontes e entre lotes; cada candidato leva fonte, URL, data da consulta e os filtros aplicados.
4. Sem custo posto, o candidato vira `NEEDS_DATA` e não abre caminho para anúncios.
5. Cota ou crédito esgotado, ou erro da fonte, entrega o lote menor com o motivo, sem sucesso falso e sem laço de custo (INV-011); o teto de pesquisa é um limite novo e, sem ele, nada roda.
6. Conteúdo da fonte (texto de anúncio, transcrição, descrição) entra como dado não confiável, e há caso de injeção no teste (INV-004).
7. A tela Descoberta mostra o lote ordenado, com motivos, evidências, confiança e limitações, e o cartão "selecionar candidatos" usa o mesmo motor de cartões do Jarvis, WhatsApp e voz.

**Testes:** unitário (contrato e precedência dos portões), de contrato (o WinningHunter falso contra o cliente), de banco (lote, deduplicação, migração reversível), de integração (agendador, quota) e e2e do Jarvis nas duas pilhas.

## 7. O que não será tocado por falta de autorização ou de dados

- A loja real: nenhuma escrita (produto, página, tema, preço, estoque). A D-16 autorizou UMA leitura só de leitura, mas o ambiente bloqueou a leitura de produção; ela só acontece com a confirmação do dono na conversa.
- WinningHunter, Meta, TikTok, Klaviyo, Apify, Ultravox, Evolution e provedores de vídeo e imagem reais: nenhuma conta é usada.
- Qualquer gasto: nada de crédito de pesquisa, vídeo, imagem ou anúncio sem os tetos definidos.
- Qualquer mensagem a cliente, anúncio ativo, tema publicado, reembolso, cancelamento ou mudança de preço.
- Os valores marcados `TODO(owner)`: seguem sem semente até o dono definir.
- Pedidos de mesclagem no GitHub: só se o dono pedir.
