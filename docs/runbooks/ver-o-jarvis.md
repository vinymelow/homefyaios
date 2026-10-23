# Ver o Jarvis no seu computador

Para quem quer abrir o sistema e conversar com ele antes de conectar qualquer conta real. Tudo roda com contas de mentira: nada é publicado, enviado ou cobrado.

## O que você precisa
- Docker Desktop instalado e aberto.
- Node 24 e pnpm 10.

## Subir (uma vez)
```bash
pnpm install
pnpm infra:init     # cria os segredos locais (ficam só no seu computador)
pnpm infra:up       # sobe tudo; a primeira vez demora alguns minutos
```
Quando terminar, abra **http://localhost:3000**.

## Primeiro acesso
Em outro terminal, gere o código de uso único (vale 15 minutos):
```bash
docker compose -f infra/compose.yml -f infra/compose.fake.yml -f infra/compose.local.yml exec alfred-api node dist/cli.js bootstrap
```
Cole o código na tela e registre a passkey (Touch ID, Windows Hello ou chave de segurança).

## O que dá para fazer
- **Núcleo:** o estado da operação, o anel e o kill switch.
- **Novo produto:** cole um link de fornecedor. Os agentes (de mentira) trabalham e abrem um cartão em **Decisões**.
- **E-mail:** peça o rascunho de cada fluxo, copie assunto e corpo, marque "colei no Klaviyo".
- **Voz e conversa:** o botão de voz (precisa de um teto de minutos definido por você) e a gaveta de conversa do WhatsApp.
- **Conexões:** onde as chaves reais entram, **só no fim**.

## Só quer ver as telas?
Sem Docker, numa máquina de desenvolvimento com Postgres:
```bash
TEST_DATABASE_URL=postgres://USUARIO:SENHA@127.0.0.1:5432/postgres pnpm --filter @homefy/e2e preview
```
Isso cria dados de exemplo e salva uma foto de cada tela em `docs/preview/`.

## Parar
```bash
pnpm infra:down
```
