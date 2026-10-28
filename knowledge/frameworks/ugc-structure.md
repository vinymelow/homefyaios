# UGC ad structure and production rules

Loaded by: A6 · Written in our words · Sources: Dara Denney (via UGC Ads), Segwise,
AdMapix, Zeely; Darkroom and Atria on Andromeda.

## Structure (15-25 s)
| Beat | Time | Job |
| --- | --- | --- |
| Hook | 0-3 s | Stop the scroll; name the person or the problem; product or effect visible by 2 s |
| Problem | 3-7 s | Show the annoying moment |
| Demo | 7-15 s | Product doing exactly what the facts say; real footage preferred |
| Proof | 15-20 s | Verifiable: live result, measurement, side-by-side |
| CTA | 20-25 s | One action; same promise as the PDP headline |

## Production rules
- 3 to 5 hooks recorded for the same body; Meta tests the hook more than anything.
- One ad, one angle, one problem.
- Show the product early. Raw and simple often beats polished.
- Captions always on; most people watch muted. Keep text inside 9:16 safe zones.
- 9:16 master; 4:5 and 1:1 crops for feeds if available.
- Natural speech: short lines, contractions, a little imperfect.
- Real product footage for the demo beat whenever possible; generated footage must
  match the real product exactly.

## Modular avatar ad (Homefy method)
Use for a UGC-style ad with an AI presenter. One concept = 3 hook takes + 1 shared body
+ 1 CTA, edited into 3 ads that differ only in the hook. It tests the hook, the variable
Meta reads most, for the cost of one body.

| Part | Time | Rule |
| --- | --- | --- |
| Hook take x3 | 0-3 s | Three different hook types (hook-library.md). Product or its effect on screen by 2 s. Each take is its own short clip, cut to 3 s |
| Benefit 1-3 | 3-15 s | One benefit per beat (about 4 s): presenter line plus footage of that exact fact (demo, close-up, what is in the box). Each line cites a fact id |
| CTA | 15-18 s | One action, the same promise as the PDP headline |

Presenter rules (production_mode AI_PRESENTER_DEMO):
- Recurring cast: each persona is saved once as a reference image (a generator "Element")
  and reused, so the same face appears across ads and products. Never a real person's likeness.
- Realism: write the presenter portrait as an unedited amateur phone selfie (front camera,
  real skin with pores and small blemishes, mixed home lighting, mild noise, a real cluttered
  room, "not a model, not retouched, not a 3D render"). A "beautiful photo" prompt produces a
  polished, CGI-looking face that does not read as UGC.
- The presenter shows and explains; never says they own, use or got results. Allowed:
  "Here's why", "It comes with", "Watch this".
- ai_disclosure = true and the platform AI label at upload.
- Voice is native audio, generated with the video from the quoted lines (one voice per ad);
  never stitch separate TTS takes into lip-sync (G-183). Check lip-sync and hands (five
  fingers) on every take before use.
- How to shoot, prompt, sound and edit it: `ugc-video-production.md` (shot grammar, pacing,
  sound, cast, realism, product identity card, Seedance prompt, pre-generation self-audit).

Production order (each step is a gate):
1. Facts (A1), then benefits and CTA (A3), then hooks and staging (A6), then audit (A5).
2. Stills first: the presenter holding the real product, compared with the product photo
   before any video is paid for.
3. Video takes from the approved stills; product footage from the product photo or real footage.
4. Edit: captions added in the editor (never baked into generation), inside safe zones;
   music only from licensed libraries.

## Distinct concepts (Andromeda)
Meta groups near-identical ads. A new concept changes ≥ 2 of: angle, format, persona,
setting, proof. Small brands: 2-4 new concepts per week in a testing campaign
separate from scaling.

## Formats library
UGC talking · silent demo · honest before/after · unboxing · listicle · old way vs new
way · static offer · carousel (steps or bundle).

## Naming
`{product}_{concept}_{hook}_v{n}`; seasonal: `..._{pre|bf|cm|gift|post}_v{n}`.
