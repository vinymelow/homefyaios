# Product page patterns seen in strong DTC stores (a vocabulary, not a copy list)

Loaded by: A2, A3, A4 · Source: the owner's support guide "How To Build Your Store (step by step)",
shared 2026-11-15, which walks through four reference stores (a travel bag, a vagus-nerve wellness
device, a pet device and a mobility stick). Written in our words. Nothing here is a layout to
reproduce: it names patterns so A2 can record which ones competitors use, and so the owner can
choose which ones our template should adopt.

## Two layers: who builds what
| Layer | What it holds | Who |
| --- | --- | --- |
| The description (inside the product) | copy, numbers, images, spec table, questions | the agents (A3 writes, A4 renders) |
| The product template (the theme) | sticky gallery, bundle picker, sticky buy bar, sliders, tabs, motion, marquees, accordions, reviews widget | the owner, in a duplicated theme (docs/runbooks/theme-template.md) |
The description is plain markup with inline styles: it cannot hold motion, sticky elements,
tabs or sliders. Those belong to the theme. No agent changes the theme.

## The patterns, by place on the page
Above the fold:
- Two-column hero: a large gallery on the left (sticky on desktop), the buy box on the right.
- Gallery with thumbnails on desktop, dots and a peek of the next image on mobile.
- Bundle selector (1, 2 or 3 units) with a "most popular" tag and the saving shown.
- Free-gift or offer panel, only with a real current offer.
- Sticky purchase bar on mobile that appears after the first scroll.
- Rating line with the real review count, short real quote.
Below the fold:
- Large rounded media blocks alternating with text (the story rhythm of our template).
- Dark feature panels with big numbers (our opening block).
- Marquee strip of short outcomes or press logos (press logos only with rights).
- Tabs or sliders for "how it works" and "for whom".
- Comparison table against the alternatives, never naming a brand.
- Accordions for details, shipping and returns.
- Real reviews with photos (from the reviews app, not from page text).
- Closing call to action and email capture.
Rules we keep: the owner may have the theme structure cloned (skill `clone-page-to-theme`, manual
mode); never reuse the reference's logo, images, copy, reviews or claims; every price, promotion, guarantee and review count
comes from real store data, never typed in.

## How to pick references (from the lesson)
Do not copy one store whole. Pick three, each for what it does best, preferably from stores with real revenue: the homepage, the product page and the hero (the first screen; a bundle with a real gift or discount is the strongest). Judge each on a phone first. A pretty page that makes no money is not a reference.

## What A2 records (competitor-pdp-teardown)
For each competitor page: which of these patterns it uses, in which order, and what the offer
and guarantee are. A pattern is a fact about the market; a layout is not copied.

## Open choices for the owner (see the diary in pdp-template.md)
Which patterns the template adopts first: sticky buy bar, bundle picker, sliders. Each one needs
the theme layer (the owner), not the description.
