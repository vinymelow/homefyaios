# Jarvis no domínio (`jarvis.homefyshop.online`)

Fonte: ADR-056, G-194, `docs/IMPLEMENTATION.md` §11.4 e §17.6. Para abrir o Jarvis em qualquer computador, sem Tailscale. A Tailscale **continua** como reserva e é por ela que você faz os passos 4 a 6.

Duas camadas: **1) Entrar com Google** (só `vinycius.m.melo@gmail.com`) e **2) a passkey** de sempre.

## Ordem (não pule)

1. **DNS.** 2. **Google.** 3. **Atualizar.** 4. **Conexões.** 5. **Ajustes.** 6. **Convite.** 7. **Usar.**

## 1. DNS (2 min)

Hostinger → Domínios → `homefyshop.online` → DNS / Registros DNS → **Adicionar registro**:

| Tipo | Nome | Aponta para | TTL |
| --- | --- | --- | --- |
| `A` | `jarvis` | `179.198.193.119` (o mesmo IP do `alfred`) | o padrão |

Confira em 5 a 30 min: `nslookup jarvis.homefyshop.online` mostra `179.198.193.119`.

**Faça isto antes de atualizar.** Sem o DNS, o Caddy não consegue o certificado e tenta de novo sozinho; o resto do sistema segue de pé.

## 2. Credencial no Google (10 min)

No computador, logado em `vinycius.m.melo@gmail.com`:

1. Abra <https://console.cloud.google.com> → crie um projeto: **Homefy Jarvis**.
2. **APIs e serviços → Tela de consentimento OAuth** (no Google novo: **Google Auth Platform**):
   - Tipo de usuário: **Externo**. Status: **Em teste** (não publique).
   - Nome do app: `Homefy Jarvis`. E-mails de suporte e do desenvolvedor: o seu Gmail.
   - **Usuários de teste → Adicionar:** `vinycius.m.melo@gmail.com`.
   - Escopos: só `openid` e `.../auth/userinfo.email` (não sensíveis).
3. **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth:**
   - Tipo de aplicativo: **Aplicativo da Web**. Nome: `Jarvis`.
   - **Origens JavaScript autorizadas:** deixe vazio.
   - **URIs de redirecionamento autorizados:** exatamente `https://jarvis.homefyshop.online/auth/google/callback`
   - **Criar.**
4. Copie os dois valores (não cole em chat nem em e-mail):
   - **ID do cliente** (termina em `.apps.googleusercontent.com`).
   - **Chave secreta do cliente** (começa com `GOCSPX-`).

## 3. Atualizar pelo Jarvis (pela Tailscale)

Jarvis → Configurações → **Atualizar**. Faz cópia do banco antes e volta sozinho se a saúde falhar. A atualização acrescenta o endereço `jarvis.homefyshop.online` sozinha (sem reinstalar).

Depois: Configurações → **Saúde**: tudo saudável.

## 4. Conexões (pela Tailscale)

Conexões → ficha **Login Google** → cole o **ID do cliente** e a **chave secreta** → **Testar conexão**.

- Deve dizer que o Google respondeu (endereços e chaves públicas conferidos).
- Ao salvar, a API recarrega sozinha em segundos.

## 5. Ajustes (pela Tailscale)

Configurações → **Acesso pelo domínio** → digite `vinycius.m.melo@gmail.com` → **Pôr na lista** → **Salvar (passkey)**. Sem e-mail na lista, **ninguém entra**. Ali também aparecem a URI para o Google Cloud (com **Copiar**) e onde cada passkey vale.

## 6. Convite da passkey do domínio (pela Tailscale)

A passkey do domínio é **outra** (a da Tailscale não vale lá).

1. Configurações → **Convidar outro aparelho**: em **Onde usar**, escolha **Domínio** e toque no botão (pede a passkey).
2. Copie o link (vale 24 h, uso único) e abra no computador que não tem Tailscale.
3. **Entrar com Google** → o convite abre → **Criar passkey**.

## 7. Usar

`https://jarvis.homefyshop.online` → **Entrar com Google** → **Entrar com a passkey**. O Google vale `access.gate_session_minutes` (padrão 8 h, em Ajustes → Limites); a passkey, como sempre.

Sair: Configurações → **Sair deste aparelho** (encerra a passkey e o Google).

## Se algo der errado

| O que você vê | O que fazer |
| --- | --- |
| "Configure o login Google em Conexões, pela Tailscale" | Passos 4 e 5. |
| "Este e-mail não pode entrar" | O Google entrou com outra conta, ou o e-mail não está em Ajustes (passo 5). |
| Google: `redirect_uri_mismatch` | A URI do passo 2.3 não é exatamente a de cima. |
| Google: "app não verificado" / acesso bloqueado | O Gmail não está em **Usuários de teste** (passo 2.2). |
| O navegador não abre o site (certificado) | O DNS (passo 1) ainda não propagou. Espere e recarregue. |
| Entra no Google, e a passkey "não existe" | Passo 6: a passkey do domínio é outra. |
| Perdeu os dois | Pela Tailscale, tudo continua igual. Sem ela: terminal da VPS (agente de código). |

## Reverter

Desligar o domínio: apague o registro DNS `jarvis` (ou peça ao agente de código para tirar `JARVIS_PUBLIC_ORIGIN`). A Tailscale não muda.

## O que NÃO foi provado até aqui

O login com o Google **de verdade**, o certificado do `jarvis` e a passkey no Chrome do Mac mini. Tudo foi testado com um Google falso. Se algo destes falhar, mande ao agente de código a frase exata que apareceu.
