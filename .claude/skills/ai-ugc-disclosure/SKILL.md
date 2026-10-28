---
name: ai-ugc-disclosure
description: Set the production mode (REAL_UGC, AI_PRESENTER_DEMO, PRODUCT_DEMO) and AI disclosure for each Homefy creative, with the allowed and banned presenter lines, creator licensing and platform AI labels, so AI-made ads never pose as real customers. Use for every concept before scripting is final and before any video request.
---

# AI UGC disclosure

## Principles (see knowledge/compliance/ftc-endorsements-ai.md)
- An endorsement must reflect the honest experience of a real person who used the
  product. An AI person has no experience, so it cannot endorse.
- The FTC's rule on consumer reviews and testimonials (in effect since Oct 2024) bans
  fake reviews and testimonials, including AI-generated ones that misrepresent who
  wrote them or whether they used the product.
- Platforms label or require labels for realistic AI-generated or altered content in
  ads. Homefy rule: always label realistic AI people, voices and scenes, even where
  the platform does not force it, and keep "AI-generated video" on screen for the
  whole ad (G-183; knowledge/frameworks/ugc-video-production.md section 11).

## Production modes
| Mode | What it is | Allowed lines | Banned | Disclosure |
| --- | --- | --- | --- | --- |
| REAL_UGC | Real creator who received and used the product; signed usage license with term and channels | Their honest experience, in their words, reviewed for claims | Scripted results they did not get; claims beyond facts | Paid partnership / ad disclosure; license on file |
| AI_PRESENTER_DEMO | AI-generated presenter or voice explains and demonstrates | "Here's how it works", "Watch this", "It slides out on rails", facts | "I've been using this", "changed my life", "my kitchen", any first person ("I", "my"), any personal result, fake reactions of delight presented as genuine experience | ai_disclosure=true; platform AI label at upload; "AI-generated video" on screen |
| PRODUCT_DEMO | Real product footage (supplier or our own), edited, with captions/voiceover | Facts, demonstrations | Generated footage that changes what the product looks like or does | ai_disclosure=true only if any realistic scene or voice is AI |

## Decision steps
1. Do we have a real creator with the product and a license? → REAL_UGC is preferred
   for "talking" formats.
2. Do we have real product footage of the demo? → PRODUCT_DEMO for silent demo,
   before/after, measurement formats.
3. Otherwise AI_PRESENTER_DEMO, with the demo beat using real product footage. If no
   real footage exists, escalate: generated product footage risks showing a product
   we do not sell (Auditor V1).
4. Set ai_disclosure and write the presenter's lines within the allowed column.

## Rewrite examples
| Banned | Allowed |
| --- | --- |
| "I've had this for 3 months and my fridge is finally clean" | "Here's how this rack keeps the back of the fridge in reach" |
| "My husband loves it" | "Slides out so anyone can reach the back" |
| "Best purchase I made this year" | "Watch what happens to this shelf" |

## Checklist
- [ ] Mode chosen by the decision steps
- [ ] No first-person experience for AI presenters
- [ ] Real footage for demo beats, or escalation
- [ ] ai_disclosure and platform label set; "AI-generated video" on screen for AI presenters
- [ ] REAL_UGC has license and paid-partnership disclosure
