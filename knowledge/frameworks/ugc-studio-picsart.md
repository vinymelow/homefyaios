# UGC Studio on Picsart: tested settings, prompts, cast and batch 1

Loaded by: A5, A6 · Basis: the owner's "Homefy UGC Studio" project on claude.ai, exported 05/12/2026
(copy, unchanged, in `docs/fontes/ugc-studio-2026-12-05/`) · G-235 · Snapshot of 05/12/2026: prices,
stock and URLs change, so check the store before using them.

What this file adds to `ugc-video-production.md`: the settings the owner tested on Picsart
(Seedream 5.0 Pro stills, Wan 3.0 video with native voice), the Wan prompt template with the
batch 1 fixes, the per-product demo cards, the cast, the 9-point check and the batch 1 record.

**Precedence.** House rules win over anything here: your agent file, `ugc-video-production.md` on
what an ad says, `forbidden_claims.md`, `ftc-endorsements-ai.md`. Where the owner's project
disagrees with the house, the house rule applies and the point is open with the owner
(`docs/RECONCILIATION.md` C-18 to C-22, Q-33). Those points are marked **[house rule]** below.

## 1. Where this applies

- **Manual mode** (the owner runs Picsart from Claude Code or claude.ai): use these settings.
- **In the app**: the provider, models and limits come from `creativeRound.providers` and
  `knowledge/ops/video-providers.yaml`, never from this file. Wan 3.0 on Picsart is not an app
  provider yet (C-20).
- An agent drafts; the owner spends credits, publishes and uploads. Nothing is generated, posted
  or uploaded without the owner's explicit yes, with the cost from Picsart's preflight
  **[house rule, INV-001, INV-011]**. A spending limit the owner gives in words ("up to 200
  credits in this batch") covers the calls inside it; "go ahead" without a number is not a limit;
  a new request resets it.
- A generation that seems stuck: check its status; never resubmit (it was usually charged).

## 2. Models and settings (tested in batch 1)

**Production default (owner, 05/12/2026, G-236):** Dreamina Seedance 2.5 (`seedance_2.5`), 9:16, 720p,
20 s, native voice. References are the product's real photos: the product page assets and the product's
Shopify images (at most `reference_images` per video, uploaded with `resource upload --source-url`).
The Picsart and Wan 3.0 route below is the tested manual alternative.

**Cost (owner's screens, 06/12/2026, VIP plan, 9:16, 720p):** Seedance 2.5, 20 s = 2,960 credits
(148 per second); Seedance 2.5 Flash, 20 s = 1,680 (84 per second); Wan 3.0, 10 s = 1,020 (102 per
second), and Wan 3.0 is used as two 10 s clips for 20 s. Earlier numbers (185 per second measured on
28/10; 37 per second on a marketing page) are superseded. The executor still quotes each video for
free before any spend, and the owner's target of 27 videos a month is a goal, not a limit.

**Models.** Presenter still: Seedream 5.0 (owner, 06/12/2026). Video model: to be tested side by side
(Seedance 2.5, 2.5 Flash, 2.0 Fast, Wan 3.0) after the cost study; no model is final until the test.

| Step | Model | Settings | Credits seen in batch 1 |
| --- | --- | --- | --- |
| Presenter still | Seedream 5.0 Pro (`seedream-5.0-pro`) | 9:16, 2K, 1 image | 2 per image |
| Video | Wan 3.0 (`wan-3.0-video`) | 9:16, 720P, 20 s, native audio on | 60 per video |
| Final of an approved winner | Seedance 2.5 (`seedance-2.5`) | 9:16, 720p or 1080p, 20 s | about 140 or more |

- The real price is always Picsart's preflight, never this table. Plan credits renew each cycle:
  check the balance before proposing a batch.
- Seedream 5.0 Pro beat GPT Image 2.6 side by side: more natural presenters, cheaper. The owner
  chose all four Seedream stills.
- Duration, ratio, resolution and audio are call settings, not prompt text.

**Voice.** Wan 3.0 makes the voice with the video in one pass, from a `Voice:` line in the prompt
(age, pitch, energy, matching the presenter). To reuse a presenter with the same voice, cut 8 to
10 s of speech from an approved video and pass it in `audioUrls` as a timbre reference. Do not
buy separate voice samples: in batch 1 the four Eleven v4 samples (12 credits) went unused.

**Product photos.** Picsart cannot read the Shopify CDN: upload the photos to Picsart first
(upload by URL) and use the address it returns. That address expires: upload again each session.
Pass two photos per product (a clean front view, then a second view). If a photo has text or a
busy background, add "not the backgrounds or any text in those images".

**Reference order (fixed).** 1 presenter still, 2 product photo 1, 3 product photo 2, 4 audio
reference (only when reusing a presenter).

## 3. Wan 3.0 prompt template

The batch 1 template, with its fixes built in (marked FIX). Prompts are in English; spoken lines
in US English.

```
A phone-filmed creator video, front camera, handheld, shot {LOCATION} in one session and edited into five jump cuts.

References: the first reference image is the presenter - use {POSS} face, hair, clothing and the {ROOM_OR_CAR}. The second and third reference images are the product, {PRODUCT_NAME} - use its exact shape, colours and details, not the backgrounds or any text in those images.

The presenter is a {GENDER_WORD} {AGE_BAND} with {HAIR}, wearing {WARDROBE}, in {SETTING}. {SUBJ} is the only person in the video and is the same person in every shot. There is one {PRODUCT_NOUN} and it never changes: {PRODUCT_DETAIL_LOCK}.

Voice: {VOICE_DESCRIPTION}. It is the same single voice in every shot, recorded on the phone microphone, with natural American English pronunciation.

Shot 1: {FRAMING}. {ACTION}. {SUBJ} says in American English, {DELIVERY}: "{HOOK}"
Shot 2 (jump cut): {FRAMING}. {ACTION}. {SUBJ} says in American English: "{SHOW_LINE}"
Shot 3 (jump cut): {CLOSE_FRAMING}. {DEMO_ACTION}. {SUBJ} does not speak; only the clear sound of {DEMO_SOUND}.
Shot 4 (jump cut): {FRAMING}. {RESULT_ACTION}. {SUBJ} says in American English, {DELIVERY}: "{PAYOFF_LINE}"
Shot 5 (jump cut, same framing as shot 1): {ACTION}. {SUBJ} says in American English: "{CTA}" {SUBJ} ends on a small smile with the product in hand.

Every shot shows the presenter or the presenter's hands with the product; no empty establishing shots, no shots from outside the {ROOM_OR_CAR}.

{ENERGY}. {SUBJ} talks at a relaxed, unhurried pace with a short breath between sentences, and the lips match every word. {LIGHT}. Ordinary phone image quality, not colour graded, natural skin texture, slight handheld shake. Audio is only {POSS} voice and quiet room tone: one voice, no narrator, no music. No subtitles, no captions, no on-screen text, no logos.
```

How to fill it:

- `{PRODUCT_DETAIL_LOCK}`: the part of the product that tends to change, described concretely.
  FIX: the vacuum nozzle changed shape between shots. Example: "a clear transparent nozzle on a
  white body, the same nozzle in every shot".
- `{DEMO_SOUND}`: name the sound and ask for it clearly. FIX: the MixerPro blend shot came out
  almost silent.
- The "Every shot shows the presenter..." line. FIX: the vacuum video added a 2 s shot of the
  seat from outside the car that was not in the script.
- `{VOICE_DESCRIPTION}`: age, pitch, energy, e.g. "a warm, slightly low woman's voice in her late
  thirties, friendly and a little amused".
- Heavy objects (LiftPro): the phone "propped low on the floor" and a wide shot for the slide
  worked. Keep it.
- Never ask the model to draw captions or text: it comes out unreadable. Captions go in the edit.
- Screen time **[house rule, C-19]**: `ugc-video-production.md` §4 keeps the presenter's face on
  screen at most 40% of the time; this template puts four of five shots on the face. Until the
  owner decides, write shots 2 and 4 as hands-and-product framing with the voice over.

When something goes wrong (smallest fix first):

| Symptom | Smallest fix |
| --- | --- |
| Face changes between cuts | 4 cuts instead of 5; repeat "same person in every shot" |
| Product changes shape | Cleaner photo; describe the changing part in `{PRODUCT_DETAIL_LOCK}` |
| Speech rushed or cut | Cut words; never add duration first |
| Wrong accent | Repeat "American English" on every line |
| Second voice | "one voice, no narrator"; use an audio reference |
| Text drawn on screen | "No subtitles, no captions, no on-screen text"; captions in the edit |
| Music under the voice | "No music"; music only in the edit |
| Shots outside the script | The "Every shot shows the presenter..." line |

## 4. Script shape and word budget

| Beat | Job | Framing | Speech |
| --- | --- | --- | --- |
| 1 Hook | Stop the scroll in 2 s | Selfie, eyes to camera, product already in frame | Yes, the shortest line |
| 2 Show | What it is | Product brought close to the lens | Yes, says the product name |
| 3 Demo | The action that proves it | Close-up of hands and product | No; only the product's sound |
| 4 Result | The visible result | Back to the face, product beside it | Yes |
| 5 CTA | What to do next | Same as beat 1, small smile | Yes, one short line |

- In the CreativeBrief contract these map to hook, problem (here: show), demo, proof (here:
  result), cta. The contract's beat names and fact-id rules still apply.
- 10 to 12 s: beats 1, 3, 5. 30 s: add a second demo and a second fact, not more words per beat.
- The hook works with the sound off: the product is in view and something happens in frame 1.
- Word budget on Wan 3.0: about 2.6 words per second; 20 s with 4 cuts and 3 s of silence = at
  most **36 spoken words**. Over budget: cut words, never speed up. (Seedance plans 2.3 to 2.5
  words per second: `ugc-video-production.md`.)
- Spoken, not written: contractions, short sentences, at most one filler ("okay", "look"). The
  product name once, clearly, early. At most one number per video (where generated speech trips
  most). End on the CTA and stop. Organic CTA "Link in bio."; paid CTA "Shop now at Homefy."
- **No first person [house rule, C-18]**: an AI presenter never says "I", "my" or "me" about
  owning, using or getting results from the product (`ftc-endorsements-ai.md`). Reactions to
  what happens on screen are fine ("okay, that heats up fast").

Angles: problem → fix (a daily annoyance the product solves), show me how it works (a gadget with
a "wow" moment), unboxing (launches, gifts), 3 things (one fact per cut), compare (old way vs
this), offer (a real active offer is the hook; `offers/active.yaml`), routine (where it fits a
daily routine).

## 5. Product demo cards (snapshot 05/12/2026)

Facts here are the owner's list from the store page. In the app, a line may only use facts that
`list_facts` returns; this card never adds a fact. Check price and stock in Shopify first.

| Product | Say it | Demo gesture | Allowed facts | Forbidden until confirmed | Lock / watch | Presenter |
| --- | --- | --- | --- | --- | --- | --- |
| Curlify ($39.90; White, Black, Rosé) | "KUR-lih-fy" | A strand goes in and comes out curled | Cordless; 6 heat levels, 150 to 200 °C; 3 colours | "8 seconds per curl", "salon-quality", the $99 compare-at price | End shows the whole side curled after one curl: read as an ellipsis | Woman 25-44, bathroom or bedroom |
| MixerPro ($38.90; Pink, White) | "MIX-er pro" | Frozen fruit and ice break down; a sip straight from the bottle | 4 stainless steel blades; drink from the bottle; wireless charging | "crushes ice in seconds" as a measured time; "waterproof" | Batch 1 bottle had "FRESH JUICE" printed: confirm on the real product, else ask for a bottle with no text; ask for the blend sound | Man or woman 25-44, kitchen counter |
| Wireless Handheld Vacuum Cleaner Turbo ($32.95; Black, White) | "this little cordless vacuum from Homefy" | Crumbs vanish from a car seat seam in one pass | Cordless; vacuums and blows; reaches tight corners | "award-winning design" | Nozzle changed shape: lock it in `{PRODUCT_DETAIL_LOCK}` | Man or woman 25-44, car or desk |
| Furniture LiftPro ($35.99) | "LIFT-pro" | The lever lifts a sofa corner, the roller goes under, the sofa slides with one hand | Lever plus wheeled platforms; 360° wheels; rubber tips | Weight limits; back or injury claims not on the page; "no scratches" unless the page says it (it says rubber tips protect the floor) | Phone low on the floor, wide shot for the slide | Man or woman 25-44, living room |

Second wave (after reading the first):

| Product | Price | Demo gesture | Condition before producing |
| --- | --- | --- | --- |
| Crystal Lampfy | $34.99 | One touch cycles 3 light tones | None |
| Pedify | $19.99 | The roller smoothing the sole of the foot | The page only says "Watch this video!": needs a description first |
| Sleepfy | $29.99 | Putting on the mask and listening to music lying down | No insomnia talk; confirm "Buy 1 Get 1 Free" exists at checkout |
| Musclefy | $82.90 | The gun working on a shoulder after a workout | 41 in stock; no pain or recovery claims |

Out of ads: HomeSpy Camera 360° (restricted "spy" category), Winter Baby Starfish Sleep Bag
(baby product, safety-claim risk), Bamboofy Knee Sleeve (pain-relief claim), Wireless Juice
Maker (active with 0 stock), seasonal drafts (not on sale).

Store issues the videos must not repeat (the owner chose on 05/12/2026 not to fix the store yet;
`compliance/ftc-dark-patterns.md`): "Only N left in stock!" in the vendor field of 18 products
(e.g. MixerPro says 9 left with 874 in stock); compare-at prices below the sale price in 70
variants of 17 products; Pedify with "Watch this video!" as its description. Before any ad
spend, remind the owner these can get ads rejected or send traffic to a page that does not
convert.

## 6. Cast

All presenters are invented adults. Never a real person's name, face or voice.

- A new presenter per video, except in a hook test (same presenter, different first line).
- Vary age, gender and setting inside each batch. Ages 25 to 44, clearly adult.
- Settings that fit the brand: bathroom, kitchen, living room, bedroom, car, home desk. Avoid
  studio backgrounds, luxury interiors, a professional-model look, anything that reads as a TV ad.
- FIX: Jake came out looking like a professional model. In the still prompt ask for "an ordinary,
  everyday look, not a model" and less symmetrical features (see `photoreal-stills`).
- New persona: pass every tag and look_key below to `--exclude` so no face repeats.

| Tag | look_key | Name | Look | Setting | Product | Voice (Wan) |
| --- | --- | --- | --- | --- | --- | --- |
| tessa-2bb0 | f-late30s-copperfringe-bedroom | Tessa | Woman, late 30s, copper hair with fringe, light olive skin, olive ribbed top, open flannel shirt | Bedroom | Curlify | "warm, slightly low woman's voice in her late thirties, friendly and a little amused" |
| cole-b4f0 | m-late30s-slickback-park | Cole | Man, late 30s, slicked-back black hair, stubble, olive skin, grey sports t-shirt | Kitchen (look_key said park; changed by hand) | MixerPro | "calm, soft-spoken man's voice in his late thirties, mid-low pitch" |
| sierra-a906 | f-early30s-auburnpony-car | Sierra | Woman, early 30s, auburn ponytail, dark brown skin, freckles, white t-shirt, gold chain | Driver's seat | Vacuum Turbo | "clear, confident woman's voice in her early thirties, dry and matter-of-fact" |
| jake-604c | m-mid20s-wavyear-hallway | Jake | Man, mid 20s, ear-length wavy dark hair, green eyes, navy henley | Living room, grey sofa (look_key said hallway; changed by hand) | LiftPro | "soft, calm young man's voice in his mid twenties" |

```
--exclude tessa-2bb0,f-late30s-copperfringe-bedroom,cole-b4f0,m-late30s-slickback-park,sierra-a906,f-early30s-auburnpony-car,jake-604c,m-mid20s-wavyear-hallway
```

Still images are in the Picsart Drive folder `picsart-genai-mcp`; the "editing-temp" addresses in
the source copy can expire. Reusing a presenter: the same still (never regenerated), 8 to 10 s of
their approved speech as audio reference, a new script, the same wardrobe and setting.

## 7. Quality check (9 points)

No video is ready before this list. If you cannot see or hear the video, say which points stay
unchecked and ask the owner to confirm them. Method: a contact sheet of one frame per second (the
20 side by side); the speech transcript and the sound level per second (the demo shot must be
speech-free); compare with the script and the product photos.

| # | Point | Passes when |
| --- | --- | --- |
| 1 | Face | Same person, hair and clothes in every cut; one person only |
| 2 | Product | Matches the photo in shape, colour and details; no extra copies; the same item in every shot |
| 3 | Shots | Only the scripted shots; no empty shots or shots from outside the setting |
| 4 | Voice | One voice, American accent, the script's words, names said right (Curlify, MixerPro, LiftPro, Homefy) |
| 5 | Mouth | Lips follow the speech; no speech in the demo shot |
| 6 | Demo sound | The product is heard working |
| 7 | Text | No text, caption or logo drawn by the model; text printed on the product only if the real one has it |
| 8 | Hands | Natural, right number of fingers |
| 9 | Duration | 20 s; speech not rushed |

After checking: say what you saw point by point, without polish. A failed point: name it, propose
the smallest fix (one prompt change) and ask before spending again. Never redo silently. The
Auditor (A5) still issues the verdict with `creative-audit`.

## 8. Finishing, naming and testing

- Burned-in captions from the real speech (transcript, with the script as reference), 3 to 5 words
  at a time, inside the safe zone. A 4:5 crop of the 9:16 original for the feed. YouTube in-stream
  16:9 is a new creative, not a crop.
- Safe zone on 1080x1920: keep about 250 px free at the top, 420 px at the bottom and 120 px on the
  right; captions just below centre. Verify against Meta's current specs (`ads-creative-specs`).
- Name: `product_angle_hookX_actortag_vN` (e.g. `curlify_demo_hookA_tessa-2bb0_v1`), the same in
  the file, the Meta ad and the log, so results read back. In the CreativeBrief the `naming` field
  keeps its contract pattern.
- AI label on every post: TikTok's AI-generated content setting, Meta's AI label, YouTube's altered
  or synthetic content disclosure. Paid ads use commercially licensed music only.
- Test matrix (change one thing per variant): 1 product (one video per product, batch 1); 2 hook
  (3 hooks on the winning product, same presenter and body); 3 angle (2 to 3); 4 presenter (2 new
  presenters on the winning script). After a week of spend: keep the winner, remake it with two
  new presenters, write three new hooks.
- Meta structure (drafted by A7; uploaded by the owner): one test campaign per phase, sales
  objective, created PAUSED (INV-006); one ad set per product, same broad US audience; one ad per
  creative named after the file; budget proposed, never activated without the owner's yes.
- Metrics per ad: 3 s hold (3 s views ÷ impressions) = does the hook stop the scroll; completion
  (ThruPlay ÷ 3 s views) = does the body hold; link CTR = does it drive clicks; cost per purchase =
  does it sell.
- The owner's decision thresholds (hypotheses, not rules; the real cut and scale numbers wait for
  the D-18 study and live in `limits.yaml`): under 1,000 impressions or spend below the product
  price, do not decide; 3 s hold under 20%, new hook, same body; good hold and link CTR under 0.8%,
  new angle; good CTR and no purchase after 2x the product price, check the product page before
  blaming the video; cost per purchase under the margin limit, winner (Seedance 2.5 remake, new
  presenters and hooks). Margin per product is still open.

## 9. Batch 1 record (05/12/2026)

Goal: find which product pulls most, one video per product. Owner's decisions: US English videos;
one video per product on Wan 3.0; do not change the store yet; batch limit 280 credits; Seedream
stills; voice chosen by Wan from a prompt description.

| Video | Verdict | Faults |
| --- | --- | --- |
| curlify_demo_hookA_tessa-2bb0_v1 | Passes; the strongest | Ends with the whole side curled after one curl (reads as an ellipsis) |
| mixerpro_routine_hookA_cole-b4f0_v1 | Passes with notes | "FRESH JUICE" printed on the bottle (confirm); blend shot almost silent |
| vacuum_problemfix_hookA_sierra-a906_v1 | Passes with reservations | Nozzle changes shape; extra 2 s shot of the seat from outside the car |
| liftpro_problemfix_hookA_jake-604c_v1 | Passes | Presenter looks like a professional model |

Credits: GPT Image 2.6 stills 12 (discarded), Seedream stills 8, Eleven v4 voice samples 12
(unused), Wan 3.0 videos 240; total 272. Balance after: 30, renewing 31/12/2026.

Scripts (spoken lines). The lines marked ✗ break the no-first-person rule (C-18); the rewrite is
what an agent proposes until the owner decides.

| Video | Hook | Show | Result | CTA |
| --- | --- | --- | --- | --- |
| Curlify | "Curls with no cord and no outlet? Watch this." | "This is Curlify. The strand goes in here, and it curls on its own." | "That's it. Six heat settings, totally cordless." | "It's on Homefy, link in bio." |
| MixerPro | ✗ "My smoothie, straight from the bottle. Look." → "Smoothie, straight from the bottle. Look." | "This is MixerPro. Frozen fruit, some ice, a little milk, lid on." | ✗ "Four steel blades, and I drink right from it." → "Four steel blades, and you drink right from it." | "Find it at Homefy, link in bio." |
| Vacuum | ✗ "Crumbs in my car seat again. Okay, watch." → "Crumbs in the car seat again? Okay, watch." | "This little cordless vacuum from Homefy fits in one hand." | "Gone. And it flips to a blower for the dust." | "Link in bio if you want one." |
| LiftPro | "Moving a couch by yourself? Try this." | "It's called LiftPro. The lever lifts the corner, the rollers slide under." | "Wheels turn all the way around, rubber tips on the lever." | "It's at Homefy, link in bio." |

Untested hooks (B and C, same presenter and body). Check each against `forbidden_claims.md` first.

| Product | Hook B | Hook C |
| --- | --- | --- |
| Curlify | "No curling iron. No cord. Just this." | ✗ "Okay, this curls my hair by itself." → "Okay, this curls hair by itself." |
| MixerPro | ✗ "Smoothie at my desk, no blender to wash." → "Smoothie at your desk, no blender to wash." | "Frozen fruit in, smoothie out. Same bottle." |
| Vacuum Turbo | ✗ "Why is there always sand in my car?" → "Why is there always sand in the car?" | ✗ "This fits in my glovebox and it actually works." → "This fits in a glovebox. Watch." |
| LiftPro | "Don't drag your couch across the floor." | "One person, one couch, no scratches. Watch." ("no scratches" only if the page says it) |

Lessons: (1) Seedream 5.0 Pro gives more natural presenters than GPT Image 2.6 and costs less;
(2) approve presenter stills before spending on voices; (3) describe the part of the product that
can change (nozzle, lid, handle); (4) forbid empty or off-set shots; (5) ask for the demo sound
concretely; (6) ask for ordinary-looking presenters, not models.

Open: listen to the four voices; confirm "FRESH JUICE" on the real MixerPro; captions and 4:5
versions of the approved videos; remake the Vacuum Turbo with lessons 3 and 4 when credits allow;
set the margin per product for the decision rules.

## 10. After each batch

The agent hands the owner, ready to paste: the new cast rows (section 6), the new batch record
(section 9: date, products, models, credits, verdict, lessons), and any lesson that changes a
rule in sections 3 or 7, saying where it goes. A lesson that changes an agent's behaviour goes
through the Instructor (A10) as an AgentRevision, never straight into this file.
