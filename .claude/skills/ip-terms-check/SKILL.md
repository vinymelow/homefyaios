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

## Steps
1. Scan all fields and media descriptions against the list and patterns.
2. For each hit, classify: product name use (BLOCK), tag/keyword use (BLOCK),
   compatibility statement (check exception), image logo (REWORK), music (BLOCK if
   unlicensed).
3. Write the generic rewrite, using facts.
4. Propose new terms for ip-terms.md if you found a brand not on the list.

## Output
rule_id `C7-<brand>`, check C7, severity, location, quote, fix; plus
`proposed_ip_terms` for the A5 → owner update.

## Checklist
- [ ] Title, handle, tags, vendor, type, copy, alt, scripts, media all checked
- [ ] No "dupe/style/inspired by" language
- [ ] Compatibility claims meet the exception or are generic
- [ ] Music licensed
- [ ] Rewrites given
