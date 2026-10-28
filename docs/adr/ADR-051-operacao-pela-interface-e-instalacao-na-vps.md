# ADR-051 — Operação só pela interface e instalação na VPS do dono (M11)

- **Status:** Aceita
- **Origem:** Decisão do dono em 28/10/2026 (G-184): "conexão da VPS e das credenciais, tudo tem que ser dentro da interface; nada pode ser no back-end"; a VPS dele é um plano **KVM 2** (Hostinger: 2 vCPU, 8 GB de RAM, 100 GB NVMe). ADR-021 (deploy e saúde), ADR-045 (credenciais pelo Painel), ADR-050, INV-008, INV-011.
- **Data:** 2026-10-28

## Contexto

A Especificação §17 prevê deploy por Docker Compose numa VPS (4 vCPU, 8 GB, 160 GB) com Caddy e Tailscale, segredos de bootstrap em `infra/secrets/*.env` e atualização por comando. O dono quer configurar e trocar tudo (credenciais, logins, atualizações) pela interface, sem terminal.

## Decisão

1. **Uma única vez no terminal: a instalação.** Um sistema precisa estar rodando para ter interface; por isso o primeiro passo é um comando de instalação na VPS (`infra/install.sh`): instala Docker, baixa as imagens já construídas no CI (a VPS não compila nada), gera a chave-mestra do cofre e os segredos locais aleatórios, sobe a pilha e o HTTPS no domínio do dono, e imprime o link do primeiro acesso. O agente de código conduz esse passo com o dono, que só cola o comando.
2. **Depois, tudo pela interface:**
   - **Credenciais e logins:** tela Conexões (ADR-045), incluindo a Dreamina (ADR-050). `infra/secrets/*.env` fica só como reserva de bootstrap.
   - **Primeiro acesso:** criar a passkey no celular e no notebook pelo link de convite único.
   - **Atualizar o sistema:** tela Ajustes → "Atualizar", que baixa as imagens novas, faz backup do banco, sobe a versão nova e volta à anterior se a checagem de saúde falhar. Exige passkey recente e fica no Ledger.
   - **Saúde e recursos:** CPU, memória e disco da VPS, o último backup e o estado de cada processo na tela Ajustes.
3. **KVM 2 serve para começar**, abaixo do previsto (4 vCPU, 160 GB): as imagens vêm prontas do CI, os vídeos ficam no R2 e não no disco, e a pilha roda com limites de memória por processo. A tela de saúde avisa quando a CPU ou o disco passam de 80% por mais de uma hora; aí a recomendação é subir para o KVM 4.

## Consequências

- Novo no M11: `infra/install.sh` (idempotente), a publicação das imagens no registro do GitHub pelo CI, o serviço de atualização (`alfred-updater`, sem acesso a credencial de loja ou de anúncio), a tela de saúde e o convite de primeiro acesso.
- O `alfred-updater` precisa do socket do Docker; ele fica isolado, sem rede para fora além do registro de imagens, e só aceita a ordem "atualizar para a versão X" vinda da API com aprovação registrada.
- **Não está provado até a VPS:** o consumo real em 2 vCPU com o Next.js e os agentes rodando juntos.
- **Reversão:** atualizar pela linha de comando continua possível (`infra/update.sh`).

## Alternativas descartadas

- **Instalar pela interface.** Não há interface antes da instalação.
- **Compilar na VPS.** Em 2 vCPU leva muito tempo e pode derrubar o sistema que está no ar; as imagens vêm do CI.
- **Painel de hospedagem de terceiros (Coolify, Portainer).** Mais uma superfície com acesso total ao servidor e às credenciais.
