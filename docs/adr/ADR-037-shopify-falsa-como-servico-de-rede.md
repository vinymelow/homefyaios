# ADR-037 — A Shopify falsa como serviço de rede

- **Status:** Proposta
- **Origem:** Especificação §15.2, §19.1; INV-007, INV-013; ADR-036 (executor); RECONCILIATION G-68
- **Data:** 2026-10-11

## Contexto

No M1 a Shopify falsa é um objeto **dentro do processo** que a usa: o `alfred-scheduler` lê dela, e os testes mexem no estado direto. Com o M3 existem três processos com a loja na mão (o scheduler lê, o executor lê e escreve, e o dono edita "no admin"), e um estado em memória por processo mostra mentira: o executor publicaria numa cópia e o scheduler continuaria vendo a página vazia, então o espelho, o contador de "sem HTML" do Pipeline e a reconciliação noturna discordariam do que o executor acabou de fazer. Quem testa fica sem poder afirmar a coisa que mais importa no M3: **o que o executor escreveu é o que o resto do sistema passa a ver**.

A loja real é um serviço externo compartilhado; a falsa precisa ter a mesma natureza.

## Decisão

Proposta:

1. **Um processo, uma loja.** `main.fake-shopify.ts` hospeda a `FakeShopifyServer` (a mesma que os testes usam em processo, com o mesmo schema, o mesmo controle de custo e o mesmo cabeçalho de token) atrás de HTTP, em `POST /admin/api/<versão>/graphql.json`. Quem fala com ela é o **mesmo** leitor e o **mesmo** conector de escrita do modo real, com um `fetch` que troca só o destino (`SHOPIFY_FAKE_URL`). A fábrica de conectores escolhe: modo `real` → a loja; modo `fake` com `SHOPIFY_FAKE_URL` → a loja falsa de rede; modo `fake` sem a variável → a loja falsa em processo (os testes de unidade e de integração continuam como estão).
2. **Só em desenvolvimento e teste (INV-013).** `SHOPIFY_FAKE_URL` é recusada pela configuração com `CONNECTORS_MODE=real`, e só aceita endereço `http` de rede interna (`localhost` ou o nome de um serviço do Compose). O serviço não existe em `infra/compose.prod.yml`. A imagem é a mesma do Alfred (o empacotador já gera um arquivo por `main.*.ts`); o que a mantém fora de produção é o Compose e a configuração, não a ausência do código.
3. **Duas credenciais, como na loja de verdade (Q-06).** A falsa conhece um token de **leitura** e um de **escrita** (valores fixos de fixture, claramente falsos); o de leitura enxerga só `read_*` e tem a mutação recusada (`ACCESS_DENIED`), como a Shopify faz. Isso prova que o leitor nunca escreve e que a escrita exige o outro app.
4. **Mutação executada de verdade.** O SDL ganha `productUpdate` (entrada com `id`, `descriptionHtml`, `seo`, `tags`, `status`, `title`; saída com `product` e `userErrors`), executada pelo graphql-js sobre a loja em memória; avança `updatedAt`; devolve `userErrors` para entrada inválida (por exemplo HTML acima do limite). Faltas injetáveis (`Fault`) valem para a mutação (rede, 5xx, limite de custo, resposta adulterada), e o estado pode ser preparado para provar a verificação ("a loja gravou outra coisa").
5. **A loja avisa, como avisa de verdade.** Depois de uma mutação bem-sucedida, a falsa entrega o webhook `products/update` ao Alfred, assinado com HMAC-SHA256 do client secret, no corpo mínimo que a Shopify manda (`admin_graphql_api_id`, `updated_at`). Assim o espelho do catálogo é corrigido **pelo caminho de produção** (webhook → Ledger → despachante → sincronizador → leitura da loja), e o Pipeline mostra o produto com HTML sem nenhum código de teste no meio. A entrega é opcional (`FAKE_SHOPIFY_WEBHOOK_URL` e `FAKE_SHOPIFY_WEBHOOK_SECRET`) e nunca bloqueia a resposta da mutação.
6. **Observável por quem testa.** `GET /__fake/requests` devolve o registro de tudo o que a loja recebeu (nome da operação, tipo, token usado sem o valor); `GET /__fake/products/:id` devolve o produto como está; `POST /__fake/products/:id` edita como se alguém tivesse mexido no admin (para provar a deriva, ADR-036 ponto 7). Estas rotas existem **somente** neste serviço (nunca no `alfred-api`) e aceitam só conexões de dentro da rede do Compose.

## Consequências

- O e2e do M3 prova o que importa: publicar muda o que o scheduler lê, o espelho muda sozinho pelo webhook, "nenhum arquivo de tema alterado" é uma afirmação sobre o registro de requisições da loja (só `productUpdate`), e reverter devolve o `contentHash` do snapshot, lido por outro processo.
- A pilha de ponta a ponta ganha um processo (nativa e Compose). As fakes dos marcos seguintes (Meta, Evolution, Ultravox, vídeo; §15.2) podem morar no mesmo serviço, em outros caminhos, sem mudar o desenho.
- A falsa em processo continua sendo a base dos testes de unidade, de contrato e de integração (rápidos, sem rede); o serviço de rede é coberto por um teste próprio (o mesmo contrato de leitura, agora por HTTP) para que as duas não divirjam.
- Custo: a falsa de rede não reproduz latência nem falhas reais da Shopify além das injetadas. O comportamento real (normalização de HTML, limites, `userErrors` de verdade) só se confirma na dev store do T-302, portão do dono.
