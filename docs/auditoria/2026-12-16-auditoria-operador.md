# Auditoria do operador: o Homefy AI OS visto por quem vai vender com ele

**Data:** 16/12/2026. **Pedido do dono (16/12):** auditar o projeto como um operador de dropshipping que vai pôr o Jarvis a trabalhar por ele; achar os problemas que têm solução; ver como cada agente está alimentado; propor formações e regras (em especial as do agente de Meta Ads: métricas, tetos diários, escala); e o caminho até o deploy com todas as credenciais ligadas.

**Como ler.** Cada afirmação diz de onde vem: **medido** (arquivo do repositório ou leitura das contas reais em 16/12, só leitura), **proposta** (minha, espera a sua decisão) ou **estimativa**. Nada foi escrito em loja, conta de anúncio ou Klaviyo. Este documento não cria regra: os números do §4 só valem depois de você os gravar no Painel.

## 1. Veredito em seis linhas

1. **A engenharia de segurança está pronta e é boa.** O que falta não é mais proteção: é vender.
2. **O maior problema não é de código, é de conta:** os produtos que já têm página e criativo não fecham a conta de anúncio com a margem que você pediu (§2.1).
3. **A Meta não está pronta para gastar um dólar:** a conta Homefy não tem pixel, nunca teve campanha e está em euro (§2.2).
4. **O conector da Meta do app foi escrito pela documentação e não bate com o servidor real;** a escrita está travada de propósito. O primeiro ciclo de anúncio vai ser em modo manual (§2.3).
5. **Os agentes estão bem alimentados para o Q4 de 2026, que acabou.** Calendário, ritmo e ofertas vencem em 15 dias; não existe 2027 (§3).
6. **Os números de corte e escala nunca foram fixados** e os arquivos se contradizem. O §4 traz uma proposta fechada, tirada das suas próprias respostas de 20/10.

## 2. Achados críticos, por ordem do que trava dinheiro

### 2.1. A conta dos produtos (medido na Shopify em 16/12; taxas são estimativa)

A casa manda preço de pelo menos **3× o custo posto** e produto abaixo de US$ 15 só em kit (`limits.yaml`, `unit-economics.md`). A sua meta é **23% a 35% de margem líquida** (`business-goals.yaml`).

| Produto | Preço | Custo na Shopify | Preço ÷ custo | Margem antes de anúncio (est.) | CPA de equilíbrio (est.) | CPA máximo para sobrar 23% |
| --- | --- | --- | --- | --- | --- | --- |
| Curlify | 39,90 | 22,00 | 1,8× | 15,25 | 15,25 | **6,07** |
| MixerPro | 38,90 | 23,18 | 1,7× | 13,12 | 13,12 | **4,17** |
| LiftPro | 35,99 | 16,00 | 2,2× | 17,57 | 17,57 | **9,29** |
| Digital Spoon Scale | 19,99 | 4,97 | 4,0× | 13,54 | 13,54 | **8,94** |
| Crystal Lampfy | 34,99 | 12,45 | 2,8× | 20,18 | 20,18 | **12,13** |
| Browfy | 12,99 | 1,83 | 7,1× | 10,09 | 10,09 | 7,10 (abaixo de US$ 15: só em kit) |
| Musclefy | 82,90 | 65,50 | 1,3× | 12,21 | 12,21 | negativo |

Estimativa usada: taxa de pagamento de 2,9% + US$ 0,30 e 3% de reembolsos. O custo na Shopify **já inclui o frete** (confirmado por você em 16/12).

- **O que isto diz:** vender uma unidade destes produtos para público frio, com 23% de sobra, pede um CPA de US$ 4 a US$ 12. Na minha experiência isso é raro em tráfego frio nos EUA (estimativa; a conta não tem histórico para conferir).
- **Saída de operador:** subir o valor do pedido, não baixar o CPA. Kits e descontos por quantidade (2 e 3 unidades), preço mais perto de 3× o custo, e escolher para anúncio só o que passa na régua. O `offer-builder` já sabe montar isto; falta oferta ativa (`offers/active.yaml` só tem exemplos).
- **Catálogo sujo (medido):** 68 produtos, quase todos ATIVOS. Vários têm o **preço "de" menor que o preço** e igual ao custo (Cloud Keys, Fridge Storage Drawer, Octoplush, Double Sided Organizer, Starfish Sleep Bag): o custo foi parar no campo errado. Outros têm "de" 2,5× o preço (Curlify 99 → 39,90), que o `urgency-truth-check` reprova sem prova de preço anterior. Quatro não têm custo. Juicefy está ativo com estoque zero.
- **Vendas:** 17 pedidos, o último em 17/02/2025.

### 2.2. Meta: nada pronto para gastar (medido no conector em 16/12)

- Conta **"CT1 - HOMEFY - 03/12"**: ativa, com pagamento, **em EUR**, **zero campanhas** na história.
- **Nenhum pixel/dataset** na conta nem no negócio Homefy. Sem pixel não há otimização para compra, nem divergência Shopify × Meta, nem modo sombra.
- A loja e o sistema são em USD (INV-010). Conta em euro obriga a taxa `ads.fx.eur_usd_milli` e deixa todo teto com erro de câmbio. **Proposta:** criar uma conta de anúncio nova em USD e fuso America/Denver no mesmo negócio, antes da primeira campanha (moeda de conta não se troca depois).
- O conector desta sessão enxerga contas de **outros clientes** (uma em BRL, outras em EUR). Risco real de escrever na conta errada em modo manual.
- No início desta auditoria os conectores de Shopify e Klaviyo apontavam para **outra empresa**. Você trocou; conferi: Shopify `homefyshop.online` (USD, Denver) e Klaviyo `TJT57f`. É a segunda vez que acontece (a primeira foi em 04/12).

### 2.3. O app ainda não consegue operar a Meta (medido no código)

- `apps/alfred/src/connectors/meta/tools.ts` chama `list_ad_accounts`, `create_campaign`, `update_status`. O servidor real expõe `ads_get_ad_accounts`, `ads_create_campaign`, `ads_create_ad_set`, `ads_create_ads`, `ads_activate_entity`, `ads_update_entity`. A leitura real falharia por nome.
- `tools.lock.json` está `"verified": false, "source": "docs"`: a escrita (X2) recusa-se a rodar em modo real. É o comportamento certo.
- O escritor não envia público, pixel, página nem o upload do criativo.
- Só existe quem proponha `ads.create_paused`. **Ninguém propõe `ads.activate`, `ads.pause` nem `ads.budget_change`**, embora o X2 saiba executá-las e o T-1207 diga "pausa automática com aviso".
- O modo sombra de 14 dias não começou e não pode começar sem leitura real.

### 2.4. Números de anúncio: três fontes, três respostas (medido)

| Assunto | `limits.yaml` | Outro lugar | Você disse (D-18 §9, 20/10) |
| --- | --- | --- | --- |
| Teste | US$ 75 por conceito, 5 dias (≈ US$ 11/dia) | até 5 conjuntos por plano (`meta-test-structure`) | €30-50/dia por produto, ~3 dias, um produto por vez, menos conceitos |
| Cortar sem compra | 1,5× o equilíbrio | 2× (`research.yaml`) | nada fixado |
| CPA alvo | 0,7× o equilíbrio | 0,5× (`research.yaml`) | nada fixado |
| Divergência Shopify × Meta | 25% | 20% (`POL-BUDGET-001`, fixo no YAML) | — |
| Reembolsos | — | 5% (`research.yaml`) × 3% (`unit-economics.md`) | — |
| Moeda das metas | — | `business-goals.yaml` ainda diz EUR | loja em USD desde 09/12 |

A tabela `limits` do Painel, que é a que os motores obedecem, **começa vazia**: sem os seus números, E1, E2 e o veredito do teste ficam parados (INV-011). O A7 cita o `limits.yaml` como "regra do dono" enquanto o `ads.yaml` diz que o arquivo não vale.

### 2.5. Conhecimento com prazo vencido (medido)

- `calendar/2026-q4.yaml` acaba em 31/12. Não há arquivo de 2027. É lido por A0, A3, A6, A7, A9, E1 e E2.
- Oito skills têm datas de 2026 escritas no texto (`q4-pacing` 18 linhas, `bfcm-email-calendar` 13, `bfcm-creative-set` 11, e outras). O A6 e o A7 têm o congelamento de novembro fixo no prompt.
- `offers/active.yaml`: nenhuma oferta ATIVA. `brand/guarantee.md`: garantia por definir. `shipping_policy.md`: tabela de fornecedores com linhas de exemplo, então o A1 dá nota zero a "entrega".
- `unit-economics.md`: todas as taxas da loja são TODO. `apify-actors.yaml`: os cinco atores são TODO, então o A2 devolve anúncios vazios.
- `video-providers.yaml`: todos com `commercial_use_ok: false`; o X5 recusa gerar vídeo.

### 2.6. Operação e deploy (medido nos documentos; o servidor eu não vejo daqui)

- **Real hoje:** VPS (03/11), Jarvis, cofre de credenciais, leitura da Shopify, voz (Ultravox), Dreamina ligado (a sessão **expira em 27/12/2026**), chave do Klaviyo no cofre.
- **Nunca provado no real:** escrita na Shopify (X1), WhatsApp (o servidor Evolution nem está no `compose.prod.yml`), Meta, vídeo pago, imagens (só provedor falso), Apify, WinningHunter (cliente escrito por suposição; a conta real é MCP).
- **Backup:** só `pg_dump` local na própria VPS. A Especificação §17.3 promete cópia diária fora da máquina e restauração semanal; não existe. Se a VPS morrer, o Ledger morre junto.
- **Autonomia:** nenhum código grava a tabela de níveis; L3 ficou para o fim (G-178).
- Klaviyo (medido): 9 fluxos `[Claude]` ao vivo, mas o popup de cadastro está em rascunho, então o fluxo de boas-vindas não recebe ninguém.

## 3. Agente por agente: o que tem, o que falta, a formação proposta

| Agente | Está bem em | Falta (o que um operador sentiria) | Formação proposta |
| --- | --- | --- | --- |
| A0 Alfred | briefing, cartões, comandos | meta sem período; ainda fala em euro; sem rotina diária de operador | **Rotina do operador:** o que olhar todo dia (gasto, vendas, CPA, pedidos presos), semana e mês |
| A11 Research | caça com 5 portas de evidência | taxa de pagamento TODO; números brigam com `limits.yaml` | **Régua única de produto:** preço ≥ 3× custo, margem mínima por pedido, CPA máximo que sobra 23% |
| A1 Analista | fatos, custo posto, nota | taxas e fornecedores vazios; critério sazonal vencido | **Economia unitária fechada** + ficha de fornecedor medido |
| A2 Mercado | padrões sem copiar | sem Apify: anúncios vazios | **Mineração manual** (Ad Library pelo conector da Meta) enquanto a Apify não liga |
| A3 Copy e oferta | copy presa a fatos | nenhuma oferta ativa; sem procedimento de AOV | **Oferta e AOV:** kits, quantidade, preço âncora verdadeiro, garantia |
| A4 Página | seção do tema, padrão aprovado | sem CRO nem teste A/B | **CRO da página:** o que medir, quando mexer, um teste por vez |
| A5 Auditor | compliance, urgência, IP | datas do Q4 fixas; `sms-compliance` sem dono | **Varredura do catálogo:** preço "de", custo exposto, estoque zero |
| A6 Criativo | matriz de conceitos, UGC | tabela de ganchos vazia; 3 conceitos por padrão contra o seu "menos, com mais verba" | **Rodada enxuta:** 2 conceitos × 3 ganchos, e o que o resultado manda refazer |
| A7 Anúncios | plano pausado dentro do envelope | sem regras fixadas; só Q4; sem histórico | **Manual de Meta Ads** (§4): teste, corte, escala, tetos, pós-Q4 |
| A8 Insights | funil, fadiga, retro | no app só vê margem semanal; CRO/SEO sem skill | **Leitura do teste e MER:** veredito, lição, próximo passo |
| A9 Retenção | fluxos de e-mail em rascunho | boas-vindas ainda convida para Black Friday | **Calendário de 2027** e fluxo de boas-vindas sem sazonal |
| A10 Instrutor | lições com teste de regressão | só muda `.md` | sem mudança |

**Como uma formação vira conhecimento** (o processo que você já usa, `docs/formacoes/README.md`): documento em `docs/formacoes/` → ADR e entradas na RECONCILIATION → destilar em agente, skill e `knowledge/` → casos de avaliação → regravar `prompts.lock.json`. Números vão para `knowledge/ops/*.yaml` e para o Painel, nunca para o prompt.

### Funções que nenhum agente cobre

| Função | Estado | Planejado em |
| --- | --- | --- |
| Atendimento (onde está meu pedido, devolução, cancelamento) | só a skill `delay-notice`, sem dono | ADR-070, T-1211 |
| Disputa e chargeback | nada | ADR-070 |
| Fornecedor, fulfillment, rastreio parado | nada (X4 não construído) | M8, P4 |
| Finanças, caixa, lucro do mês | nada | **não planejado** |
| CRO e SEO | no papel do A8, sem skill | sem ticket |
| TikTok e Google Ads | Google só leitura em modo manual | M9, M10 |
| Calendário de 2027 | nada | **não planejado** |

Para quem opera sozinho, **atendimento e rastreio** são o que derruba a conta de anúncio (feedback negativo, disputas). Eu poria isto antes de TikTok e Google.

## 4. Regras do agente de Meta Ads (proposta; vale só depois de você gravar no Painel)

**Base:** as suas respostas de 20/10 (D-18 §9) e a conta do estudo D-18 §4 e §6. Tudo em dólar. Onde digo "equilíbrio" é o CPA de equilíbrio do produto, que o E2 calcula.

**Forma do teste**

- Um produto por vez. **2 conceitos**, 3 ganchos cada (6 anúncios), público amplo EUA 18+, otimização para compra, campanha de teste ABO, tudo nasce pausado.
- **US$ 15 por dia por conceito = US$ 30 por dia**, por **5 dias** (a sua escolha de 16/12: conservador); o veredito sai na manhã do 6º dia. Total por produto: **US$ 150**.
- Produto só entra em teste se o equilíbrio for de pelo menos **US$ 15** e o preço de pelo menos 3× o custo. Abaixo disso, primeiro o kit.
- Nenhuma edição durante o teste. Uma edição anula a leitura.

**Valores para a tabela `limits`**

| Chave | Proposta | Porquê |
| --- | --- | --- |
| `ads.daily_spend_cap_cents` | 3600 (teste); até 20000 quando houver vencedor | US$ 30 de teste + 20% de folga; a sua faixa de escala foi €100-200/dia |
| `ads.test_daily_budget_cents` | 3000 | a sua resposta de 16/12 |
| `ads.test_window_days` | 5 | a sua resposta de 16/12 |
| `ads.max_test_budget_per_concept_cents` | 7500 | US$ 15 × 5 dias |
| `ads.min_daily_budget_per_adset_cents` | 1500 | um conjunto por conceito a US$ 15 |
| `ads.test_budget_breakeven_multiple` | 4 | D-18 §4.4: 2,4× a 3,7× separa o bom do péssimo |
| `ads.target_cpa_ratio_bps` | 7000 | padrão da casa |
| `ads.rule.kill_no_purchase_bps` | 20000 (2×) | D-18 §6.3; 1,5× mata 1 bom em cada 7 |
| `ads.rule.kill_cpa_over_bps` | 13000 | padrão da casa |
| `ads.rule.kill_cpa_min_spend_bps` | 30000 (3×) | não julgar CPA antes de gastar 3× o equilíbrio |
| `ads.rule.scale_candidate_cpa_bps` | 7000 | escalar pede mais prova que cortar (D-18 §5) |
| `ads.rule.scale_candidate_min_purchases` | 3 | D-18 §6.4 |
| `ads.rule.scale_candidate_min_days` | 3 | D-18 §6.4 |
| `ads.rule.scale_step_bps` | 2000 (+20%) | teto comum; a Meta não publica passo seguro |
| `ads.rule.scale_min_hours_between_steps` | 72 | D-18 §6.4 |
| `ads.rule.fatigue_ctr_drop_bps` | 2000 | `limits.yaml` |
| `ads.rule.fatigue_min_impressions` | 2000 | `limits.yaml` |
| `ads.rule.tracking_divergence_max_bps` | 2000 | igualar ao `POL-BUDGET-001` (o mais seguro dos dois) |
| `ads.economics.payment_fee_bps` / `_fixed_cents` | 290 / 30 | confirmar na fatura da Shopify |
| `ads.economics.returns_allowance_bps` | 500 | o mais prudente dos dois valores da casa |
| `ads.economics.taxes_bps` | a definir por você | não sei o seu regime |
| `ads.fx.eur_usd_milli` | a definir por você | a conta fica em euro (decisão de 16/12) |

**Freios de perda (proposta nova; hoje não existem como chave)**

- Perda máxima por produto em teste: **US$ 150**. Duas rodadas sem vencedor (US$ 300): o produto sai e volta ao A11.
- Perda máxima por semana sem venda: **US$ 300**. Bateu, para tudo e abre cartão.
- Escala só com compra confirmada na **Shopify**, nunca só no número da Meta.
- Estes três precisam de chave e de código (ticket novo). Até lá são regra do playbook, cobrada por você.

**O que o agente nunca faz** (já é regra, fica): definir orçamento, ativar, apagar, mexer em público por atributo sensível, concluir "significativo" com menos de 5 compras.

**Honestidade do teste:** US$ 75 por conceito com equilíbrio de US$ 15 separa o bom do péssimo. Não separa o bom do mediano. "Sem dado suficiente" continua a ser resposta normal.

## 5. Credenciais: o mapa para o deploy

Tudo entra em Jarvis → Conexões. "Feito" é o que os documentos registram; preciso da sua foto da tela para confirmar.

| Serviço | Campos | Estado | O que falta |
| --- | --- | --- | --- |
| Shopify leitura | `shop_domain`, `client_id`, `client_secret` | feito (09/12) | escopo `read_reports` |
| Shopify escrita | `write_client_id`, `write_client_secret` | app criado | primeira escrita real, com backup restaurado antes |
| Anthropic | `api_key` | não registrado | chave com limite mensal; rodada T-214 |
| Klaviyo | `api_key` | feito (07/12) | publicar o popup de cadastro |
| Ultravox | `api_key`, `voice` | feito (14/11) | teto de minutos por dia |
| Dreamina | login por sessão | feito; expira 27/12 | renovar; decidir a licença comercial |
| Meta leitura | `token_read`, `ad_account_id` | não | pixel, conta em USD, corrigir o conector |
| Meta escrita | `token_write` | travada | conferir e assinar o `tools.lock.json` |
| R2 | endpoint, bucket, 4 chaves | não registrado | conta e dois tokens |
| WhatsApp | `url`, `instance`, `api_key`, `owner_number` | não | número dedicado e servidor Evolution |
| Apify | `token_read` | não | escolher os atores |
| WinningHunter | `api_key` | não | reescrever o cliente para MCP |
| Alerta | `healthchecks.ping_url` | não registrado | criar o ping |

## 6. O caminho, em ordem

1. **Escolher 1 produto que feche a conta** e montar o kit dele (A11, A1, A3). Sem isto, o resto queima dinheiro.
2. **Limpar o catálogo:** arquivar o que não vai ser vendido, corrigir os preços "de". Escrita na loja: só com o seu sim, em lotes.
3. **Meta pronta:** conta em USD, pixel pelo canal Facebook e Instagram da Shopify, limite de gasto na conta.
4. **Gravar os números do §4 no Painel** (só você, com a passkey).
5. **Primeiro teste em modo manual:** o A7 escreve o plano, você cria pausado no Gerenciador, ativa, e o A8 lê. US$ 150.
6. **Em paralelo, código:** corrigir o conector da Meta para os nomes reais; proponentes de pausar, ativar e mudar verba; backup fora da VPS; calendário de 2027.
7. **Modo sombra de 14 dias** começa quando a leitura real da Meta funcionar. Autonomia só depois.

## 7. O que eu não sei

- Qual o CPA real deste nicho nos EUA: a conta não tem um dia de histórico.
- O que está de fato ligado no servidor (não o vejo daqui).
- Se o pixel existe em outro negócio da Meta que o conector não mostra.
- As regras oficiais da Meta citadas no D-18 continuam sem conferência: os sites não abrem deste ambiente.

## 8. Respostas do dono (16/12/2026)

| Pergunta | Resposta | O que muda |
| --- | --- | --- |
| O custo na Shopify inclui o frete? | Sim | a tabela do §2.1 vale como custo posto |
| Regras de Meta Ads | Mais conservador: US$ 30/dia por 5 dias | §4 atualizado; o total por conceito (US$ 75) é o mesmo, só mais lento |
| Conta em euro ou nova em dólar | Manter em euro | a taxa do euro passa a ser obrigatória no Painel; todo plano mostra as duas moedas |
| Por onde começar as formações | Os 12 agentes | `docs/formacoes/2026-12-16-playbooks-do-operador.md`, ADR-073 (Proposta) |

A proposta de conta nova em USD (§2.2) fica sem efeito. Abertos: período e moeda da meta de vendas; qual produto entra primeiro em teste.

## 9. Atualização de 16/12 (segunda rodada de respostas)

| Assunto | O dono disse | Lido nas contas (só leitura) |
| --- | --- | --- |
| Pixel | "já fiz" | Dois datasets criados em 15/12: **"Dados da Homefy"** (ligado à conta de anúncio) e **"Pixel da homefy"** (só no negócio). **Nenhum dos dois recebeu um evento ainda.** |
| Limite da conta | €1.000 | Não consigo ler o limite da conta pelo conector; fica pela sua palavra |
| Primeiro produto | Curlify (provável) | US$ 39,90, custo posto US$ 22,00, preço "de" US$ 99,00, 3 cores |
| Sessão do Dreamina | não vai renovar | depois de 27/12 o app não gera vídeo por esse provedor |

**O que isto pede**

- **Um pixel só.** Ligar à loja apenas o "Dados da Homefy" (canal Facebook e Instagram da Shopify) e deixar o outro sem uso. Dois pixels a disparar contam a compra duas vezes.
- **Provar o pixel antes do primeiro euro:** uma visita, um carrinho e uma compra de teste, e ver os três eventos chegarem.
- **Curlify, a conta (estimativa de taxas: 2,9% + US$ 0,30 e 3% de reembolso):**

| Preço | Margem por pedido = CPA de equilíbrio | CPA para sobrar 23% |
| --- | --- | --- |
| 39,90 (hoje) | 15,24 | 6,07 |
| 49,90 | 24,65 | 13,17 |
| 59,90 | 33,86 | 20,08 |

  Kit de 2 unidades **não resolve** enquanto o custo for 55% do preço (2 por US$ 69,90 com custo de US$ 44 pede CPA de US$ 5,39). As alavancas são o preço ou um fornecedor mais barato. O preço "de" US$ 99 precisa de prova ou sai.
- **Sem Dreamina:** os vídeos já gerados continuam válidos. Para vídeos novos, as alternativas ligadas hoje são o Picsart e o ElevenLabs (conectores desta sessão), ainda sem adaptador no app e sem licença comercial marcada.

## 10. Decisão do dono: primeiro teste (16/12/2026)

- **Produto:** Curlify, a **US$ 39,90**.
- **CPA alvo:** 20% do preço = **US$ 8** (regra do dono). No Painel isto é `ads.target_cpa_ratio_bps` = **5200** (52% do equilíbrio de US$ 15,24), no lugar dos 7000 propostos no §4.
- **Meio-termo aprovado:** se a rodada terminar com CPA **entre US$ 8 e US$ 15**, o produto não é largado: repete-se a rodada a **US$ 49,90** (equilíbrio US$ 24,65; alvo de US$ 10). CPA acima de US$ 15 ou nenhuma compra: valem as regras de corte.
- A US$ 39,90 com CPA de 8 a margem líquida é de 18%, abaixo da meta de 23%: o dono aceitou isto para a primeira rodada ("se vender bem aumentamos").
- A segunda rodada a US$ 49,90 é um teste novo: o que se aprendeu a US$ 39,90 vale como indício, não como prova.
