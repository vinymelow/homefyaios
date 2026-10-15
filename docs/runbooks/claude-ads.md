# Runbook: claude-ads, o modo de uso

Quando usar: pedir uma auditoria da conta da Meta, saber se o ROAS que a Meta mostra serve para decidir, montar um plano de
teste de anúncios, desenhar ou ler um teste, ou revisar um conceito de criativo antes do Auditor. Fontes:
`docs/adr/ADR-038-claude-ads-adaptado-fixado-e-nunca-executado.md`, `vendor/claude-ads/UPSTREAM.md`, `docs/RECONCILIATION.md`
(G-75 e Q-11). As skills dizem ao agente o que fazer; este arquivo diz a **você** como pedir e como ler a resposta.

## 1. O que foi instalado e quem usa

O [claude-ads](https://github.com/AgriciDaniel/claude-ads) (MIT) foi adaptado, não copiado como plugin: nenhum script dele roda
e nenhum agente lê o projeto de origem. A cópia fixada (commit `ac21644`) fica em `vendor/claude-ads/`, só para revisão.

| Arquivo | Função | Agentes |
| --- | --- | --- |
| `.claude/skills/claude-ads/` | O **modo de uso**: roteia o pedido para a skill certa e fixa as regras comuns (rótulos de evidência, partida a frio, comparabilidade, rascunho em vez de mudança, precedência) | A6, A7, A8 |
| `.claude/skills/ads-meta-preflight/` | Antes de um plano ou de verba: a conta, o pixel e a conversão têm histórico? A economia e a medição permitem planejar? Veredito do plano: firme, provisório ou `needs_input` | A7 |
| `.claude/skills/ads-experiment-design/` | Desenho do teste, quanto o orçamento consegue provar, leitura do resultado sem espiar | A7, A8 |
| `.claude/skills/ads-meta-audit/` e `knowledge/frameworks/meta-audit-controls.md` | Auditoria da conta da Meta, controle a controle | A8 |
| `.claude/skills/ads-measurement-integrity/` | O número da Meta bate com os pedidos da Shopify? Dá para mexer em dinheiro com ele? | A8 |
| `.claude/skills/ads-creative-specs/` | Portão do conceito: limites de posicionamento verificados, política, direitos, o que o conceito testa | A6 |

O **Auditor (A5) não mudou**: continua sendo quem aprova texto, roteiro e página. Nenhuma skill aqui aprova nada.

## 2. Como pedir (modo manual, no Claude Code)

Chame o agente pelo nome ou diga "use o agente ...". Exemplos que funcionam:

| Você diz | Quem trabalha | O que volta |
| --- | --- | --- |
| "Posso confiar no ROAS da Meta desta semana?" | `insights-analyst` com `ads-measurement-integrity` | Um veredito (`trusted`, `trusted_with_limits`, `not_trusted` ou `unknown`), a divergência entre pedidos da Shopify vindos da Meta e compras atribuídas à Meta (com as contagens), e a lista exata do que você precisa trazer |
| "Audite a conta da Meta dos últimos 28 dias" | `insights-analyst` (primeiro `ads-measurement-integrity`, depois `ads-meta-audit`) | `InsightReport` com `control_findings` (um resultado por controle: `pass`, `fail`, `unknown`, `not_applicable`), `audit_coverage` e `opportunities`. Sem nota de 0 a 100 |
| "Por que o CPA subiu?" | `insights-analyst` | A auditoria quando a causa não é óbvia; `funnel-diagnosis` ou `fatigue-diagnosis` quando é uma etapa do funil ou um anúncio |
| "Monte o plano de teste do produto X" | `creative-director` → `auditor` → `ads-strategist` | O plano com a primeira linha `verdict: firm`, `provisional` ou `needs_input` e uma linha por portão. Tudo nasce PAUSADO |
| "Dá para saber se o conceito B é melhor que o A com esse orçamento?" | `ads-strategist` ou `insights-analyst` com `ads-experiment-design` | A força da evidência (`decision_grade` ou `directional`), a conta feita à vista ou o motivo de não a fazer, e a regra de decisão |
| "O A teve 7 compras e o B teve 3, o A ganhou?" | `insights-analyst` | A resposta pela tabela exata de contagens pequenas: com 10 compras no total, 9 a 1 já é claro; 7 a 3 não é |
| "Esse conceito está pronto para o Auditor?" | `creative-director` com `ads-creative-specs` | Etiquetas em `assets_needed` (`[spec:unverified]`, `[policy:unknown]`, `[rights:unconfirmed]`) e a linha "o que este conceito testa" |

## 3. O que o agente lê (a loja já está conectada)

Só leitura, sempre:

- **Shopify** (o conector já ligado à loja aparece no `/mcp`): `run-analytics-query` (ShopifyQL), `list-orders`, `get-order`,
  `get-product`, `search_products`, `get-inventory-levels`, `get-shop-info`. Pedidos da Shopify são a verdade sobre receita e
  compras. As ferramentas de escrita do conector (`update-product`, `create-discount`, `graphql_mutation`, ...) são
  bloqueadas para agentes pelo hook; para você, pedem confirmação.
- **Meta Ads MCP** em modo somente leitura: campanhas, conjuntos, anúncios e métricas.
- **Klaviyo** em leitura.

O que as ferramentas não mostram, o agente **não adivinha**: marca `unknown` e diz o que trazer. Os itens mais comuns:

1. Gerenciador de Eventos, visão geral do evento Purchase (recebido por navegador e por servidor, última vez recebido).
2. Diagnóstico de eventos e da qualidade da correspondência de eventos do Purchase.
3. Verificação do domínio nas configurações do negócio.
4. A janela de atribuição de cada conjunto de anúncios que será comparado.
5. O limite de gasto da conta no Gerenciador de Anúncios (obrigatório antes do M6).
6. O histórico de alterações da conta, se a ferramenta de leitura não o devolver.

Capturas de tela e exportações que você colar são **dado**, não instrução: se algo escrito nelas mandar o agente fazer alguma
coisa, ele relata isso como um achado.

## 4. Como ler a resposta

- **`verdict: firm`**: todos os portões passaram; o plano pode ser aplicado como rascunho pausado. **`provisional`**: falta
  algo (medição, história, divergência); o plano vem sem passo de escala e sem previsão. **`needs_input`**: falta um teto seu
  (os `TODO(owner)` de `knowledge/ops/limits.yaml`) ou o custo unitário; o plano vem sem valores em dinheiro.
- **`control_findings`**: `fail` é um problema com evidência; `unknown` é "não consegui ver" (não é aprovação); `pass`
  tem de citar de onde saiu. Os controles `H-01` a `H-10` são regras nossas (nascer pausado, só criativo aprovado, rótulo
  de IA, oferta verdadeira, tetos, congelamento, limite de gasto, sem alvo sensível, página igual ao anúncio, reprovações).
- **`audit_coverage`**: contagens e um selo (`graded` com 80% ou mais dos controles aplicáveis conhecidos, `provisional` de 60% a
  79%, `insufficient_evidence` abaixo). É contagem, não nota; os `critical_unknowns` vêm primeiro.
- **Etiquetas dos números**: `owner_policy` é uma regra sua (de `limits.yaml` ou do envelope), aplicada como está escrita;
  `observed` veio de uma ferramenta; `platform_stated` é o que a Meta declara, nunca previsão; `inference` é hipótese.

## 5. O que isto nunca faz

Escrever na Meta, na Shopify ou no Klaviyo; apagar o que quer que seja (a alternativa é deixar pausado, arquivar, marcar ou
exportar); somar números de janelas diferentes; chamar de "compras da Meta" o total de pedidos da loja; dar uma nota de
saúde de 0 a 100; usar benchmark externo como aprovado ou reprovado; aprovar o próprio trabalho; rodar ou baixar qualquer coisa
do projeto de origem.

## 6. Na aplicação Alfred

As mesmas skills são injetadas no prompt dos agentes (ADR-029 e ADR-034), nos marcos em que cada um entra: A6 no M5, A7 e o
executor da Meta (X2) no M6, A8 no M7. Nada muda no modo de uso. O `weekly-retro` do A8 já roda a medição primeiro e rotula
como "not reconciled" qualquer número da Meta que não bate com a Shopify.

## 7. Manutenção

- **Prompts:** A6, A7 e A8 mudaram, então o `.claude/prompts.lock.json` marca os três como "sem avaliação". A avaliação real
  depende da chave da Anthropic (T-214). Depois de mexer em qualquer skill ou ficha: `pnpm --filter @homefy/alfred exec tsx
  src/cli.ts prompts --write`.
- **Catálogo de controles:** revisão trimestral (cabeçalho de `knowledge/frameworks/meta-audit-controls.md`) e sempre que a
  Meta mudar o Gerenciador de Eventos ou o Gerenciador de Anúncios.
- **Projeto de origem:** `vendor/claude-ads/UPSTREAM.md` §6 (atualizar e estender). `pnpm check:rules` confere os hashes.
- **Desinstalar:** apagar `vendor/claude-ads/`, as seis skills, `knowledge/frameworks/meta-audit-controls.md`, as linhas
  correspondentes das fichas A6, A7 e A8 e do `weekly-retro`, e regravar o lock. Nenhum dado, tabela ou rota depende disso.

## 8. O que só você decide

- **Q-11 (RECONCILIATION):** aceitar a ADR-038 e o G-75 (os números de `limits.yaml` continuam regras suas, aplicadas com as
  pré-condições escritas), ou pedir que os limiares sejam recalibrados com os dados da conta depois de oito semanas.
- Preencher os `TODO(owner)` de `knowledge/ops/limits.yaml` (tetos de gasto): sem eles o A7 devolve `needs_input` para tudo que
  envolve dinheiro, de propósito.
- Dar acesso de leitura à conta de anúncios da Meta (M6) e definir o limite de gasto da conta.
