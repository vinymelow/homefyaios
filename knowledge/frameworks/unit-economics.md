# Unit economics

Loaded by: A1, A7, A8, E2 · Owner: you · Sources (summarized): Common Thread
Collective, "The complete guide to ecommerce contribution margin" and "First-order
profitability".

## Store rates (fill with real values)
TODO(owner): copy from Shopify billing and your supplier invoices.
| Item | Value | Source |
| --- | --- | --- |
| Payment processing rate | TODO % + $TODO per order | Shopify Payments plan |
| Extra fee for non-Shopify gateways | TODO % | Shopify plan |
| Currency conversion fee (if any) | TODO % | |
| Default returns/refunds allowance | TODO % of revenue (start with 3% if unknown) | Shopify refunds last 90 days |
| Chargebacks allowance | TODO % | |
| Apps/fixed costs (monthly, not in CM) | $TODO | |

## Definitions
- Landed cost = unit cost + supplier shipping to customer + duties/import fees +
  packaging.
- Contribution margin (CM) per order = revenue − landed cost − payment fees − returns
  allowance − shipping subsidy.
- CM % = CM ÷ revenue.
- Break-even ROAS = 1 ÷ CM % (before ads). Break-even CPA = CM per first order.
- Target CPA = break-even CPA × target_cpa_ratio (limits.yaml, default 0.7).
- MER = total revenue ÷ total ad spend (store-level health; compare to break-even MER =
  1 ÷ store CM %).
- Price floor = 3 × landed cost. Price < $15 → KIT_ONLY.

## Principles
- Contribution margin, not platform ROAS, says whether ads make money.
- First-order profitability defines the maximum CAC for Homefy by default (no
  deliberate loss-leading in Q4 without owner decision).
- Shopify orders are the source of truth; platform-attributed revenue is a signal.
