# Product page structure that converts (summarized)

Loaded by: A3, A4, A5 · Written in our words · Source: the owner's training document
"Formação do Agente A4 — Página de Produto que Converte" (2026-11-15), which
summarizes a 15-minute class on the structure of high-converting Shopify product pages
(model store: a brand selling a reusable everyday item at scale). ADR-060.

## The one rule behind the others
The essentials must show on the first screen of any device: the more a person has to
scroll, the less likely they are to buy. Short and direct text beats a dense block:
most people read one or two sentences.

## Who owns what (Homefy)
| Part of the page | Owner |
| --- | --- |
| Navigation, breadcrumbs, gallery, product title (h1), review stars, price, variants, add-to-cart button, sticky button on mobile, trust icons under the button, drawers, related products, reviews | The theme and its apps: the owner adjusts them. No agent changes them |
| The words above the fold that come from copy (subheadline, SEO title) | A3 writes |
| The description HTML (the hf-* blocks) | A4 assembles |
| Every trust signal and promise has a source | A5 verifies |

## The description is a sequence of answers
Each block answers one question the buyer asks, in the order they ask it.
| Buyer question | Section | Source |
| --- | --- | --- |
| What is it and why should I care? | promise | CopyDoc headline + subheadline (1-2 sentences) |
| Does it really work? What does it look like in real life? | visual_proof | A real in-use or in-scale image; else missing_assets |
| Why use it? | benefits | CopyDoc benefits |
| How do I use it? | how_it_works | CopyDoc steps |
| What size, what materials, what is in the box? | specs | FACT facts only |
| When does it arrive? Can I return it? | shipping_returns | the shipping and returns policy tools |
| What about my remaining doubts? | faq | CopyDoc faq + objections + ai-discovery-faq |
| What if I do not like it? | guarantee | brand/guarantee.md, only when active |
| Who is the brand? | none yet | waits for knowledge/brand/mission.md to exist |
| Did other people like it? What else matches? | not in the description | theme + reviews app (owner) |

`promise` always comes first; `faq` always sits near the end.

## Writing limits inside the description
- The promise text (the paragraph under the h2): at most 2 sentences and 35 words. It
  says what the product is and why it matters.
- No paragraph longer than 3 sentences. Benefits and specifications are lists and
  tables, never running text.
- Every block starts with a title that is the question or the answer ("How it works",
  "Specifications"), so a skimming reader finds what they look for.
- Text stays text: nothing important inside an image.
- Mobile: full-width images with automatic height, tables with at most 2 columns,
  nothing that scrolls sideways, the first block complete without "read more".

## Never inside the description
A buy button, the price, a countdown, a carousel, hand-drawn stars or a rating, a
trust badge with no document behind it. These belong to the theme and its apps, or
are forbidden.

## Trust signals: only what is true and has a source
| Signal | Homefy rule |
| --- | --- |
| Review stars, counts | Only real reviews from the reviews app; never in the description |
| Free shipping | Only if the shipping policy or an active offer grants it for that product |
| Delivery time | The slowest supplier range, never the fastest |
| Easy returns | The words of returns_policy.md; never "no questions asked" when the policy has conditions |
| Award, certificate, safety or lab test | Only with the supplier's document on file as a FACT; no document, no seal |
| Brand mission | Only when a real written mission exists (not yet) |
| Discount | The "was" price must have been charged for real (theme compare-at price) |
A seal or trust promise with no source blocks the page; it is never a rewrite.

## The nine mistakes (and who catches them)
| # | Mistake | Owner |
| --- | --- | --- |
| 1 | Cluttered first screen pushing the essentials down | theme (owner) |
| 2 | Confusing navigation, no breadcrumbs, no way back | theme (owner) |
| 3 | Weak images, one angle, no video | A4 + A6 (visual_proof or missing_assets) |
| 4 | Mobile ignored or cluttered | A4 (description) + theme |
| 5 | No social proof or seals | theme + apps; A5 checks every signal has a source |
| 6 | Long, dense description at the top | A3 + A4 (promise and paragraph limits) |
| 7 | Weak, hidden or non-sticky button on mobile | theme (owner) |
| 8 | Missing trust signals (shipping, returns, certifications) | A4 (shipping_returns, guarantee) + theme |
| 9 | Not testing on several devices and browsers | owner |
What the theme lacks is reported in `theme_gaps`, with the mistake number. It is
never compensated inside the description.
