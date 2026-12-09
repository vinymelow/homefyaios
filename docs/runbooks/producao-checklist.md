# Jarvis em produção: o que falta (lista única)

Pedido do dono em 09/12/2026: "tudo o que for necessário para o Jarvis ficar pronto para produção". Fundamento: ROADMAP §4 (portões), ADR-072, Especificação §19 (go-live). Esta lista junta o que já está espalhado; não cria regra nova.

**Como ler:** cada linha é uma capacidade. "Real" = ligada à conta de verdade. "Falso" = o sistema roda com um conector de teste e os números não são da loja.

## 1. Já funciona de verdade

| Capacidade | Prova |
| --- | --- |
| Loja ligada (leitura), catálogo espelhado | Dono testou em Conexões a 09/12; loja em USD |
| App de escrita criado (`write_products`) | Dono, 09/12 |
| Jarvis responde sobre catálogo e números na conversa | T-1533, commit 31973ca (precisa atualizar o sistema) |
| Painel `/painel` (vendas, margem, anúncios, custo) | T-1532 |
| Voz, texto e anexos | M4, M12 |

## 2. Falta para vender com o Jarvis (por ordem)

| # | O que falta | Quem | Porquê trava |
| --- | --- | --- | --- |
| 1 | Atualizar o sistema (Sistema → Verificar agora) | Dono | As leituras novas só existem depois |
| 2 | Foto do ecrã **Conexões** e do **Sistema** | Dono | Daqui não vejo o servidor: preciso saber o que está real e o que está falso |
| 3 | Custo do produto, custo de envio e taxa de pagamento por produto | Dono | Sem isto a margem sai "sem dados" e nenhum anúncio escala (INV-011) |
| 4 | Conta da Meta em **leitura** (token, fuso e moeda da conta, P1) | Dono | "Quanto investimos hoje" e o CPA dependem disto (T-1537) |
| 5 | Escopo `read_reports` no app de leitura | Dono | Sessões e taxa de conversão da Shopify Analytics (T-1535) |
| 6 | Shopify Analytics na conversa (ShopifyQL + teste de contrato) | Claude | Depois do 5 |
| 7 | Pedir pesquisa, página e e-mail aos departamentos pela conversa (cada pedido vira cartão) | Claude | T-1538; não depende do dono |
| 8 | Publicar página pelo Alfred (M3): cópia de segurança restaurada, alerta testado, kill switch testado nos 3 canais | Dono + Claude | Go-live §19.1 |
| 9 | Tetos de IA e de vídeo (P8) e licença comercial dos vídeos (P3) | Dono | Sem tetos nada é gerado |
| 10 | Limite de gasto na conta da Meta | Dono | Antes de qualquer anúncio real (M6/M7) |

## 3. Decidido não fazer agora

- **Carga do histórico de pedidos (T-1534):** a loja tem 17 pedidos e o último é de 17/02/2025. O Painel olha no máximo 30 dias, então o histórico não mudaria nenhum número. Volta a fazer sentido quando houver vendas recentes anteriores a uma reconexão.
- Descontos, frete e fulfillment em leitura (T-1536): depois das vendas voltarem.

## 4. Facto que muda a prioridade

A loja **não vende desde fevereiro de 2025**. O que põe o Jarvis "em produção" não é mais leitura: é o caminho produto → página → criativo → anúncio a rodar com dados reais. Os itens 3, 4, 9 e 10 são o caminho crítico.
