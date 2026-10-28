# UGC video production: AI presenter + product demo

Loaded by: A5, A6 · Written in our words · Basis: G-183 (owner decision 28/10/2026), G-182,
the first real production (Pedify foot file, 28/10/2026) · Sources and attribution at the end.

How to plan, prompt, generate and edit a physical-product UGC ad so it converts and passes the
Auditor the first time. `ugc-structure.md` says WHAT the ad says; this file says HOW it is made.
Our rules win over any pattern below: an AI presenter never claims use or results, no first person
("I", "my"), no before/after or visible skin change, verified facts only, AI label always.

## 1. What went wrong on 28/10 and the rule that prevents it

| Owner or A5 finding (Pedify) | Rule | Section |
| --- | --- | --- |
| 3 women, 3 voices, 3 rooms in 20 s | One presenter, one voice, one room per ad | 7 |
| 100% talking head holding the product | Most shots are the product working in hands; presenter ≤ 40% of the time | 4 |
| Product never shown working (roller never spun, never touched a foot) | Demo of the product in use, with its real sound, inside the first 4-6 s | 2, 4 |
| Spec list with no story | Moment → friction → product action → visible result → what you get → action | 2 |
| Audio stitched from separate TTS takes, flat cadence, voice and room change at every cut, no product sound, no music | Native audio generated with the video; constant room tone; product sound; licensed music bed in the edit | 6 |
| Cuts mid-sentence | Cut on action, at the end of a phrase; J-cuts | 4, 6 |
| Captions over the product | 1-3 words, in the editor, never over product or hands | 11 |
| Weak static hooks | Motion in frame 1; the hook IS an action | 3 |
| Catalog photo cutaway looked like a placeholder | Real photos are generation references or a designed end card, never a flat pasted insert | 9, 11 |
| Weak ending | Payoff shot, then a 2-3 s end card with one CTA | 2, 11 |
| A5 BLOCK: LED drawn at the tip (real: at the roller base); rose-gold band drawn as dark stripes | Product identity card written before generation; frame-by-frame check against real photos | 9 |

## 2. Ad structures (mapped to the five CreativeBrief beats)

The contract has five beats in order: hook, problem, demo, proof, cta. Every structure below fits them.
Story first: each line answers "so what for the buyer", never reads a spec sheet.

**A. Demo-first (default for physical products, 15-20 s)**

| Beat | 15 s | 20 s | What is on screen | What is said |
| --- | --- | --- | --- | --- |
| hook | 0-3 | 0-3 | The product already working on its target, with its real sound | 0-7 words, or none |
| problem | 3-5 | 3-6 | The annoying moment or the old way, in one shot | One short line in the buyer's words |
| demo | 5-11 | 6-14 | One benefit per shot (2 shots of ~4 s), shown first, then said | One line per shot, after the action starts |
| proof | 11-13 | 14-17 | Something the viewer can check: what's in the box, size in a hand, a close-up of a real detail | Fact with its fact id |
| cta | 13-15 | 17-20 | Payoff hold, then the end card (section 11) | One action, the PDP headline promise |

**B. Presenter explains + hands demo (AI_PRESENTER_DEMO).** Same timing. The presenter opens or
closes (hook or cta) and speaks over hand shots as an off-camera voice in the same take. Talking
head on screen at most ~40% of the runtime.

**C. Silent demo / sound-first (PRODUCT_DEMO).** No presenter; real product sound carries it;
1-3 words on screen per shot. Best when real footage exists.

**D. Old way vs new way.** problem = the old tool or habit failing (no brand, no competitor
product); demo = the product doing the same task. Same angle and light in both halves.

The modular method of `ugc-structure.md` (3 hook takes + 1 shared body) still applies. Prefer one
generation per full ad (hook + body in one take: same voice and room for free). If the body is
shared to save credits, every hook take uses the same portrait, the same room wording and the same
voice reference, and the join is checked by ear (section 6).

## 3. Hooks with visual action

A hook is an action, not a pose. Frame 1 already moves. A presenter holding the product still and
talking is not a hook.

| Hook | Frame 1 | Sound | Example line (no first person) | CreativeBrief `type` |
| --- | --- | --- | --- | --- |
| Demo first | Product working on its target, close | Real product sound | "Watch the roller." | visual_surprise |
| Problem in action | The friction happening (hand, surface, mess) | Room sound | (text) "Every. Time." | visual_surprise |
| Sound first | Extreme close-up as the product starts | The product sound alone for ~1 s | "Hear that?" | visual_surprise |
| Misdirection | Product looks like something else, then is used | Room sound | "This isn't a lipstick." | visual_surprise |
| Plain statement while doing | Presenter mid-action with the product | Voice + product | "This does the rough part for you." | bold_statement |
| Question while showing | The problem moment on screen | Voice | "Why does this spot always feel rough?" | question |
| Persona call-out while doing | The situation the persona knows | Voice | "If you're always in heels..." | persona_callout |

`before_after` stays out of AI-presenter beauty ads (no visible skin change). Personal-attribute
call-outs are banned (meta-ad-policies.md). Hook text on screen: 1-3 words at a time.

## 4. Shot grammar

- One shot = one main event, one camera move, at most two product details. Default 4 s (3-5 s).
- One benefit per shot. Show it first, say it after: the line starts ~0.5-1 s into the action.
- Cut on action (a motion continues across the cut) and at the end of a phrase. Never mid-word.
- The product touches its target and its moving parts move (a roller spins, a drawer slides,
  a light turns on). Contact is credible: right grip, right scale against the hand.
- Beauty: show contact and motion, never the result on skin (no dust, flakes, smoother "after").
- Shot mix for 15-20 s: 1-2 presenter shots, 2-3 hands/product-in-use shots, 1 detail close-up,
  1 end card. Wide → close → detail gives rhythm; never three talking-head shots in a row.
- Anonymous hands or foot carry the demo; the frame shows only what the action needs.
- Hold the payoff (the result of the action, the product at rest) ≥ 1.5 s before the end card.
- Every shot has small life (breath, handheld drift, a blink); nothing is a frozen frame.

## 5. Pacing and word count

Seedance speaks the quoted words at a natural pace: plan **2.3-2.5 words per second of speech**.
Show-first leaves the first ~1 s of most shots without words, so plan ~70% of the runtime as speech.

| Take | Max words (continuous) | Target with show-first pauses |
| --- | --- | --- |
| 4 s | 9-10 | 6-8 |
| 5 s | 11-12 | 8-10 |
| 8 s | 18-20 | 13-15 |
| 10 s | 23-25 | 16-18 |
| 15 s | 34-37 | 24-27 |
| 20 s | 46-50 | 32-36 |
| 25 s | 57-62 | 40-45 |

Too many words → rushed, robotic speech; too few → dead air or stretched words. Count before
writing the prompt. Lines ≤ 12 words. Contractions, plain verbs, one idea per line.

## 6. Sound design

- **Native audio.** Seedance 2.x generates the voice, the lip-sync and the room sound together from
  the quoted dialogue. Never feed separately generated TTS takes to lip-sync, and never mix voices
  from different generations in one ad.
- **One voice.** Describe it once ("warm, relaxed, mid-30s American woman, conversational") and keep
  the words identical across takes. Best: the whole ad in one take (Seedance 2.5 m2v: up to 30 s).
  Across separate generations, pass a clip of the approved take's voice as an audio reference
  (m2v accepts audio references: up to 3 on Seedance 2.0, 10 on 2.5, seen 28/10).
- **Room tone.** One room, one ambience under the whole ad. In the edit, a continuous room-tone bed
  runs under every cut so the background never jumps.
- **Product sound.** The real sound of the product (motor hum, click, slide) whenever it is on and
  on screen. Describe it in the prompt; never invent a sound the product does not make.
- **Music.** Licensed library only (V11), added in the edit, never generated with the video. Under
  speech: 15-20 dB below the voice; may rise in silent demo seconds; resolves on the end card.
- **Cuts.** J-cut: the next shot's sound starts 0.2-0.5 s before its picture. 2-4 frame audio
  crossfades at every cut. A word is never cut.
- **Loudness (house default, [spec:unverified] per platform).** Final mix about -14 LUFS integrated,
  true peak ≤ -1 dBTP; check the platform preview.
- Listen to the end of every generated or voice file: some voice tools append a spoken disclaimer.

## 7. Casting and continuity

- One presenter per ad, from the recurring cast (one saved portrait per persona, never a real
  person's likeness). A different presenter is a different concept (persona dimension), not a cut.
- Portrait: an unedited amateur selfie look (ugc-structure.md). The portrait never holds the
  product; the product comes from its own reference.
- Hands and feet: anonymous, described once and repeated word for word in every stage (skin tone,
  nails, sleeve or cuff). If the hands are the presenter's, same sleeve as the presenter.
- One room, one light, one wardrobe per ad, written once and repeated word for word.
- Do not write "selfie" or "phone" unless a phone should be in frame: "talking to camera" keeps both
  hands free for the product.

## 8. Realism rubric (pick the 4-6 lines that matter for each shot)

- Skin: visible pores, slight shine, fine hairs, small asymmetries; no smoothing, no filter glow.
- Light: one mixed source (window daylight + a warm lamp), real shadows; no light glowing on the face.
- Camera: steady handheld phone footage, slightly off-axis, imperfect centering; not a studio shot.
- Performance: small head tilts, blinks, micro-expressions; eyes near, not locked on, the lens;
  mouth mid-word while talking.
- Hands: always doing something with the product; never limp; five fingers in every frame.
- Setting: a lived-in real room with ordinary clutter; no showroom.
- Product: correct scale against the hand, real contact, real motion (section 9).

## 9. Product fidelity

Before any generation, write the **product identity card** from the real photos only (store page,
supplier photos, own footage). One line per identifying detail, each one a frame check for A5, and
each one copied as an assets_needed item tagged `[fidelity]`:

- silhouette and proportions; size against a hand;
- every color and where it sits (bands, caps, trims); finish (matte, glossy, metallic);
- moving parts and how they move (axis, direction, speed);
- lights and indicators: position, color, when they are on;
- buttons, ports, switches: count and position;
- text and logos on the product (do not ask the model to draw them; it garbles text);
- what is in the box, the variant sold, nothing extra.

Example (Pedify, 28/10/2026): "The LED sits at the base of the roller, not at the tip." "The band is
a smooth rose-gold metallic ring, not dark stripes." "The roller spins around its long axis."

References: the real product photo (main view) + one real close-up per detail that the model gets
wrong (e.g., the LED close-up). Never use a generated white-background or three-view image as the
product identity: a generated picture is a depiction, not evidence.

Check every draft and final frame by frame against the card. A mismatch on any line is a BLOCK (V1).
Cover a short defective span with a real shot of the same detail only if it does not change what
the ad claims; otherwise regenerate.

## 10. Seedance prompt (reference mode on Dreamina)

Rules:
- Mode `m2v` (multimodal reference). Every reference is a real asset: the presenter portrait, the
  real product photo, the real detail photos. Bind each one in the text with its handle:
  `{{node:<node-id>}}` (or `{{res:<resource-id>}}`) at the words where it acts; also pass it in `--ref`.
- Say what each reference controls: the portrait controls face, hair and clothes only; the product
  photo controls shape, color and parts; the detail photo controls that detail.
- Write the shot as prose: who, where, light, what the hands do, camera, the exact words in quotes.
- Never use edit or extension wording in a reference prompt (edit, replace, remove, add, extend,
  continue): the provider treats it as an edit and fails it late. Describe the new clip.
- Durations, resolutions and reference limits come from `model list --type video`, never from
  memory. Seen in m2v on 28/10/2026:

  | Model | Seconds | Resolutions | References (image / video / audio) | Prompt |
  | --- | --- | --- | --- | --- |
  | `seedance_2.5_draft` | 4-30 | 480p | 30 / 10 / 10 | 15,000 chars |
  | `seedance_2.5` | 4-30 | 480p, 720p, 1080p | 30 / 10 / 10 | 15,000 chars |
  | `seedance_2.0`, `_fast`, `_mini` | 4-15 | 720p and up (fast, mini: 720p) | 9 / 3 / 3 | 4,000 chars |

- Draft first: stills (Seedream) for the presenter with the real product, then a 480p draft
  (`seedance_2.5_draft`). Approve it frame by frame. Then the final at 720p from the SAME prompt and
  references: promote the approved sample when the CLI offers it (`node promote video-sample`,
  within 7 days of the sample); otherwise a fresh 720p run is a new take (no seed) and is checked
  again from zero. Costs and credit gates: `docs/runbooks/dreamina-ugc.md`.
- No on-screen text, captions, logos or music in the generation; they are added in the edit.

Template (fill every brace; delete lines that do not apply):

```text
{seconds} s vertical 9:16 UGC product ad, native audio on, {n} shots with hard cuts.
References: {{node:PORTRAIT}} is the presenter (face, hair, clothes only). {{node:PRODUCT}} is the
product exactly as sold: {one-line identity}. {{node:DETAIL}} shows {detail}: {identity line}.
Look: raw handheld phone footage in {room}, {light}; {4-6 realism lines from section 8}.
Sound: one voice for the whole ad, the presenter's own: {voice line}. Constant room tone of {room}.
The product makes {real sound} whenever it is on. No music, no on-screen text, no captions, no logos.

Shot 1 | 0-{t1} s | hook: {initial state} → {action with the product on its target} → {visible
feedback}. Camera: {size}, {one move}. Product focus: {≤ 2 details}. {Speaker} says: "{exact words}".
Shot 2 | {t1}-{t2} s | problem: ...
Shot 3 | ... | demo: ... (one benefit; the line starts after the action begins)
Shot n | ... | cta: {payoff state held} ... ends on {final frame}.

Continuity: same presenter, room, light, wardrobe and hands in every shot. The product keeps
{identity card lines as positive statements} in every frame. Five fingers on every hand.
```

Dreamina CLI fragment (flags as listed by `model list` on 28/10; check with `--dry-run`; credit gate per the runbook):

```bash
dreamina-canvas node create video --mode m2v --model seedance_2.5_draft \
  --ref node:<portrait> --ref node:<product> --ref node:<detail> \
  --ratio 9:16 --resolution 480p --duration <s> --prompt "<filled template>"
```

## 11. Edit, captions, labels and end card

- Assemble in this order: picture cut → room-tone bed → product sounds → music bed → loudness.
- Captions are made in the editor from the final audio, never baked into the generation. 1-3 words
  at a time, high contrast, inside the 9:16 safe area (creative-audit V13), and never over the
  product or the hands doing the demo; move them per shot.
- "AI-generated video" stays on screen for the whole ad, small, inside the safe area; plus the
  platform AI label at upload and `ai_disclosure = true`.
- End card (last 2-3 s): the real product on a clean surface or a designed layout with slow motion
  (push-in or turn), the same color grade as the ad, one CTA in the PDP headline's words, the offer
  only if offers/active.yaml allows it. Not a flat catalog photo pasted mid-ad.
- Export 9:16 1080×1920 (or 720×1280 from a 720p take); no letterbox; check the first frame works as
  a thumbnail.

## 12. Pre-generation self-audit (A6 runs it; A5 checks the same items)

| # | Before any credit is spent | A5 check |
| --- | --- | --- |
| 1 | Product identity card written from real photos; each line in assets_needed as `[fidelity]` | V1, V15 |
| 2 | References are real assets with named roles; detail close-ups for every detail at risk | V15 |
| 3 | Product working on its target, with its sound, inside 4-6 s; hook moves in frame 1 | V16 |
| 4 | One presenter, one voice, one room, one wardrobe; hands described once | V17 |
| 5 | One benefit per shot, shown then said; shots 3-5 s; cuts on action; a story, not a spec list | V18 |
| 6 | Words per take within section 5; lines ≤ 12 words | V19 |
| 7 | Native audio, product sound, room tone; music licensed and planned for the edit | V20, V11 |
| 8 | Every line has a fact id; no first person; no condition words in beauty (callus, corn, cracked heels: say rough, dry skin, smoother-looking); no before/after | V2, V3, V7, V12 |
| 9 | Captions planned in the editor, 1-3 words, off the product; "AI-generated video" on screen; ai_disclosure set | V13, V21, V5 |
| 10 | Payoff hold and end card with one CTA matching the PDP headline | V14, V22 |
| 11 | Prompt has no edit wording, no "selfie"/"phone" unless wanted, no text or music requests | V18 |

## 13. Patterns we rejected, and why

| Pattern (source) | Why not |
| --- | --- |
| Testimonial and "product review" scripts in the first person: "I did not expect this to work", "honest-review" acting (agent-media) | AI presenters have no experience (ftc-endorsements-ai.md, V3) |
| Pick a random actor and a random caption style for every video (agent-media-skill) | We use a fixed recurring cast and one caption style; variety comes from concepts (concept-matrix), not faces |
| "Before-after" and "transformation" templates (agent-media-skill) | No visible body or skin change for beauty; honest before/after only for objects and spaces (V7) |
| Script → separate TTS → lip-sync → crossfade pipeline (agent-media-skill) | It produced the flat, stitched audio of 28/10; native audio instead |
| Script generated by the tool from a product description or URL | Facts come only from A1's fact list |
| Auto-generated b-roll overlays (PIP) | Generated b-roll can show a product we do not sell (V1) |
| Captions burned in by the generator | Garbled text and captions over the product; captions in the editor |
| Creator states "immediate feelings and preferences" (Dreamina commerce skill) | Still first person from an AI presenter; we describe the action instead |
| Generated white-background or three-view product images as the identity source (Dreamina electronics skill) | A generated image is not evidence of the product; real photos only |
| Installing or paying for the agent-media service | Owner decision 28/10 (G-183): Dreamina only; no new account, no new credentials |

## 14. Sources and attribution

Patterns were read, then rewritten in our words and changed to fit our rules; nothing above is a
verbatim copy.
- agent-media (gitroomhq/agent-media, commit e300f97): `reference/prompting.md` (realism rubric,
  prompt order, speech pace), `reference/recipes.md`, `reference/models/seedance-2.5.md`,
  `seedance-2.0.md`, `elevenlabs-tts.md`, `skills/agent-media/SKILL.md`. Copyright 2026 agent-media
  contributors, Apache License 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Modified by Homefy.
- agent-media-skill (yuvalsuede/agent-media-skill, commit 3896edd): `SKILL.md` (word-count
  discipline, approval gate before spending). Apache License 2.0. Modified by Homefy.
- Dreamina creative skills shipped with the dreamina-canvas CLI (viral-short-video-commerce,
  futuristic-electronics-ad-video, cinematic-long-take): shot grammar, the staged prompt shape,
  "selling point → demonstration action", self-checks. No license stated; ideas only, no text reused.
- Lessons: the owner's review and A5's BLOCK of the Pedify ad (28/10/2026).
