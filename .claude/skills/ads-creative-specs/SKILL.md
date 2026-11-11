---
name: ads-creative-specs
description: Gate a Homefy ad concept before it leaves the Creative Director - a placement matrix whose limits are verified rather than remembered, a platform-policy and rights check, facts kept apart from claims and from hypotheses, and the complete concept fields a test plan needs. Use after the scripts are written and before returning the CreativeBrief, for every concept.
---

# Ad creative specs and policy gate

Source: claude-ads@ac21644 - `ads/references/meta-creative-specs.md`, `ads/references/platform-specs.md`,
`ads/references/compliance.md`, `ads/references/compliance-requirements.md`, `skills/ads-creative/SKILL.md`,
`skills/ads-create/SKILL.md`, `skills/ads-landing/SKILL.md`, `skills/ads-plan/assets/ecommerce-creative.md`,
`agents/audit-creative.md`, `agents/audit-policy-compliance.md`, `agents/audit-regulatory-compliance.md`.
Adapted by ADR-038. Read `claude-ads` first.
This gate does not replace the Auditor: nothing is approved here, and nothing goes live without an Auditor PASS.

## Steps
1. Placement matrix. For each concept list the placements the sprint intends (Feed, Stories, Reels, carousel). For each
   one record ratio, duration, copy fields and their visible length, the area where the interface covers the picture,
   and the source and date. These limits change with the product and the surface, so you never write them from memory.
   Where you cannot verify one, mark it `[spec:unverified]`, say what the owner should check in the Ads Manager preview
   or the current Meta help page, and keep the concept at the master version (9:16 video, as the brief says). Do not claim
   a universal safe zone or that a ratio "always performs best". When one asset must serve several placements, the
   stricter requirement wins. A resize is coverage, not a new concept.
2. Policy and claims gate, before the Auditor. Mark which of these apply to the concept and what supports it: health or
   body claims, before and after, personal attributes in the text, testimonials and endorsements, realistic AI-generated
   people or voices, children, prices and offers, scarcity, comparisons, trademarks. For each: `supported (fact ids)`,
   `not applicable`, or `unknown`. `unknown` stays `unknown`; "nobody complained" is not support. Platform approval is not
   legal clearance, and legal clearance is not platform eligibility: say which one you mean. For AI-presenter UGC add
   the Blueprint's note (section 10.5) that a legal review comes before scaling it, as an `assets_needed` item.
3. Rights gate: footage, likeness, voice, music, logos and brand names, the product on screen being the product that ships.
4. Facts, claims, hypotheses. Tag each sentence of the concept: `fact` (with its fact id), `copy claim` (taken from the
   approved CopyDoc, with the fact ids behind it), or `creative hypothesis` (a guess about how the audience will react,
   never a statement about the product).
5. Completeness for the test. Each concept states the buyer's problem in their words, the promise (the same as the page
   headline), the real proof, the hooks (three types), the beats, the call to action, the objections it answers, the
   destination (the product page, showing the same product, offer and price as the ad) and, in one line, what this
   concept is testing. A7 copies that line into the plan.
6. History honesty. If the account, pixel or conversion history is `cold` or `unknown`, the brief cites no past ad
   performance and calls no earlier creative "bad" or "proven".

## Output (CreativeBrief, no new fields)
- `concepts[].video_brief`: aspect, length, shots, voice, captions as the master version.
- `assets_needed[]`: every open item as a string with a tag: `[spec:unverified] Reels 9:16 interface overlay - check the
  Ads Manager preview`, `[policy:unknown] before/after wording - Auditor and owner`, `[rights:unconfirmed] music`.
- The line "what it tests" goes at the start of `angle`, after the angle name: `"<angle> - tests: <one line>"`.
- In the app the output is the JSON alone: every open item lives in `assets_needed`. In manual mode two closing lines in
  Portuguese say how many concepts, what separates them, and which items are open.

## Checklist
- [ ] Every placement has verified limits with source and date, or an `[spec:unverified]` tag
- [ ] Policy topics marked supported, not applicable or unknown; no pass inferred from silence
- [ ] Rights confirmed or tagged
- [ ] Each sentence tagged fact, copy claim or hypothesis; hypotheses never read as product claims
- [ ] Problem, promise, proof, hooks, beats, CTA, objections, destination and "tests" line present
- [ ] No past performance cited when history is cold or unknown
- [ ] Nothing described as approved; the Auditor decides
