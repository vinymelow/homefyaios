---
name: ugc-script
description: Write a 15 to 25 second UGC-style video ad script for one Homefy concept, as timed beats with visual, spoken line, on-screen text and product action. Use when the Creative Director turns an approved concept into a script.
---

# UGC script

## Inputs
One concept (angle, format, persona, setting, proof type), the CopyDoc, product facts
with ids, the media list, active offers, production mode.

## Steps
1. Name the single buyer problem this ad is about, in the buyer's words.
2. Write 3 hooks of different types (hook-library). The product or its effect is on
   screen by 2s.
3. Write the beats:
   | Beat | Time | Job |
   | --- | --- | --- |
   | Hook | 0-3s | Stop the scroll; name the person or the problem |
   | Problem | 3-7s | Show the mess, the struggle, the moment it annoys |
   | Demo | 7-15s | The product doing exactly what the facts say, in real footage when possible |
   | Proof | 15-20s | Something the viewer can verify: live result, measurement on screen, side-by-side |
   | CTA | 20-25s | One action, same promise as the page headline |
4. For each beat fill: visual, spoken line, on-screen text (max 7 words), product action,
   fact ids used.
5. Pick the proof only from what is real. No invented numbers, ratings or quotes.
6. Add the offer line only if offers/active.yaml has an active offer for this product,
   using its allowed phrase.
7. Set production mode and ai_disclosure (ai-ugc-disclosure).
8. Write a video_brief for the generator: aspect 9:16, length, shot list with which
   real media to use for which beat, voice style, captions on.

## Writing the lines
- Sounds like a person talking: short, plain, a little imperfect. Contractions.
- One ad, one angle, one problem.
- Spoken lines ≤ 12 words each; total ≤ 60 words for 25s.
- On-screen text works without sound (most people watch muted).
- Show, then say. The demo carries the ad; words support it.

## Hook types, with Homefy examples (original)
- Persona call-out: "If your fridge looks like a game of Tetris..." (Fridge Storage Rack)
- Visual surprise: one hand slides the under-sink drawer out, no words for the first second
- Plain statement: "This turns the space under your sink into two shelves."
- Question: "Why does the bottom of every closet end up like this?"
- Honest before/after: same cabinet, same angle, same light, cluttered then organized

## AI presenter mode
The presenter shows and explains. Allowed: "Here's how it works", "Watch this".
Not allowed: "I've used this for months", "This changed my mornings", any result the
presenter claims to have had.

## Example (FSR-C01, silent demo, illustrative)
| Beat | Time | Visual | Spoken | On-screen | Product action | Facts |
| --- | --- | --- | --- | --- | --- | --- |
| Hook | 0-2s | Crowded shelf, hand reaches behind jars | — | "Can't reach the back?" | rack visible at 1.5s | — |
| Problem | 2-6s | Jar tips over | — | "Every. Single. Time." | — | — |
| Demo | 6-14s | Rack slid in, items placed, slides out | — | "Slides out on rails" | slide out full length | F05 |
| Proof | 14-19s | Tape measure on rack | — | "12.6 in wide" | measured | F03 |
| CTA | 19-23s | Organized shelf | — | "Turn 1 shelf into 2" | — | headline |

## Checklist
- [ ] Product or its effect visible by 2 seconds
- [ ] Every spoken or written claim has a fact id
- [ ] Three hooks of three different types
- [ ] No first-person experience in AI presenter mode
- [ ] ai_disclosure set correctly
- [ ] No urgency unless allowed by an active offer
- [ ] CTA matches the product page headline
- [ ] Total length 25 seconds or less
