# ADR-073 — Comentário vira DM com o link do produto (Instagram e Facebook), pelo X6

- **Status:** Aceita
- **Origem:** pedido do dono em 20/12/2026. Quem comenta `I WANT` num Reel deve receber no direct o link do produto daquele Reel. O calendário dos 1000 Reels começou em 20/12/2026 (`docs/runbooks/calendario-reels-i-want.md`). Desenho inicial na conversa "Automação Instagram com envio de links" (20/12/2026).
- **Data:** 2026-12-20 (aceita pelo dono em 20/12/2026: "Aprovar e construir", em modo falso)
- **Marco:** M15 (tickets T-1601 a T-1612 no `docs/ROADMAP.md`)

## Contexto

- **O que existe:** o README dos Reels pede uma automação ligada e testada antes do primeiro post. Ela não existe. O dono decidiu publicar já (20/12/2026) e responder às DMs à mão até ela funcionar.
- **A palavra:** `I WANT`, a mesma em todos os posts (decisão do dono, 20/12/2026). Por isso a ligação tem de ser **post → produto**, e não palavra → produto.
- **Uma regra muda:** hoje o Alfred não tem caminho para escrever a clientes. O X3 escreve só ao dono (`IMPLEMENTATION.md` §10.4), e e-mail a clientes é do Klaviyo. Esta ADR abre o **primeiro** caminho de mensagem a cliente, estreito e com regras próprias.
- **O que a Meta permite (API de respostas privadas):**
  - Instagram e Página do Facebook têm uma API oficial que responde a um comentário com uma mensagem privada.
  - Limite: **uma** mensagem por comentário, até **7 dias** depois dele.
  - Mais mensagens só se a pessoa responder, o que abre uma janela de 24 h. Fora do escopo desta ADR.
- **Pré-requisitos do lado da Meta:**
  - Instagram como conta Profissional ligada à Página.
  - App da Meta com as permissões de mensagens e de comentários aprovadas na App Review.
  - Negócio verificado.
  - Até lá, só funciona com contas de teste.

## Decisão

1. **Caminho determinístico, sem modelo.**
   - O comentário é texto de fora: nunca vira instrução (INV-004) e nenhum agente o lê.
   - O código normaliza o texto: minúsculas, sem acentos, pontuação, espaços repetidos ou emojis.
   - Depois compara com a lista fechada de variantes em `knowledge/ops/social.yaml`. Hoje: `i want`, `i want it`, `want`, `iwant`.
   - Sem LLM o custo é zero e não há como injetar ordens.
2. **Post → produto é uma proposta aprovada pelo dono, uma vez por post (INV-002).**
   - Proposta `social.link_post`: plataforma, id do post, produto, link com UTM e palavra.
   - Vira um cartão no Jarvis, como as outras portas.
   - Aprovado o cartão, as DMs desse post saem sozinhas, dentro da política `POL-SOCIAL-001`, que o executor reavalia no instante de cada envio:
     - post ligado e ativo;
     - comentário com no máximo 7 dias;
     - teto diário de DMs;
     - kill switch desligado.
   - Post impulsionado ou anúncio tem outro id: o dono liga os dois.
   - O link vem do catálogo (o handle do produto) e a UTM segue `docs/runbooks/calendario-reels-i-want.md`. Nunca vem do comentário.
3. **Entrada pelo `alfred-api`, envio só pelo X6 no `alfred-executor` (INV-001).**
   - **Webhook:** `POST /webhooks/meta/social` confere a assinatura `X-Hub-Signature-256` (HMAC com o app secret). A verificação inicial do webhook usa um token de configuração.
   - **O que se grava do comentário:**
     - o id;
     - o id do post;
     - um hash do id de quem comentou (nunca o nome nem o @);
     - se bateu com a palavra.
   - O texto do comentário não é guardado.
   - O token da Página com permissão de mensagem fica **só** no cofre do executor (`meta_social.page_token_write`). Com permissão só de leitura, a API e o agendador não leem nem enviam nada.
4. **Idempotência e Ledger (INV-003, INV-009).**
   - A chave de cada envio é o id do comentário: **uma** DM por comentário, para sempre, mesmo que o webhook chegue duas vezes.
   - O estado é gravado antes do efeito, como no X3.
   - Eventos: `social.post.linked`, `social.comment.received`, `social.dm.sent`, `social.dm.skipped` (com o motivo), `social.reply.posted`.
   - **Reversão:** uma DM enviada não se apaga. O `rollback_ref` é `{ "kind": "none", "reason": "dm_irreversivel" }`, como na mensagem ao dono (G-77). A resposta pública ("Sent!"), se ligada, pode ser apagada: `{ "kind": "social.delete_reply", "replyId" }`.
   - Desligar a ligação de um post (`social.unlink_post`) para os envios seguintes.
5. **O padrão seguro é parar (INV-011).** Nestes casos não sai nada:
   - post sem ligação aprovada;
   - comentário com mais de 7 dias;
   - teto do dia atingido;
   - assinatura inválida;
   - resposta da Meta fora do contrato;
   - credencial ausente.

   Cada caso vira `social.dm.skipped` e um alerta ao dono quando se repete.
6. **Versão fixa e contrato (INV-007).**
   - A versão da Graph API é fixada no conector (`connectors/meta-social/`). A versão exata é conferida no T-1603, na documentação oficial, e não fica escrita aqui de memória.
   - Teste de contrato com as respostas gravadas.
   - Meta falsa de rede (`fake-meta-social`) para o modo falso (INV-013).
7. **Parâmetros fora do código** em `knowledge/ops/social.yaml`:
   - as variantes da palavra;
   - o texto da DM em inglês, com o link;
   - o texto da resposta pública e se ela está ligada;
   - o teto diário de DMs;
   - a janela de 7 dias, que nunca passa do limite da Meta.
8. **O dono vê tudo no Jarvis.**
   - Por post: comentários que bateram, DMs enviadas, puladas e o motivo.
   - Os cliques e as vendas vêm da UTM na Shopify, já lida.
   - O briefing diz quantas DMs saíram ontem e se alguma falhou.

## Notas de implementação (M15 em falso, 20/12/2026)

- **Duas políticas:** `POL-SOCIAL-001` (`social.link_post`, nível 4: sempre o cartão do dono) e `POL-SOCIAL-002` (`social.unlink_post`, nível 0: desligar só reduz o que sai). As guardas de CADA envio (ligação ativa, janela, teto do dia, credencial) são do X6, no instante do envio, com os números de `social.yaml`; o kill switch adia a fila do X6 a partir do nível 2.
- **UTM:** o dono pode dar o `utm_content` do calendário (`browfy_001`); sem ele, `<plataforma>_<id do post>`.
- **Meta falsa:** dentro do processo (como o Klaviyo falso, ADR-071). A Meta falsa de rede fica para o e2e (T-1611).
- **Versão da Graph API:** fixada no conector com `verified: false`; o modo real recusa ligar até ela ser conferida na documentação oficial (T-1612).

## Fora desta ADR

- Conversa com o cliente depois da DM (janela de 24 h), respostas por IA, outras palavras por post, TikTok.
- Ligar o post automaticamente a partir do ClickUp. Hoje o dono cola o link do post no Jarvis e escolhe o produto.

## Ponte até o M15 estar no real

Duas opções, que o dono escolhe (Q-40):

- **(a)** Responder à mão com o link da task do dia (vale desde 20/12/2026).
- **(b)** ManyChat ou ferramenta parecida como ponte paga. Os dados ficam fora do Ledger e a ponte é desligada no dia em que o X6 passar no real.

**Escolha do dono (21/12/2026): (a).** Sem ponte paga. Reabre (b) se os comentários passarem de uns 20 por dia.

## Consequências

- **Primeiro caminho para escrever a clientes.** É estreito: só em resposta a um comentário, só o link do produto do post, só dentro do limite da Meta.
- **Prazo depende da Meta:** a App Review e a verificação do negócio podem levar semanas. A construção em falso não espera por isso.
- **Mais dado pessoal:** guarda-se só o hash do id de quem comentou, por causa da deduplicação. Entra no §16.2 da Especificação.

## Reversão

- **Agora:** esta ADR é só texto.
- **Depois do código:**
  - o kill switch para o X6;
  - `social.unlink_post` desliga um post;
  - revogar `meta_social.page_token_write` no Conexões desliga tudo;
  - as migrações do M15 são reversíveis.
