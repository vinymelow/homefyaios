---
doc: protocolos/klaviyo.md
versao: 1 (escrita sem conector; reconfirmar tudo no próximo P0)
data: 04/12/2026
dono: Claude (mantém) · Vinycius (aprova)
revisao: quando uma receita falhar, quando o conector mudar de conta ou de versão
---

# Protocolo Klaviyo

Como o Claude lê e escreve no Klaviyo da Homefy. As receitas de flows foram usadas a 03 e 04/12/2026 (registos nos `klaviyo-ids.md` de cada flow). As de campanha **ainda não foram testadas** nesta conta. Este doc foi escrito a 04/12 sem acesso ao conector, que estava ligado a outra conta (D31).

## 1. Identidade esperada (P0)

Antes do primeiro uso em cada chat: `get_account_details`. Tem de bater:

| Campo | Esperado (lido a 03/12/2026) |
| --- | --- |
| Conta | Homefy, ID `TJT57f` |
| Moeda | USD |
| Fuso | America/Denver |
| Locale | en-US |

Se não bater: **parar**, dizer a conta lida e a esperada, não fazer mais nenhuma chamada (nem de leitura). Desde 04/12/2026, 16:13, o Vinycius avisou que o conector está ligado a outra loja: até novo P0 que passe, **nenhuma chamada ao Klaviyo** (D31).

Depois do P0 que passe, reler o estado antes de confiar na KB: flows (`get_flows`), Universal Content (`get_all_universal_content`), imagens (`get_images`), segmentos (`get_segments`), tags (`get_tags`). Diferenças vão para a resposta e para o doc dono.

## 2. Permissões

| Pode (sem pedir, só leitura) | Pode com pedido explícito do Vinycius no chat | Nunca |
| --- | --- | --- |
| Ler conta, listas, segmentos, flows, campanhas, templates, imagens, métricas, relatórios | Criar templates `[RASCUNHO Claude] DD/MM/AA Tema`; criar campanha em rascunho com a audiência confirmada; criar e editar flows em rascunho; carregar imagens; criar e atualizar Universal Content; tags | Enviar, agendar, cancelar envio, pôr um flow live, pausar, apagar, mexer em perfis, listas ou consentimento, mudar definições da conta (remetente, domínio) |

Tudo o que se escreve passa antes pelo preview aprovado (P3) e é relido depois (P4).

## 3. Receitas

### 3.1 Template de campanha (não testada nesta conta)
1. HTML gerado por `biblioteca/gerador/montar_templates.py` e aprovado (P3).
2. `create_email_template` com o nome `[RASCUNHO Claude] DD/MM/AA Tema` e o HTML inteiro.
3. Reler (`get_email_template`): o HTML termina em `</html>` e tem a mesma contagem de `<a>` e `<img>` do aprovado (K2).
4. Uma tentativa. Em erro: listar os templates com esse nome antes de repetir; parar à 2.ª falha.

### 3.2 Campanha em rascunho (não testada nesta conta)
1. Audiência da tabela de `envio/audiencias.md` §4, confirmada pelo Vinycius, com a contagem lida (`get_segment`).
2. `create_campaign` com o nome `[RASCUNHO Claude] DD/MM/AA Tema`, a audiência e as exclusões (X02 sempre).
3. `assign_template_to_campaign_variation` com o template da 3.1. Ler o ID do template **clonado e ligado** à campanha (campanha → mensagem → template): é esse que se edita daqui em diante (K3).
4. Assunto e preview text iguais aos aprovados; o preheader escondido do HTML igual ao preview text (H12).
5. Tags: objetivo, categoria, oferta, fase (`envio/tags.md`) + `claude-built` (`envio/configuracao.md` §8).
6. Reler a campanha inteira (K4, K5). Nunca agendar.

### 3.3 Editar um template que já existe
1. Resolver campanha → mensagem → template ligado. Um link da interface traz o ID da mensagem, não o da campanha: resolver pela mensagem primeiro.
2. Confirmar que a campanha está em rascunho. Agendada: parar e pedir ao Vinycius que a pause (T08).
3. **Reler a versão atual do template antes de escrever:** o Vinycius pode ter gravado mudanças na interface depois do último registo. Se a versão lida diferir da última conhecida, mostrar a diferença e perguntar antes de escrever.
4. Gravar o HTML inteiro (`update_email_template`), reler e comparar (K2).

### 3.4 Flow (usada a 03 e 04/12/2026)
1. Plano aprovado (`biblioteca/flows/<flow>/plano.md`) e previews aprovados (P3).
2. Criar o flow em rascunho com o gatilho (métrica), filtros (consentimento "subscribed" e fora do X02 `UHNUk4`), reentrada, esperas e emails; nome `[RASCUNHO Claude] <Flow>`.
3. Remetente e reply-to `send.homefy@gmail.com`, nome "Homefy"; smart sending ligado (desligado no back in stock).
4. Tags do flow (`envio/tags.md` §4).
5. Reler gatilho, filtros, esperas, assuntos, previews e o HTML de cada template do flow; registar os IDs em `biblioteca/flows/<flow>/klaviyo-ids.md` e o estado em `biblioteca/flows.md`.
6. Pôr live é do Vinycius.

### 3.5 Universal Content (usada a 03/12/2026)
- `create_or_update_universal_content`, tipo html, com o HTML do bloco aprovado; o ID interno não muda numa atualização. Mudar o nome (HB01, HB12, HB15, D28) é uma atualização do nome, que só se faz com pedido.
- Uma mudança no Universal Content atualiza todos os emails que o usam: mostrar o preview e a lista de emails afetados antes.
- Os templates HTML gerados levam a cópia inline dos blocos HB01, HB12, HB15 (o gerador é a fonte); o Universal Content tem de ficar igual ao que o gerador produz.

## 4. Imagens

- **O Klaviyo só importa imagens por URL público** (`upload_image_from_url`). Ficheiros que só existem no projeto ou no computador não sobem pelo conector: precisam de um URL público temporário ou de upload manual na interface pelo Vinycius.
- Nome: `homefy-<uso>-<detalhe>-<largura px>` (`biblioteca/imagens.md` §1).
- Depois de subir: listar (`get_images`, ordenado por data), copiar o URL `cdn.klaviyomail.com/company/TJT57f/…` para `biblioteca/imagens.md` e trocar os caminhos locais no HTML. Um re-upload com o mesmo nome gera URL novo: listar de novo.

## 5. Biblioteca fixa (sobe uma vez, nomes fixos)

| Imagem | Nome | Para | Estado |
| --- | --- | --- | --- |
| Transparente 600 × 1 (PNG) | `homefy-spacer-600x1` | Linha de largura em todos os blocos (D24, H10) | Por subir; depois correr `montar_templates.py --spacer <URL>` |
| Faixa animada "NEW IN" | `homefy-faixa-new-in-1200` | HB02 no HC1 | Por fazer (GIF, só com OK) |
| Faixa animada "COMING SOON" | `homefy-faixa-coming-soon-1200` | Produto ainda não disponível (D26) | Por fazer |
| Faixa animada de oferta | `homefy-faixa-oferta-1200` | HC4, sempre com a oferta real no HTML também | Por fazer |

As faixas nunca carregam factos que não estejam também em texto vivo no email.

## 6. Erros que não se repetem

| Erro | Regra |
| --- | --- |
| Chamar o conector ligado a outra conta | P0 antes de tudo; em dúvida, nenhuma chamada |
| Campanhas vazias de chamadas falhadas | Uma tentativa; listar antes de repetir; parar à 2.ª falha |
| Editar o template avulso e não o clone ligado | Resolver campanha → mensagem → template |
| Gravar por cima de uma edição do Vinycius | Reler a versão atual antes de cada escrita (§3.3) |
| HTML truncado | Confirmar `</html>` e contagens (K2) |
| Audiência herdada ao clonar | Trocar e reler a audiência (K5, D25) |
| Mexer numa campanha agendada | Ler o estado; só rascunho se edita |

## 7. IDs de referência (registados a 03 e 04/12/2026, a reler)

| Objeto | ID |
| --- | --- |
| Conta | `TJT57f` |
| Email List / Preview List | `QQR6Yv` / `Y2yD2r` |
| Segmentos | X02 `UHNUk4`, X01 `VPbJUS`, A01 `R2U8Rx`, A02 `Txzznp`, A03 `VMKYNH`, A04 `SEEKHA`, A05 `S3DH6X`, A06 `WMUiZM` |
| Métricas | Checkout Started `SKjYWx`, Placed Order `Tnm3za`, Fulfilled Order `WXcNA8`, Refunded `QWU7s4`, Cancelled `VaLV5D`, Subscribed to BIS `S8iWjU` |
| Formulário popup | `RUDGxC` (não publicado) |
| Flows | ver `biblioteca/flows.md` |
| Universal Content | ver `biblioteca/imagens.md` §3 e `biblioteca/blocos.md` |
