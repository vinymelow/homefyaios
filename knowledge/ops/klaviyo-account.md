# Klaviyo account: live state, audiences and the write protocol

Owner: you · Loaded by: A9 · Review: every time the account changes; re-read the live state before relying on it
Source: the owner's "NL | My Store" Claude project (export of 06/12/2026, originals in
`docs/fontes/nl-my-store-2026-12-06/`, decisions D01-D47) and the store read on 07/12/2026.
House rules win where they differ: see `docs/RECONCILIATION.md` C-23 to C-30, Q-34 to Q-36, G-237.

Everything below is STATE, read on 05/12/2026 unless dated otherwise. State is not a rule: a list, a flow
status or a count is re-read before any draft depends on it, and the read is dated in assumptions.

## 1. Identity (gate P0)

| Field | Expected |
| --- | --- |
| Account | Homefy, id `TJT57f` |
| Currency / time zone / locale | USD / America/Denver / en-US |
| Store | `homefyshop.online` (Shopify), USD only |

If a Klaviyo or Shopify read shows any other account: stop, say which account was read and which was
expected, and make no further call, not even a read. A connector linked to another store already happened
once (04/12/2026).

## 2. Sender, contact and footer facts

| Item | Value | Source |
| --- | --- | --- |
| Sender | "Homefy" `<hello@send.homefyshop.online>` | D47, 05/12/2026 |
| Reply-to and the contact shown in emails | `send@homefyshop.online` | D47; store policy pages, 07/12/2026 |
| Sending domain | `send.homefyshop.online`, verified; DMARC `p=none` | D47. Delivery NOT yet proven: the 13 tests of 05/12 did not arrive |
| Account default sender | still `homefyus@gmail.com` (the owner decides) | D47 open item |
| Postal address (footer) | Homefy, RONISOFT IT EXPRESS LLC, 1279 Beaulieu Dr, Bay Point, CA 94565, United States | Shopify `shopAddress` |
| Footer links | Shop `https://homefyshop.online` · Track your order `https://homefyshop.online/pages/track-your-order` · Contact `https://homefyshop.online/pages/contact` | Published pages |
| Reason line | "You're receiving this email because you signed up at homefyshop.online." | NL brand email rules |

Never put a phone number in an email (none is published). Never mention SMS (not configured).

## 3. Audiences (segments created 03/12/2026)

**Order zero (D21):** everyone who was on the list or bought before 04/12/2026 (segment X02, 33 profiles)
receives NOTHING from Homefy, neither newsletters nor flows. Every marketing flow and send excludes X02 and
requires email consent "subscribed".

| Code | Klaviyo name | Id | Definition |
| --- | --- | --- | --- |
| X02 | Base antiga (não contactar) | `UHNUk4` | Joined the Email List or ordered before 04/12/2026 |
| X01 | Não pode receber email | `VPbJUS` | Cannot receive email marketing |
| A01 | Pode receber marketing | `R2U8Rx` | Joined after 04/12/2026, can receive marketing, no order before 04/12 |
| A02 | Ativos 90d | `Txzznp` | A01 and clicked, was active on site or viewed a product in 90 days, or joined in 30 days |
| A03 | Compradores | `VMKYNH` | Ordered after 04/12/2026 and never before |
| A04 | Nunca compraram | `SEEKHA` | A01 and zero orders |
| A05 | Compraram nos últimos 180d | `S3DH6X` | Ordered in the last 180 days, none before 04/12 |
| A06 | Sem reação 120d (sunset) | `WMUiZM` | A01, on the list 120+ days, no click or site activity in 120 days |

Lists: Email List `QQR6Yv` (single opt-in, the newsletter base), Preview List `Y2yD2r` (tests),
Text Messaging List `S2fVSm` (out of scope). Signup popup `RUDGxC`: draft, not published (until it is live,
the welcome flow receives nobody).

Who gets what (campaigns): normal newsletter → A02 (A01 while A02 is empty), exclude X02, A06, X01 ·
first-purchase offer → A04, exclude X02, A03 · launch / new in → A01, exclude X02, A06 · winback → A03 with no
order in 180 days, exclude X02, A05, A06. Opens are inflated by Apple Mail privacy: engagement means clicks.
Never import bought lists; never re-subscribe a bounce or a complaint.

Metric ids: Checkout Started `SKjYWx`, Placed Order `Tnm3za`, Fulfilled Order `WXcNA8`, Refunded `QWU7s4`,
Cancelled `VaLV5D`, Subscribed to Back in Stock `S8iWjU`, Viewed Product `Y8BDtY`, Added to Cart `WkbKXv`.

## 4. Flows already LIVE in Klaviyo (built by the NL project, put live by the owner on 05/12/2026)

| Code | Flow | Id | Trigger | Emails (wait) |
| --- | --- | --- | --- | --- |
| HF01 | Welcome v3 | `UBPHwD` | Email List `QQR6Yv` | W01 (0) · W02 (+2 days) · W03 (+9 days, only if no order) |
| HF02 | Browse abandonment | `SRqQaF` | Viewed Product | B01 (+4 h); no cart, checkout or order |
| HF03 | Cart abandonment | `VWv57h` | Added to Cart | K01 (+2 h); no checkout or order |
| HF04 | Checkout abandonment | `RtBEyz` | Checkout Started | C01 (+2 h) · C02 (+22 h) |
| HF05 | Post-purchase | `XTc9hw` | Placed Order | P01 (0) · P02 (+14 days) |
| HF06 | Shipping and tracking | `RJPFuR` | Fulfilled Order | T01 |
| HF07 | Review request | `TLrzXb` | Fulfilled Order | PV01 (+14 days) |
| HF08 | Back in stock | `WRa4Qm` | Subscribed to Back in Stock | BIS01 |
| HF10 | Customer comeback | `YhiJSZ` | Placed Order | R01 (+60 days, only if no new order) |

Old welcome `XPQTeT` (W01 only, same trigger) stays in draft and is to be archived by the owner. Not built:
HF09 price drop, HF11 inactive subscriber. Open items: delivery with the new domain not proven; B01, K01 and
BIS01 not tested with a real event; no phone test of any email; the subjects of C01 and C02 were changed in
the Klaviyo UI ("You left something in your cart! 📦", "🏠 Need help checking out? We're here!") and break the
house voice (exclamation marks); W01 and W03 print the code `HOMEFY10` as plain text and say "valid for 14
days" while the Shopify code has no end date (D47).

How the app's four flows map onto what is live (C-26): `welcome_early_access` ↔ HF01, `abandoned_checkout` ↔
HF04 (and HF03), `post_purchase_review` ↔ HF05 + HF07, `winback` ↔ HF10. A draft for one of these REPLACES the
copy of a live flow: say so in assumptions, and name the live email codes it would replace.

## 5. Who may write in Klaviyo

| Anyone may (read only) | Only the owner, or Claude Code at the owner's explicit order in the chat | Never, by anyone but the owner by hand |
| --- | --- | --- |
| Account, lists, segments, flows, campaigns, templates, images, metrics, reports | Create a template draft named `[RASCUNHO Claude] DD/MM/AA Tema`; a campaign draft with the confirmed audience; flow drafts; upload images; update Universal Content; tags | Send, schedule, cancel a send, set a flow live, pause, delete, touch profiles, lists or consent, change account settings |

The Retention Writer (A9) is an LLM agent: it writes NOTHING in Klaviyo (INV-001); its hooks block any write
tool. The owner's goal (07/12/2026): the A9's draft becomes a template and a campaign (or flow) in DRAFT in
Klaviyo, created by the executor X3, the only process with the Klaviyo key, for the owner to view and approve.
The executor never schedules, sends or sets live (P5). It exists since 07/12/2026 (T-730, ADR-071): after the owner
approves the card "Criar rascunho no Klaviyo", it creates one CODE template per email (named `[RASCUNHO Alfred] DD/MM/AA ...`)
and, for a campaign, the campaign draft with the audience in `retention.yaml`. Pasting by hand still works.
The write recipes below are for the executor and the owner.

Write recipes (from the NL protocol, proven for flows on 03-05/12/2026, not yet for campaigns):
1. Preview approved by the owner first (gate P3). One attempt per write; on error, list what exists before
   retrying, stop at the second failure (failed calls once left empty campaigns).
2. Campaign: create the template → re-read it (ends with `</html>`, same count of `<a>` and `<img>`) → create
   the campaign draft with the confirmed audience and X02 excluded → assign the template → from then on edit
   the CLONE linked to the campaign (campaign → message → template), never the loose template.
3. Before editing anything that exists, re-read the current version: the owner may have changed it in the UI.
   A scheduled campaign is never edited: ask the owner to pause it.
4. Flow: draft with trigger, filters (subscribed, not in X02), re-entry, waits and emails; sender as in §2.
   The API cannot add steps to an existing flow: a changed flow is created complete and the old one archived.
5. Images enter Klaviyo only from a public URL (`upload_image_from_url`); a re-upload with the same name gets a
   new URL, so list again. Universal Content changes update every email that uses it: show the list first.
6. Tag every campaign built with Claude `claude-built`, plus goal, category, offer and phase tags.
7. After every write, re-read and compare (gate P4). Setting live, scheduling and sending are the owner's
   (gate P5).

## 6. Product image uploads made with Claude

Names follow `homefy-<product>-<use>-<width>`; URLs change on re-upload, so look an image up by name
(`get_images`, `filter=starts-with(name,"homefy-spoon")`) on the day of the email.

| Product | Uploaded | Names | Notes |
|---|---|---|---|
| Digital Spoon Scale | 08/12/2026 | `homefy-spoon-{hero-black,black-white,display,duo-counter,pot,problem,coffee,hanging,rice,white}-1200` (JPG, 85-191 KB); `homefy-spoon-{scoop-flour,pour-sugar,weigh-beans,tare-button}-600` (GIF, 3 s, 0.78-0.99 MB) | AI images and video made by the owner in Dreamina (AI label rules apply in ads). Source copies in Shopify Files under the same names. GIF first frame shows the product. |
