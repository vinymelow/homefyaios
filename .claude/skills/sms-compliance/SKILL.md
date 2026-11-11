---
name: sms-compliance
description: Check every Homefy marketing SMS before it is returned - consent, brand name, opt-out text, length, quiet hours and send window, frequency, link and content rules - and fix it. Use on every SMS draft, flow or campaign.
---

# SMS compliance

> Parked (RECONCILIATION G-179, G-206): no agent loads this skill today. The Retention
> Writer writes email flows only; this skill returns to its list when the owner reopens
> the scope, and its Output section must then be rewritten to the RetentionDraft contract.

## Rules (operational summary; not legal advice)
1. **Consent**: marketing SMS only to profiles with SMS marketing consent collected
   with a clear disclosure (separate from email consent). The federal TCPA requires
   prior express written consent for marketing texts sent with automated systems.
2. **Identify the sender**: start with the brand name: "Homefy: ...".
3. **Opt-out**: include "Reply STOP to opt out" (or "Txt STOP to end") in every
   marketing message, or at minimum in the first message and periodically as the
   platform requires; Homefy rule: every campaign message. Honor any reasonable
   opt-out wording (Klaviyo handles keywords).
4. **Quiet hours**: Homefy send window 11:00-20:00 in the recipient's local time,
   which sits inside the TCPA 8 a.m.-9 p.m. limit and the stricter state limits (some
   states, e.g. Florida and Oklahoma, end at 8 p.m. and cap messages per day). Turn on
   Klaviyo's quiet hours / smart sending; never schedule at night to "be first".
5. **Frequency**: ≤ 1 marketing SMS per day per person; ≤ 4 per week in peak; never
   more than 3 in 24 hours on the same topic.
6. **Content**: no urgency or offer that is not in offers/active.yaml; no health
   claims; no shortened links from public shorteners (use Klaviyo's branded link
   tracking); no ALL CAPS shouting; no emojis that replace words in the key info.
7. **Length**: ≤ 160 characters total including brand, link and opt-out (GSM-7
   characters; any emoji or special character switches to UCS-2 with a 70-character
   segment — avoid them).
8. **Help**: Klaviyo handles HELP replies; make sure the account's help message names
   Homefy and a contact.

## Template
`Homefy: {real news/offer + end time}. {link} Reply STOP to opt out`

## Example
"Homefy: Black Friday is live. 2 fridge racks for $49.90 through Sun 11:59pm ET.
{tracked_link} Reply STOP to opt out" → count characters with the real shortened
link length (Klaviyo's tracked links are about 20-25 characters); trim to ≤ 160.

## Steps
1. Check segment has SMS consent; exclude suppressed and opted-out.
2. Check brand, opt-out, length (count), characters (GSM-7).
3. Check send time and the recipient time-zone setting.
4. Check offer/urgency against active.yaml.
5. Return checks.sms_compliance = pass or fail with fixes.

## Checklist
- [ ] Consent-only segment
- [ ] Starts with "Homefy:"
- [ ] Opt-out text present
- [ ] ≤ 160 GSM-7 characters
- [ ] Inside 11:00-20:00 recipient local time
- [ ] Frequency caps respected
- [ ] Offer and urgency verified
