# Runbook: deploy (instalar, atualizar, reverter)

> **VPS do dono (M11; ADR-051):** a instalação é o `infra/install.sh` e a atualização é pela tela Configurações → Atualizar. Siga `docs/runbooks/vps-install.md`. Este runbook fica para homologação com sops.

Quando usar: primeira instalação no VPS, atualização para um commit novo, ou volta para a versão anterior.
Fonte: `docs/IMPLEMENTATION.md` §4.4 e §17.2. Tudo aqui foi demonstrado em falso (conectores falsos, no Docker local):
o que **só você** consegue conferir está marcado com **[dono]**.

## 0. Antes de começar **[dono]**

- **O repositório precisa estar privado** (`docs/RECONCILIATION.md`, Q-01). Os documentos têm dados da loja, e o GHCR
  herda a visibilidade do repositório.
- VPS com 4 vCPU, 8 GB e 160 GB, Ubuntu LTS, **Docker** com o plugin Compose e **Tailscale** instalados e logados.
- DNS público `alfred.homefyshop.online` apontando para o IP do VPS (pendência P9). O nome interno
  (`hq.<sua-tailnet>.ts.net`) vem do MagicDNS da Tailscale; ative "HTTPS Certificates" no painel da Tailscale.
- Firewall: abra só 80 e 443 para a internet. SSH fica restrito à Tailscale.
- Chave age e `.sops.yaml` (veja `infra/secrets/README.md`), e os arquivos `infra/secrets/*.env.enc` já commitados.
- Login no GHCR no VPS (token com `read:packages`): `echo $TOKEN | docker login ghcr.io -u <usuario> --password-stdin`.

## 1. Primeira instalação

```bash
git clone <repositório> homefy && cd homefy

# 1. Segredos: decifra com a chave do servidor (nunca commite os .env resultantes).
export SOPS_AGE_KEY_FILE=/etc/homefy/age-keys.txt
for f in infra/secrets/*.env.enc; do
  sops --decrypt --input-type dotenv --output-type dotenv "$f" > "${f%.enc}"; chmod 600 "${f%.enc}"
done

# 2. Imagens: a tag é o commit (CI publica ghcr.io/<dono>/alfred:<sha> e jarvis:<sha> só no main).
cat > infra/.env <<EOF2
ALFRED_IMAGE=ghcr.io/<dono>/alfred:<sha>
JARVIS_IMAGE=ghcr.io/<dono>/jarvis:<sha>
EOF2
COMPOSE="docker compose -f infra/compose.yml -f infra/compose.prod.yml"
$COMPOSE pull

# 3. Banco: migrações, filas, privilégios e senhas dos papéis (contêiner avulso, termina sozinho).
$COMPOSE up -d postgres
$COMPOSE run --rm migrate         # imprime "Migrações aplicadas: …" e "Papéis prontos: …"

# 4. Sobe tudo e espera ficar pronto.
$COMPOSE up -d
for i in $(seq 1 60); do $COMPOSE exec -T alfred-api node -e "fetch('http://127.0.0.1:3001/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" && break; sleep 1; done
```

Conferir:

1. `$COMPOSE ps`: `alfred-api`, `jarvis` e `postgres` saudáveis; `migrate` com saída 0; `alfred-scheduler`, `alfred-agents` e
   `alfred-executor` rodando. O executor (`infra/secrets/executor.env`) é o único com o token de escrita da Shopify e só sobe com os
   dois tokens distintos (`docs/runbooks/executor.md`, seção 2); a loja, o WhatsApp e a voz falsos (`fake-shopify`, `fake-evolution`, `fake-ultravox`) **não** existem aqui (WhatsApp: `docs/runbooks/whatsapp.md`; voz: `docs/runbooks/voice.md`). O `alfred-agents` usa `infra/secrets/agents.env` e, com `CONNECTORS_MODE=fake`, responde com roteiros sem
   modelo; ligar o modelo de verdade é um portão seu (`docs/runbooks/agents.md`, seção 7). **[dono]**
2. De **fora** da Tailscale: `curl -i https://alfred.homefyshop.online/api/overview` deve dar **404** (só os três
   prefixos de webhook/voz existem na internet) e `https://hq.<sua-tailnet>.ts.net` não deve nem resolver.
3. De **dentro** da Tailscale: abra `https://hq.<sua-tailnet>.ts.net`. **[dono]**
4. Primeiro acesso: `$COMPOSE exec alfred-api node dist/cli.js bootstrap` imprime o código de uso único (vale 15
   minutos). Digite no Jarvis, registre a passkey no celular e depois no notebook. **[dono]**
5. No Jarvis, suba o kill switch para "Sem escala" e desça de volta com a passkey (confirma o fluxo de ponta a ponta).
   **[dono]**
6. Healthchecks: o `alfred-scheduler` avisa a cada 5 minutos; confira no painel do healthchecks.io que o check
   ficou verde e que o aviso por e-mail/Telegram chega quando você derruba o scheduler de propósito (`$COMPOSE stop
   alfred-scheduler`). **[dono]**

## 2. Atualizar

```bash
# Mesmos passos do 1, a partir do 2: troque a tag no infra/.env, depois:
$COMPOSE pull
$COMPOSE run --rm migrate         # migrações novas, se houver (expandir e depois contrair; veja a seção 3)
$COMPOSE up -d                    # recria só o que mudou
```

O `alfred-api` e o `alfred-scheduler` recebem `SIGTERM` e encerram limpo (a API fecha os fluxos ao vivo; o Jarvis
reconecta sozinho e recupera o que perdeu pelo `Last-Event-ID`). Espere `/readyz` responder 200 por 60 segundos antes
de dar o deploy por concluído.

## 3. Reverter

Reverter é reimplantar a tag anterior:

```bash
# infra/.env com a tag anterior, depois:
$COMPOSE pull && $COMPOSE up -d
```

Isso só é seguro porque as migrações seguem **expandir e depois contrair**: nenhuma migração remove coluna, tabela ou
função que a versão anterior ainda use. Quem escreve uma migração destrutiva a divide em duas versões: primeiro o
código para de usar o objeto (deploy), e só no deploy seguinte a migração o remove. O `alfred migrate` **não** desfaz
migrações em produção (só desenvolvimento e testes usam `rollback`).

## 4. Homologação

Mesmo VPS (ou outro), projeto Compose e banco separados: `docker compose -p homefy-staging …` com
`ALFRED_HOST_PORT=3011`, `JARVIS_HOST_PORT=3010`, segredos próprios (`ALFRED_ENV=staging`, dev store da Shopify, Meta
só em leitura) e o seu Caddy (outro `PUBLIC_HOST`/`INTERNAL_HOST`). A homologação atualiza sozinha; a promoção para
produção é manual, por você.

## 5. Se algo não sobe

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `migrate` sai com 1 e lista variáveis | segredo faltando ou curto demais | corrija o `migrate.env` (a mensagem diz qual variável, nunca o valor) |
| `migrate` diz "privilégios fora da matriz" | alguém alterou o banco à mão | não suba os processos; veja o que mudou (`docs/IMPLEMENTATION.md` §5.6) |
| `alfred-api` reinicia dizendo "precisa conectar como api_rw" | `DATABASE_URL` com o papel errado | confira `api.env` |
| `alfred-api` recusa o boot por `ALLOW_TEST_INJECTION` | a rota de teste foi ligada em produção | remova a variável (INV-017) |
| Jarvis mostra "A Alfred não responde" | API caiu ou está reiniciando | `$COMPOSE logs alfred-api`; o Jarvis volta sozinho quando ela responde |
| `alfred-agents` reinicia dizendo "prompts fora do prompts.lock.json" | prompt, skill ou conhecimento mudou sem regravar o lock | `docs/runbooks/agents.md`, seção 3 (avaliar e regravar com `alfred prompts --write`) |
| `alfred-agents` reinicia dizendo que o Claude Agent SDK não está instalado | `CONNECTORS_MODE=real` numa imagem sem o SDK | volte a `fake` ou use a imagem com o SDK (`docs/runbooks/agents.md`, seção 7) |
| Passkey não funciona | `WEBAUTHN_RP_ID` diferente do domínio de `JARVIS_ORIGIN`, ou acesso por HTTP | use o endereço HTTPS da Tailscale; confira os dois valores |
| Perdeu todas as passkeys | | `$COMPOSE exec alfred-api node dist/cli.js bootstrap` gera um código de recuperação (a tela de login tem "Perdeu o acesso?") |
