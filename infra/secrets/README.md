# Segredos

Nenhum segredo vive no repositório em texto puro (INV-008). Aqui há três tipos de arquivo:

| Arquivo         | O que é                                                            | No Git?                                               |
| --------------- | ------------------------------------------------------------------ | ----------------------------------------------------- |
| `*.env.example` | Modelo, com `<placeholders>`. Documenta o que cada processo recebe | sim                                                   |
| `*.env.enc`     | O mesmo arquivo cifrado com **sops + age** (ADR-020)               | sim                                                   |
| `*.env`         | O arquivo em texto puro, usado pelo Compose                        | **nunca** (`.gitignore` e `pnpm check:rules` impedem) |

## O que cada processo recebe (IMPLEMENTATION.md §4.2)

| Arquivo         | Processo           | Recebe                                                                                             | Nunca recebe                                                   |
| --------------- | ------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `postgres.env`  | Postgres           | senha do administrador                                                                             |                                                                |
| `migrate.env`   | `alfred migrate`   | senha do administrador **e** a senha de cada papel (é quem as define)                              | tokens de plataforma                                           |
| `api.env`       | `alfred-api`       | senha do papel `api_rw`, segredo de sessão, segredos de verificação de webhook                     | credencial de escrita (`*_WRITE`), senha do administrador      |
| `scheduler.env` | `alfred-scheduler` | senha do papel `scheduler_rw`, URL do healthchecks.io, token de LEITURA da Shopify (ADR-032)       | credencial de escrita (`*_WRITE`)                              |
| `agents.env`    | `alfred-agents`    | senha do papel `agents_rw`, chave da Anthropic (só em modo real), parâmetros dos agentes (ADR-034) | credencial de escrita (`*_WRITE`), token do Meta ou do Klaviyo |
| `jarvis.env`    | Jarvis             | endereço interno da Alfred                                                                         | qualquer segredo                                               |
| `caddy.env`     | Caddy              | nomes de host e IP da Tailscale (não são segredos)                                                 |                                                                |

O arquivo do `alfred-executor` (M3) entra com o marco dele. **Só** o do executor terá
variáveis terminadas em `_WRITE` (INV-001); o teste `tools/test/infra.test.ts` e o próprio boot de cada processo recusam
o contrário.

## Local e testes

```bash
node infra/scripts/init-secrets.mjs      # gera senhas aleatórias em infra/secrets/*.env (modo 0600); não sobrescreve
docker compose -f infra/compose.yml -f infra/compose.local.yml up --build
```

Esses valores só existem na sua máquina, com `ALFRED_ENV=local` e conectores falsos. Não servem para homologação nem produção.

## Homologação e produção (sops + age)

1. **Chave.** `age-keygen -o ~/.config/sops/age/keys.txt`. Esse arquivo é a chave **privada**: fica fora do repositório
   (cofre de senhas, e uma cópia offline). Cada servidor tem uma chave própria.
2. **Configuração.** Copie `.sops.yaml.example` para `.sops.yaml` e coloque as chaves **públicas** (`age1…`) do dono e do
   servidor. (O sops casa a regra com o arquivo de **entrada**, `infra/secrets/api.env`, e não com o `.enc` de saída.)
3. **Preencher e cifrar.** Copie cada `*.env.example` para `*.env`, preencha os valores e cifre:
   `sops --encrypt --input-type dotenv --output-type dotenv infra/secrets/api.env > infra/secrets/api.env.enc`
   Depois apague o `*.env` em texto puro e faça o commit só do `*.env.enc`.
4. **No servidor** (a cada deploy, antes do `docker compose up`):
   `for f in infra/secrets/*.env.enc; do sops --decrypt --input-type dotenv --output-type dotenv "$f" > "${f%.enc}"; chmod 600 "${f%.enc}"; done`
5. **Rotação trimestral.** Troque os valores, cifre de novo e faça o deploy. Trocar `SESSION_SECRET` derruba todas as
   sessões; trocar a senha de um papel exige rodar `alfred migrate` (ele a redefine) antes de reiniciar o processo.
6. **Perdeu a chave privada?** Sem ela não há como ler o `*.env.enc`: recrie os segredos do zero (novas senhas, nova
   sessão) com outra chave. Por isso a cópia offline.

Runbook completo do deploy: `docs/runbooks/deploy.md`.
