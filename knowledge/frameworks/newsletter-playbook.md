# Newsletter playbook (method from the NL project)

Owner: you · Loaded by: A9 · Review: when the owner reopens campaigns (Q-34) or a step fails twice
Source: the owner's "NL | My Store" project, instructions v1.5 and `fluxo/modos.md`, `qa/checklist.md`,
`claude/metodo.md`, `biblioteca/categorias.md`, `propostas/catalogo-templates.md`
(originals in `docs/fontes/nl-my-store-2026-12-06/`).

SCOPE TODAY: the app's Retention Writer writes the four flows of retention.yaml only (G-179). One-off
campaigns and newsletters are out of scope until the owner answers Q-34. This file is the method for when
they are opened, and the parts marked "always" apply to flow drafts now.

## 1. Principles (always)

1. Read before writing. Every fact comes from a named source; what has none is left out and named in
   assumptions (NL marked it [A CONFIRMAR]).
2. State is not a rule. Price, stock, audience, account and dates are read on the day and dated.
3. The human schedules and sends. Drafts only; nothing irreversible.
4. One rule, one place. A fix that changes the source (knowledge, skill, generator) beats a fix in one email.
5. One question at a time, with a recommendation. One list of everything missing, asked once.
6. Contradictions between sources are named with the exact place on each side, never resolved silently.

## 2. Source tags (always, in assumptions)

NL tagged every line of copy with its source: [BRIEF], [SITE], [SHOPIFY], [OWNER], [ADAPTED], [NEW]. Price,
discount, code, deadline and destination are never [NEW]. Tags never go into the email itself. In a
RetentionDraft, list in assumptions every fact the copy states and where it came from.

## 3. Gates (always)

| Gate | Passes when | If it fails |
| --- | --- | --- |
| P0 Identity | Each connector shows Homefy (Shopify `homefyshop.online`, Klaviyo `TJT57f`) | Stop; no call at all |
| P1 Facts | Price, shipping, offer, deadline and destination read and dated | Leave the fact out and say so |
| P2 Assets | Every image has a known origin: Shopify, supplier, real photo with rights; AI only for empty scenes | Ask for another image |
| P3 Preview | The owner approves the draft before anything is written in Klaviyo | Nothing is written |
| P4 Verified write | Every write is re-read and compared | Stop at the first failure |
| P5 Human approval | Schedule, send, cancel, set live, pause: the owner only | Never by an agent |

## 4. Work modes (when campaigns are open)

| The owner sends | Mode | Output |
| --- | --- | --- |
| Brief, product or collection link, theme and date | M1 | Reply 1: campaign card (goal, template, audience, sources read with dates, contradictions), block list, three hero directions, copy block by block with source tags, one list of what is missing, one question. Reply 2 after the owner's images and OK: the email, QA table, approval note |
| A finished hero + theme | M2 | Body only; the hero is not changed |
| "Change the price / image / link / this line" | M3 | Only the change, with before and after; an approved email goes back to "ready for review" |
| The same change for many emails | M4 | A pilot of one, then the rest after OK, one report line per email |
| A season with its own rules (BFCM, Christmas) | M5 | A rules file for that campaign only; real offers and dates only |
| "Update the knowledge" or end of a session | M6 | Proposed changes per file; nothing changes without OK |

Status line at the top of every reply: `Reply N of 2 · mode · campaign · send date · template · next: …`.

## 5. Template choice (when campaigns are open)

Read the goal of the click, not the theme. With two signals, the click wins.

| Signal in the brief | Template |
| --- | --- |
| New product, one item | HT01 New in · one product |
| New arrivals, 2-6 items | HT02 New in · several |
| Coming soon, not in stock | HT03 Coming soon (never HT01 without stock) |
| Existing product + a problem it solves | HT04 Featured product |
| How to use, step by step | HT05 How it works (to build) |
| Territory, room, collection | HT07 Collection (needs the territory collections) |
| Tips, ideas | HT08 Tips guide (to build) |
| Gifts | HT09 Gift guide (to build) |
| Best sellers | HT10 (needs real sales data) |
| Who we are, new identity | HT11 Brand |
| Promotion, discount, code, "until" | HT12 Dated offer (a real ACTIVE offer only) |
| Black Friday, Cyber Monday | HT13 Big sale series (out of scope, G-179) |
| Reviews | HT15 Real reviews (needs real reviews; none means no send) |
| Shipping notice, policy change | HT16 Notice |

Rotation: do not repeat the template, the hero variant, the territory or a product (within 3 sends) from the
previous send. Record metrics 5-7 days after each send; numbers are descriptive, never causal.

## 6. QA checklist (always: what the A5 and the owner check)

Facts and copy: every fact sourced; price = today's store price; struck price only when the store's
compare-at is higher; product name = store title; shipping line exactly as in email-design.md §8; no delivery
time or return window beyond what the policy tools allow; no scarcity or urgency the store does not prove;
an offer has the same % and conditions in subject, preview, hero and body; no health or result claims;
"back in stock" or "ships today" only with availability read that day.

Style: sentence case; no em dashes, no italics, no AI tells; at most one emoji, subject or preview only;
subject 4-7 words; the preview adds a fact.

Links and footer: every link opens and points to `homefyshop.online` (never `homefyusa.com`); footer complete
(postal address, contact, reason line, unsubscribe); sender and subject truthful.

HTML (owner or executor builds it): 600 px tables with inline styles, desktop = mobile at 375 px, buttons
≥ 44 px, ≤ 4 action buttons, green only as fill with ink text, official logo files only, unique `alt` on
every image, 600 × 1 row on blocks without a full-width image, hidden preheader = preview text, a test sent to
a phone (Gmail app) before approval.

## 7. Compliance minimum in the five markets

US CAN-SPAM: truthful sender and subject, postal address, one-click unsubscribe that works. Canada CASL and
UK PECR/UK GDPR: send only with consent and keep the proof. Australia Spam Act and New Zealand UEMA: consent,
sender identification, unsubscribe. The house adds the FTC dark-patterns rules
(`knowledge/compliance/ftc-dark-patterns.md`).

## 8. Errors that must not repeat

Using a connector linked to another store · empty campaigns from failed calls (one attempt, list before
retrying) · editing the loose template instead of the clone linked to the campaign · editing a scheduled
campaign · a discount applied twice (struck and new prices come from the store, the brief's % only checks) ·
an old price on the send day · "back in stock" or "last units" without real stock · an AI product photo
treated as real · a redrawn logo · invented link paths (404) · rules that live only in a chat.
