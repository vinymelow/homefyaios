# ADR-073 — Comentário "I want" vira direct com o link do produto daquele post (Instagram e Facebook)

- **Status:** Aceita
- **Origem:** pedido do dono em 20/12/2026: quem comenta a palavra num post ou vídeo recebe no direct o link **do produto daquele post**, no Instagram e no Facebook, rodando na VPS. A palavra é **"I want"**. Pesquisa de mercado em `docs/estudos/comentario-para-direct.md`. O dono mandou construir ("construa aí então essa estrutura"), o que também decide a prioridade.
- **Data:** 2026-12-20

## Contexto

Há mais de 15 projetos open source de "comment-to-DM" (estudo §2). Nenhum serve inteiro: a maioria é só Instagram, roda fora da VPS (Vercel, Cloudflare), traz construtor de fluxos e IA de que não precisamos, e alguns são AGPL. O Alfred já tem as peças: webhooks com assinatura, Ledger, motor de políticas, executores, e o X2 sabe qual anúncio é de qual produto (`ad_entities`). A Meta permite **uma** resposta privada por comentário, até **7 dias** depois dele.

## Decisão

1. **Entrada.** `GET /webhooks/meta` faz a verificação da Meta (`hub.verify_token`). `POST /webhooks/meta` lê o corpo bruto e confere `X-Hub-Signature-256` (HMAC-SHA256 com o segredo do app) **antes** de ler qualquer campo; errado ou sem segredo, 401 e nada é gravado. O Caddy publica `/webhooks/meta`.
2. **Só o que casa é guardado.** A rota trata `instagram` → `comments` e `page` → `feed` (`item: comment`, `verb: add`). O texto é normalizado (minúsculas, sem acento, sem pontuação nem emoji) e comparado com as palavras de `knowledge/ops/social.yaml` (`"i want"`, frase inteira). Comentário que não casa, da própria conta ou sem id **não é gravado**. O que casa vira uma linha de `social_comments` (sem o texto e sem quem comentou; INV-004, §16.2) e o evento `social.comment.received` (`meta`), na mesma transação. A Meta reentregando é inofensivo: a linha é única por plataforma + `comment_id`.
3. **Qual produto.** Nesta ordem:
   - comentário em **anúncio** (`ad_id` no webhook): o produto do anúncio em `ad_entities`, que o X2 criou com o cartão do dono;
   - **post orgânico**: a ligação post → produto que o dono fez no Jarvis (`social_post_links`, uma por post, trocável e desativável; cada mudança é evento).
   Sem produto, nada sai: o post aparece no Jarvis em "Posts com 'I want' sem produto", com a contagem. Quando o dono liga o post, os comentários ainda dentro do prazo recebem o link.
4. **Proposta → política → executor.** O vigia `social/watcher.ts` (agendador, `scheduler_rw`) abre a proposta `social.comment_reply` (`system`) para cada comentário elegível. A regra `POL-SOCIAL-001` libera **sozinha** (`min_level_for_auto: 0`) quando tudo vale:
   - o comentário ainda não foi respondido;
   - está dentro do prazo (`reply_window_hours` de `social.yaml`, abaixo dos 7 dias da Meta);
   - o produto está **ativo** na loja e com `handle` (nunca o link de um rascunho);
   - o teto diário de respostas não estourou.
   A aprovação do dono é a ligação do post (ou o cartão do anúncio). Não há um cartão por comentário: seriam centenas.
5. **Envio (INV-001, INV-002, INV-003).** O executor `executors/social-reply.ts` (identidade `executor:X3`, a família das mensagens) é o único com o token da Página (`META_PAGE_TOKEN_WRITE`, slot de escrita, só `executor`). Ele:
   - reavalia a política no instante (`judgeExecution`) e relê o kill switch;
   - monta a mensagem do modelo de `social.yaml` com o link do produto e UTM por post (`utm_source=instagram|facebook&utm_medium=social_dm&utm_campaign=comment_to_dm&utm_content=<post>`);
   - manda **uma** resposta privada: `POST /{id}/messages` com `recipient.comment_id`, na Graph API **v26.0** fixada (INV-007);
   - grava `social_comment_replies` (só-acréscimo, um por comentário) e emite `social.comment.replied`.
   Mensagem enviada não se desfaz: o `rollback_ref` (`meta:message:<id>`) só registra o que saiu.
6. **Falha.** A Meta recusou (prazo, permissão, token): a ação termina `failed` com a frase para o dono e não tenta de novo sozinha (INV-011). O aviso no WhatsApp é **um por dia**, não um por comentário.
7. **Modo.** Com conectores falsos, a Meta falsa em memória recebe as mensagens (testes e e2e). Em modo real, sem token ou sem os ids da Página e do Instagram, o executor não existe e a proposta espera. Sem o segredo do app, o webhook recusa tudo.
8. **Fora desta ADR (tickets do M15):** resposta pública no comentário (só depois que a DM sai); ligação automática pelo código na legenda; leitura dos posts recentes (link e legenda) para escolher na tela em vez de colar o id; aviso ao dono de post sem produto.

## Consequências

- O dono liga cada post orgânico a um produto uma vez. Anúncios criados pelo X2 funcionam sem ligação.
- A primeira mensagem em modo real é a prova do contrato da Graph API (a documentação da Meta não pôde ser lida deste ambiente; formato tirado de projetos que já usam a API, estudo §3). Se a Meta recusar, a frase aparece no Jarvis e nada mais sai até corrigir.
- Pré-requisitos do dono: Instagram Profissional ligado à Página; app da Meta com `instagram_manage_messages`, `instagram_manage_comments`, `pages_messaging`, `pages_read_engagement`, `pages_manage_metadata`; webhooks de `comments` (Instagram) e `feed` (Página) apontando para `https://alfred.homefyshop.online/webhooks/meta`; o app em modo Live.

## Reversão

Tirar `META_PAGE_TOKEN_WRITE` desliga o envio (as propostas esperam e vencem). Tirar `META_APP_SECRET` faz o webhook recusar tudo. Subir `POL-SOCIAL-001` para `min_level_for_auto: 4` volta a pedir o cartão por comentário. A migração `0048` só reverte se nenhuma resposta foi enviada.
