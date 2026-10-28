---
name: ugc-script
description: Write a 15 to 25 second UGC-style video ad script for one Homefy concept, as timed beats with visual, spoken line, on-screen text and product action. Use when the Creative Director turns an approved concept into a script.
---

# UGC script

Production craft (shot grammar, pacing, sound, cast, product fidelity, prompts):
knowledge/frameworks/ugc-video-production.md. Basis: G-182, G-183.

## Inputs
One concept (angle, format, persona, setting, proof type), the CopyDoc, product facts
with ids, the media list (real product photos and detail close-ups), active offers,
production mode.

## Steps
1. Name the single buyer problem this ad is about, in the buyer's words.
2. Write the product identity card from the real photos only (ugc-video-production.md
   section 9): one line per identifying detail (shape, colors and where they sit, moving
   parts, lights, buttons, what is in the box). Put each line in assets_needed as
   `[fidelity] ...`. No real photo of a detail the video shows → escalate, do not guess.
3. Write 3 hooks of different types (hook-library). Each hook is an action: frame 1
   moves, the product or its effect is on screen by 2s, and the product is working on
   its target, with its real sound, by 4-6s at the latest.
4. Write the beats (the order is fixed; pick the structure in ugc-video-production.md
   section 2, demo-first by default):
   | Beat | Time | Job |
   | --- | --- | --- |
   | Hook | 0-3s | Stop the scroll with an action: the product working on its target, or the problem happening |
   | Problem | 3-6s | Show the mess, the struggle, the moment it annoys (one shot) |
   | Demo | 6-14s | The product doing exactly what the facts say, one benefit per shot, in real footage when possible |
   | Proof | 14-18s | Something the viewer can verify: what's in the box, size in a hand, a real detail close-up, measurement |
   | CTA | 18-22s | Payoff held, then the end card: one action, same promise as the page headline |
5. For each beat fill: visual, spoken line, on-screen text (1-3 words, max 7), product
   action, fact ids used. One benefit per shot (about 4s), shown first, then said.
6. Pick the proof only from what is real. No invented numbers, ratings or quotes.
7. Add the offer line only if offers/active.yaml has an active offer for this product,
   using its allowed phrase.
8. Set production mode and ai_disclosure (ai-ugc-disclosure).
9. Write a video_brief for the generator: aspect 9:16, length, voice, captions, and
   shots. Each `shots[]` entry is one shot (≤ 300 characters) in this order, so it
   compiles 1:1 into a stage of the Seedance prompt (ugc-video-production.md section 10):
   `S{n} {start}-{end}s {beat}: {who/what} {action on target} → {visible feedback};
   {camera}; ref {portrait|product|detail}; sound {product sound}; says "{exact words}"`.
   `voice` describes the ONE voice of the ad (age, accent, tone) and says native audio.
   `captions: true` means captions are added in the editor, never generated.
10. Run the pre-generation self-audit (ugc-video-production.md section 12) and fix
    every miss before returning the brief.

## Writing the lines
- Sounds like a person talking: short, plain, a little imperfect. Contractions.
- One ad, one angle, one problem.
- Spoken lines ≤ 12 words each. Pace 2.3-2.5 words per second of speech; with
  show-first pauses plan about 24-27 words for 15s, 32-36 for 20s, 40-45 for 25s
  (table in ugc-video-production.md section 5).
- On-screen text works without sound (most people watch muted).
- Show, then say. The demo carries the ad; words support it.
- A story, not a spec list: moment → friction → product action → visible result → what
  you get → one action. Each line answers "so what" for the buyer.
- One presenter, one voice, one room per ad. Anonymous hands or foot carry the demo.
  The talking head is on screen at most ~40% of the runtime.
- Cut on action and at the end of a phrase; never split a sentence across a cut.
- Beauty: no condition words (callus, corn, cracked heels); describe appearance and
  feel (rough, dry skin; smoother-looking). Show contact and motion, never the result
  on skin.

## Hook types, with Homefy examples (original)
- Persona call-out: "If your fridge looks like a game of Tetris..." (Fridge Storage Rack)
- Visual surprise: one hand slides the under-sink drawer out, no words for the first second
- Plain statement: "This turns the space under your sink into two shelves."
- Question: "Why does the bottom of every closet end up like this?"
- Honest before/after: same cabinet, same angle, same light, cluttered then organized

## AI presenter mode
The presenter shows and explains. Allowed: "Here's how it works", "Watch this".
Not allowed: "I've used this for months", "This changed my mornings", any result the
presenter claims to have had, and no first person at all ("I", "my", "me").

## Example (FSR-C01, silent demo, illustrative)
| Beat | Time | Visual | Spoken | On-screen | Product action | Facts |
| --- | --- | --- | --- | --- | --- | --- |
| Hook | 0-2s | Crowded shelf, hand reaches behind jars | — | "Can't reach the back?" | rack visible at 1.5s | — |
| Problem | 2-6s | Jar tips over | — | "Every. Single. Time." | — | — |
| Demo | 6-14s | Rack slid in, items placed, slides out | — | "Slides out on rails" | slide out full length | F05 |
| Proof | 14-19s | Tape measure on rack | — | "12.6 in wide" | measured | F03 |
| CTA | 19-23s | Organized shelf | — | "Turn 1 shelf into 2" | — | headline |

## Example shots[] (AI presenter demo, illustrative; facts are placeholders)
- `S1 0-3s hook: hands roll the file over a bare heel, roller spinning, LED lit at the roller base; close, slight push-in; ref product+detail; sound motor hum; says "Watch the roller."`
- `S2 3-6s problem: presenter at a bathroom counter, taps the heel of her sock; medium, static; ref portrait; sound room tone; says "Rough spots catch on everything."`
- `S3 6-10s demo: same hands glide the roller along the heel edge, no skin change shown; close; ref product; sound motor hum; says "It spins on its own. You just guide it." (F0x)`

## Checklist
- [ ] Product identity card written from real photos; each line in assets_needed as `[fidelity]`
- [ ] Hook moves in frame 1; product working on its target, with its sound, by 4-6s
- [ ] One benefit per shot, shown then said; shots about 4s; cuts on action
- [ ] One presenter, one voice, one room; hands described the same in every shot
- [ ] Word count within the pacing table
- [ ] shots[] in the stage format; voice = one native-audio voice; captions in the editor
- [ ] Product or its effect visible by 2 seconds
- [ ] Every spoken or written claim has a fact id
- [ ] Three hooks of three different types
- [ ] No first-person experience in AI presenter mode
- [ ] ai_disclosure set correctly
- [ ] No urgency unless allowed by an active offer
- [ ] CTA matches the product page headline
- [ ] Total length 25 seconds or less
