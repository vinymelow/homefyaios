# M15 real: comentário "I WANT" vira DM com o link (T-1612)

Base: ADR-073; ROADMAP M15 (portão do §4) e T-1612; IMPLEMENTATION §10.12.
Tudo abaixo é feito **pelo dono**. O Alfred não toca a conta real até o passo 6.

**Hoje (20/12/2026):** o código passou em falso (e2e verde nas duas pilhas e na CI). O envio real continua **desligado**
(`META_SOCIAL_CONTRACT_VERIFIED = false`): toda DM real é pulada com `credential_missing`.

## 1. Contas (Meta Business Suite)

- [ ] Instagram como **conta Profissional** (Empresa ou Criador).
- [ ] Instagram **ligado à Página** do Facebook da Homefy.
- [ ] No app do Instagram: Definições → Privacidade → Mensagens → **"Permitir acesso às mensagens"** (ferramentas ligadas) ligado.
- [ ] **Negócio verificado** na Meta (Central de Segurança do Business Manager). Pode levar semanas.

## 2. App da Meta (developers.facebook.com)

- [ ] Usar o app do M6 ou criar um novo, do tipo **Empresa**, ligado ao Business da Homefy.
- [ ] Produtos: **Messenger** (com a configuração do Instagram) e **Webhooks**.
- [ ] Pedir na **App Review**, com o vídeo de demonstração (Reel → comentário → DM). Nomes [A CONFIRMAR na tela da App Review]:
  - `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`;
  - `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `pages_messaging`.
- [ ] Enquanto a App Review não sai: adicionar uma **conta de teste** (função "Testador" no app) para o primeiro post.

## 3. Webhook

- [ ] URL de retorno: `https://alfred.homefyshop.online/webhooks/meta/social` (o Caddy já publica este caminho exato).
- [ ] Token de verificação: gerar um aleatório (ex.: `openssl rand -hex 16`) e salvá-lo no Conexões **antes** de clicar em
      "Verificar e salvar" na Meta.
- [ ] Assinar os campos:
  - objeto **Instagram** → campo `comments`;
  - objeto **Página** → campo `feed`.
- [ ] Inscrever a Página no app (a Meta pede isso para entregar os eventos da Página).

## 4. Conexões no Jarvis (passkey)

| Campo no Conexões | De onde vem | Quem lê |
| --- | --- | --- |
| Instagram/Facebook (DMs) — token da Página que envia | Token **de longa duração** da Página (Graph Explorer ou Business Manager, usuário de sistema) | só o executor |
| Instagram/Facebook (DMs) — segredo do app | Painel do app → Definições → Básico → "Chave secreta do app" | só a API |
| Instagram/Facebook (DMs) — token de verificação do webhook | O mesmo do passo 3 | só a API |
| Instagram/Facebook (DMs) — ID da Página | Página → Sobre → Transparência (ou Graph Explorer `me/accounts`) | API e executor |
| Instagram/Facebook (DMs) — ID da conta do Instagram | Graph Explorer: `<page-id>?fields=instagram_business_account` | API e executor (o executor acha o id do Reel pelo link, G-243) |

Depois de salvar: nada a reiniciar (o cofre recarrega sozinho, `VAULT_ON_CHANGE=reload`, ADR-053).

## 5. Decisões do dono antes do real

- [x] **Q-40 (c):** teto de 200 DMs por dia e resposta pública "Sent!" ligada (decisão do dono, 20/12/2026).
- [x] **Q-40 (a/b) (ponte):** responder à mão até o real ligar (decisão do dono, 21/12/2026). Sem ponte paga.
      Se passar de uns 20 comentários por dia, reabrir a opção da ponte.

### Até o real: responder à mão

1. Abrir os comentários do Reel do dia. Quem escreveu "I WANT" recebe a DM.
2. DM: `Here you go! 👉 <link>`. O link com UTM está na task do dia no ClickUp.
3. Responder ao comentário: `Sent! Check your DMs 📩`.
4. Só comentários dos últimos 7 dias (limite da Meta). Uma DM por comentário.
5. Na DM vai só o link do produto do post, como o X6 fará (ADR-073).
- [x] **G-243:** o Alfred acha sozinho o id do Reel a partir do link (decisão do dono, 20/12/2026). Ao aprovar o cartão, o executor
      lê as mídias da conta (`instagram_basic`, até 200). Não achou: o cartão falha e pede o id.
- [ ] **Versão da Graph API:** a fixada é `v24.0`; a mais nova é `v27.0` (04/11/2026). Sugestão: subir para `v27.0` no mesmo PR
      que liga o real.

## 6. Ligar o real (agente de código, com o "sim" do dono)

1. Conferir a forma da chamada na documentação oficial da Meta (resposta privada: `POST /<page-id>/messages` com
   `recipient.comment_id`; resposta pública: `/<comment-id>/replies` no Instagram, `/<comment-id>/comments` na Página).
2. Uma chamada de verdade com a **conta de teste** (um comentário, uma DM).
3. PR com `META_SOCIAL_CONTRACT_VERIFIED = true` (e a versão nova), teste de contrato com a resposta gravada, "Testar conexão"
   no Conexões.
4. Primeiro post ligado com a conta de teste → depois um Reel de verdade.

**Critério de aceitação:** uma DM real chega com o link certo, e o Ledger mostra o caminho inteiro (`social.comment.received` → `social.dm.sent`).

## Desligar (a qualquer momento)

- Jarvis → Conexões → revogar o "token da Página que envia": tudo para na hora (o X6 fica sem escritor).
- Ou: desligar o post na tela Social (só aquele post).
