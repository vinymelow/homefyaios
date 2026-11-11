---
name: claims-compliance-beauty
description: Check and rewrite copy for beauty, personal-care and wellness products so it stays within appearance, cleansing, comfort and routine language and never implies treating a condition or changing how the body works. Use for every product in the categories beauty-personal-care or wellness-devices, and for any copy containing a trigger word, in titles, tags, pages, ads, scripts, emails and SMS.
---

# Claims compliance for beauty and wellness

## The test
US regulators judge a product by its intended use, and the selling copy is evidence of
intended use. FDA's own example: a massage oil is a cosmetic when it moisturizes and
scents, and becomes a drug when it promises to relieve muscle pain. Copy about
appearance, cleansing, comfort or routine keeps a product in consumer territory. Copy
about treating, curing, preventing or relieving a condition, or changing the body's
structure or function, moves it toward drug or medical-device territory, which Homefy
does not sell. Meta's ad policies add a second layer: no before/after implying health
or body results, no calling out personal health attributes.

## Trigger words (flag every occurrence, any field)
treat, cure, heal, relieve, relief, pain, ache, arthritis, injury, recovery (medical
sense), insomnia, sleep disorder, sleep apnea, anxiety, depression, stress relief
(as a health effect), inflammation, swelling, circulation, regrow, hair loss, collagen
(as a body effect), anti-aging (as a body effect), detox, therapy, therapeutic,
medical-grade, clinical, clinically proven, doctor recommended, dermatologist
approved (without proof), FDA approved, FDA cleared (unless the device really is and
it is documented), prevents, diabetic, plantar fasciitis, neuropathy, posture
correction (as a medical effect), weight loss, fat burning, cellulite removal.

## Implied claims (also flag)
"Say goodbye to sleepless nights" (insomnia), "wake up without back pain" (pain),
"your knees will thank you" (joint condition), "like a physical therapist at home"
(therapy), "spa-grade" is fine, "medical-grade" is not.

## Homefy products: allowed and not allowed
| Product | Allowed direction | Not allowed |
| --- | --- | --- |
| Curlify curler | defined curls, cordless styling, time per curl (if a fact) | repairs or protects hair, damage-free (unless substantiated) |
| CuteBrow / Browfy | fuller-looking brows, hair-like strokes | regrows brows, same as a microblading procedure |
| Pedify callus remover | smoother-looking feet, removes rough dry skin | treats calluses or corns, for diabetic feet, cures cracked heels |
| Sleepfy mask | blocks light, plays your audio while you wind down | cures insomnia, treats sleep problems; tag "Insomnia" |
| Musclefy massage gun | percussion massage, speeds and heads, post-workout routine | relieves muscle pain, speeds recovery, reduces inflammation |
| Bamboofy knee sleeve | snug compression fit, comfortable to wear | relieves arthritis, treats or prevents injury |
| Thermal socks | warm, soft, for cold floors | improves circulation, for neuropathy |

## Rewrite patterns
| Not allowed | Allowed rewrite (only if facts support) |
| --- | --- |
| "Relieves sore muscles after workouts" | "Percussion massage for your post-workout routine — 6 speeds, 4 heads" |
| "Cure insomnia" | "Blocks light so your room feels darker; built-in speakers for your audio" |
| "Regrow fuller brows" | "Fuller-looking brows in minutes with hair-like strokes" |
| "Heals cracked heels" | "Removes rough, dry skin for smoother-looking feet" |

## Steps
1. Scan every field (title, product type, tags, vendor, description, alt text, ad
   text, script lines, on-screen text, email, SMS) for trigger words and implied
   claims.
2. For each hit, rewrite toward appearance, cleansing, comfort or routine, using only
   product facts. If there is no fact to support the rewrite, delete the line.
3. Before/after visuals: only appearance changes the product makes immediately, shown
   honestly (same light, same angle, no filters, no retouching). Never weight, body
   shape, skin conditions or hair growth.
4. If the product's main selling point cannot be expressed without a therapeutic claim,
   return BLOCK and escalate: the product should not be advertised.
5. Tags and product type count: remove "Insomnia", "Pain Relief", "Therapy" style tags.

## Output (AuditVerdict issues)
rule_id `C5-<word>` with the code's word ids (treat, cure, heal, relieve, pain,
arthritis, injury, recovery, insomnia, anxiety, stress, inflammation, circulation,
regrow, collagen, antiaging, detox, therapy, medical, doctor, fda, prevents, diabetic,
posture, weight), or `C5-implied` for an implied claim with no trigger word; check C5,
severity block, location, quote (≤ 15 words), evidence, fix = the rewrite. Every C5
issue blocks and sets legal_review_suggested to true.

The code flags a trigger word in any sense ("treat yourself", "prevents spills").
That is deliberate: do not argue the sense, give the rewrite without the word.

## Checklist
- [ ] Zero trigger words in title, tags, type, page, ad, script, email, SMS
- [ ] No implied medical outcome
- [ ] Before/after honest and appearance-only
- [ ] Every remaining benefit maps to a fact
- [ ] Escalated if the product only sells with a therapeutic claim

## Note
This skill is an operational guardrail, not legal advice. New categories and borderline
cases go to the owner with legal_review_suggested=true.
