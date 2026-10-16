# Fixtures da Ultravox (voz do Jarvis)

Escritas **a partir da documentação** da API REST da Ultravox (`POST /api/calls`, ferramentas temporárias HTTP e de cliente,
requisito de cabeçalho com `authTokens`), não gravadas de uma conta de verdade: o repositório ainda não tem chave da Ultravox
(portão do dono do M4, `docs/ROADMAP.md` §4). Todo valor é de mentira (ids, endereços, token).

- `create-call-response.json`: o que a Ultravox devolve ao criar a chamada. O Alfred só lê `callId` e `joinUrl`; o resto prova que
  campos a mais são tolerados.
- `create-call-request.json`: o corpo que o Alfred ENVIA para um conjunto reduzido de ferramentas (uma de servidor com parâmetros e
  uma de cliente). É o "golden" do conector: se a forma mudar, o teste diz.

O teste de contrato (`apps/alfred/test/connectors/ultravox.contract.test.ts`) lê estes arquivos com o mesmo construtor e o mesmo
cliente que rodam em produção. Quando o dono entregar a chave, a primeira tarefa é **criar uma chamada de verdade, gravar a resposta
(sem dados pessoais) aqui** e rodar o teste: se a forma real divergir (por exemplo o campo `maxDuration` ou o requisito de cabeçalho
`headerApiKey`), o teste diz onde (INV-007).
