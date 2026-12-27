# VoiceTranslate: market and pilot notes

Two-way spoken call translation already exists. Supporting Bangla is a useful
focus, not a unique product claim. This is a review of published product
descriptions, not an independent quality test or a market-size estimate.

| Alternative | Offer | Implication for VoiceTranslate |
| --- | --- | --- |
| [Apple Live Translation](https://support.apple.com/en-us/123720) | Spoken translation in both directions in Phone, plus transcription. Runs on supported devices. | Consent and voice-first UX are baseline features. |
| [Pixel Live Translate](https://support.google.com/pixelphone/answer/16477051) | Phone translation on Pixel 10 and later for selected English pairs. | Test on mid-range Android devices outside the Pixel line. |
| [Galaxy Live Translate](https://www.samsung.com/us/support/answer/ANS10000935/) | Live call translation on selected Galaxy phones. Bangla is not in the published US list reviewed. | Make the Bangla experience on ordinary phones the focus. |
| [Google Meet](https://support.google.com/meet/answer/16221730?co=GENIE.Platform%3DAndroid&hl=en) | Consent-based translated speech during meetings. | Offer a simpler one-to-one contact call without a meeting workflow. |
| [Bilingo](https://apps.apple.com/us/app/bilingo-phone-call-translator/id6793590377) | Per-minute translated calls to ordinary numbers. No recipient install. | Requiring both people to install our app is a distribution disadvantage. |
| [AI Call](https://1aicall.com/interpretation/bengali/) | Advertises business calls in Bangladeshi and Indian Bengali, priced by interpreted minutes. | Do not market Bangla calling as a world first. |

## Pilot recommendation

Start with recurring cross-language calls between Bangladesh-based freelancers
and English-speaking collaborators. Compare with their usual voice call plus
text translation. Recruit both ends of each pair. Measure install-to-first-call
conversion, second-week repeat calls, and willingness to invite another user.

Use 20 pairs across Vivo, Redmi, Samsung and Pixel, with at least 20 turns
per direction. Separate Wi-Fi, mobile data, network handoff and blocked ICE.
Include dates, names, amounts, negations, regional accents and Bangla-English
code switching. Have bilingual reviewers score meaning rather than exact text.
Use consented test audio. Store aggregate metrics, not conversations.

Proposed gates, not measured results: at least 98% call connection success,
no observed raw voice leakage while translating, under 2% missed turns, and
p95 speech-end to actual playback-start under 2.5 seconds per direction.
Measure device playback, not server response or a mock TTS callback.
Track egress and AI usage per successful conversation minute. Set a finite
free allowance before advertising public availability. Do not promise
unlimited free use, 100 ms translation, universal offline ASR or support for
ordinary phone numbers.
