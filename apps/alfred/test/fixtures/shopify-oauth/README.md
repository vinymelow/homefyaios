# Fixtures: troca de token da Shopify (client credentials)

Usadas por `test/connectors/shopify.token.test.ts` (ADR-058, G-198, INV-007).

**Escritas a partir da documentação, não capturadas.** Nenhuma chamada real à Shopify foi feita para produzi-las
(o ambiente de construção não alcança `shopify.dev` nem a loja). Os valores são de mentira.

| Arquivo                      | O que representa                                                                     | De onde vem a forma                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `client-credentials-ok.json` | Resposta 200 de `POST /admin/oauth/access_token` com `grant_type=client_credentials` | Documentação: `access_token`, `scope`, `expires_in` (86399), sem refresh token                             |
| `invalid-client.json`        | Recusa por Client ID ou secret errado                                                | Suposição: código `invalid_client` do OAuth 2.0 (RFC 6749 §5.2); o status e o texto reais não foram vistos |
| `shop-not-permitted.json`    | App e loja em organizações diferentes                                                | A documentação cita o erro `shop_not_permitted`; o status e o texto reais não foram vistos                 |

Quando houver uma resposta real (a primeira conexão do dono), substitua estes arquivos pela captura **sem o token** e
ajuste o classificador em `src/connectors/shopify/token.ts` se o código de erro for outro.
