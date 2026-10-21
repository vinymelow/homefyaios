# ADR-045 — Credenciais pelo Painel: formulário só de escrita e cofre cifrado (M7)

- **Status:** Aceita
- **Origem:** Pedido do dono de 21/10/2026 (conectar as contas pelo Painel e o Painel integrar sozinho) e aprovação do desenho na mesma data; RECONCILIATION Q-20; INV-001, INV-002, INV-003, INV-008, INV-011, INV-015.
- **Data:** 2026-10-21

## Contexto

Hoje as credenciais entram por `infra/secrets/*.env` (INV-008: nada no repositório, nos logs nem no front-end) e cada uma só existe no processo que a usa (INV-001: agentes com LLM nunca recebem credencial de escrita). O dono quer conectar as contas (WinningHunter, Shopify, Meta, Klaviyo, R2, provedor de vídeo, WhatsApp) por uma tela, sem editar arquivo, e que o sistema passe a usá-las sozinho.

## Decisão

1. **Formulário só de escrita.** O segredo vai da tela para a API e **nunca volta**: a tela mostra só o estado — "conectado ✓", a data, os últimos 4 caracteres mascarados e o resultado do último teste. Nenhuma rota devolve o valor; nenhum log, evento ou resposta de erro o repete (INV-008).
2. **Cofre cifrado no servidor.** A API grava o segredo cifrado (AEAD) numa tabela de cofre; a **chave-mestra fica fora do banco** (variável de ambiente do processo que decifra; em produção, o gerenciador de segredos do host). Só se grava com **passkey recente** (INV-015). Cada versão é só-acréscimo (INV-009): girar cria uma nova; revogar marca como revogada.
3. **Cada processo lê só as suas credenciais** (INV-001). A pesquisa do WinningHunter (leitura) só no `alfred-agents`; as escritas (Shopify, Meta, TikTok, Klaviyo, WhatsApp, vídeo, R2) só no `alfred-executor`. O `alfred-api` e o navegador **nunca decifram nada**: a API só cifra e grava; quem usa pede ao cofre pelo papel de banco do seu processo (privilégio por coluna, INV-021). Nenhum agente com LLM recebe credencial de escrita.
4. **"Testar conexão"** é uma chamada **só de leitura** na conta (ex.: `check_credits`, `shop { name }`), feita pelo processo dono da credencial. O resultado vai ao Ledger, sem o segredo.
5. **Girar e revogar** pelo Painel, cada ação no Ledger (`credential.connected`, `credential.tested`, `credential.rotated`, `credential.revoked`; assunto `credential`, sem o valor). Revogar derruba a integração de imediato (padrão seguro, INV-011).
6. **Integrar sozinho, sem tocar dinheiro cedo:** conectar uma conta **não liga nada**. Cada integração continua atrás do seu portão (P-05 e os de cada conta), do modo dos conectores (`CONNECTORS_MODE`, INV-013) e dos tetos do dono; o fake continua o padrão até o portão passar.
7. **`infra/secrets/*.env` continua válido** como caminho de bootstrap e de reserva (e é o único até o M7 entregar o cofre).

## Consequências

- O dono conecta e gira credenciais sem terminal; o sistema continua provando que nenhum processo errado vê uma credencial.
- Novo no M7: tabela de cofre (migração reversível), rotas `PUT/DELETE /api/credentials/:service` e `POST …/test`, eventos `credential.*`, a tela "Conexões", testes de contrato por serviço (INV-007) e teste de que nenhuma resposta, log ou evento contém o segredo (INV-008).
- Risco aceito e mitigado: o segredo transita pela API ao ser gravado; mitigado por TLS, passkey recente, nunca devolver o valor e nunca registrá-lo.
- **Não está provado até o M7:** a escolha do gerenciador da chave-mestra no host e o formato exato de cada teste de conexão.
- **Reversão:** o cofre é aditivo; desligar a tela e voltar ao `infra/secrets` devolve o estado de hoje.

## Alternativas descartadas

- **Mostrar o segredo mascarado "para conferir" com revelar.** Qualquer "revelar" é um caminho de vazamento; o dono gira em vez de reler.
- **Chave-mestra no banco.** Quem lê o banco leria tudo.
- **A API decifrar para repassar.** Quebra INV-001: a API não pode ter credencial de escrita nem de pesquisa.
- **Guardar no navegador.** Viola INV-008.
