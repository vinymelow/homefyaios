# Homefy AI OS

**Alfred** é o backend: orquestra os agentes, decide, executa, lembra e fala com o dono no WhatsApp. **Jarvis** é o HUD web com voz: mostra o estado da operação e recebe ordens. Os dois leem e escrevem o mesmo registro de eventos, o **Ledger**, e por isso nunca discordam sobre o que aconteceu.

> Agentes **propõem**. O motor de políticas **decide**. Executores **executam**. Nenhum agente com LLM tem credencial que publique ou mova dinheiro.

## Onde estamos

A construção segue onze marcos (do M0 ao M8, com o M5a e o M5b entre o M5 e o M6, na ordem que o dono aprovou), um de cada vez. Um marco só começa quando o anterior foi **aceito em falso**: o critério demonstrado por testes automáticos e pela aplicação rodando contra conectores falsos, sem tocar loja, anúncio ou cliente reais. O **aceite no real** depende de contas e dados que só o dono fornece.

| Marco                 | Entrega                                                                                                  | Em falso | No real         |
| --------------------- | -------------------------------------------------------------------------------------------------------- | -------- | --------------- |
| M0 Fundação           | Monorepo, Ledger, autenticação por passkey, tempo real (SSE), Jarvis mínimo, kill switch, infra          | Aceito   | Depende do dono |
| M1 Catálogo           | Leitura da Shopify, webhooks com HMAC, reconciliação noturna, tela Pipeline                              | Aceito   | Depende do dono |
| M2 Product Engine     | Agentes A1 a A5, orquestrador, motor de políticas, telas Decisões e detalhe do produto                   | Aceito   | Depende do dono |
| M3 Publicação         | Executor X1 com foto do estado anterior (snapshot) e reversão                                            | Aceito   | Depende do dono |
| M4 WhatsApp e voz     | Cartões de decisão, briefing, kill switch por mensagem e por voz                                         | Aceito   | Depende do dono |
| M5 Criativos UGC      | Agente A6, vídeos, checagens automáticas, revisão por amostragem                                         | Em curso | A fazer         |
| M5a Descoberta        | Agente A1 em dois modos (link e descoberta proativa), conector WinningHunter só de leitura, lote semanal | A fazer  | A fazer         |
| M5b Ativos da página  | Imagens e vídeos de demonstração da página, auditados pelo A5, com cartão de aprovação                   | A fazer  | A fazer         |
| M6 Anúncios (sombra)  | Meta com tudo pausado; E1 e E2 propõem sem executar                                                      | A fazer  | A fazer         |
| M7 Autonomia limitada | Pausar e ajustar orçamento dentro dos tetos; Klaviyo; retro semanal                                      | A fazer  | A fazer         |
| M8 Operações e canais | Exceções de pedido e estoque, TikTok, Google em leitura                                                  | A fazer  | A fazer         |

O painel completo, com tickets, critérios e portões do dono, é [`docs/ROADMAP.md`](docs/ROADMAP.md). Critérios que dependem de tempo (14 dias de modo sombra, 30 dias sem incidente) ou de dados reais só são marcados quando acontecem.

## Por onde começar a ler

1. [`docs/BLUEPRINT.md`](docs/BLUEPRINT.md): o quê e por quê.
2. [`docs/IMPLEMENTATION.md`](docs/IMPLEMENTATION.md): como. Tabelas, rotas, tipos e testes; é o contrato do código.
3. [`docs/AGENTS-MANUAL.md`](docs/AGENTS-MANUAL.md): os agentes, com prompts, integrações, conhecimento e skills.
4. [`docs/RECONCILIATION.md`](docs/RECONCILIATION.md): onde as fontes se contradizem e qual decisão vale.
5. [`docs/ROADMAP.md`](docs/ROADMAP.md): marco atual, tickets e portões.

As decisões de arquitetura ficam em [`docs/adr/`](docs/adr/) e as regras invioláveis em [`docs/rules/INVARIANTS.yaml`](docs/rules/INVARIANTS.yaml). Cada regra tem pelo menos um mecanismo que a impõe (teste, restrição de banco, regra de lint ou verificação de CI), e `pnpm check:rules` falha se uma regra perder o seu.

## Estrutura

| Pasta                    | O que tem                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `apps/alfred`            | O backend: API, agendador, agentes, orquestrador, executores e conectores                                |
| `apps/jarvis`            | O HUD web (Next.js)                                                                                      |
| `packages/*`             | Contratos (zod), núcleo (dinheiro, tempo), banco e migrações, motor de políticas, HTML, tokens de design |
| `.claude/`, `knowledge/` | Os agentes, as skills e a base de conhecimento que a aplicação carrega                                   |
| `infra/`                 | Docker Compose, Caddy e o fluxo de segredos                                                              |
| `vendor/`                | Cópias fixadas de código de terceiros (hoje o claude-ads, MIT): só leitura, nunca executadas (ADR-038)   |
| `e2e/`                   | Testes de ponta a ponta com Playwright (Chromium e passkey virtual)                                      |
| `docs/`                  | Blueprint, especificação, manual dos agentes, roteiro, ADRs, runbooks                                    |
| `docs/painel`            | O Painel Homefy (Artifact): fonte, testes, protocolo e a avaliação do protótipo do dono                  |

## Rodar

Requer Node 24, pnpm 10 e Docker (o Postgres 17 dos testes sobe por Testcontainers).

```bash
pnpm install            # dependências
pnpm verify             # tipos, lint, formatação, regras, testes unitários, de integração e de contrato, e as regras do painel
pnpm e2e                # Playwright contra Postgres, Alfred e Jarvis (E2E_STACK=compose usa as imagens)
pnpm infra:init         # segredos locais aleatórios em infra/secrets/*.env (nunca versionados)
pnpm infra:up           # a pilha toda em Docker Compose: http://localhost:3000
```

## Segurança

Nenhum segredo vai para o repositório, para os logs ou para o front-end (INV-008): `infra/secrets/*.env` é ignorado e só `*.enc` (sops/age) é versionado. Os documentos descrevem a loja real, então **este repositório é privado** (Blueprint §11; decisão Q-01, resolvida, em [`docs/RECONCILIATION.md`](docs/RECONCILIATION.md)).
