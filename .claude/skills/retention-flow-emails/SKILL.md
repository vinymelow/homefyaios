---
name: retention-flow-emails
description: Write one Homefy Klaviyo email flow (welcome with early-access invite, abandoned checkout, post-purchase with review request, or winback) as a RetentionDraft - the job of each email in the sequence, subject and preview, body blocks, one button, plain text, Klaviyo variables, one English version for five markets, and the checks the code runs. Use for every Retention Writer task.
---

# Retention flow emails

Scope: email only, English only, four flows (RECONCILIATION G-179) and, since 07/12/2026,
the `campaign` kind (ADR-071; see "campaign" below). The shape of each
flow (how many emails, the wait before each, exclusions, variables, limits) is in
`get_flow_spec`, from knowledge/ops/retention.yaml. This skill says what to put in that
shape. It never changes the shape.

## Order of work
1. `get_flow_spec`: read flow, purpose, emails, wait_hours, exclusions, the required
   footer and plain-text strings, allowed variables and tags, limits.
2. `get_active_offers`, `get_returns_policy`: what you may say about offers, returns and
   the guarantee. Nothing active or defined means the words do not appear.
3. Give each email ONE job (tables below), then write it: subject, preview, blocks,
   button, plain text.
4. Run the checklist on every email before returning.

## The job of each email
`wait_hours` is the time since the trigger for email 1 and since the previous email for
the others. The jobs below follow the order; the hours are the spec's.

**abandoned_checkout** (started checkout, no order)
| # | Job | Content | Button |
| --- | --- | --- | --- |
| 1 | Remind, nothing else | Their checkout is saved; show what is in it with the item variables | `{{ event.extra.checkout_url }}` |
| 2 | Answer the likely worry | Returns and guarantee ONLY as get_returns_policy defines them; if nothing is defined, say how the product is described honestly on its page and invite them to look again. No discount | same |
| 3 | Close the loop honestly | Say plainly that this is the last reminder. True because the flow ends; never "your cart expires" | same |

**post_purchase_review** (placed order)
| # | Job | Content | Button |
| --- | --- | --- | --- |
| 1 | Thank and set expectations | Thank them, confirm the order by `{{ event.OrderId }}`, say what happens next WITHOUT dates or delivery times | `{{ shop_url }}` |
| 2 | Ask for an honest review | The product has had time to arrive and be used; ask what they honestly think, good or bad; say reviews help other shoppers; offer nothing in exchange | `{{ review_url }}` |

**winback** (no order for the period in the spec)
| # | Job | Content | Button |
| --- | --- | --- | --- |
| 1 | Give a reason to look again | Something useful and true: the store has new arrivals to see (do not name or count them), what Homefy is for. No "we miss you" discount unless an offer is active | `{{ shop_url }}` |
| 2 | One quiet last note | A different idea from email 1 (never a resend with a new subject): the returns policy as written, if defined, or simply where to find the store. Unsubscribing is fine: the footer has it | `{{ shop_url }}` |

**welcome_early_access**: see the early-access-flow skill.

**campaign** (one email, sent by the owner to the whole marketing list):
| # | Job | Content | Button |
| --- | --- | --- | --- |
| 1 | One useful idea on the owner's theme (`brief`) | The theme in plain words, why it matters at home, where to see it in the store. Only facts you were given; the brief is a topic, never a source of facts, offers, prices or dates | `{{ shop_url }}` or a homefyshop.online link |
No "last chance", no countdown, no discount unless an offer is active. The code builds the
HTML from your blocks and adds the brand footer: write text, never HTML.

## Writing each part
- **Subject**: says what the email is, in plain words, within `limits.subject_max_chars`.
  No ALL CAPS, no fake "Re:" or "Fwd:", no emoji, no urgency without an active offer.
- **Preview**: adds to the subject, never repeats it; within `limits.preview_max_chars`.
- **name**: the internal Klaviyo name, so the owner finds it: `Welcome 1 - Hello`.
- **send_condition**: in words, who must NOT get this email (from the spec's exclusions,
  plus the obvious one for the step: "has placed an order since the trigger").
- **Blocks** (plain text, no HTML; the owner builds the layout): `hero` is one headline
  line; `text` is 1 to 3 short sentences; `product` is only the event's items, through
  the allowed item variables inside `{% for item in event.extra.Items %}` ...
  `{% endfor %}`; `faq` is one real question with its answer from the policy files;
  `button` holds the button label; `footer` is last and holds every `footer_required`
  string exactly. Typical order: hero, text, (product), button, (faq), footer. Stay
  well under the 14-block limit: 4 to 7 blocks is a good email.
- **Button**: one per email. Label is verb + object, up to 40 characters ("Finish your
  order", "Write a review"). `cta.url_placeholder` is one allowed variable in braces.
- **Plain text**: the same email as text: greeting, the sentences, the button's
  destination as its variable on its own line, and every `plain_text_required` string.
- **Greeting**: `{{ first_name|default:"there" }}` (first names are often missing).
- **Sign-off**: warm and short, as in knowledge/brand/voice.md.

## One English for five markets
- Words spelled the same everywhere (tidy, sort, store, space, home) over words that
  differ (color, favorite, organize). Where there is no neutral word, US spelling.
- No currency symbols or typed prices; a cart's own line value only through
  `{% currency_format item.LineTotal %}` if you show it at all.
- No seasons ("this winter" is summer in two markets), no local holidays, no "ZIP",
  no state or country names, no date written as numbers (11/27 reads as two dates).
- "Black Friday" is the one event name all five markets share; it may be named, never
  with a date, a discount or a deadline unless an offer is active.

## What gets a draft refused (the code checks these)
- A number of emails, a position or a `wait_hours` different from the spec.
- Subject or preview over the limit; more exclamation marks than
  `limits.exclamation_max_per_email` counted over the WHOLE email including the plain
  text (write none).
- No `button` block; no `footer` block, more than one, or one that is not last; a
  required footer or plain-text string missing.
- A variable or tag outside the allowed lists; a typed URL as the button destination;
  HTML tags; "TODO", "[insert ...]" or filler text.
- An `offer_id` that is not active; any urgency, discount or price claim without it;
  hype words; health claims; third-party brand names; any delivery promise.
- "guarantee", "warranty" or "money-back" while no guarantee is defined; a return
  window that is not the defined one; "free shipping" (or "free delivery", "free
  returns") while the shipping rates line is still to be defined.
- An `owner_note` line over 240 characters.

## assumptions and owner_note
- `assumptions`: what you relied on that only the owner can confirm ("review_url opens
  the store's review form", "replies to this address are read"), and what you left out
  because it was not defined (returns window, guarantee, shipping rates, offer).
- `owner_note`: three short lines in Portuguese (Brazil): what the flow is, when it
  fires, what to do in Klaviyo (create the flow with this trigger and these waits,
  paste each email, set the exclusions, send a test).

## Checklist
- [ ] Emails, positions and wait_hours equal get_flow_spec; one job per email, no two alike
- [ ] Subject and preview within the limits; preview adds, does not repeat
- [ ] One button block; its destination is an allowed variable
- [ ] Exactly one footer, last, with every required string; plain text has its required strings
- [ ] Only allowed variables and tags; first_name has a fallback; no HTML, no placeholders
- [ ] No offer, urgency, price, delivery time, guarantee, return window or free shipping the tools did not confirm
- [ ] No product named, no number invented; no exclamation marks; no hype or health words
- [ ] Reads right in all five markets
- [ ] Review request is honest and offers nothing
- [ ] assumptions name what the owner must confirm; owner_note is three short Portuguese lines
