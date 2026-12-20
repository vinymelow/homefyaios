# Estudo: comentário → direct com o link do produto (Instagram e Facebook)

Pedido do dono, 20/12/2026: quem comenta a palavra-chave num vídeo recebe no direct o link **do produto daquele vídeo**, no Instagram e no Facebook, rodando na nossa VPS. Este estudo é pesquisa de mercado. **Não há código, ADR nem marco ainda.**

## 1. Resumo

- **Já existe open source para isso, e muito.** São mais de 15 projetos no GitHub, quase todos de 2026, todos sobre a API oficial da Meta ("resposta privada").
- **Nenhum serve inteiro para nós.** A maioria é só Instagram, roda em Vercel ou Cloudflare (não na VPS) e traz muita coisa de que não precisamos: construtor visual de fluxos, IA, disparos em massa, várias contas.
- **O que precisamos é pequeno** e cabe no Alfred: um webhook, uma tabela "post → produto", um executor que manda a DM e eventos no Ledger.
- **Nossa vantagem:** o Alfred já sabe qual anúncio é de qual produto (X2, `ad_entities`). Comentário em anúncio pode achar o produto **sozinho**. Nenhum projeto de fora faz isso.
- **Recomendação:** construir o nosso, pequeno, **copiando ideias e não código** (há projetos com licença AGPL).

## 2. O que existe (GitHub, estrelas em 20/12/2026)

| Projeto | ★ | Como roda | IG | FB | Licença | O que tem de bom para nós | Por que não serve inteiro |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [openreply](https://github.com/diwennee/openreply) | 3.865 | Next.js + Postgres + Redis/BullMQ; Vercel + worker (tem Dockerfile) | Sim | Não informa | MIT | Fila sob o limite da Meta (750 respostas/h), links rastreados com cliques, resposta pública opcional, botões | Só Instagram; banco e painel próprios, fora do Ledger; o patrocinador (Zernio, pago) aparece como atalho |
| [ChatbotX](https://github.com/ChatbotXIO/ChatbotX) | 1.434 | Node 24 + Next.js + Postgres + Redis; Docker Compose | Sim | Sim | MIT na edição comunitária, comercial no resto | Comentário→DM no IG e no FB, links com UTM | É um "ManyChat inteiro": omnicanal, IA, pagamentos. Grande demais |
| [fewchat](https://github.com/jasonc00person/fewchat) | 377 | Cloudflare Workers + D1 | Sim | Não informa | MIT | Regra por post, "todo post" ou "o próximo que eu publicar"; diz que conta própria não precisa de App Review | Cloudflare pago, não VPS; só Instagram |
| [zernflow](https://github.com/zernio-dev/zernflow) | 271 | Next.js + Supabase | Sim | Sim | MIT | Nó de resposta privada e de resposta pública | **Depende da API paga da Zernio** para falar com a Meta |
| [brightbean-chat](https://github.com/brightbeanxyz/brightbean-chat) | 108 | Django + Postgres; Docker Compose na VPS com Caddy | Sim | Sim | **AGPL-3.0** | Lista as permissões certas; credenciais cifradas; assinatura do webhook conferida | Plataforma de fluxos completa; AGPL impede copiar código para dentro do nosso |
| [hushreply](https://github.com/lakpriya1s/hushreply) | 5 | Cloudflare Workers + KV | Sim | Sim | **AGPL-3.0** | O mais parecido com a nossa necessidade: regras por post e por plataforma; **não responde duas vezes o mesmo comentário**; **"resposta honesta"** (só responde em público se a DM saiu); modo de teste (DRY_RUN) | Cloudflare; sem banco de verdade; AGPL |
| [instagram-dm-automation](https://github.com/ElAmir-Mansour/instagram-dm-automation) | 0 | Express + Postgres (fila em tabela) | Sim | Sim | MIT | Links curtos rastreados (`/r/<código>`); webhook com assinatura errada recusado com 403 **antes** de gravar; tokens cifrados no banco | Vercel + Heroku + Actions; IA e publicação de posts que não precisamos |

Outros vistos e descartados: [insta-p8](https://github.com/ayuuxh2/insta-p8), [openinstadm](https://github.com/Xeven777/openinstadm), [opendm](https://github.com/charanjit-singh/opendm), [midichat](https://github.com/powderfirm-ship-it/midichat), [ig-comment-dm](https://github.com/CharanMN7/ig-comment-dm) (só Instagram, Vercel ou Cloudflare). O InstaMation, que apareceu na busca, dá 404.

Os números e recursos vêm dos READMEs. Não auditei o código de nenhum.

## 3. Regras da Meta que mandam no desenho

| Regra | O que muda para nós |
| --- | --- |
| **Uma** resposta privada por comentário | O link tem de ir nessa primeira mensagem |
| Até **7 dias** depois do comentário (Live: só durante a transmissão) | Comentário velho não recebe DM; fila parada mais de 7 dias perde o envio |
| Quem não segue a conta recebe em **Solicitações**, não na caixa principal | Vale avisar na resposta pública: "te mandei no direct, olha em Solicitações" |
| Mensagem nova só se a pessoa responder (janela de 24 h) | Sem sequência automática; um envio só |
| Comentário em **anúncio** chega no webhook com `ad_id` | Dá para achar o produto pelo anúncio que o X2 criou |
| Limite de cerca de 750 respostas privadas por hora (segundo o openreply) | Precisa de fila; para o nosso volume, folga grande |
| Instagram precisa ser conta **Profissional**; o caminho pela Página pede a conta ligada à Página do Facebook | Pré-requisito do dono |
| hushreply e fewchat dizem que **conta própria funciona com Acesso Padrão, sem App Review**, com o app em modo Live | Se for verdade, cai o maior atraso que citei antes. **Não confirmado:** o site de desenvolvedores da Meta está bloqueado neste ambiente |

Permissões, segundo o brightbean-chat:
- **Instagram (login do Instagram):** `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`.
- **Facebook (Página):** `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_manage_engagement`.

## 4. O que nós precisamos, e o que não precisamos

**Precisamos:**
1. Ligar **post → produto** com o mínimo de trabalho do dono (ver §5).
2. Comentário em **anúncio** achar o produto sozinho, pelo `ad_id`.
3. Palavra-chave por post, com um padrão. O texto é normalizado: maiúsculas, acentos, pontuação e emojis não contam.
4. Uma DM com o link do produto e UTM por post (`utm_source=instagram|facebook&utm_medium=dm&utm_content=<post>`), para o painel ver quanto cada vídeo vendeu.
5. Resposta pública opcional, **só se a DM saiu** (ideia do hushreply).
6. Nunca responder duas vezes o mesmo comentário (único por `comment_id`).
7. Tudo no Ledger; o kill switch para tudo; sem resposta no prazo, nada sai (INV-011).
8. Rodar na VPS, dentro do Alfred que já está lá.

**Não precisamos agora:** construtor de fluxos, IA respondendo, disparos em massa, várias contas ou clientes, "siga para liberar o link" (atrito a mais na compra), TikTok.

## 5. Praticidade: como ligar post → produto sem trabalho

Do mais automático para o mais manual:

1. **Anúncio criado pelo X2:** automático. O `ad_id` já está em `ad_entities` com o produto.
2. **Código na legenda:** o dono escreve, por exemplo, `#glowfy` na legenda. O Alfred casa com o produto e liga sozinho.
3. **Sugestão no Jarvis:** post novo sem código. O Alfred compara a legenda com o catálogo e sugere o produto. O dono confirma com um toque, ou por voz: "Jarvis, o último reel é da Glowfy".
4. **Sem ligação:** quem comenta não recebe nada, e o Alfred avisa o dono: "reel sem produto recebeu 12 'eu quero'".

## 6. Como encaixa no Alfred (esboço, a virar ADR)

- **Webhook:** rota pública nova no `alfred.homefyshop.online`. Confere a assinatura (`X-Hub-Signature-256`) antes de gravar qualquer coisa, no molde do webhook da Shopify.
- **Dados:** a ligação post→produto numa tabela; o envio numa tabela com chave única por plataforma + `comment_id`; eventos no Ledger (nomes a definir na ADR).
- **Política (INV-002):** o dono aprova **a ligação** de cada post (um cartão, ou automático quando vem do código na legenda ou do X2). Depois as DMs saem sozinhas, porque a política permite "mandar o modelo aprovado para o link aprovado". Isso precisa estar escrito.
- **Executor:** a credencial de mensagens só existe no executor (INV-001). O texto do comentário nunca vira instrução: só se compara com a palavra-chave (INV-004).
- **Versão da Graph API fixada** e teste de contrato (INV-007). Hoje o conector `meta` usa o MCP de anúncios, não a Graph API, então isso é conector novo.
- **Primeiro em falso**, como todos os marcos: uma Meta falsa de rede que manda comentários e recebe DMs.

## 7. Riscos

- **Regras da Meta mudam.** A versão fixa e o teste de contrato pegam a mudança.
- **Spam:** comentários em massa (bots). Limite por pessoa por post.
- **Link errado** é o pior erro: post ligado ao produto errado vende outra coisa. Por isso a ligação passa pelo dono, ou vem de uma fonte que o sistema já conhece (X2 ou código na legenda).
- **Licença:** hushreply e brightbean-chat são AGPL. Usar só como referência de ideias, sem copiar código.

## 8. Decisões do dono antes da ADR

1. **Palavra-chave e idioma.** A loja vende em inglês (EUA, Canadá, Reino Unido, Austrália). "Eu quero" ou "LINK" / "I want"?
2. **Resposta pública** ligada? Com qual texto?
3. **Código na legenda** (§5.2) como regra da casa?
4. **Prioridade:** entra antes ou depois dos marcos que estão em aberto (M12, M14)?

## Fontes

- Busca no GitHub (`search/repositories`) e READMEs dos projetos da §2, lidos em 20/12/2026.
- Meta, [Private Replies (Instagram)](https://developers.facebook.com/docs/instagram-platform/private-replies/), [Comment Moderation](https://developers.facebook.com/documentation/instagram-platform/comment-moderation.md), [Webhooks de Instagram](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram): vistos só pelo resumo da busca. O site está bloqueado no ambiente, então a leitura direta fica pendente.
- [elevion.cc: como funciona comment-to-DM em 2026](https://elevion.cc/guides/instagram-comment-to-dm) (guia de terceiros).
