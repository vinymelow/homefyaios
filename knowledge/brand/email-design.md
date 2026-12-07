# Email design and copy system

Owner: you · Loaded by: A9, A5 · Review: when the brand book or the generator changes
Source: the owner's "NL | My Store" project (brand book v1.0 of 12/2026, design system "Homefy Brand
Guidelines" direction A "Navy store", decisions D24-D47), originals in `docs/fontes/nl-my-store-2026-12-06/`
(`claude/marca-brandbook.md`, `marca-visual.md`, `marca-voz.md`, `biblioteca/blocos.md`,
`biblioteca/hero-playbook.md`). House rules (voice.md, forbidden_claims.md, the offer and policy tools) win
where they differ.

## 1. Brand in one line

Statement: "Make room for better." Tagline (store): "Cozy details for everyday living." Long promise (support
text): "Small, clever things that make home easier, warmer and a little more yours." Homefy talks like a
practical friend who already tried the thing: warm, direct, honest, light. The benefit first, the product
after ("Tame the cable mess with Cablefy", not "Introducing Cablefy").

## 2. Color tokens (brand book 2.1-2.2)

| Token | Hex | In email |
| --- | --- | --- |
| navy | `#1E2D7D` | Logo bar, headings, eyebrows, links, prices, icons, step circles |
| navy-deep | `#131C52` | Hero gradient behind the white headline |
| green | `#66BF01` | Primary button fill only, with ink text (7.5:1). Never text on a light background |
| ink | `#1A1A1A` | Body text and button text |
| muted | `#5E6573` | Secondary text, struck-through old price |
| mist | `#F3F5F6` | Canvas, badges, footer, fact cards |
| white | `#FFFFFF` | Body surface |
| periwinkle | `#A3AFEF` | Eyebrow and fact line on navy only |
| green-ink | `#3B7300` | Green text on light, if ever needed |
| sale | `#B42318` | Sale price, always next to the real struck-through price |
| line | `#E1E3E4` | Rules |

Never: white on green (2.3:1), green as text on white or mist, periwinkle on a light background.

## 3. Type

Montserrat (live text stack `Montserrat, Helvetica, Arial, sans-serif`). Hero headline: Light 300 UPPERCASE,
drawn into the image. Everything else sentence case: headings ExtraBold 800 navy, product names Bold 700, body
Regular 400 at 16/26, buttons SemiBold 600 16 px, eyebrow 700 uppercase 12 px with letter-spacing. No italics.

## 4. Layout rules (every email)

- 600 px wide, tables with inline styles, each block `width:100%;max-width:600px`, columns in %. Desktop =
  mobile: same order, same columns, nothing hidden on one side. Check at 600 and 375 px.
- Every block without a full-width image ends with a transparent 600 × 1 image row (keeps Gmail from
  shrinking the block).
- One goal and one primary button per email; at most 4 action buttons in total. Buttons ≥ 44 px tall
  (14 px padding + 20 px line), radius 12 px, verb first ("Shop storage", "See how it works").
- Images at 2× the shown size, unique descriptive `alt`, nothing important only inside an image. Product
  photos radius 12 px. At most one GIF per email, ≤ 1 MB, first frame complete.
- Base order: hidden preheader (= the preview text) → logo bar → hero → intro → content → trust facts →
  close with one warm line and the button → footer.

## 5. The 15 blocks (HB01-HB15)

The NL generator builds every email from these blocks. In a RetentionDraft they become `body_blocks` of plain
text (the app contract has no HTML): use the block's job, not its markup.

| Id | Block | Job and rules |
| --- | --- | --- |
| HB01 | Logo bar | Navy bar, dark-background logo at 140 px, links to the store. Universal Content in Klaviyo |
| HB02 | Hero | Photo `foto` 1200 × 800 with no text, or `composto` 1200 × 1250 with eyebrow, headline, fact line and button drawn on the calm side over a navy-deep gradient; `alt` repeats the headline |
| HB03 | Intro | Eyebrow, live headline, 1-3 sentences; the first sentence ties to the hero |
| HB04 | Single product | Store title, today's price, struck price only if the store shows a higher compare-at price, one button |
| HB05 | 2 × 2 grid | 2 or 4 products, "Shop now" text links, never filled buttons |
| HB06 | Photo + list | 3-5 benefits taken from the product page only |
| HB07 | Spec sheet / key numbers | Label · value facts from the page or Shopify, units as the supplier gives them |
| HB08 | Problem → solution | One sentence each; Before/After only with real photos and no promised result |
| HB09 | Three steps | Exactly 3 steps, text or photo variant |
| HB10 | Offer box | Only a real offer: code as text, conditions, true end date with time zone, no countdown |
| HB11 | Real review | Exact quote, name and source as published; never invented, edited or translated |
| HB12 | Trust facts | Shipping line, tracked delivery, secure checkout, "We're here to help". Only what is true in all 5 markets that day |
| HB13 | Button | One green button, optional warm line before it |
| HB14 | Category bar | Organize · Comfort · Care · Little joys. The collections do not exist yet: not usable |
| HB15 | Footer | Logo, Shop · Track your order · Contact us, contact, reason line, postal address, unsubscribe and manage preferences. Never removed |

The four catalog territories: Organize (storage, kitchen, space), Comfort (sleep, warmth, rest), Care
(personal care), Little joys (small pleasures and gifts). One territory per email.

## 6. Hero

Photo first: the product pages' kits (`*-lifestyle`, `*-problem`, `*-hero`), then Shopify photos of the product
as shipped. AI only for an empty scene, never the product or a recognizable person. The headline is the
problem solved ("Make clutter disappear") and does not repeat the subject line. Coherence chain: subject →
preview → photo → headline → fact line → button → first body sentence → landing page. No scarcity, no
countdown, no health promise, no dashes.

## 7. Copy formulas

| Piece | Formula | Example |
| --- | --- | --- |
| Subject | A concrete benefit in 4-7 words | "Your fridge, finally organized" |
| Preview | Adds one fact to the subject | "Stackable boxes that fit the door shelf." |
| Hero headline | The problem solved, sentence case in live text | "Make clutter disappear" |
| Intro | A real situation + what changes | "Every kitchen has that one drawer. Here's how to win it back." |
| Button | Verb + what | "Shop storage" |
| Close | One warm sentence | "Here's to a home that works with you." |

Style: sentence case in subjects, headings and buttons; no em dashes (use a period); no italics; at most one
emoji and only in the subject or preview, never in the body or a button; product names exactly as the store
title. Never: "Elevate", "Unleash", "Game-changer", "Great news!", "It's not just X, it's Y", questions the
text answers itself. NL wrote "US English" for all five markets; the house rule (retention.yaml) is ONE
English that reads right in all five, with no spelling that looks like an error in one of them.

## 8. Facts an email may state (read 07/12/2026 on the published store policies)

- Shipping: "Free shipping on orders of $9 or more." (the store rule is ≥ $9). Never "free shipping on your
  first order", "free worldwide shipping" or "free shipping on everything". Ships to US, CA, GB, AU and NZ only.
- Returns: 30 days from delivery, as `knowledge/ops/returns_policy.md` states, and only through
  get_returns_policy in the app.
- Delivery times: the store page gives estimates, but no agent states a delivery time until a supplier range
  is measured in `shipping_policy.md` (house rule; Q-36).
- Coupon `HOMEFY10` exists in Shopify (10%, one use per customer, no end date), but an agent may name it only
  once `knowledge/offers/active.yaml` lists it as ACTIVE (Q-35).
