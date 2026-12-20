# ADR-074 — O ClickUp publica; o Jarvis lista os posts publicados para ligar cada um ao produto

- **Status:** Aceita
- **Origem:** pedido do dono em 20/12/2026: "no ClickUp vamos ter tudo organizado... a publicação é feita através de lá mesmo... dentro do Jarvis eu quero que construa algo que facilite a configuração para a publicação correta, o setup do comentar funcionar para o devido post." Complementa a ADR-073 (antecipa o T-1607).
- **Data:** 2026-12-20

## Contexto

Na ADR-073 o dono ligava o post ao produto colando o id. O id não aparece no Instagram (o link `/p/<código>/` não traz o número) e o post só surgia no Jarvis depois do primeiro "I want". A publicação acontece no ClickUp, que o dono já ligou à Página e ao Instagram. O Alfred não publica e não precisa saber do ClickUp: basta ler o que foi publicado, venha de onde vier.

## Decisão

1. **Quem publica.** O ClickUp (ou o Business Suite, ou o celular). O Alfred **não** publica e **não** chama o ClickUp.
2. **Leitura.** O agendador lê os posts recentes com um token **só de leitura** da Página (`META_PAGE_TOKEN_READ`, slot `meta_social.page_token_read`, só `scheduler`; permissões `instagram_basic`, `pages_show_list`, `pages_read_engagement`). O token de envio continua só no executor (INV-001). Chamadas (Graph API v26.0, INV-007):
   - `GET {ig}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp`;
   - `GET {página}/published_posts?fields=id,message,permalink_url,created_time,status_type`.
3. **Quando.** A cada `posts.sync_every_minutes` de `knowledge/ops/social.yaml` (30 min, deslocado `sync_minute_offset`), ao subir o agendador, quando o dono toca "Atualizar agora" (`POST /api/social/posts/refresh` → `social.posts.sync_requested`; repetido em 30 s não pede outra) e quando chega um "I want" num post que a lista ainda não tem.
4. **O que é guardado.** `social_posts`: id, plataforma, link público (só https do Instagram ou do Facebook), começo da legenda (até 200 caracteres, sem caracteres invisíveis), tipo e data. Nunca apagada (INV-006). A legenda é dado de fora (INV-004): só é **mostrada** ao dono, nenhum agente lê.
5. **Ledger.** `social.posts.synced` quando há post novo ou quando o dono pediu (a leitura de rotina sem novidade não polui o Ledger). Falha da Meta: `health.degraded` (componente `meta-posts`), um por dia; nada mais acontece (INV-011).
6. **Tela.** Jarvis → Social → "Posts publicados": cada post com plataforma, tipo, data, legenda, "Abrir", contagem de "I want" e a escolha do produto (só ativos) + "Ligar". Ligar continua sendo a aprovação (ADR-073 §4). O id colado vira reserva ("Post fora da lista?").

## Consequências

- O dono não procura id: publica no ClickUp, abre Social, escolhe o produto.
- Mais um token para colar (de leitura). Sem ele a lista fica desligada e a tela diz onde colar; o resto da ADR-073 segue funcionando.
- Até 30 min de atraso para o post aparecer sozinho (ou "Atualizar agora").

## Reversão

Apagar o token de leitura em Conexões desliga a leitura (`meta_social_posts` = off). A migração `0048` desce sem perda para o resto do M15 (a tabela `social_posts` só guarda o que a Meta já mostra).
