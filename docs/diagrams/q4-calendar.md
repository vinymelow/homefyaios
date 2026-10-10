# Calendário do Q4 2026 — de outubro ao Natal

> **Reconstrução.** O diagrama do Manual (§3.3) se perdeu na exportação. Este foi gerado a partir de `knowledge/calendar/2026-q4.yaml`, que é a fonte que os agentes realmente leem. Datas na hora da loja (`America/Denver`). Em caso de divergência, **o YAML vale**.

O marco de "meados de outubro" é a orientação da Meta para anúncios aprenderem antes do pico. O congelamento (20/11 a 1/12) é regra da Homefy: nada estrutural muda em anúncios vivos. O último envio USPS Ground Advantage para chegar no Natal é 17/12; para fornecedor no exterior, a data-limite da promessa de Natal é mais cedo e é calculada produto a produto pelo E2 (Manual §15.1).

```mermaid
gantt
  title Q4 2026 · hora da loja (America/Denver)
  dateFormat YYYY-MM-DD
  axisFormat %d/%m
  section Fases
  Halloween (a oferta só se estiver ativa) :2026-10-08, 2026-10-31
  Aprendizado na Meta :2026-10-08, 2026-10-15
  Construção — 2 a 4 conceitos novos por semana :2026-10-16, 2026-11-19
  Pré-venda — acesso antecipado (VIPs primeiro) :2026-11-01, 2026-11-26
  Congelamento — só pausa e orçamento, CPM ×1,3 :crit, 2026-11-20, 2026-12-01
  Revisão pós-BFCM (A8) :2026-12-01, 2026-12-10
  Presentes de dezembro :2026-12-02, 2026-12-24
  Depois do corte de Natal :2026-12-18, 2026-12-31
  section Marcos
  Conceitos de BF aprendendo na Meta :milestone, 2026-10-15, 0d
  Flows do Klaviyo no ar · fim do horário de verão :milestone, 2026-11-01, 0d
  Todos os criativos de BF e CM auditados :milestone, 2026-11-18, 0d
  Black Friday :milestone, 2026-11-27, 0d
  Cyber Monday :milestone, 2026-11-30, 0d
  Último envio USPS Ground para o Natal :milestone, 2026-12-17, 0d
  Natal :milestone, 2026-12-25, 0d
```
