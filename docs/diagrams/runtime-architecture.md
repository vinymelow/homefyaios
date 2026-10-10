# Arquitetura de runtime — 4 processos, 1 banco, 3 entradas

> **Reconstrução.** O diagrama original se perdeu na exportação (`docs/IMPLEMENTATION.md` §3). Este foi redesenhado a partir do texto de §3 e §4.2. Se o original reaparecer, ele vale mais.

A leitura que importa: só o `alfred-executor` alcança plataformas que aceitam escrita, e ele não roda modelo de linguagem. O processo de agentes, que lê a web e conteúdo de terceiros, não tem nenhuma credencial capaz de publicar ou gastar. Nenhum processo chama outro: conversam **só pelo Postgres**.

```mermaid
flowchart LR
  subgraph IN["3 entradas"]
    direction TB
    WH["Webhooks<br/>Shopify · Evolution<br/><i>internet</i>"]
    VZ["Ferramentas de voz<br/>Ultravox<br/><i>internet</i>"]
    DONO["Jarvis · API<br/><i>Tailscale</i>"]
  end

  subgraph EDGE["Caddy"]
    direction TB
    PUB["/webhooks/shopify/*<br/>/webhooks/evolution/*<br/>/voice/tools/*"]
    PRIV["/api/* · /auth/* · Jarvis<br/><i>só dentro da rede privada</i>"]
  end

  subgraph PROC["4 processos (mesma imagem)"]
    direction TB
    API["alfred-api<br/>rotas, webhooks, SSE, auth, voz<br/><i>sem token de escrita</i>"]
    AGT["alfred-agents<br/>agentes LLM + motores E1/E2<br/><i>só tokens de LEITURA</i>"]
    EXE["alfred-executor<br/>executa propostas liberadas<br/><i>únicos tokens de ESCRITA · sem LLM</i>"]
    SCH["alfred-scheduler<br/>despachante do Ledger, jobs agendados"]
  end

  PG[("PostgreSQL 17 + pgvector<br/>Ledger · fila pg-boss · estado")]

  WH --> PUB --> API
  VZ --> PUB
  DONO --> PRIV --> API

  API <--> PG
  AGT <--> PG
  EXE <--> PG
  SCH <--> PG

  AGT -. leitura .-> RD["Anthropic · Apify<br/>Shopify · Meta (leitura)"]
  EXE == escrita ==> WR["Shopify · Meta · TikTok<br/>Klaviyo · Evolution · vídeo · R2"]
  SCH -. sinal de vida .-> HC["healthchecks.io"]
```

| Processo | Papel no banco | Nunca recebe |
| --- | --- | --- |
| `alfred-api` | `api_rw` | Tokens de escrita |
| `alfred-agents` | `agents_rw` | Qualquer token de escrita |
| `alfred-executor` | `executor_rw` | Chave da Anthropic (não roda LLM) |
| `alfred-scheduler` | `scheduler_rw` | Tokens externos |
