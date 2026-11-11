---
name: creative-audit
description: Audit a Homefy video or image ad, UGC script or video generation output before upload - product match to the real item and variant, every claim traced to facts, no fake testimonials or AI first-person experience, AI label, honest before/after, Meta policy, music and logos, captions and safe zones. Use for every creative the Auditor reviews.
---

# Creative audit

## Inputs
The script (CreativeBrief concept), the rendered video or image (frames or a
description of frames from the generator log), product media list, facts, active
offers, the production mode and ai_disclosure flag, and the product identity card
(the `[fidelity]` lines in assets_needed). Production craft and the identity card:
knowledge/frameworks/ugc-video-production.md (G-183).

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
| V15 | Product fidelity (C10) | Script: an identity card from real photos exists (`[fidelity]` lines) and every detail the video shows has a real reference photo. Render: every frame matches every card line (position of lights and buttons, color bands and finish, moving parts moving the right way, scale in the hand, only what ships) | Script: REWORK. Render mismatch: BLOCK |
| V16 | Product working | The product touches its target and works (moving parts move, light on when it should be) with its real sound by 4-6s; the hook moves in frame 1, not a still talking head holding the product | REWORK |
| V17 | Cast and continuity | One presenter, one voice, one room, one wardrobe per ad; hands look the same in every shot; five fingers; no identity drift | REWORK |
| V18 | Shot grammar and story | One benefit per shot, shown before it is said; shots about 3-5s; cuts on action, never mid-word; a story (moment, friction, action, result, CTA), not a spec list; talking head ≤ ~40% of runtime; prompt has no edit wording | REWORK |
| V19 | Pacing | Words per take within the table in ugc-video-production.md section 5; no rushed or stretched lines | REWORK |
| V20 | Sound | Native audio generated with the video (no stitched TTS takes); constant room tone across cuts; real product sound when it is on; music licensed (V11) and under the voice; no spoken disclaimer or stray words at the end of a file | REWORK |
| V21 | Captions and AI label on video | Captions added in the editor, 1-3 words, never over the product or the demo hands; "AI-generated video" on screen for the whole ad when ai_disclosure=true | Label missing: BLOCK (C8). Placement: REWORK |
| V22 | Ending | Payoff held ≥ 1.5s, then an end card with the real product, one CTA and an offer only if active; no flat catalog photo pasted mid-ad | REWORK |

## Which check and rule id each row uses
The verdict has only C1 to C10. A row tagged with C3 to C8 blocks by its check. Rows
with no tag (V13, V14, V16 to V20, V22, and the caption placement of V21) are craft:
check C10, rule_id `C10-craft`, severity medium, so they lead to REWORK. V1 uses
`C10-product-match` and a V15 render mismatch `C10-fidelity`, both with severity
"block" (C10 does not block by itself; the severity does). V15 at script stage is
`C10-fidelity` with severity medium. A missing AI label is `C8-disclosure`.
A V2 line with no fact behind it and none on file to replace it: severity "block".

## Steps
1. Read the brief and the facts; list what may be said and the identity card lines.
2. Script stage (before any video is paid for): run every check the script can answer,
   including V15 (card and references exist), V16-V19 and V22 as planned in the beats
   and shots.
3. Render stage (only with frames or a frame description): go frame by frame against
   the real product photos and each card line; listen for voice, room and product sound
   at every cut. Without frames, a visual check is "unknown", not a finding: list it for
   the owner's review.
4. Record issues with timestamp ("0:04"), quote and fix.
5. Verdict per agent rules (BLOCK > REWORK > PASS).

## Output
AuditVerdict with location as timestamp or frame, e.g.
`{"rule_id": "C8-experience", "check": "C8", "severity": "block", "location": "concepts[0]/beats[1]/spoken",
 "quote": "I've used this every morning for months",
 "evidence": "ftc-endorsements-ai.md, regra 3: apresentador de IA não tem experiência",
 "fix": "Trocar por: 'Watch how it slides out.'"}`
At script stage the location is the place in the brief (as audit_creative writes it);
for a rendered video it is the timestamp.

## Checklist
- [ ] Product matches the real item and variant
- [ ] Every line traced to a fact
- [ ] No fake experience, reviews or ratings
- [ ] AI and creator disclosures set
- [ ] Before/after honest; no personal-attribute call-outs
- [ ] Craft checks done with timestamps
- [ ] Identity card exists; every rendered frame matches it (or marked unknown without frames)
- [ ] Product shown working with its sound by 4-6s; hook moves in frame 1
- [ ] One presenter, one voice, one room; native audio; no cut mid-word
- [ ] Captions off the product; "AI-generated video" on screen; end card with one CTA
