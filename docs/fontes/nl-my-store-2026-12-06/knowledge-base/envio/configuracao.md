---
doc: envio/configuracao.md
versao: 1.2
data: 05/12/2026
dono: Vinycius (aprova) · Claude (mantém)
revisao: a cada mudança de remetente, lista, envio ou política; reler os factos antes de cada envio
---

# Configuração de envio

Tudo o que um email da Homefy precisa de saber sobre remetente, listas, rodapé, envio, mercados e conformidade. Cada facto tem fonte e data. Os factos que mudam (envio, políticas, listas) relêem-se no dia do envio.

## 1. Conta e remetente

| Item | Valor | Fonte e data |
| --- | --- | --- |
| Conta Klaviyo | Homefy, ID `TJT57f`, USD, America/Denver, locale en-US | Klaviyo `get_account_details`, 03/12/2026 |
| Email do remetente | `send.homefy@gmail.com` | [VINYCIUS] 03/12/2026 |
| Nome do remetente | `Homefy` (proposta; hoje está "Homefy - Online Store") | [A CONFIRMAR] |
| Reply-to | `send.homefy@gmail.com` (proposta, o mesmo contacto oficial) | [A CONFIRMAR] |
| Contacto oficial nos emails | `send.homefy@gmail.com` | [VINYCIUS] 03/12/2026 |
| Sending domain próprio | Nenhum configurado | Klaviyo `get_sending_domains`, 03/12/2026 |

**A fazer pelo Vinycius no Klaviyo** (o Claude não altera definições da conta): trocar o remetente padrão de `homefyus@gmail.com` para `send.homefy@gmail.com` e o nome para o aprovado. Os flows já usam `send.homefy@gmail.com` mensagem a mensagem; o padrão da conta continua `homefyus@gmail.com` (lido a 05/12/2026).

**Risco de entrega [A CONFIRMAR]:** remetente num domínio gratuito (gmail.com) sem sending domain autenticado tende a cair em spam ou a ser reescrito pelo ESP. Recomendação para a Leva 3: endereço em `@homefyshop.online` com domínio autenticado (SPF, DKIM, DMARC) no Klaviyo.

## 2. Listas e audiências (estado atual)

| Lista | ID | Opt-in | Uso |
| --- | --- | --- | --- |
| Email List | `QQR6Yv` | Single opt-in | Audiência base das newsletters |
| Text Messaging List | `S2fVSm` | Double opt-in | SMS; fora do âmbito |
| Preview List | `Y2yD2r` | Single opt-in | Testes e pré-visualização |

Fonte: Klaviyo `get_lists`, 03/12/2026. Flows: HF1 a HF5 estão live no Klaviyo (lido a 05/12/2026; ver `biblioteca/flows.md`).

**Audiências:** regras e segmentos em `envio/audiencias.md` (D21: a base até 03/12/2026 não recebe nada). A audiência de cada campanha é confirmada pelo Vinycius.

**Audiência fixa por objetivo.** Cada objetivo de envio tem a sua audiência (tabela em `envio/audiencias.md` §4). A nota de aprovação diz sempre qual é a esperada e a contagem lida. Ao clonar uma campanha ou flow, a audiência tem de ser trocada e relida depois da escrita (P4). Nunca reutilizar a audiência do original sem conferir.

## 3. Rodapé (obrigatório em todo email)

| Elemento | Conteúdo | Fonte |
| --- | --- | --- |
| Logotipo | `homefy-logo-mono-preto.png` ou `-branco`, conforme o fundo | `marca-email.md` |
| Links | Shop `https://homefyshop.online` · Track your order `https://homefyshop.online/pages/track-your-order` · Contact `https://homefyshop.online/pages/contact` | Shopify (páginas publicadas), 03/12/2026; abrir antes de cada entrega |
| Contacto | `send.homefy@gmail.com` | [VINYCIUS] 03/12/2026 |
| Morada | Homefy, RONISOFT IT EXPRESS LLC, 1279 Beaulieu Dr, Bay Point, CA 94565, United States | Shopify `shopAddress` e Klaviyo, 03/12/2026 |
| Motivo | `You're receiving this email because you signed up at homefyshop.online.` | `marca-email.md` |
| Cancelar | `{% unsubscribe %}` (texto: `Unsubscribe`) | Klaviyo |
| Redes | Instagram `https://instagram.com/homefyusa` | Tema publicado, 03/12/2026 [A CONFIRMAR se é a conta ativa] |

Telefone: não entra (o do tema está cortado). O rodapé passa a Universal Content no Klaviyo na Leva 3.

## 4. Envio e oferta

| Zona | Países | Métodos | Fonte |
| --- | --- | --- | --- |
| Worldwide shipping | US, GB, CA | Free Shipping a partir de $9 · Priority Shipping $14.90 · Freight $25.60 | Shopify `deliveryProfile`, alterado e relido 05/12/2026 (D39) |
| Australia & New Zealand | AU, NZ | Iguais | Idem |

**Frase oficial nos emails:** `Free shipping on orders over $9.` [VINYCIUS 05/12/2026, D39]

Proibido até nova decisão: "free shipping on your first order" (há produtos abaixo de $9, ex.: Hanging Closet Drawer $4.43, lido a 05/12/2026), "free worldwide shipping" (só 5 mercados), "free shipping on everything".

**Contradições abertas na loja (o Vinycius corrige no tema):** banner "New Year Free Worldwide Shipping"; "FREE SHIPPING TO FIRST-TIME CUSTOMERS ONLY"; "ORDER ALWAYS TRACKED" promete email e SMS (SMS não configurado). Descrições de JetMax, HomeLock e Glowfy dizem "We deliver worldwide" [à espera do sim do Vinycius para corrigir].

Onde a frase vive no Klaviyo (atualizados a 05/12/2026): Universal Content V01/HB12 `806bd86f…`; templates dos flows XcPQCg (W01), SD2vsr (C01), Y2i9XS (C02), VtKdaq (P01), UQJaxM (P02), VjFsvP (T01), UVQqR3 (PV01), SDhfcL (BIS01); preview text de W01, C01, C02 e P02. Popup `RUDGxC` não fala de envio.

## 5. Prazos e devoluções

| Item | Estado | Regra nos emails |
| --- | --- | --- |
| Prazo de entrega por mercado | Não existe na loja (política de envio vazia) | Não citar [A CONFIRMAR] |
| Devoluções | Política de 08/10/2022 com contacto de outra loja (`cutebrow.com`) | Não citar [A CONFIRMAR] |

Decisão de 03/12/2026: **o primeiro envio só sai depois de reescritas as políticas de envio e de reembolso.** Até lá, o rodapé pode ter os links, mas nenhum email promete prazos ou devoluções.

## 6. Mercados, moeda e idioma

- Mercados ativos no Shopify: "United States" e "International" (inclui CA, GB, AU, NZ e outros). Fonte: Shopify `markets`, 03/12/2026.
- Moeda: só USD (`enabledPresentmentCurrencies`). Preços nos emails em USD com símbolo: `$29.99`.
- Idioma: um só email em inglês dos EUA para os 5 mercados.
- Fuso da loja e do Klaviyo: America/Denver. O Vinycius trabalha em Lisboa: dizer sempre o fuso ao propor horas de envio.

## 7. Conformidade [A CONFIRMAR com quem trata do legal]

| Mercado | Lei | Mínimo em cada email |
| --- | --- | --- |
| EUA | CAN-SPAM | Remetente e assunto verdadeiros, morada física, cancelar em 1 clique |
| Canadá | CASL | Só com consentimento guardado; identificação e cancelamento |
| Reino Unido | PECR / UK GDPR | Consentimento; cancelamento |
| Austrália | Spam Act 2003 | Consentimento, identificação, cancelamento |
| Nova Zelândia | UEMA 2007 | Consentimento, identificação, cancelamento |

## 8. Links e medição

- UTM automático do Klaviyo ativo [A CONFIRMAR nas definições da conta].
- Cada link abre antes da entrega (200) e aponta para `homefyshop.online`, nunca para `homefyusa.com`.
- Etiqueta `claude-built` em todas as campanhas montadas pelo Claude, para medir desde o primeiro envio.
