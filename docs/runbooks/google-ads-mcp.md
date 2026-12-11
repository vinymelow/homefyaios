# Google Ads MCP (modo manual, só leitura)

**Pedido do dono (11/12/2026):** deixar o Google Ads pré-configurado para o chat e para o agente de anúncios.

**Fundamentos:**
- Blueprint §2: "Google entra cedo como fonte de leitura e tarde como escrita (API, executor próprio)".
- INV-001 e INV-007.
- ROADMAP §5 (G-181): na app, nada de Google Ads antes de a Meta rodar com a conta real.

## O que está ligado

| Onde | O quê | Estado |
|---|---|---|
| Claude Code (este repositório) | Servidor `google-ads` em `.mcp.json`, versão fixa `google-ads-mcp==0.0.6` | Pronto. Falta só a tua credencial |
| Agente de anúncios (A7) no Claude Code | Herda as 3 ferramentas de leitura | Pronto junto |
| App na VPS (Alfred) | Nada | Fora até o M8 (leitura) e o M10 (escrita), pela G-181 |

**Ferramentas expostas** (testado em 11/12/2026 com a config abaixo):
- `customers_list_accessible_customers`: lista as contas a que tens acesso.
- `search_search`: consultas GAQL, só leitura.
- `metadata_get_resource_metadata`: descreve os campos da API.

## Quatro travas de leitura

1. **A config de ferramentas** (`infra/mcp/google-ads-tools.readonly.yaml`):
   - desliga `labels` e `assets`, as ferramentas de escrita da 0.0.6;
   - se o arquivo faltar, o servidor **não arranca** (testado), em vez de cair no padrão com escrita.
2. **O `pnpm check:rules`:**
   - falha se a config sumir, se vier de variável de ambiente ou se ligar um namespace que não seja de leitura;
   - testes em `tools/test/agent-package.test.ts`.
3. **Usuário só de leitura no Google Ads (obrigatório):**
   - o escopo OAuth do Google Ads (`adwords`) **não tem versão só de leitura**;
   - a credencial pode escrever se a ferramenta existir;
   - por isso, entra com um usuário Google com nível de acesso **"Somente leitura"** na conta do Google Ads.
4. **Os hooks:**
   - bloqueiam escrita de agente e pedem a tua confirmação para escritas tuas;
   - lacuna: o padrão deles não reconhece `manage` (o nome de `manage_labels`);
   - hoje isso não importa, porque `labels` está desligado;
   - corrigir o hook pede o teu sim (os hooks são protegidos).

## Configurar no teu Mac (uma vez)

1. **Instalar o pipx:**
   ```bash
   brew install pipx
   pipx ensurepath
   ```
   Depois, abre um terminal novo.
2. **Criar o projeto no Google Cloud:** num projeto (novo ou existente), ativa a **Google Ads API**.
3. **Obter o developer token:**
   - Google Ads → conta de administrador (MCC) → Ferramentas → **Central de API**;
   - precisa de pelo menos acesso **Explorer** para ler contas reais.
4. **Criar o cliente OAuth:** Google Cloud → APIs e serviços → Credenciais → ID do cliente OAuth do tipo **App para computador**. Baixa o JSON.
5. **Criar o usuário só de leitura:** na conta do Google Ads, convida um e-mail com acesso **Somente leitura**. É com esse e-mail que entras no passo 6.
6. **Fazer login:**
   ```bash
   gcloud auth application-default login \
     --scopes https://www.googleapis.com/auth/adwords,https://www.googleapis.com/auth/cloud-platform \
     --client-id-file=CAMINHO/DO/client.json
   ```
   O comando imprime o caminho do arquivo de credenciais.
7. **Pôr as variáveis no `~/.zshrc`** (nunca no repositório):
   ```bash
   export GOOGLE_APPLICATION_CREDENTIALS="caminho impresso no passo 6"
   export GOOGLE_CLOUD_PROJECT="id-do-projeto"
   export GOOGLE_ADS_DEVELOPER_TOKEN="o token do passo 3"
   export GOOGLE_ADS_LOGIN_CUSTOMER_ID="id da MCC, só números (só se entras pela MCC)"
   ```
8. **Testar:** abre `claude` **na raiz do repositório** (o caminho da config é relativo a ela), roda `/mcp`, aprova o
   `google-ads` e pede "lista as contas do Google Ads que eu acesso".

**Sem as variáveis:**
- o servidor arranca, mas as chamadas falham por falta de credencial;
- os outros MCPs não são afetados.

## Escrita: só pelo executor

**Agentes leem; quem escreve é o executor.** É o desenho do projeto (INV-001 e INV-002): a credencial de escrita existe só
no processo `alfred-executor`.

**Como vai ser** (M10, aprovado na D-22, depois de a Meta provar o ciclo):
- **Não usa este MCP.** O executor chama a Google Ads API direto, num conector em `connectors/**`, com versão fixa e
  teste de contrato.
- **Só executa propostas aprovadas:** com `policy_decisions.decision = ALLOW` ou com o teu sim registrado. A política é
  reavaliada na hora da execução.
- **Cada ação:**
  - é idempotente;
  - grava `rollback_ref`;
  - grava um evento no Ledger;
  - cria o que for novo PAUSADO.
- **A credencial de escrita é outra:** outro usuário Google, com acesso padrão, guardado só nos segredos do executor.
  Nunca o mesmo login do MCP de leitura.

## Reverter

1. Apagar o bloco `google-ads` do `.mcp.json`.
2. Apagar `infra/mcp/google-ads-tools.readonly.yaml`.
3. Apagar a verificação em `tools/lib/agent-package.ts` e os testes dela.
4. No Google Ads, remover o usuário só de leitura.
