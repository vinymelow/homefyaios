# Fixtures da Evolution API v2.3

Escritas **a partir da documentação** da v2.3 (envio de texto, estado da conexão, registro do webhook e a entrega
`MESSAGES_UPSERT`), não gravadas de uma instância de verdade: o repositório ainda não tem número de WhatsApp dedicado nem Evolution
implantada (portão do dono do M4, `docs/ROADMAP.md` §4). Todo valor é de mentira (número, ids, `apikey`).

O teste de contrato (`apps/alfred/test/connectors/evolution.contract.test.ts`) lê estes arquivos com o mesmo analisador e o mesmo
cliente que rodam em produção. Quando o dono entregar a instância, a primeira tarefa é **regravar estas fixtures com a resposta real
(sem dados pessoais)** e rodar o teste: se o formato real divergir, o teste diz onde (INV-007).
