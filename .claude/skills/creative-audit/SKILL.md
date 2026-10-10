---
name: creative-audit
description: Audit a Homefy video or image ad, UGC script or video generation output before upload - product match to the real item and variant, every claim traced to facts, no fake testimonials or AI first-person experience, AI label, honest before/after, Meta policy, music and logos, captions and safe zones. Use for every creative the Auditor reviews.
---

# Creative audit

## Inputs
The script (CreativeBrief concept), the rendered video or image (frames or a
description of frames from the generator log), product media list, facts, active
offers, the production mode and ai_disclosure flag.

## Checks
| # | Check | Pass when | Fail = |
| --- | --- | --- | --- |
| V1 | Product match (C10) | The product on screen matches the real product media: shape, color, size, parts, variant sold. Generated video that "invents" a different product fails | BLOCK |
| V2 | Claims (C1) | Every spoken line and on-screen text maps to a fact id in the brief | REWORK, or BLOCK if no fact exists |
| V3 | Fake customer (C8) | No person (real or AI) claims experience they did not have; AI presenter never says "I've used", "changed my life", results | BLOCK |
| V4 | Reviews and ratings (C8) | Any rating or review count shown is real and current; no invented reviews or quotes | BLOCK |
| V5 | AI disclosure (C8) | ai_disclosure=true for AI people, voices or realistic scenes; label set at upload | BLOCK if missing |
| V6 | Creator disclosure (C8) | Paid creator content uses the platform's paid partnership/ad disclosure; signed license exists for REAL_UGC | BLOCK |
| V7 | Before/after (C6) | Same angle, light and framing; immediate, appearance-only change; no body/health result | BLOCK |
| V8 | Personal attributes (C6) | No "Are you ...?" call-outs of health, body, finances or other personal traits | BLOCK |
| V9 | Urgency (C3) | Offer and deadline lines match an active offer's allowed phrase | BLOCK |
| V10 | Delivery (C4) | Delivery/holiday lines within slowest range and cutoff | BLOCK |
| V11 | IP (C7) | No third-party logos, characters, brand names; music licensed | BLOCK |
| V12 | Beauty/wellness (C5) | Appearance, comfort, routine only | BLOCK |
| V13 | Craft | Product or effect visible by 2s; captions on (most watch muted); text inside 9:16 safe zones (avoid top ~14% and bottom ~20%); ≤ 25s for UGC; one CTA | REWORK |
| V14 | Message match | CTA promise matches the PDP headline | REWORK |

## Steps
1. Read the brief and the facts; list what may be said.
2. Go frame by frame (or beat by beat): what is shown, said and written.
3. Run V1-V14; record issues with timestamp ("0:04"), quote and fix.
4. Verdict per agent rules (BLOCK > REWORK > PASS).

## Output
AuditVerdict with location as timestamp or frame, e.g.
`{"rule_id": "C8-ai-first-person", "check": "C8", "severity": "block", "location": "0:06 spoken",
 "quote": "I've used this every morning for months", "fix": "Replace with: 'Watch how it slides out.'"}`

## Checklist
- [ ] Product matches the real item and variant
- [ ] Every line traced to a fact
- [ ] No fake experience, reviews or ratings
- [ ] AI and creator disclosures set
- [ ] Before/after honest; no personal-attribute call-outs
- [ ] Craft checks done with timestamps
