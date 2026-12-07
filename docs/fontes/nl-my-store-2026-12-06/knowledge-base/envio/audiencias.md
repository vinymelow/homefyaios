---
doc: envio/audiencias.md
versao: 1.1 (aprovada; segmentos criados a 03/12/2026)
data: 03/12/2026
dono: Claude (propõe) · Vinycius (aprova e cria no Klaviyo, ou dá OK para o Claude criar)
revisao: mensal, e antes de cada campanha relê-se a contagem da audiência
---

# Estratégia de audiências

Quem recebe o quê. Substitui a regra provisória de `envio/configuracao.md` §2 depois do OK. Os números abaixo são estado (lidos a 03/12/2026) e relêem-se antes de cada uso.

## 1. Onde estamos (lido a 03/12/2026, 23:15 UTC)

| Facto | Valor | Fonte |
| --- | --- | --- |
| Email List (`QQR6Yv`) | 31 perfis: 30 com consentimento vindo do Shopify, 1 nunca subscrito; 29 podem receber marketing | Klaviyo `get_profiles_for_list` |
| País dos 31 perfis | Reino Unido 17 · EUA 8 · Canadá 3 · sem país 3 · AU/NZ 0 | Idem |
| Entrada na lista | Todos a 15/11/2026, por importação do Shopify | Idem (`joined_group_at`) |
| Formulários de inscrição | 0 | Klaviyo `get_forms` |
| Clientes / pedidos no Shopify | 40 clientes · 17 pedidos (16 pagos, 1 reembolsado) | Shopify, 03/12/2026 |
| Pedidos por país | Reino Unido 8 · EUA 6 · Canadá 3 · AU/NZ 0 | Shopify, últimos 17 pedidos |
| Último pedido | 17/02/2025; 12 dos 17 pedidos são de abril e maio de 2023 | Shopify |
| Segmentos existentes | 9 de origem do Klaviyo: Engaged 30/60/90 dias, New Subscribers, Potential Purchasers, Repeat Buyers, VIP, Win-Back, Churn Risks | Klaviyo `get_segments` |
| Eventos disponíveis para flows | Checkout Started, Added to Cart, Viewed Product, Placed Order, Ordered Product, Fulfilled Order, Cancelled Order, Refunded Order, Subscribed to List, Subscribed to Back in Stock | Klaviyo `get_metrics` |

**Leitura:** a lista é pequena e fria (a maioria comprou há mais de 2 anos e nunca recebeu email da marca) e não cresce, porque não há formulário. O público "EUA primeiro" de `marca-identidade.md` não bate com os dados: o Reino Unido tem mais clientes e mais pedidos (D04 continua [A CONFIRMAR], agora com este dado).

## 2. Princípios

0. **Pedido zero (D21).** Toda a base que existia até 03/12/2026 (lista importada e compradores antigos, 33 perfis no X02) não recebe nada nosso: nem newsletters nem flows. A Homefy conta como loja nova a partir de 04/12/2026.

1. **Consentimento primeiro.** Marketing só para quem pode receber marketing no Klaviyo. Compradores sem consentimento recebem só emails de serviço (confirmação, rastreio) que o Shopify envia; os flows de marketing (checkout abandonado, cross-sell) exigem consentimento.
2. **Envolvimento por cliques, não por aberturas.** As aberturas estão inflacionadas pela privacidade do Apple Mail. Os segmentos "Engaged" de origem usam aberturas; servem de referência, não de regra.
3. **Lista fria aquece devagar.** Sem domínio próprio e com remetente Gmail, um mau primeiro envio pode estragar a reputação. Começa-se pelos mais recentes e corta-se cedo quem não reage.
4. **Um texto, cinco mercados (D01).** O país serve para excluir ou ajustar factos (envio), não para mudar a língua.

## 3. Segmentos (criados no Klaviyo a 03/12/2026, relidos)

Os segmentos do Klaviyo não aceitam outro segmento como condição, por isso a exclusão da base antiga está escrita dentro de cada um: "entrou na Email List depois de 04/12/2026" e "zero pedidos antes de 04/12/2026".

| ID | Nome no Klaviyo | ID Klaviyo | Definição | Perfis a 03/12 |
| --- | --- | --- | --- | --- |
| X02 | Homefy · X02 Base antiga (até 03/12/2026, não contactar) | `UHNUk4` | Entrou na Email List antes de 04/12/2026 **ou** fez pedido antes de 04/12/2026 | 33 |
| X01 | Homefy · X01 Não pode receber email | `VPbJUS` | Não pode receber email marketing (cancelou, bounce, spam, suprimido) | 2 |
| A01 | Homefy · A01 Pode receber marketing | `R2U8Rx` | Entrou na Email List depois de 04/12/2026 **e** pode receber email marketing **e** zero pedidos antes de 04/12/2026 | 0 |
| A02 | Homefy · A02 Ativos 90d | `Txzznp` | A01 **e** (clicou num email **ou** Active on Site **ou** Viewed Product nos últimos 90 dias **ou** entrou na lista nos últimos 30 dias) | 0 |
| A03 | Homefy · A03 Compradores | `VMKYNH` | Pedido depois de 04/12/2026 **e** zero pedidos antes | 0 |
| A04 | Homefy · A04 Nunca compraram | `SEEKHA` | A01 **e** zero pedidos | 0 |
| A05 | Homefy · A05 Compraram nos últimos 180d | `S3DH6X` | Pedido nos últimos 180 dias **e** zero pedidos antes de 04/12/2026 | 0 |
| A06 | Homefy · A06 Sem reação 120d (sunset) | `WMUiZM` | A01 **e** na lista há 120 dias ou mais **e** zero cliques **e** zero Active on Site nos últimos 120 dias | 0 |
| A07 | Interesse em categoria | — | Criar por categoria quando houver volume | — |

Os segmentos A estão vazios de propósito (pedido zero) e enchem-se sozinhos com o formulário e os flows.

**Limite conhecido:** alguém da base antiga que nunca comprou e compra depois de 04/12 entra no A03 e no A05. Por isso todo envio e todo flow de marketing exclui também o X02.

## 4. Quem recebe cada coisa

| Envio | Incluir | Excluir (sempre) |
| --- | --- | --- |
| Newsletter normal | A02 (enquanto estiver vazio: A01) | X02, A06, X01 |
| Oferta de primeira compra | A04 | X02, A03 |
| Lançamento / New in | A01 | X02, A06 |
| Reconquista | A03 que não compraram nos últimos 180 dias | X02, A05, A06 |

Flows (Leva 3, `biblioteca/flows.md`): o gatilho é o evento; todo flow de marketing tem filtro "não está no X02" e "pode receber marketing"; o checkout abandonado tem ainda "não comprou desde que o flow começou".

## 5. Regras de higiene

- Sunset: quem está em A06 recebe um email "Still want to hear from us?" com um botão; quem não clicar em 14 dias deixa de receber newsletters (fica na lista, não se apaga).
- Bounce duro ou queixa de spam: o Klaviyo suprime sozinho; nunca se re-subscreve.
- Antes de cada campanha: reler a contagem da audiência e escrevê-la na nota de aprovação.
- Nunca importar listas compradas nem contactos sem consentimento.

## 6. Crescimento da lista (fora do âmbito dos emails, mas bloqueia tudo)

Sem formulário de inscrição, a lista não cresce e os flows de boas-vindas não disparam. Proposta: um popup do Klaviyo na loja, oferta já existente ("Free shipping on orders over $19.99", D14) ou outra que o Vinycius aprove, ligado à Email List. Criar o formulário só com OK do Vinycius.

## 7. Em aberto

| Tema | Estado |
| --- | --- |
| Formulário de inscrição | Rascunho `RUDGxC` criado a 03/12/2026 (popup 10%, D22, liga à Email List `QQR6Yv`), não publicado. Antes de publicar: cupom Shopify no Klaviyo, flow de boas-vindas com o código, política de privacidade nova |
| Mercado principal (EUA ou Reino Unido) | [A CONFIRMAR] (D04), dados acima |
| Domínio próprio de envio antes do primeiro envio | Recomendado (ver `registo/decisoes.md` › Em aberto) |
