# ADR-053 — Tudo pelo Conexões: configurações no cofre, boot degradado e recarga sem reiniciar

- **Status:** Aceita
- **Origem:** Decisão do dono (G-184, ADR-051 ponto 2: "nada no terminal depois da instalação") e resposta à Q-22 (b) em 29/10/2026: trazer para a tela o que a G-187 deixou no terminal (client secret da Shopify, Evolution, R2, conta da Meta, healthchecks.io) e acabar com o "reiniciando" da tela Saúde. ADR-045, ADR-051, ADR-052, INV-001, INV-008, INV-011. ROADMAP T-1118.
- **Data:** 2026-10-29

## Contexto

Depois do `install.sh`, quatro coisas ainda pediam o terminal: o client secret do app da Shopify (sem ele os webhooks são recusados), o endereço, a instância e o número da Evolution, o endereço, o bucket e as chaves de leitura do R2, e a conta da Meta. E, sem as credenciais, o executor, o agendador e os agentes caíam no boot e o Docker os reiniciava sem parar ("reiniciando" na tela Saúde). Girar uma chave também derrubava o processo (o vigia do cofre da ADR-045 encerrava para o supervisor subir de novo).

## Decisão

1. **Configuração também mora no cofre.** O catálogo (`CREDENTIAL_SLOTS`) ganha campos que não são segredo, marcados `secret: false` (domínio da loja, endereço e instância da Evolution, o número do dono, endereço e bucket do R2, conta da Meta), com formato conferido na gravação (`pattern`, `minLength`) e um exemplo. O valor continua sem voltar à tela (só os 4 últimos caracteres), cifrado para cada processo que o usa, com versão, teste, giro e revogação como qualquer credencial. A variável de ambiente segue como reserva (ADR-045 ponto 7).
2. **A API lê uma lista fechada maior (amplia a ADR-052).** `API_READABLE_SLOTS`: a chave da Ultravox, o client secret e o domínio da Shopify (conferir a assinatura dos webhooks), o número do dono (só ele dá ordens pelo WhatsApp) e o endereço, o bucket e as chaves de LEITURA do R2 (o proxy do vídeo). Nunca credencial de escrita (INV-001); o banco repete a lista (`credential_api_reads_only_listed`, migração 0036). O R2 tem dois pares de chaves: escrita só no executor, leitura só na API.
3. **Boot degradado, nunca laço de reinício.** Falta de credencial ou configuração de uma plataforma não derruba processo nenhum: a integração fica **desligada** (INV-011) e o processo sobe. O que segue fatal é o que só o instalador gera (banco, sessão, chaves do cofre) e erro de montagem (variável de escrita no processo errado, modo de conector proibido). Cada processo grava o estado de cada integração (`process_integrations`: ligada ou não, o que falta, a frase do motivo, quando subiu e quando recarregou) por uma função que só aceita o papel do próprio processo; a tela Saúde e o `/readyz` da API mostram. Desligada quer dizer: o X1 não escreve na loja (a proposta liberada espera, como o X2 sem conta), o X3 não envia (a mensagem espera na caixa de saída), o X5 não gera sem armazenamento, o agendador não sincroniza, os agentes não rodam sem a chave da Anthropic, os webhooks da Shopify sem o client secret seguem **recusados** (401, correto).
4. **Recarga sem reiniciar.** O vigia do cofre, ao ver que o cofre mudou para o processo, faz a recarga **dentro do mesmo processo**: para com graça o que estava rodando (filas, varreduras, servidor), relê o cofre e sobe de novo com a configuração nova. O contêiner não reinicia; a tela mostra "recarregou às HH:MM". `VAULT_ON_CHANGE=reload` é o padrão (`exit` e `log` continuam para quem quiser). O intervalo do vigia é `VAULT_WATCH_SECONDS` (padrão 15).
5. **O webhook da Evolution sem terminal.** O segredo do cabeçalho `X-Evolution-Secret` é de instalação (gerado na VPS, como a sessão) e vai também ao executor, com o endereço público. Quando a Evolution está conectada, o executor registra o webhook na instância **só se ela não tem webhook ou já aponta para nós**; se aponta para outro lugar, não troca (nunca desfaz o que o dono configurou) e a tela diz o que fazer. O registro vai ao Ledger (`channel.webhook_registered`, sem o segredo).
6. **O instalador pergunta só o que sobe a interface:** o domínio, a Tailscale e o token de leitura do GHCR (o e-mail do HTTPS fica opcional). Loja, WhatsApp, R2, Meta e healthchecks.io vão para Conexões.
7. **Teste de ponta a ponta sem plataforma real.** `CONNECTIONS_REQUIRED=1` (só com conectores falsos) faz cada integração exigir a sua credencial como na produção, ainda falando com os serviços falsos: é como o e2e prova "pilha nova sem credencial → tudo saudável e desligado → credencial na tela → integração liga sem reiniciar".

## Consequências

- O dono instala com um comando e configura todo o resto pela tela; nenhum processo fica em laço de reinício.
- A API passa a abrir mais campos, todos de leitura ou verificação; a exposição continua sem loja, anúncio ou dinheiro.
- Recarregar a API fecha a porta por um instante (o Jarvis reconecta sozinho, como numa queda de rede).
- **Reversão:** `VAULT_ON_CHANGE=exit` volta ao comportamento anterior; a migração 0036 desfaz a tabela e a lista (falha de propósito se a API já guardou um dos campos novos: nada se apaga do cofre); as variáveis de ambiente seguem valendo como reserva.

## Alternativas descartadas

- **Reiniciar o contêiner a cada credencial.** Funciona, mas mostra "reiniciando" e perde trabalho em andamento sem necessidade.
- **Configuração em tabela de parâmetros fora do cofre.** Duplicaria o caminho de gravação, versão, Ledger e revogação que o cofre já tem.
- **Trocar o webhook da Evolution sempre.** Desfaria um webhook que o dono pode usar para outra coisa (INV-006: nunca apagar automaticamente).
