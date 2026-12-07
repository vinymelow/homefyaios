---
doc: protocolos/clickup.md
versao: 1 (modelo; sem espaço da Homefy no ClickUp)
data: 04/12/2026
dono: Vinycius (cria o espaço e aprova) · Claude (lê)
revisao: quando o espaço da Homefy existir e depois do 1.º brief lido por aqui
---

# Protocolo ClickUp · briefings

O ClickUp ligado hoje não é da Homefy (D10, D31): **não se usa, nem para ler.** Até existir um espaço da Homefy, o brief chega no chat (M1). Este doc define o modelo para quando o espaço existir, numa versão simples.

## 1. Identidade esperada (P0)

Antes de ler: confirmar que o workspace e o espaço se chamam Homefy (`clickup_get_workspace_hierarchy`). Se não: parar, dizer o lido e o esperado.

Permissão: **só leitura** (instruções do projeto). O Claude não cria, comenta, move nem fecha tasks; diz ao Vinycius o estado para onde a task deve passar.

## 2. Onde vivem os briefs

Espaço `Homefy` › pasta `Email` › lista `Newsletters`. Uma task por envio. Os flows não passam pelo ClickUp.

## 3. Task-modelo

**Nome:** `DD/MM · HCn · Tema` (ex.: `12/12 · HC3 · Fridge organizers`).

**Campos:**

| Campo | Tipo | Obrigatório | Exemplo |
| --- | --- | --- | --- |
| Data de envio | data | sim | 12/12/2026 |
| Categoria | lista: HC1 a HC8 | sim | HC3 Coleção |
| Objetivo | lista: conversão, retenção, reativação, serviço | sim | conversão |
| Produto ou coleção | URL `homefyshop.online` | sim | `/collections/kitchen` |
| Oferta | texto | não | "nenhuma" ou o código e a data de fim reais |
| Audiência | lista: A01, A02, A04, outra | sim | A02 |

**Descrição fixa (copiar e preencher):**
```
Objetivo do clique:
Produto(s) ou coleção (links):
Oferta real (código, %, mínimo, data de fim) ou "nenhuma":
O que tem de aparecer:
O que não pode aparecer:
Notas para o hero:
```

**Anexos com nomes fixos:**

| Nome | O que é |
| --- | --- |
| `hero.jpg` (ou `hero.png`) | Hero pronto (modo M2), 1200 px de largura |
| `foto-1.jpg`, `foto-2.jpg`… | Fotos de produto (Shopify ou fornecedor) |
| `referencia.png` | Referência visual, se houver |

## 4. Estados

`Brief` → `Pronto para Claude` → `Rascunho` → `Aprovação` → `Agendado` → `Enviado`

| Estado | Quem move | Entra quando |
| --- | --- | --- |
| Brief | Vinycius | Task criada |
| Pronto para Claude | Vinycius | Campos obrigatórios preenchidos |
| Rascunho | Vinycius, depois da resposta 1 | Ficha e copy entregues |
| Aprovação | Vinycius, depois da resposta 2 | HTML e QA entregues |
| Agendado | Vinycius | Agendado no Klaviyo (P5) |
| Enviado | Vinycius | Depois do envio; a linha entra em `registo/envios.md` |

## 5. Leitura pelo Claude

1. P0.
2. Ler as tasks em "Pronto para Claude" (`clickup_filter_tasks` por estado) e escolher a pedida.
3. Ler campos, descrição e anexos (`clickup_get_task`, `clickup_download_task_attachment`).
4. Se faltar um campo obrigatório: dizer qual na resposta 1 e não inventar.
5. Duas fontes de brief para o mesmo tema (chat e ClickUp): mostrar as duas e perguntar (T15).
