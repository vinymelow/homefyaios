---
doc: biblioteca/flows.md
versao: 4
data: 05/12/2026
dono: Claude (mantém) · Vinycius (aprova e põe live)
revisao: a cada flow novo, mudança de estado ou email novo
---

# Flows automáticos · índice

Flows da Homefy no Klaviyo (conta `TJT57f`), relidos a 05/12/2026, 12:35 UTC. **Estado a 05/12, 17:15 UTC: 9 flows live (13 emails), postos live pelo Vinycius entre 12:32 e 12:40; o `XPQTeT` e o popup `RUDGxC` ficam em rascunho.** Remetente dos 9 flows: Homefy <hello@send.homefyshop.online> (D47). Os emails saem de `biblioteca/gerador/montar_flows.py` (HB01 + corpo + HB12 + HB15) e ficam em `biblioteca/flows-v3/<codigo>.html`. Planos e IDs antigos em `biblioteca/flows/<flow>/`.

## 1. No Klaviyo, na identidade v3 (D42)

| Código | Flow | ID | Gatilho | Email · template | Estado do flow |
| --- | --- | --- | --- | --- | --- |
| HF01 | Boas-vindas (popup 10%) | `XPQTeT` | Lista `QQR6Yv` | W01 · `XcPQCg` | Rascunho |
| HF04 | Checkout abandonado | `RtBEyz` | Checkout Started `SKjYWx` | C01 (2 h) · `SD2vsr`; C02 (+22 h) · `Y2i9XS` | Live |
| HF05 | Pós-compra | `XTc9hw` | Placed Order `Tnm3za` | P01 · `VtKdaq`; P02 (+14 dias) · `UQJaxM` | Live |
| HF06 | Envio e rastreio | `RJPFuR` | Fulfilled Order `WXcNA8` | T01 · `VjFsvP` | Live |
| HF07 | Pedido de avaliação | `TLrzXb` | Fulfilled Order `WXcNA8` | PV01 (+14 dias) · `UVQqR3` | Live |
| HF08 | Back in stock | `WRa4Qm` | Subscribed to Back in Stock `S8iWjU` | BIS01 · `SDhfcL` | Live |

Os 8 templates foram regravados a 05/12/2026 entre as 12:07 e as 12:13 UTC. O copy não mudou. Os assuntos do C01 e do C02 no Klaviyo ("You left something in your cart! 📦", "🏠 Need help checking out? We're here!") não são os do plano: foram mudados no Klaviyo e ficam como estão até o Vinycius dizer.

## 2. Criados a 05/12 (D44), em rascunho no Klaviyo

| Código | Flow | ID | Gatilho | Email · template no flow | Notas |
| --- | --- | --- | --- | --- | --- |
| HF01 v3 | Boas-vindas v3 (W01–W03) | `UBPHwD` | Lista `QQR6Yv` | W01 · `ScnMpx`; W02 (+2 dias) · `VMeyqv`; W03 (+9 dias, só se Placed Order = 0 desde o início) · `TmMChp` | Live. **Substitui o `XPQTeT`**: a API não acrescenta passos a um flow existente, por isso foi criado completo. Os dois têm o mesmo gatilho; arquivar o `XPQTeT` antes de pôr este live |
| HF02 | Navegação abandonada | `SRqQaF` | Viewed Product `Y8BDtY` | B01 (+4 h) · `SepMy4` | Live. Filtros: Placed Order, Added to Cart e Checkout Started = 0 desde o início; reentrada 7 dias |
| HF03 | Carrinho abandonado | `VWv57h` | Added to Cart `WkbKXv` | K01 (+2 h) · `Tx48Yb` | Live. Filtros: Placed Order e Checkout Started = 0 desde o início (não duplica o HF04); reentrada 7 dias |
| HF10 | Cliente de volta | `YhiJSZ` | Placed Order `Tnm3za` | R01 (+60 dias) · `U5rVfq` | Live. Filtro: Placed Order = 0 desde o início; reentrada 60 dias; sem oferta |

Templates de origem na biblioteca do Klaviyo (05/12, 12:30–12:33): W02 `VzB3yh`, W03 `TqD8vH`, B01 `UKTJ8H`, K01 `VbDfU3`, R01 `T7iBcR`. Os flows usam cópias próprias (IDs acima). Todos os flows têm o filtro comum (§4).

## 3. Por fazer

| Código | Flow | Porquê |
| --- | --- | --- |
| HF09 | Queda de preço | As variáveis do evento têm de ser copiadas do preview do Klaviyo; não verificáveis pela API |
| HF11 | Inscrito sem atividade | Precisa de um segmento novo (audiências são do Vinycius) e de base com meses |

## 4. Regras comuns

- Filtro em todos os flows de marketing: consentimento de email "subscribed" **e** fora do X02 `UHNUk4` (D21).
- Remetente: Homefy `<hello@send.homefyshop.online>`; reply-to e contacto `send@homefyshop.online` (D47, substitui a D12). Entrega com o domínio novo por provar: os testes de 05/12 não chegaram.
- Cupão: `HOMEFY10` vai em texto puro no W01 e no W03 (a tag `{% coupon_code %}` não renderiza sem o cupão no Klaviyo). O desconto ainda não existe na Shopify (D47).
- Sem prazos de entrega nem devoluções enquanto valer a D16. Sem escassez (D19).
- Pôr live, pausar e enviar é sempre do Vinycius (P5).
- Um email de flow muda no gerador (`montar_flows.py`), regenera-se e só depois se grava no Klaviyo.

## 5. Alerta

Os 9 flows v3 estão live. Pendentes: criar o desconto `HOMEFY10` na Shopify; provar a entrega com o domínio novo (testes de 05/12 não chegaram); arquivar o `XPQTeT`; testar B01 e K01 com um evento real; teste ao telemóvel de cada email. Pôr live e pausar é do Vinycius (P5).
