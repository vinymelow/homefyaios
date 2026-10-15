# Homefy AI OS — agentes, skills e base de conhecimento

Pacote pronto para colocar os 10 agentes da Homefy para trabalhar **hoje** no Claude
Code (modo manual, Fase 0) e, sem reescrever nada, ser carregado depois pela app Alfred
via Claude Agent SDK.

## O que tem aqui

```
CLAUDE.md                     playbook de orquestração (o Claude Code lê sozinho)
.mcp.json                     Meta Ads, Klaviyo (só leitura) e Apify (lista fechada)
.env.example                  APIFY_TOKEN e APIFY_ACTORS
.claude/
  settings.json               permissões + hook que pede confirmação antes de qualquer escrita
  hooks/
    guard-external-writes.sh  agentes: escrita bloqueada; você: escrita sempre pergunta
    deny-external-writes.sh   segunda trava, dentro de cada agente
  agents/                     10 agentes (a0 a a9), cada um já com as suas skills
  skills/                     45 skills (SKILL.md com passos, regras, exemplos e checklist)
knowledge/                    29 arquivos: marca, operação, ofertas, calendário Q4,
                              categorias, conformidade, frameworks, glossário
sdk/run-agent.ts              como a app roda o mesmo agente pelo Agent SDK
evals/cases.md                testes de aceitação por agente
logs/decisions.csv            registro das suas decisões (vira o conjunto de avaliação)
```

## Como cada agente sabe qual skill usar

Duas camadas, de propósito:

1. **No frontmatter** (`skills:`), o Claude Code injeta o conteúdo completo de cada skill
   no contexto do agente quando ele começa. O agente não precisa "procurar" a skill.
2. **No corpo do prompt** (`<skills>`), o agente lê quando e em que ordem aplicar cada
   uma (por exemplo, o A1 sempre faz fact-extraction → landed-cost → product-scoring).

E uma trava: `Skill` está em `disallowedTools`, então nenhum agente carrega skills de
outro agente por engano.

| Agente | Modelo | Skills |
| --- | --- | --- |
| A0 alfred | sonnet | briefing-writer, decision-card, command-parser |
| A1 product-analyst | sonnet | fact-extraction, landed-cost, product-scoring |
| A2 market-researcher | sonnet | competitor-pdp-teardown, ad-library-mining, review-mining |
| A3 strategist-copywriter | opus | awareness-copy, offer-builder, seasonal-angle, pdp-copy |
| A4 page-builder | sonnet | pdp-assembly, alt-text, ai-discovery-faq |
| A5 auditor | opus | claims-compliance-beauty, urgency-truth-check, delivery-promise-check, ip-terms-check, creative-audit |
| A6 creative-director | sonnet | claude-ads, concept-matrix, hook-library, ugc-script, ai-ugc-disclosure, ads-creative-specs, bfcm-creative-set |
| A7 ads-strategist | opus | claude-ads, budget-envelope, ads-meta-preflight, meta-test-structure, ads-experiment-design, q4-pacing, warm-audience-shift |
| A8 insights-analyst | sonnet | claude-ads, funnel-diagnosis, fatigue-diagnosis, ads-meta-audit, ads-measurement-integrity, ads-experiment-design, weekly-retro, post-bfcm-review |
| A9 retention-writer | sonnet | bfcm-email-calendar, early-access-flow, shipping-cutoff-messaging, delay-notice, sms-compliance |

## Instalação (uns 20 minutos)

1. Instale o Claude Code e o `jq` (`brew install jq` no Mac). Sem `jq` os hooks bloqueiam
   as chamadas dos agentes, de propósito.
2. Descompacte esta pasta, entre nela e rode `chmod +x .claude/hooks/*.sh`.
3. `cp .env.example .env`, preencha `APIFY_TOKEN` e, depois de escolher os atores em
   `knowledge/ops/apify-actors.yaml`, `APIFY_ACTORS` (ids separados por vírgula). Carregue
   o `.env` no terminal antes de abrir o Claude Code (`set -a; source .env; set +a`).
4. Abra `claude` nesta pasta. Rode `/mcp` e faça login:
   - **Meta Ads** (`mcp.facebook.com/ads`, oficial da Meta, beta desde abril de 2026):
     escolha o nível **somente leitura** na tela de consentimento.
   - **Klaviyo** (`mcp.klaviyo.com/mcp?read-only=true`): o parâmetro já desliga as
     ferramentas de escrita.
   - **Shopify**: se você entra no Claude Code com a sua conta claude.ai, o conector
     Shopify que já está ligado aqui aparece sozinho no `/mcp`. Ele tem ferramentas de
     escrita; os hooks bloqueiam para os agentes e pedem a sua confirmação para você.
5. Rode `/agents` e confira que os 10 aparecem.
6. Preencha os `TODO(owner)` (lista abaixo) e rode os testes de `evals/cases.md`.

## Antes de usar em produção: o que só você pode preencher

Em ordem de urgência para o Halloween e o Black Friday:

- [ ] `knowledge/offers/active.yaml`: a oferta de Halloween que está no ar (status ACTIVE) e,
      assim que decidir, early access, BF e CM. Sem isso, os agentes não escrevem nenhuma
      urgência nem desconto, por desenho.
- [ ] `knowledge/ops/shipping_policy.md`: fornecedores com prazos reais (processamento e
      trânsito, mín. e máx.). Sem isso, nenhuma promessa de entrega e nenhuma data de Natal.
- [ ] `knowledge/frameworks/unit-economics.md`: taxa real do Shopify Payments e de devoluções.
- [ ] `knowledge/ops/limits.yaml`: teto diário de anúncio, verba máxima por conceito, teto de IA.
- [ ] `knowledge/brand/guarantee.md` e `knowledge/ops/returns_policy.md`: o texto real da loja.
- [ ] `knowledge/ops/apify-actors.yaml`: um ator por tarefa, testado, com custo.
- [ ] `knowledge/brand/voice.md` e `positioning.md`: confirmar ou ajustar.

## Como usar no dia a dia (exemplos de pedido)

- Produto novo: "Roda o Playbook 1 para https://... custo unitário 6,20."
- Limpeza do catálogo: "Usa o auditor para varrer o catálogo e me traz os BLOCK primeiro."
- Criativos: "creative-director: sprint do Fridge Storage Rack, produto novo."
- Anúncios: "ads-strategist: plano de teste com os criativos aprovados do FSR."
- Domingo: "insights-analyst: weekly retro; depois alfred faz o briefing de segunda."
- E-mail: "retention-writer: calendário de BFCM e o rascunho do convite de early access."

O Claude principal segue o `CLAUDE.md`: chama um agente por vez, guarda a saída em
`work/<produto>/`, passa para o próximo e, no fim, o Alfred monta os cartões. Qualquer
escrita na Shopify, Meta ou Klaviyo pede a sua confirmação, e você registra a decisão em
`logs/decisions.csv`.

## Na app (Agent SDK)

`sdk/run-agent.ts` mostra o caminho: lê o arquivo do agente, usa o corpo como system
prompt, `settingSources: ["project"]` com `cwd` no repositório para descobrir as skills,
`skills: [as do agente]` para restringir, `strictMcpConfig` com as ferramentas da própria
app e `canUseTool` negando qualquer escrita. **Ajuste na Especificação de Implementação:**
lá estava `settingSources: []`; com isso as skills não carregam. Troque para `["project"]`
como acima, mantendo o isolamento por `strictMcpConfig` e pelo `cwd`.

## Limites honestos

- As skills de conformidade são travas operacionais, não parecer jurídico. Categoria nova
  ou caso de fronteira vai para você com `legal_review_suggested`.
- Os nomes das ferramentas do conector Shopify podem mudar; o hook decide por padrão de
  nome (create, update, mutation...), e os testes de hook em `evals/cases.md` mostram que pega os atuais (Shopify, Meta, Klaviyo); confira os nomes reais no `/mcp`.
- `call-actor` do Apify não é bloqueado (é pesquisa), por isso a lista de atores em
  `APIFY_ACTORS` deve conter só atores de leitura; o ator de vídeo fica fora dela.
