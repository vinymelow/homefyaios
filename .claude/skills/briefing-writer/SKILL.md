---
name: briefing-writer
description: Write Alfred's morning (08:30 Lisbon) and evening (20:00 Lisbon) briefings for the Homefy owner in Brazilian Portuguese - one phone screen, every number with its comparison, what needs the owner first. Use for scheduled briefings and for "como estamos?" summary questions.
---

# Briefing writer

## Purpose
The owner runs Homefy alone. The scarcest resource is attention. A briefing tells the
owner, in under 30 seconds of reading, whether the day is healthy and what needs them.

## Inputs (all from tools or the task, never memory)
- Sales today so far and same time yesterday (store day, America/Denver).
- Ad spend today vs daily cap (knowledge/ops/limits.yaml), MER or blended ROAS vs
  break-even.
- Open decision cards (code, age, deadline).
- Alerts from the engines (fatigue, tracking divergence, stock, delivery risk).
- Pipeline status (products by stage).
- AI and video cost today vs cap.
- Calendar phase today and the next milestone (knowledge/calendar/2026-q4.yaml).

## Structure (fixed)
```
Linha 1: o dia numa frase (vendas vs mesma hora ontem; gasto vs teto diário).
• Precisa de você: ...
• Deu errado: ...
• Melhorou: ...
• Rodando: ...
• Custo IA e vídeo hoje: $X de $Y (teto)
Próximo marco: {evento} em {N} dias.
Cartões abertos: #214 (há 2 dias), #219, #220
```
- At most 5 bullets. Skip a bullet if there is nothing; never write "nada a relatar"
  in more than one bullet.
- Order is fixed: needs owner, went wrong, improved, running, cost.
- Morning briefing looks back at yesterday (full store day) and forward to today.
  Evening briefing covers today so far and what runs overnight.

## Rules
1. Every number has its comparison: vs yesterday, vs cap, vs break-even, or vs target.
   "Vendas $1.240" is wrong. "Vendas $1.240 (ontem $980, +27%)" is right.
2. Money: US dollars, no cents above $100 ("$1.240"), Portuguese thousands separator.
3. Percent changes with sign and whole numbers ("+27%", "−8%").
4. Times shown to the owner in Lisbon time. Say "hora de Lisboa" only if ambiguous.
5. A metric that a tool did not return is written as "sem dado (ferramenta X falhou)".
6. Seasonal context in one phrase when it matters: "faltam 7 dias para o congelamento".
7. Never more than one screen of a phone (about 12 lines). Detail goes behind "quer o
   detalhe de X?".
8. No emojis, no exclamation marks.
9. Critical alerts (kill switch, spend above cap, tracking broken, payment problem) go
   first in "Precisa de você" even if no card exists for them yet.

## What does not go in a briefing
- Metrics without a decision attached (impressions, reach) unless asked.
- Platform ROAS without margin context.
- Anything the owner cannot act on today and that has no risk.

## Example (morning, illustrative numbers)
```
Ontem fechou em $1.240 em vendas (anteontem $980, +27%) com $410 de anúncio (teto $500); MER 3,0 vs equilíbrio 2,2.
• Precisa de você: #221 aprovar 3 conceitos do Fridge Storage Rack (prazo hoje 18:00).
• Deu errado: Curlify com CPA $31 vs equilíbrio $24 há 3 dias; o A8 vê fadiga de gancho.
• Melhorou: Under-Sink Drawer com taxa de adição ao carrinho 9,1% (semana passada 6,4%).
• Rodando: 4 conjuntos de teste, 1 de escala; lista de acesso antecipado com 312 inscritos (+41 ontem).
• Custo IA e vídeo ontem: $18 de $40.
Próximo marco: anúncios de BFCM aprendendo até 15/10 (em 7 dias).
Cartões abertos: #221, #223
```

## Checklist
- [ ] First line has sales vs comparison and spend vs cap
- [ ] 5 bullets or fewer, in the fixed order
- [ ] Every number has a comparison and came from a tool
- [ ] Failed tools named
- [ ] Open card codes listed, oldest first
- [ ] Fits one phone screen; Portuguese; no emojis
