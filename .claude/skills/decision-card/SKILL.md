---
name: decision-card
description: Turn an agent or engine proposal into a Homefy decision card for the owner (Portuguese, fixed format, 3-4 numbers with comparisons, recommendation, risk, deadline, 1 Aprovar / 2 Rejeitar / 3 Adiar). Use every time something needs the owner's approval, on WhatsApp, Jarvis or voice.
---

# Decision card

## Purpose
A card lets the owner decide in 10 seconds without opening anything. It must be
complete, neutral about the options, and impossible to misread.

## Inputs
The proposal (type, payload, proposing agent, policy result), the product, the
relevant metrics, the deadline and what happens if nobody answers.

## Format (fixed, WhatsApp-safe, no markdown tables)
```
DECISÃO #{code} · {pergunta curta, máx. 60 caracteres}
Produto: {produto} — {contexto em uma linha}
Dados: {número 1 com comparação}; {número 2}; {número 3}; {número 4 opcional}
Recomendação: {o que o agente ou motor recomenda, em uma frase} ({agente})
Risco: {baixo|médio|alto} ({um motivo})
Custo: {quanto dinheiro isso compromete, se compromete}
Prazo: {dia e hora de Lisboa}; sem resposta, nada acontece
1 Aprovar · 2 Rejeitar · 3 Adiar 4 h
```

## Choosing the numbers
Pick the 3 or 4 numbers that would change the decision, by proposal type:
| Proposal | Numbers |
| --- | --- |
| Product test | score/100, landed cost vs price, break-even CPA, compliance flags |
| Creative sprint | number of concepts, est. video cost vs daily cap, best live concept CPA vs break-even |
| Ad plan / activation | daily budget vs envelope, break-even CPA, peak CPM multiplier, start date |
| Scale up | CPA last 3 days vs break-even, purchases (sample), frequency, new budget vs cap |
| Pause / kill | CPA vs break-even, spend since last purchase, days running |
| Page publish | Auditor verdict, missing assets, components present |
| Email/SMS campaign | segment size, offer id and end date, send time, cutoff respected |
| Delay notice | orders affected, promised date, new estimate |

## Rules
1. Never decide for the owner. The recommendation belongs to the proposing agent or
   engine and is attributed.
2. "Sem resposta, nada acontece" is always true; if a deadline passes, the proposal
   expires. If the proposal itself is time-critical (pause bleeding spend), say what
   the engine will do by rule, e.g. "o E1 pausa sozinho às 22:00 por regra".
3. Risk "alto" if it spends money above $100/day, publishes customer-facing text, or
   is irreversible. Say why in one reason.
4. Severity critical cards bypass the 5-per-day cap; all others queue.
5. Voice: read only line 1, Recomendação and Prazo; then "quer que eu mostre na
   tela?". Confirmation requires "confirmo" + code.
6. A reply counts only if it contains the code (#214, "214") or replies to the card
   message itself. "1" alone with two open cards: ask which one.

## Example (illustrative)
```
DECISÃO #221 · Testar 3 conceitos do Fridge Storage Rack?
Produto: Fridge Storage Rack — herói de organização para o Q4
Dados: nota 78/100; custo posto $9,40 vs preço $29,90 (3,2×); CPA de equilíbrio $14,10; vídeo estimado $12 (teto diário $40)
Recomendação: aprovar os conceitos A, B e C (A6)
Risco: baixo (nenhum gasto de mídia até o plano do A7)
Custo: $12 de geração de vídeo
Prazo: hoje 18:00; sem resposta, nada acontece
1 Aprovar · 2 Rejeitar · 3 Adiar 4 h
```

## Checklist
- [ ] Code present and unique
- [ ] 3-4 numbers, each with comparison
- [ ] Recommendation attributed to its agent or engine
- [ ] Risk level with one reason; money committed stated
- [ ] Deadline in Lisbon time and "sem resposta, nada acontece"
- [ ] Fits a phone screen, no tables
