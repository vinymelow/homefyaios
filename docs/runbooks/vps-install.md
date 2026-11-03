# Instalar na VPS (uma vez só)

Fonte: ADR-051, ADR-053, `docs/IMPLEMENTATION.md` §17.6. Depois disto, tudo é pelo Jarvis.

## 1. Tenha à mão (10 min)

1. **VPS** Hostinger KVM 2, Ubuntu 24.04, com o terminal do navegador (hPanel → VPS → Terminal).
2. **DNS:** registro `A` de `alfred` (em `homefyshop.online`) → o IP da VPS.
3. **Token do GitHub** (classic, só `read:packages`): GitHub → Settings → Developer settings → Tokens (classic) → marque só `read:packages`. Copie.
4. **Tailscale:** conta criada; app no celular e no notebook; em login.tailscale.com → DNS, ligue **MagicDNS** e **HTTPS Certificates**.

Loja, WhatsApp, R2, Meta e chaves **não** entram aqui: são na tela Conexões (passo 4).

## 2. O comando (cole uma vez)

O agente de código monta com os seus dados. Formato:

```bash
curl -fsSL https://get.docker.com | sh && docker login ghcr.io -u vinymelow && docker run --rm --entrypoint cat ghcr.io/vinymelow/alfred:stable /app/infra/install.sh > /root/homefy-install.sh && bash /root/homefy-install.sh --domain alfred.homefyshop.online --ghcr-user vinymelow --email SEU@EMAIL
```

Inclua `--email SEU@EMAIL` (o Let's Encrypt avisa por ele se um certificado for vencer). Sem ele, o Caddy não sobe: ver RECONCILIATION Q-24.

## 3. O que aparece

1. `Password:` → cole o token → Enter. (Não aparece nada ao colar: é normal.)
2. Um link da Tailscale → abra e autorize a máquina.
3. Etapas `▶ …` por 5 a 10 min.
4. `✔ Pronto` e o **link de convite**.

Deu erro? Rode o mesmo comando de novo. É seguro: nada que existe é trocado.

## 4. Depois, no Jarvis (sem terminal)

1. **Celular** (Tailscale ligado): abra o link do convite → **Criar passkey**.
2. **Notebook:** no celular, Configurações → **Convidar outro aparelho** → abra o link no notebook.
3. **Conexões:** cole cada campo e toque **Testar conexão**. Ao salvar, o processo que usa o campo recarrega sozinho em segundos, **sem reiniciar**.
   - Loja: endereço `.myshopify.com`, client secret do app, token de leitura, token de escrita.
   - WhatsApp: endereço e instância da Evolution, chave, **o seu número**. O webhook da instância é registrado sozinho.
   - R2: ID da conta, bucket, par de escrita e par de **leitura** (outro token).
   - Meta: conta `act_…`, token de leitura, token de escrita.
   - Claude (Anthropic), Ultravox, Apify, WinningHunter, Kling ou Veo, Klaviyo, Dreamina, alerta de VPS (healthchecks.io).
4. **Configurações → Saúde:** cada processo aparece **saudável**. Em **Integrações**, o que falta diz "não conectado" e o campo de Conexões. Nada fica "reiniciando".
5. **Atualizar:** Configurações → **Atualizar**. Faz cópia do banco antes e volta sozinho se falhar.

## 5. Emergência (só com o agente de código)

- Atualizar pelo terminal: `bash /opt/homefy/current/infra/update.sh --version AAAA.MM.DD.N`
- Voltar à versão anterior: `bash /opt/homefy/current/infra/update.sh --rollback`
- Cópias do banco: `/opt/homefy/backups/` (uma por atualização e uma por dia). Restaurar é com o agente de código.
- Perdeu o acesso: `docker exec homefy-alfred-api-1 node dist/cli.js invite` imprime um link novo.
