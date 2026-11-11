---
name: early-access-flow
description: Write Homefy's welcome email flow with the Black Friday early-access invite - what each of its emails does, what may be promised about early access before an offer is active, and how the invite changes once the early-access offer is active in offers/active.yaml. Use for the welcome_early_access flow.
---

# Early-access welcome flow

Scope: the `welcome_early_access` email flow (RECONCILIATION G-179). Read
retention-flow-emails first: it has the writing rules and the checks. The sign-up form
copy, SMS and the VIP early-access campaign are out of scope until the owner reopens
them; do not write them.

## Goal
People who joined the list asked to hear first about Homefy's Black Friday offer. The
flow welcomes them and keeps that promise honest: early access only works if they
really get the offer earlier, and only the owner's active offer says when and what.

## The emails (count and waits come from get_flow_spec)
| # | Job | Content | Button |
| --- | --- | --- | --- |
| 1 | Confirm and set expectations | Welcome; what Homefy is in one or two lines (knowledge/brand/positioning.md: the promise, not the catalog numbers or prices); they are on the early-access list | `{{ shop_url }}` |
| 2 | Show what the store is for | One useful idea about a tidier home in Homefy's voice; no product named, no price, no delivery line | `{{ shop_url }}` |
| 3 | The early-access invite | What early access means and that they already have it; the details per the table below | `{{ shop_url }}` |
With fewer or more emails in the spec, keep job 1 first and the invite last.

## What may be said about early access
| get_active_offers | Say | Never say |
| --- | --- | --- |
| No early-access offer active (today's state while offers/active.yaml is TODO) | An early-access window is planned for this list before Black Friday opens to everyone; they are on it; details come by email when they are set | A date, a time, a discount, a code, "soon", a number of spots, which products |
| The early-access offer is active | Its label and terms exactly, only the phrases in urgencyAllowed, and `offer_id` set | Anything the offer does not state; a closing time that is not in the offer |

## Rules
- All dates, codes and offers from get_active_offers; nothing active means the generic
  version above and one line in `assumptions`: the early-access offer is not defined yet.
- No fake scarcity ("only 50 spots") and no countdown.
- Do not promise a number or a rhythm of future emails.
- Personalize only with `first_name`, with its fallback.

## Checklist
- [ ] Email 1 confirms the list and says what Homefy is; the last email is the invite
- [ ] Every statement about early access matches get_active_offers; no date or discount without an active offer
- [ ] offer_id is the active offer's id or null
- [ ] No sign-up form copy, no SMS, no VIP campaign
- [ ] No fake scarcity; no invented products or numbers
- [ ] Missing offer named in assumptions
