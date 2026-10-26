# ADR-047 — M6: anúncios em modo sombra (Meta, E2, E1 e X2 só criando rascunho pausado)

- **Status:** Aceita
- **Aceite:** 22/10/2026, com o aceite em falso do M6 nas duas pilhas: CI run 85, 107 testes de ponta a ponta na Compose
- **Origem:** Blueprint §9 (motor de regras de mídia), Especificação §10.3 e §14.2, `docs/ROADMAP.md` (M6), estudo D-18 (`docs/estudos/D-18-regras-de-corte-e-escala.md` §9: o dono NÃO fixou nenhum número de corte ou de escala; os números só saem dos 14 dias de modo sombra), D-13 (moeda e fuso da conta de anúncios confirmados quando a conta real ligar), D-22 (TikTok e Google só depois de a Meta provar o ciclo). A ADR de armazenamento das páginas por ângulo (D-21/D-23), antes chamada 047, passa a ser a **049** (a 048 virou o visual Apple, G-180).
- **Data:** 2026-10-21

## Contexto

O M5a e o M5b estão aceitos na pilha nativa. O M6 é o primeiro marco que fala com dinheiro de anúncio, então três regras pesam mais que o resto: **nada nasce ativo** (INV-006), **nenhum agente com LLM tem credencial que gasta** (INV-001) e **sem dado, sem escala** (INV-011). Pelo Blueprint, nas duas primeiras semanas o E1 só PROPÕE e o sistema compara com o que o dono decidiria; a autonomia só sobe com concordância alta.

O que o dono já decidiu (D-18, 20/10): testar **menos conceitos com mais verba**, um produto por vez, €30–50/dia por ~3 dias, escala gradual sobre vendas. O que ele **não** decidiu: os múltiplos de corte e de escala, o tempo de espera, o CPA de equilíbrio (sai do preço e do custo de cada produto). Por isso este marco constrói a MÁQUINA e deixa cada número como parâmetro **sem valor inicial**: regra com parâmetro indefinido não dispara (INV-011), e o relatório de concordância é o instrumento que dá o número ao dono.

Nada de verdade é tocado: tudo roda contra uma **Meta falsa de rede** (ADR-037), como a Shopify, o vídeo e o WinningHunter falsos.

## Decisão

1. **Modo sombra é a única forma de operar.** O E1 nunca executa nada no M6. Cada regra disparada vira um **registro de sombra** (`ads.shadow_proposals`), não uma proposta de execução; o dono responde no Jarvis (`concordo` / `não concordo` / `adiar`) e a resposta alimenta o **relatório de concordância**. O nível de autonomia de anúncio fica em L0 e nenhuma ação `ads.activate`, `ads.pause` ou `ads.budget_change` é executada por regra (o X2 só as cumpre quando o dono as aprova, e a ativação nunca é automática).
2. **O X2 só cria RASCUNHO PAUSADO.** Um plano de teste aprovado vira campanha, conjuntos e anúncios criados **pausados**, com orçamento diário explícito dentro do teto (`POL-LIMITS-001`: `ads.daily_spend_cap_cents`, `ads.max_test_budget_per_concept_cents`, `ads.min_daily_budget_per_adset_cents`, todos sem valor inicial, `when_undefined: deny`). Ativar é outra ação (`ads.activate`), com política própria e cartão do dono; o rótulo de IA do criativo precisa estar confirmado (P2) ou a ativação é negada.
3. **A plataforma é uma porta (`AdsPlatform`).** Leitura (`accounts`, `insights`) e escrita (`createPaused`, `setBudget`, `pause`) em interfaces separadas: a leitura pode viver no `alfred-scheduler` com token SÓ de leitura; a escrita só existe no `alfred-executor` (INV-001). Adaptadores: o **falso de rede** (`fake-meta`, JSON sobre HTTP, com injeção de defeito) vem primeiro; o real fala com `https://mcp.facebook.com/ads` pelo cliente MCP oficial, chama ferramentas **por nome** (nenhum modelo escolhe ferramenta) e confere nome e hash do schema de cada uma contra `connectors/meta/tools.lock.json`; se uma ferramenta usada mudou, as escritas desligam e o kill switch sobe ao nível 1 (INV-007). O adaptador real nasce `verified: false` (escrito a partir da documentação, como o Kling e o Veo) e só liga com o token e a conta do dono (portão P1).
4. **Tabelas** (migração própria, reversível, só-acréscimo no que importa): `ad_accounts` (plataforma, id externo, moeda, fuso, estado), `ad_entities` (nível campanha/conjunto/anúncio, id externo, pai, produto, criativo, `status` e `daily_budget_cents`), `metrics_daily` (plataforma + entidade + dia no fuso da conta; gasto, impressões, cliques, carrinhos, checkouts, compras, receita, frequência) e `ad_shadow_proposals`. Dinheiro em centavos inteiros (INV-010); `metrics_daily` é só-acréscimo por dia fechado, com correção por linha nova.
5. **Moeda.** O dono orça em euros (D-18). O Alfred guarda centavos de dólar; uma conta que não é em dólar **não é ingerida** até o dono registrar a taxa (parâmetro `ads.fx.*`, uma vez, com a data): converter em silêncio mudaria o gasto que o teto confere. O primeiro adaptador e os testes usam conta em dólar.
6. **E2 (margem e equilíbrio) é função pura.** `margem = preço − custo − frete − taxas − reembolsos esperados − impostos`; `CPA de equilíbrio = margem`; `ROAS de equilíbrio = AOV ÷ margem`; `CPA alvo = equilíbrio × razão` (a razão, as taxas, os reembolsos e os impostos são parâmetros do dono, sem valor inicial). Faltou preço, custo ou taxa: o resultado é `missing: [campos]` e **nenhum teste nasce** (Blueprint §9.1, INV-011). Sai em inteiros (centavos; ROAS em milésimos).
7. **E1 (regras) é uma máquina de estados pura sobre `metrics_daily`**: `TEST → LEARN → SCALE_CANDIDATE → SCALE → FATIGUE → KILL` (e `PAUSED_STOCK`). Cada limiar (matar sem compra, matar por CPA, compras mínimas, passo de escala, espera entre passos, queda de CTR, divergência Shopify×Meta) é um parâmetro **sem valor inicial** em `limits`; a regra cujo parâmetro falta fica **inativa e o relatório diz qual**. A divergência de rastreio acima do limite do dono bloqueia a proposta de escala (Blueprint §9.4). Fadiga não mexe em orçamento: pede criativo novo ao A6.
8. **Ingestão a cada 3 horas** (job do `alfred-scheduler`, fila própria, idempotente por plataforma + entidade + dia): grava `metrics_daily`, emite `metrics.ingested` e acorda o E1. Sem coleta nova há mais de 3 h o dado é marcado velho e o E1 não propõe escala (INV-011).
9. **A7** (Estrategista de Anúncios) entra no app como o agente que já está nas fichas (`ads-strategist`): lê o criativo aprovado, pede o envelope ao E2 e devolve um `AdTestPlan` validado por schema (INV-005). **Não define orçamento** (pergunta ao E2). O plano vira a proposta `ads.create_paused` (executor X2), que passa pela política e pelo cartão do dono.
10. **Telas.** Anúncios (tabela por produto com estado, gasto, compras, CPA contra o equilíbrio, ROAS, frequência, tendência de CTR, última regra e próxima proposta; detalhe com a árvore campanha → conjunto → anúncio) e o cartão de concordância. Os números do dia mostram a defasagem da última coleta.
11. **Eventos novos** (cada um com schema, linha na §6.3 e teste de contrato): `ads.plan.proposed`, `ads.shadow.proposed`, `ads.shadow.answered`, `ads.account.synced`; os já existentes (`ad.created_paused`, `ad.activated`, `ad.paused`, `metrics.ingested`, `rule.fired`) passam a ser emitidos.
12. **O que o M6 não faz:** ativar anúncio sozinho; mudar orçamento sozinho; fixar qualquer múltiplo de corte ou de escala; TikTok e Google (M9/M10); ligar a conta real (portão do dono: token de leitura, moeda/fuso da conta, regras do MCP da Meta).

## Consequências

- O dono ganha, ao fim do marco, o instrumento para decidir os números: o relatório mostra, por regra, o que o E1 teria feito e o que ele decidiu.
- O custo de construir sem os números é ter muita lógica "inativa por padrão"; é intencional e é o que o D-18 pede.
- O adaptador real da Meta fica sem prova contra a plataforma até o portão P1; o teste de contrato usa o falso e o lock de ferramentas.

## Alternativas descartadas

- **Fixar os múltiplos do Blueprint §9.3 como padrão:** o dono pediu explicitamente que não se fixe número antes dos 14 dias de sombra (D-18).
- **O E1 propor ações executáveis já no M6:** violaria o modo sombra e a regra "agentes propõem, política decide".
- **Converter moeda em silêncio:** esconderia o gasto real do teto.
