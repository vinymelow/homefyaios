# Segredos

Nenhum segredo vive no repositório em texto puro (INV-008). Aqui há três tipos de arquivo:

| Arquivo         | O que é                                                            | No Git?                                               |
| --------------- | ------------------------------------------------------------------ | ----------------------------------------------------- |
| `*.env.example` | Modelo, com `<placeholders>`. Documenta o que cada processo recebe | sim                                                   |
| `*.env.enc`     | O mesmo arquivo cifrado com **sops + age** (ADR-020)               | sim                                                   |
| `*.env`         | O arquivo em texto puro, usado pelo Compose                        | **nunca** (`.gitignore` e `pnpm check:rules` impedem) |

## O que cada processo recebe (IMPLEMENTATION.md §4.2)

> **Na VPS (M11; ADR-053):** os `.env` têm só os segredos de instalação (senhas, sessão, chaves do cofre, segredo do webhook da Evolution) e os
> endereços da própria instalação. Tudo o que é de plataforma abaixo (loja, WhatsApp, R2, Meta, Anthropic, healthchecks.io…) entra pela tela
> **Conexões** e chega ao processo pelo cofre; as variáveis seguem valendo como reserva (o cofre vence). Sem elas, nenhum processo deixa de subir.

| Arquivo         | Processo           | Recebe                                                                                                                                                                                                                                                                               | Nunca recebe                                                                                  |
| --------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `postgres.env`  | Postgres           | senha do administrador                                                                                                                                                                                                                                                               |                                                                                               |
| `migrate.env`   | `alfred migrate`   | senha do administrador **e** a senha de cada papel (é quem as define)                                                                                                                                                                                                                | tokens de plataforma                                                                          |
| `api.env`       | `alfred-api`       | senha do papel `api_rw`, segredo de sessão, segredos de verificação de webhook (Shopify, Evolution), o número do dono (M4), o endereço do R2 e o token de LEITURA dele (M5, opcional)                                                                                                | credencial de escrita (`*_WRITE`), senha do administrador                                     |
| `scheduler.env` | `alfred-scheduler` | senha do papel `scheduler_rw`, URL do healthchecks.io, token de LEITURA da Shopify (ADR-032)                                                                                                                                                                                         | credencial de escrita (`*_WRITE`)                                                             |
| `agents.env`    | `alfred-agents`    | senha do papel `agents_rw`, chave da Anthropic (só em modo real), parâmetros dos agentes (ADR-034)                                                                                                                                                                                   | credencial de escrita (`*_WRITE`), token do Meta ou do Klaviyo                                |
| `executor.env`  | `alfred-executor`  | senha do papel `executor_rw`, o token de LEITURA **e** o token de ESCRITA da Shopify (apps distintos, Q-06), a chave de ESCRITA da Evolution e o número do dono (M4), as chaves de ESCRITA do provedor de vídeo e do R2 (M5, opcionais), parâmetros do laço e dos enviadores X3 e X5 | chave da Anthropic, chave da Ultravox, segredo de sessão, client secret ou segredo de webhook |
| `jarvis.env`    | Jarvis             | endereço interno da Alfred                                                                                                                                                                                                                                                           | qualquer segredo                                                                              |
| `caddy.env`     | Caddy              | nomes de host e IP da Tailscale (não são segredos)                                                                                                                                                                                                                                   |                                                                                               |

**Só** o `executor.env` tem variável terminada em `_WRITE` (INV-001): `SHOPIFY_TOKEN_WRITE`, o token do app só de escrita, e
`EVOLUTION_API_KEY_WRITE`, a chave com que o enviador X3 manda o WhatsApp, que são o que o modelo traz ligado; e, desligadas (o modelo as
deixa comentadas, e sem `VIDEO_PROVIDER` o executor sobe e se recusa a gerar), as do vídeo do M5: `KLING_API_KEY_WRITE` e
`KLING_API_SECRET_WRITE` (só a conta antiga da Kling; a plataforma nova tem uma chave só), `VEO_API_KEY_WRITE` (o Veo, uma) e o par `R2_ACCESS_KEY_WRITE` e `R2_SECRET_KEY_WRITE`
(um token do R2 só de escrita no bucket dos vídeos). O teste `tools/test/infra.test.ts` e o próprio boot de cada processo recusam o
contrário. O `api.env` recebe do R2 só um token **outro**, de leitura (`R2_ACCESS_KEY_READ`, `R2_SECRET_KEY_READ`), para o proxy do vídeo.
O gerador local **não** cria nenhuma dessas credenciais: o executor local escreve na Shopify, no WhatsApp e no provedor de vídeo falsos, e
guarda no R2 falso, que não pedem credencial de verdade. A chave da Ultravox (`ULTRAVOX_API_KEY`, a voz) é a outra exceção de quem pode
ter o quê: existe **só** no `api.env` (INV-026), e o boot dos outros processos a recusa.

Só em desenvolvimento e testes existem também `fake-shopify.env`, `fake-evolution.env`, `fake-ultravox.env`, `fake-video.env`,
`fake-r2.env`, `fake-winninghunter.env`, `fake-meta.env` e `fake-meta-social.env` (os serviços das plataformas falsas de rede: a loja, ADR-037; o WhatsApp, ADR-039; a voz, ADR-040; o provedor de vídeo e o
armazenamento dos vídeos, ADR-041 ponto 14; o WinningHunter, só de leitura, ADR-044 §4; a Meta dos anúncios, ADR-047; a Meta das DMs, ADR-073 e T-1611; `infra/compose.fake.yml`), sem modelo `.env.example` de propósito: eles nunca existem em
homologação nem produção (INV-013). O gerador local os preenche com a porta e com o que cada serviço precisa para falar com o
`alfred-api`: a loja e o WhatsApp falsos assinam o que entregam com o mesmo segredo que o `api.env` usa para conferir
(`SHOPIFY_CLIENT_SECRET`, `EVOLUTION_WEBHOOK_SECRET`), e a voz falsa recebe o endereço interno do `alfred-api` onde chama as ferramentas
de voz. O vídeo e o R2 falsos não falam com o `alfred-api` nem guardam chave: as que conferem são constantes do código deles, e quem os usa
(o `executor.env` e, só para ler, o `api.env`) recebe o endereço (`VIDEO_FAKE_URL`, `R2_ENDPOINT`). O gerador local **não** cria
`ULTRAVOX_API_KEY`, as chaves `*_WRITE` nem o `OPERATOR_WHATSAPP` (o número do dono vale o de desenvolvimento, que só a Evolution falsa
conhece).

## Local e testes

```bash
node infra/scripts/init-secrets.mjs      # gera senhas aleatórias em infra/secrets/*.env (modo 0600); não sobrescreve
docker compose -f infra/compose.yml -f infra/compose.fake.yml -f infra/compose.local.yml up --build   # ou: pnpm infra:up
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

## Cofre de credenciais do Painel (M7)

O dono conecta as contas pela tela **Conexões** do Jarvis (ADR-045). Para ligar o cofre, gere um par de chaves por processo com
`node infra/scripts/vault-keygen.mjs`: as chaves **públicas** (`VAULT_PUBLIC_KEY_*`) vão no `api.env` (só cifram) e cada chave **privada**
(`VAULT_PRIVATE_KEY_EXECUTOR`, `_AGENTS`, `_SCHEDULER`) vai só no `.env` do próprio processo. A privada do executor abre as credenciais
de escrita: guarde-a como um token de escrita (sops/age). Com a credencial no cofre ela vence a variável de ambiente; revogada, a variável
não volta a valer. Girar e revogar valem quando o processo reinicia (ele se encerra sozinho ao notar a mudança).
