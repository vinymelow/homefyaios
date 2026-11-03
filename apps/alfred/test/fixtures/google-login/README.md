# Fixtures do login Google (INV-007)

Respostas do Google OIDC usadas pelo teste de contrato (`test/connectors/google-login.contract.test.ts`).

- `discovery.json`: o documento de descoberta de `https://accounts.google.com/.well-known/openid-configuration`, **escrito a partir do formato
  publicado pelo Google**. **Não é uma captura do Google real**: a sandbox em que isto foi construído não alcança o Google. A primeira conferência
  real é o "Testar conexão" da ficha "Login Google" em Conexões, na VPS.
- `jwks.json`: o formato do conjunto de chaves (`https://www.googleapis.com/oauth2/v3/certs`) com chaves de TESTE (módulos sem relação com nenhuma
  chave do Google). Serve só para provar que o leitor entende a forma (`kty`, `kid`, `alg`, `n`, `e`).
- `token-response.json`: a forma da resposta do endpoint de token (`id_token` é um texto de exemplo, sem valor).
- `token-invalid-client.json` e `token-invalid-grant.json`: as duas respostas de erro que o "Testar conexão" distingue.

Se o Google mudar um endereço ou o formato, o teste de contrato acusa e o "Testar conexão" diz que "o Google mudou os endereços do login".
