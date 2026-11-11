---
name: fact-extraction
description: Extract every product attribute from a supplier page, listing or media and classify each as FACT, INFERENCE, CLAIM or UNVERIFIED with source and fact id. Use as the first step for every product the Product Analyst touches; the resulting fact list is the only thing copy, pages and ads may cite.
---

# Fact extraction

## Why this matters
Every downstream agent writes only from facts. A wrong fact here becomes a false claim
on the page, in the ad and in the email. Supplier pages exaggerate, mistranslate and
mix variants. Be skeptical.

## Classes
| Class | Definition | Can support copy? | Example |
| --- | --- | --- | --- |
| FACT | Stated precisely by the supplier (number + unit, material, list) or plainly visible in product media | Yes | "Dimensions: 12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)" |
| INFERENCE | Reasoned from one or more FACTs; name them | Yes, with care | "Fits a standard 12 in deep fridge shelf" from depth fact |
| CLAIM | Marketing or performance statement not measurable from the page | No | "Premium quality", "relieves stress", "lasts 10 years" |
| UNVERIFIED | Wanted but not found, contradictory, or only in a review | No | Battery life when the page shows two values |

## Attribute checklist (try every one)
Identity: generic product name, what it is in one sentence, variants (color, size,
pack count), what is in the box.
Size and weight: external dimensions, internal/usable dimensions, capacity (oz, L,
lb load), weight. Convert to inches/pounds first, metric in parentheses; keep the
source unit in `note`.
Materials: body, contact surfaces (food contact for kitchen; skin contact for beauty),
finish.
Power: source (USB-C, AA, plug), voltage and plug type (US plugs need 110-120 V,
Type A/B), battery capacity mAh, charge time, run time, wattage.
Use: how it is installed or used, steps, tools needed, cleaning.
Compliance signals: certifications claimed (FCC, UL, ETL, FDA "registered", CE, RoHS)
— always CLAIM unless a certificate document is in the media; age grading; warnings.
Logistics: ship-from country/warehouse, processing time, shipping time per method,
tracking, packaging size.
Seller: supplier name, store rating, order count, return terms.

## Steps
1. Fetch the page. If it has variant selectors, record which variant each fact
   belongs to; never merge variants. If the page cannot be read, extract nothing: no
   fact comes from memory or from the product title alone.
2. Read the image and video alt/text where available; dimensions on infographics are
   FACTs with source "<page URL> image N".
3. Write each attribute as one row. The key is lowercase, with dots for a sub-attribute
   (`material`, `dimensions.external`, `power.voltage`, `package.contents`,
   `logistics.ships_from`); the variant goes in the key (`dimensions.external.large`) or
   in the note. You do not write a fact id: the store assigns it when the fact is saved,
   and later agents read it with `list_facts`.
   **Source decides the class that is stored.** A FACT is kept only when `source` holds
   the URL of a page read in this task. From the owner's notes: source "owner notes",
   stored as INFERENCE until the owner confirms. Any other source turns a FACT into
   UNVERIFIED. A fact the owner already confirmed (`list_facts`) is never replaced.
   In discovery mode the page is a competitor's: precise specs are INFERENCE at most.
4. Contradictions (two different sizes): both values recorded, class UNVERIFIED,
   note "contradiction: title says X, spec table says Y".
5. Translated nonsense ("anti-gravity", "magic") is CLAIM.
6. Health or body language from the supplier ("relieves pain", "improves sleep") is
   CLAIM and also a compliance signal for the Auditor; note it.
7. Never paraphrase supplier marketing into a FACT. "Super strong suction" is CLAIM;
   "holds up to 11 lb (5 kg)" is FACT.
8. List open questions: the facts a buyer needs that are missing (size in use,
   noise level, charge time).

## Output (rows inside IntelBrief.facts)
Exactly these six fields per row; `unit` and `note` are null when empty.
```json
{"key": "dimensions.external", "value": "12.6 x 4.3 x 3.1", "unit": "in",
 "class": "FACT", "source": "https://supplier.example/item/123 spec table",
 "note": "source 32 x 11 x 8 cm"}
```
At most 120 rows: keep what a buyer, the page or an ad needs, drop seller trivia first.

## Checklist
- [ ] Every row has key, class and a source that starts with the page URL (or "owner notes")
- [ ] Units converted (imperial first) with source unit kept
- [ ] Variants never merged
- [ ] Certifications are CLAIM unless documented
- [ ] Health language flagged for compliance
- [ ] Open questions listed
