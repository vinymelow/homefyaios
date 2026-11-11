---
name: ip-terms-check
description: Find third-party trademarks, brand names, copyrighted characters, logos and "dupe" language in Homefy product titles, tags, vendor, copy, scripts, images and music, using knowledge/compliance/ip-terms.md, and give compliant generic rewrites. Use in every audit and catalog sweep.
---

# IP and trademark check

## Why
Third-party brand names in titles, tags or ads cause ad rejections, marketplace
takedowns and legal risk. Using a brand to describe compatibility is narrow and needs
care; using it to attract searches for our product is not allowed.

## What to flag
1. Brand names in title, handle, tags, vendor, product type, alt text, copy, ads,
   scripts, file names: e.g. TikTok, LEGO, Dyson, Stanley, Apple/iPhone, Disney,
   Marvel, Pokémon, Barbie, Hello Kitty, YETI, Owala, Shark, Ninja, Instant Pot,
   Amazon, Walmart, Target — full list in knowledge/compliance/ip-terms.md.
2. "Dupe", "same as", "like the [brand]", "[brand]-style", "inspired by [brand]",
   "as seen on [brand/TV show]" without proof.
3. Copyrighted characters and designs in product images or Halloween/Christmas
   creatives (licensed characters, movie franchises, sports leagues and team logos).
4. Logos visible in images or videos (other brands' packaging, phones with visible
   logos in hero shots — avoid when the logo is prominent).
5. Music: any track not from a licensed library or the platform's commercial library.
6. Platform names used as product names ("TikTok Remote Control").

## Compatibility exception
"Compatible with iPhone 15" style statements are allowed only when the fact is true,
the brand is not in the title start, it is in plain text (no logo), and it is
necessary to describe what the product works with. When in doubt, use generic terms
("works with most USB-C phones").

## Homefy rewrites
| Found | Rewrite |
| --- | --- |
| "Tiktok Remote Control" | "Bluetooth Scrolling Ring Remote" (only if facts say Bluetooth) |
| tag "LEGO" on Bouquet Puzzle | remove; use "building block flower bouquet" |
| "Stanley-style tumbler" | "40 oz insulated tumbler with handle" |
| "Dyson dupe" | remove; describe the function and specs |

## Brand or ordinary word?
Several names on the list are also plain English (target, shark, ninja, ring, nest,
apple, echo, stanley). Flag the word only when it is used as the brand: capitalized as a name, next to the product type the brand sells, or as a
search keyword in title or tags. "Hang it on the ring" or "a nest of bowls" is not an
issue. When you cannot tell, it is an issue in title and tags and not in body text.

## Steps
1. Scan all fields and media descriptions against the list and patterns.
2. For each hit, decide: it is a use of someone else's brand, character, logo or
   music (an issue), or it meets the compatibility exception or is an ordinary word
   (not an issue). Every C7 issue blocks: there is no REWORK for IP. A logo that is
   small and incidental in an image is not an issue; a prominent one is.
3. Write the generic rewrite, using facts.
4. A brand you found that is not on the list: flag it the same way and end the fix
   with "propor ao dono incluir <brand> em ip-terms.md". The verdict has no separate
   field for proposals.

## Output
rule_id `C7-brand` (a name; the quote carries it), `C7-pattern` (dupe, "as seen on",
"inspired by"), `C7-character`, `C7-logo` or `C7-music`; check C7, severity block,
location, quote, evidence, fix.

## Checklist
- [ ] Title, handle, tags, vendor, type, copy, alt, scripts, media all checked
- [ ] No "dupe/style/inspired by" language
- [ ] Compatibility claims meet the exception or are generic
- [ ] Music licensed
- [ ] Rewrites given
