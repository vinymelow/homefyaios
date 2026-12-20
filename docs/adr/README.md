# Decisões de arquitetura (ADR)

As ADR 001 a 022 são as **decisões travadas** de `docs/IMPLEMENTATION.md` §2. As seguintes nasceram da reconciliação das fontes (`docs/RECONCILIATION.md`) ou da construção. Mudar uma decisão aceita exige uma nova ADR que a **substitua**; a antiga passa a `Substituída por ADR-nnn`.

Status possíveis: `Aceita`, `Aceita (travada)`, `Proposta` (aguarda o dono), `Substituída`.

| ADR | Tema | Status |
| --- | --- | --- |
| [001](ADR-001-linguagem-e-runtime.md) | Linguagem e runtime | Aceita (travada) |
| [002](ADR-002-monorepo.md) | Monorepo | Aceita (travada) |
| [003](ADR-003-servidor-http.md) | Servidor HTTP | Aceita (travada) |
| [004](ADR-004-banco.md) | Banco | Aceita (travada) |
| [005](ADR-005-fila-e-agendamento.md) | Fila e agendamento | Aceita (travada) |
| [006](ADR-006-workflows.md) | Workflows | Aceita (travada) |
| [007](ADR-007-agentes.md) | Agentes | Aceita (travada) |
| [008](ADR-008-modelos.md) | Modelos | Aceita (travada) |
| [009](ADR-009-contratos.md) | Contratos | Aceita (travada) |
| [010](ADR-010-shopify.md) | Shopify | Aceita (travada) |
| [011](ADR-011-clientes-mcp.md) | Clientes MCP | Aceita (travada) |
| [012](ADR-012-frontend.md) | Frontend | Aceita (travada) |
| [013](ADR-013-estado-no-cliente.md) | Estado no cliente | Aceita (travada) |
| [014](ADR-014-tempo-real.md) | Tempo real | Aceita (travada) |
| [015](ADR-015-3d-e-graficos.md) | 3D e gráficos | Aceita (travada) |
| [016](ADR-016-autenticacao.md) | Autenticação | Aceita (travada; a parte "rede" emendada pela ADR-056) |
| [017](ADR-017-voz.md) | Voz | Aceita (travada) |
| [018](ADR-018-whatsapp.md) | WhatsApp | Aceita (travada) |
| [019](ADR-019-arquivos-de-midia.md) | Arquivos de mídia | Aceita (travada) |
| [020](ADR-020-segredos.md) | Segredos | Aceita (travada) |
| [021](ADR-021-deploy-e-saude.md) | Deploy e saúde | Aceita (travada) |
| [022](ADR-022-testes.md) | Testes | Aceita (travada) |
| [023](ADR-023-elenco-de-agentes-a0-a-a9.md) | Elenco de agentes A0 a A9 | Aceita |
| [024](ADR-024-local-canonico-de-prompts-e-skills-e-versao-por-hash.md) | Local canônico de prompts e skills, e versão por hash | Aceita |
| [025](ADR-025-registro-de-invariantes-executavel.md) | Registro de invariantes executável | Aceita |
| [026](ADR-026-banco-de-dados-nos-testes.md) | Banco de dados nos testes | Aceita |
| [027](ADR-027-migracoes-sql-first-runner-proprio-e-grants-declarativos.md) | Migrações SQL-first, runner próprio e grants declarativos | Aceita |
| [028](ADR-028-motores-deterministicos-no-alfred-api.md) | Motores determinísticos (E1, E2 e E3) no alfred-api | Proposta |
| [029](ADR-029-settingsources-e-injecao-explicita-de-skills-e-conhecimento.md) | settingSources e injeção explícita de skills e conhecimento | Proposta |
| [030](ADR-030-dinheiro-e-tempo-em-typescript.md) | Dinheiro e tempo em TypeScript | Aceita |
| [031](ADR-031-pg-boss-12-atras-de-uma-porta-jobqueue.md) | pg-boss 12 atrás de uma porta JobQueue | Proposta |
| [032](ADR-032-ingestao-e-orquestracao-no-alfred-scheduler.md) | Sincronização, ingestão e reconciliação no alfred-scheduler | Proposta |
| [033](ADR-033-propostas-politica-e-aprovacoes-entre-os-processos.md) | Propostas, política e aprovações entre os processos | Proposta |
| [034](ADR-034-runtime-de-agentes-porta-agentrunner-e-modo-falso.md) | Runtime de agentes: porta AgentRunner, modo falso e prompt por injeção explícita | Proposta |
| [035](ADR-035-html-por-lista-fechada-com-parse5.md) | HTML por lista fechada, com parse5 | Aceita |
| [036](ADR-036-executor-x1-laco-reavaliacao-snapshot-e-reversao.md) | O executor X1: laço de sete etapas, reavaliação no instante, snapshot e reversão | Proposta |
| [037](ADR-037-shopify-falsa-como-servico-de-rede.md) | A Shopify falsa como serviço de rede | Proposta |
| [038](ADR-038-claude-ads-adaptado-fixado-e-nunca-executado.md) | claude-ads adaptado, fixado e nunca executado | Proposta |
| [039](ADR-039-canais-com-o-dono-caixa-de-entrada-e-saida-x3-e-planejador-de-cartoes.md) | Canais com o dono: caixa de entrada e de saída, X3 no executor e planejador de cartões | Proposta |
| [040](ADR-040-voz-sessao-criada-no-servidor-token-por-chamada-e-decisao-com-prova-de-fala.md) | Voz: sessão criada no servidor, token por chamada e decisão com prova de fala | Proposta |
| [041](ADR-041-criativos-ugc-playbook-proprio-proposta-por-video-x5-assincrono-e-revisao-por-amostragem.md) | Criativos UGC: playbook próprio, uma proposta por vídeo, X5 assíncrono e revisão por amostragem | Proposta |
| [042](ADR-042-jarvis-adota-a-linguagem-visual-e-a-estrutura-do-painel-homefy.md) | O Jarvis adota a linguagem visual e a estrutura do Painel Homefy | Proposta |
| [043](ADR-043-porta-4-um-cartao-por-rodada-de-criativos-antes-de-gerar-qualquer-video.md) | Porta 4: um cartão por rodada de criativos, antes de gerar qualquer vídeo | Proposta |
| [044](ADR-044-m5a-descoberta-a1-em-dois-modos-porta-dos-concorrentes.md) | M5a: descoberta de produtos (A1 em dois modos, WinningHunter falso, porta dos concorrentes) | Proposta |
| [045](ADR-045-credenciais-pelo-painel-cofre-cifrado-so-de-escrita.md) | Credenciais pelo Painel: formulário só de escrita e cofre cifrado (M7) | Aceita |
| [046](ADR-046-m5b-ativos-da-pagina-e-biblioteca-de-ativos.md) | M5b: ativos da página (imagens, infográficos, GIFs) e a biblioteca de ativos | Proposta |
| [047](ADR-047-m6-anuncios-em-modo-sombra-meta-e1-e2-x2.md) | M6: anúncios em modo sombra (Meta, E2, E1 e X2 só criando rascunho pausado) | Proposta |
| [048](ADR-048-visual-apple-no-jarvis-e-no-painel.md) | Visual Apple (iOS e macOS) no Jarvis e no Painel | Aceita |
| [049](ADR-049-ciclo-de-aprendizado-e-estudio-de-agentes.md) | Ciclo de aprendizado ("Reportar falha") e estúdio de agentes pelo Jarvis | Aceita |
| [050](ADR-050-dreamina-seedance-como-provedor-de-video-com-login-pelo-jarvis.md) | Dreamina (Seedance) como provedor de vídeo e imagem, com login e troca de conta pelo Jarvis | Aceita |
| [051](ADR-051-operacao-pela-interface-e-instalacao-na-vps.md) | Operação só pela interface e instalação na VPS do dono | Aceita |
| [052](ADR-052-api-le-do-cofre-so-a-chave-da-ultravox.md) | A API lê do cofre só a chave da Ultravox | Proposta |
| [053](ADR-053-tudo-pelo-conexoes-boot-degradado-e-recarga-sem-reiniciar.md) | Tudo pelo Conexões: configurações no cofre, boot degradado e recarga sem reiniciar | Aceita |
| [054](ADR-054-jarvis-voz-sempre-ligada-e-system-control-por-departamento.md) | Jarvis "voz primeiro" (escuta sempre ligada) e System Control por departamento | Aceita (P1–P3; P4–P6 em Q-23) |
| [055](ADR-055-aprovar-ou-ajustar-automacao-dentro-dos-limites-e-certo-de-primeira.md) | "Aprovar ou Ajustar": automação dentro dos limites, certo de primeira e retenção com o dono | Aceita |
| [056](ADR-056-jarvis-no-dominio-proprio-atras-de-login-google-de-uma-conta.md) | Jarvis no domínio próprio, atrás de login Google de UMA conta | Aceita (emenda a rede da ADR-016) |
| [057](ADR-057-agente-research-a11.md) | Agente Research (A11): garimpa e tria antes do A1; o modelo relata, o código decide | Aceita (supera a D-04 em parte) |
| [058](ADR-058-shopify-token-por-client-credentials.md) | Shopify: token por Client ID + Client secret (client credentials), renovado pelo Alfred | Aceita |
| [059](ADR-059-criar-produto-como-rascunho.md) | O X1 cria o produto na loja como RASCUNHO (`shopify.create_draft_product`): sempre com o cartão do dono, idempotente pela etiqueta da proposta, remoção manual | Aceita |
| [060](ADR-060-formacao-do-a4-pagina-de-produto.md) | Formação do A4: a descrição como respostas, texto curto conferido por código, selo só com fonte e `theme_gaps` (a checklist do tema é do dono) | Aceita |
| [061](ADR-061-visual-da-pagina-de-produto.md) | O visual da página de produto: estilos liberados dentro de uma lista fechada e a página montada por código (`render_page`) | Aceita |
| [062](ADR-062-camada-do-tema-e-as-skills-da-aula.md) | A camada do tema é do dono; o que da aula "Como montar a loja" entra em cada agente | Aceita (padrões do template: Q-31) |
| [063](ADR-063-pagina-por-prompt-de-design.md) | A camada visual da página nasce de um prompt de design; a página aprovada do Curlify é o mestre | Aceita |
| [064](ADR-064-pagina-como-secao-do-tema.md) | A página de produto é uma seção do tema; o A4 a produz, o executor escreve no rascunho | Aceita |
| [065](ADR-065-jarvis-instalavel.md) | O Jarvis vira um app instalável (PWA): manifesto, ícones e um worker que só mostra a tela sem conexão, sem guardar dado no aparelho | Aceita |
| [066](ADR-066-voz-maos-livres-e-custo-ao-finalizar.md) | Voz: conversa de mãos livres como padrão (segurar para falar vira opção) e o custo da chamada ao finalizar | Aceita |
| [067](ADR-067-caixa-de-texto-e-anexos-na-conversa.md) | Caixa de texto e anexos na conversa do Jarvis: o texto digitado nunca é prova de fala, o colado é dado, o arquivo é conferido pelos bytes e guardado só-acréscimo | Aceita |
| [068](ADR-068-agentes-leem-a-imagem-do-dono.md) | Os agentes (A1, A10, A11) leem a imagem que o dono anexa: duas ferramentas de leitura, a imagem como dado não confiável, limites por tarefa (só imagem; vídeo depois) | Aceita |
| [069](ADR-069-painel-de-metricas.md) | O Painel no Jarvis: vendas, margem de contribuição (motor da retro, contando o gasto do dia aberto), anúncios, custo do sistema e produtos, ao vivo pelo SSE e a cada minuto | Aceita |
| [070](ADR-070-pos-venda-lacunas-e-fontes-externas.md) | Pós-venda: as quatro lacunas (fornecedor e entrega, atendimento, contestação, defeito de checkout) entram no M8 com skills nossas; pacotes de skills de fora só por ADR, e os três avaliados em 05/12 não foram instalados | Aceita |
| [071](ADR-071-rascunho-do-a9-no-klaviyo.md) | O rascunho do A9 vira template e campanha em RASCUNHO no Klaviyo: `campaign` com o tema do dono, HTML montado por código, proposta `retention.klaviyo_draft` aprovada pelo dono, X3 só cria (nunca agenda nem envia) | Aceita |
| [072](ADR-072-jarvis-ve-tudo-e-age-com-cartao.md) | O Jarvis vê tudo o que é preciso (leitura ampla: Shopify, atendimento por e-mail, clientes agregados, Klaviyo) e só age com cartão; notificar o bom e o ruim com o contexto do calendário | Aceita |
| [073](ADR-073-comentario-para-direct.md) | Comentário "I want" no Instagram e no Facebook vira direct com o link do produto daquele post: webhook assinado, só o que casa é guardado, produto pelo anúncio (X2) ou pela ligação do dono, `social.comment_reply` liberada pela política e enviada pelo X3 com a Graph API fixada | Aceita |
| [074](ADR-074-posts-publicados-pelo-clickup.md) | O ClickUp publica; o agendador lê os posts publicados com um token só de leitura e o Jarvis lista cada um para o dono escolher o produto (sem colar id) | Aceita |
