# ADR-058 — Shopify: token por Client ID + Client secret (client credentials), renovado pelo Alfred

- **Status:** Aceita
- **Origem:** RECONCILIATION Q-27 (pergunta do dono em 05/11/2026) e delegação do dono em 10/11/2026 ("execute agora, sem minha permissão"); registro em G-198. ADR-010, ADR-037, ADR-045, ADR-052, ADR-053, Q-06; INV-001, INV-004, INV-007, INV-008, INV-011, INV-013. ROADMAP T-1119.
- **Data:** 2026-11-10

## Contexto

A tela Conexões pedia **tokens fixos** da Shopify (`shopify.token_read`, `shopify.token_write`). Desde 01/01/2026 só se criam apps pelo Dev Dashboard, e esses apps não mostram um token fixo da Admin API: o dono tem um **Client ID** e um **Client secret**. A documentação da Shopify descreve a troca (concessão *client credentials*): `POST https://{loja}.myshopify.com/admin/oauth/access_token` com `grant_type=client_credentials`, `client_id` e `client_secret`; a resposta traz `access_token`, `scope` e `expires_in` (86399 s, 24 h) e **não traz refresh token**; renovar é repetir o pedido; só funciona quando o app e a loja são da **mesma organização**. O código não tinha essa troca: um token de 24 h colado no cofre parava de valer no dia seguinte.

## Decisão

1. **Dois modos por app.** Cada app da Shopify se conecta de UM de dois modos: (a) **token fixo** (app personalizado antigo; o comportamento de antes, sem mudança) ou (b) **Client ID + Client secret**, com o Alfred trocando os dois por um token e renovando sozinho. Com os dois modos no cofre, **vale o (b)** (ele se renova) e a ficha da integração diz isso.
2. **Os dois apps continuam** (Q-06, INV-001): leitura (`read_products`, `read_inventory`, `read_orders`, `read_themes`) e escrita (só `write_products`). As conferências de execução valem igual para o token obtido na troca: o leitor recusa qualquer escopo de escrita; o escritor exige `write_products` e recusa qualquer outro de escrita; leitura e escrita não podem ser o mesmo app (tokens fixos iguais, ou Client IDs/secrets iguais).
3. **Campos do cofre.** `shopify.client_secret` passa a ser o secret do app de **leitura**, lido por `api` (webhooks, como antes), `scheduler` e `executor`. Novos: `shopify.client_id` (não é segredo; `scheduler`, `executor`), `shopify.write_client_id` (não é segredo; `executor`) e `shopify.write_client_secret` (segredo de escrita; só `executor`). **Nenhum campo da Shopify é lido pelo processo dos agentes.**
4. **O token obtido vive só na memória do processo.** Nunca no banco, no cofre, em log, no Ledger nem em resposta da API (INV-008). Não existe campo para ele.
5. **Provedor de token** (`apps/alfred/src/connectors/shopify/token.ts`): guarda o token em memória, faz uma troca por vez (chamadas simultâneas esperam a mesma), renova quando faltam menos de 10 minutos e refaz a troca quando invalidado. Destino fixo (a loja configurada, `https`, sem redirecionamento, com prazo); pedido e resposta validados com zod; erros classificados (`oauth_invalid_client`, `oauth_shop_not_permitted`, `oauth_network`, `oauth_unavailable`, `oauth_bad_response`, `oauth_shop_not_found`, `oauth_refused`) sem repetir o secret, o token nem o texto da Shopify.
6. **Um caminho HTTP só** (`ShopifyCaller`): o cabeçalho do token é posto a cada chamada a partir do provedor; num HTTP 401 o provedor é invalidado e a chamada é repetida **uma** vez. Leitor (agendador) e escritor (executor) usam o mesmo caminho.
7. **"Testar conexão"** no modo (b) faz a troca e a mesma leitura de loja e escopos; as frases são curtas, em português, com o próximo passo.
8. **Falsos e testes** (INV-013, INV-007): a Shopify falsa atende `/admin/oauth/access_token` (Client IDs e secrets de fixture para os dois apps, validade configurável, erros); fixtures de contrato escritas a partir da documentação.
9. **A tela** (Conexões → Shopify) explica os dois apps, os escopos, onde está cada valor e os dois modos, a partir do catálogo (`group` por campo e `CREDENTIAL_SERVICE_GUIDES`). Continua só de escrita.

## Consequências

- O dono conecta um app novo do Dev Dashboard colando Client ID + Client secret; não há token para girar à mão.
- O `shopify.client_secret` já salvo **antes** desta versão foi cifrado só para a API. Para chegar ao agendador e ao executor o dono precisa **salvar de novo** (a ficha da integração avisa). Não há recifragem automática: a API não reescreve o cofre por conta própria.
- O agendador e o executor passam a guardar em memória o Client secret do app de leitura (credencial de leitura). O secret do app de escrita só existe no executor.
- **Sem migração.** O banco já impõe o que importa (escrita só para o executor; lista fechada da API, onde `shopify.client_secret` já estava). A regra "nenhum campo da Shopify para os agentes" fica no catálogo, com teste; levá-la ao banco pede a migração 0043, que só pode entrar depois da 0041 e da 0042 (o executor de migrações recusa buraco na numeração). Ver G-198.

## O que NÃO está provado

- **Nenhuma chamada real foi feita.** O ambiente de construção não alcança `shopify.dev` nem a loja. A forma do pedido e da resposta vem da documentação; as fixtures dizem isso.
- Os **corpos e status de erro** da troca (`invalid_client`, `shop_not_permitted`) são suposições a partir da documentação e do OAuth 2.0. Se a Shopify responder outro código, o Alfred mostra a recusa genérica (nada vaza, nada liga) e o classificador precisa de ajuste.
- **Mesma organização:** se o app e a loja não forem da mesma organização, a troca é recusada e este modo não serve; resta o token fixo de um app antigo ou outra decisão (o fluxo de autorização por código, caminho (c) da Q-27, não foi construído).
- As telas do Dev Dashboard (onde ficam Client ID, Client secret e escopos) não foram conferidas.
- A validade real (24 h) e o comportamento de um token antigo depois de uma nova troca não foram observados; o Alfred não depende disso (renova antes de vencer e refaz a troca num 401).

## Reversão

- Voltar ao token fixo: salvar `shopify.token_read` / `shopify.token_write` e **revogar** `shopify.client_id` (leitura) ou `shopify.write_client_id` (escrita) em Conexões; o processo recarrega sozinho (ADR-053).
- Reverter o código: nenhum dado a desfazer (sem migração; nada do token foi gravado). Os campos novos ficam no cofre sem leitor; `shopify.client_secret` volta a ser lido só pela API.

## Alternativas descartadas

- **Guardar o token obtido no cofre ou no banco.** Criaria um segredo de 24 h em repouso e um caminho de escrita no cofre fora da tela do dono.
- **Fluxo de autorização por código (token offline).** Mais passos para o dono e uma rota pública nova; fica como saída se a regra da mesma organização barrar a loja.
- **Um app só com os dois escopos.** Quebra a Q-06: o token de leitura do agendador passaria a escrever (INV-001).
- **A API recifrar sozinha o client secret antigo para os novos leitores.** A API passaria a reescrever o cofre sem ato do dono; salvar de novo é um passo e fica no Ledger.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
