# ADR-052 — A API lê do cofre só a chave da Ultravox

- **Status:** Proposta
- **Origem:** ADR-051 ponto 2 ("credenciais e logins: tela Conexões"; decisão do dono em 28/10/2026, G-184) × ADR-045 ponto 3 ("o `alfred-api` nunca decifra nada") e a lacuna G-173, que já previa: "se o dono quiser [a Ultravox] pelo Painel também, é uma ADR nova (a API passaria a ter uma chave privada própria, só para esses campos)". ROADMAP T-1116.
- **Data:** 2026-10-29

## Contexto

A voz do Jarvis é criada pelo `alfred-api` (ADR-040): só ele usa a chave da Ultravox. Pela ADR-045 o cofre só entrega credenciais ao executor, aos agentes e ao agendador; a chave da Ultravox ficava no `api.env`, o que obrigava o terminal. O dono decidiu que nada fica no terminal.

## Decisão

1. A API ganha um par de chaves do cofre (`VAULT_PUBLIC_KEY_API`, `VAULT_PRIVATE_KEY_API`), como os outros leitores.
2. **Um campo só:** `ultravox.api_key` (lista fechada `API_READABLE_SLOTS` em `@homefy/contracts`). Credencial de escrita nunca (INV-001). O banco repete as duas regras (`credential_api_reads_only_listed`, migração 0035).
3. A API continua **sem privilégio no texto cifrado** da tabela: lê só as linhas endereçadas a ela, pela função `vault_sealed_for_api()`. Mesmo que a chave privada dela vaze, ela só abre o que foi cifrado para ela.
4. O "testar conexão" da Ultravox é da própria API (`GET /api/accounts/me`, só leitura), como o de cada leitor.
5. A variável `ULTRAVOX_API_KEY` fica como reserva de bootstrap; com a chave no cofre, o cofre vence; revogada, a reserva não volta (ADR-045 ponto 7).
6. Os segredos com que a API **confere** o que chega (assinatura dos webhooks da Shopify e da Evolution) seguem no ambiente (G-173); trazê-los para a tela é outra decisão (G-187, Q-22).

## Consequências

- O dono conecta, testa, gira e revoga a chave da Ultravox na tela Conexões. A API reinicia sozinha quando a chave muda (o vigia do cofre).
- A API passa a ter UMA chave privada. A exposição fica limitada a um campo de leitura (a voz), sem acesso a loja, anúncio ou dinheiro.

## Alternativas descartadas

- **Mover a criação da conversa para outro processo.** A sessão de voz é criada na requisição do Jarvis (ADR-040); passar pelo executor ou pelo agendador traria fila e atraso para a voz.
- **Dar à API leitura do texto cifrado de todo o cofre.** Desnecessário: a função devolve só o que é dela.
