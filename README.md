# VoiceTranslate

VoiceTranslate supports one-to-one voice calls and optional spoken translations. WebRTC carries the original microphone audio. The Android on-device mode uses Google Translate through [ML Kit](https://developers.google.com/ml-kit/language/translation) for Bangla and English. See [Cloud Translation](https://cloud.google.com/translate) for Google's translation services.

## On-device Bangla streaming (Android 1.8)

The signed Android phone build supports arm64-v8a and armeabi-v7a. This APK does
not target x86 or x86_64. Both participants should update. During setup select
**Settings > Bangla speech > Download and enable** on Wi-Fi. This opt-in beta
is off by default and can be disabled with **Turn off beta**. Setup checks
the model without opening a microphone. A cancelled speech download resumes
when supported by the host. Do not start setup in an active call.

- Bangla to English no longer depends on the Android system speech service.
  The phone downloads the [int8 conversion](https://huggingface.co/bbbipul/vosk-small-streaming-bn-int8)
  of [Alpha Cephei Vosk Bengali](https://huggingface.co/alphacep/vosk-model-small-streaming-bn)
  (about 29 MB) and an additional ML Kit translation model. Downloads contact
  Hugging Face and Google. The app pins the speech model revision and checks
  file lengths and SHA-256 before loading from private, non-backed-up storage.
  Licenses and model attribution are in android/src/main/assets/licenses.
- Set your language to Bangla and your contact's to English. On a direct
  WebRTC call tap **Translate my voice > Start translation** and wait for the
  confirmation. Only final translated text crosses the data channel. Recognition
  and translation run locally, not on Render. The listener's system voice may
  require a network unless a local voice is installed. Normal call signaling
  and the peer connection still need connectivity.
- Speech runs in 40 ms PCM frames at 16 kHz. The model has its own longer
  decoding cadence. The endpoint uses 320 ms of silence for normal utterances
  and flushes lookahead locally. A partial result can prepare translation but
  cannot trigger playback. The 40 ms frame size is not end-to-end latency.
  Names, numbers and sensitive instructions can trigger a private review.
  No automatic cloud fallback. This is an opt-in feature with limited validation,
  not a guarantee of regional accent or Banglish accuracy.
- English to Bangla continues to use Android's built-in recognizer where available.
  If WebRTC falls back to audio-only relay, direct translation requires a new
  direct connection or separate consent for online translation.

### Reproduce the Android speech check

Use a disposable ARM Android emulator. Run `sh android/prepare-speech.sh` before
direct Gradle builds. It downloads the pinned sherpa-onnx AAR and verifies its hash.
For instrumentation only, populate `android/build/bangla-test/` with the four
verified files listed in BanglaPack.java and consented mono 16 kHz signed
little-endian PCM samples with the .pcm extension. These assets are test-only.
The test reports recognized text on the local instrumentation console. Use only
non-sensitive fixtures. It does not call the production server or test remote TTS.

~~~sh
gradle -p android assembleDebug assembleDebugAndroidTest
adb install --no-streaming -r -t android/build/outputs/apk/debug/VoiceTranslate-debug.apk
adb install --no-streaming -r -t android/build/outputs/apk/androidTest/debug/VoiceTranslate-debug-androidTest.apk
adb shell am instrument -w com.zotish.voicetranslate.test/com.zotish.voicetranslate.BanglaCheck
~~~

## Bangla calling and free usage (1.7)

On 1.7.1, a potential new English recipient or place in a cloud translation
from Bangla may trigger a private speaker review. Send voice approves that
one suggestion. Discard, a new phrase, expiry (12 s), stopping translation
or disconnecting cancels it. Older senders are asked to repeat. This is a
heuristic, not identity verification or a guarantee of correctness.

For online calls involving English, choose Everyday, Work & clients, or Living abroad
in the consent dialog. These are vocabulary hints, not separately trained accent
models. Bangla recognition stays pinned to Bengali. The English translation checks
common negative instructions and explicit digits in the recognized text. It cannot
recover an amount or a word the recognizer never captured. Verify critical details.

In FREE_MVP mode, CLOUD_DAILY_MINUTES defaults to 5 per signed-in account and resets
at 00:00 UTC. The server reserves five-second blocks on receipt of cloud audio,
including transmitted silence and rounding up partial blocks per session. Unused
blocks are not carried over. MongoDB holds the account/day key, counter and expiry
(TTL from the end of the following UTC day). No recording or transcript is stored in
the meter. Provider quotas and concurrent stream limits still apply. Basic calls
and on-device translation do not spend cloud minutes. Existing call metadata and
backup-traffic limits are separate. The device TTS service can require a network
voice. There is no voice cloning. Online audio and text are processed by the app
server and Cloudflare, so cloud translation is not end-to-end private.

Bangla cloud recognition can remux original 40 ms Opus packets into Ogg without
re-encoding. Mixed input, unsupported clients and a fallback attempt use PCM WAV.
Set ASR_OPUS=false on the server to use only WAV. Compare identical audio before
and after changes, count missed/incorrect utterances and report playback start
separately from recognition time. No latency or dialect coverage is guaranteed.

## Android on-device mode

For the legacy Android system recognizer (including English to Bangla), the speaker needs Android 13 or later, a compatible on-device speech service, the offline speech pack for their language and microphone access. The listener needs a system TTS voice in the target language. Android prioritizes installed offline voices. Calls still need connectivity for signaling and WebRTC.

Choose different profile languages, connect a call and press **Translate my voice**. Each speaker controls their own microphone. Version 1.5.1 checks the phone's offline speech support first. If available, choose **Start translation** to use the phone (first use may download models). Otherwise **Allow and translate** opts into online speech processing for this call. Wait for **Translating** before speaking. To stop, tap the translation status and confirm **Switch to my voice**. A failed translation does not turn original audio back on.

The timing estimate measures from the last detected voiced frame to receipt of a playback-start acknowledgment on the same device clock. It includes the return network trip. Noise and overlapping speech can distort this estimate. Test both directions on two physical phones after model installation.

### Build a signed update

Install Gradle 8.11.1, JDK 17, Android platform 35 and build tools 35.0.0. Set JAVA_HOME and ANDROID_HOME. Set VT_KEYSTORE and VT_PASSWORD_FILE to the existing signing files outside the checkout. Run npm ci --prefix client and then VT_PUBLISH=1 sh android/build.sh from the repository root. Each release needs a higher versionCode and new versionName in android/build.gradle. The script checks the 32 MiB updater limit.

## Run locally

Use Node.js 24 and npm. Run the backend and frontend in separate terminals.

~~~sh
cd server
npm ci
npm run dev
~~~

~~~sh
cd client
npm ci
npm start
~~~

Open `http://localhost:3000`. The backend defaults to port 5000 and uses a temporary MongoDB instance if `MONGODB_URI` is unset. See [server/.env.example](server/.env.example) for optional integrations.

Run `npm test` in each package. The server integration test runs with temporary MongoDB, real Socket.IO connections and mock caption providers.

## Deploy

### 1.6.0 network fallback

Both clients must be upgraded. Direct WebRTC remains preferred. With no TURN account,
the app can switch to an audio-only WebSocket backup over the existing service after
5.5 seconds without an initial connection, or a sustained media disconnect. This is
not a TURN server. It requires a working signaling connection and Web Crypto on both
devices. A successful switch lasts until hangup. On-device translation needs the
WebRTC data channel. If it drops, original audio remains gated until explicitly enabled.
Online translation still requires separate consent.

The server forwards encrypted 40 ms packets between the two accepted sockets, without
recovery storage for audio. Ephemeral keys are exchanged over authenticated signaling;
there is no separate identity verification. The gate is shared with the WebRTC sender.
Cloud translation, when enabled, processes speech separately on the backend and Cloudflare.

MAX_BACKUP_CALLS defaults to 4 simultaneous calls. MAX_BACKUP_MB defaults to a 512 MB
application budget per UTC calendar month, reserved in 1 MB blocks in MongoDB. Set
either to 0 to disable. This is a conservative packet estimate, not a billing guarantee.
APK downloads, signaling, other services and provider billing periods are outside it.
Monitor the Render workspace quota and restrict overages before a public launch.
TURN_RELAY_ONLY disables this fallback so staging can test an actual TURN relay.

### Render combined service and Android 1.5

Use [render.yaml](render.yaml) from the repo root. Use one instance with Node 24.
Socket sessions, live calls, rate limits and cloud cooldowns are in memory.
Restarting interrupts calls. A sleeping service needs time to wake on the first request.
Keep JWT_SECRET stable between deploys. Never commit production environment files.

- Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for cloud voice translation.
  MAX_CLOUD_STREAMS defaults to eight concurrent speakers. A quota response blocks new
  cloud streams for 60 seconds. This is a backoff, not a daily spending cap.
  The user can choose on-device translation if supported. Never silently unmute the original.
- TURN_URLS and TURN_SHARED_SECRET also work in FREE_MVP mode. Without a relay,
  direct calls can fail on restricted networks. Test UDP and TLS over TCP 443, plus
  the separate WebSocket backup with direct ICE blocked and TURN_RELAY_ONLY unset.
- Optional incoming alerts use Firebase Cloud Messaging HTTP v1. Register Android package
  com.zotish.voicetranslate in Firebase. Put the public app settings in FCM_ANDROID_CONFIG
  as JSON with string fields appId, projectId, apiKey and senderId (project number).
  Set FCM_SERVICE_ACCOUNT to the matching service account JSON with send permission,
  only in the Render secret environment. Never use it in an Android build or browser.
  Restart the service, reopen the app, save each other as contacts, enable Settings >
  Background call alerts and grant notification permission. Push requires Google Play services.
  Devices register on opt-in and refresh on signed-in launch. Registrations expire with
  the session. Reopen after a token rotation. Up to five devices receive alerts per user.
  A tap opens the normal incoming-call UI if the invite is still active (35 seconds).
  Delivery is not guaranteed after Android force-stop, power restrictions or loss of data.

### Verification without USB

1. Install the signed APK on two phones and set one profile to Bangla, the other to English.
   Test against the matching backend. A local APK alone cannot enable server-side features.
2. With alerts configured, lock one device. Call from the other. Check that the notification
   has no caller details, tap to answer, then repeat with a cancellation, expiry and logout.
3. Check cloud and on-device modes separately in each direction. Use questions, numbers,
   names and negation. Repeat with speech packs missing and installed. Confirm that the
   other party never hears original audio after turning translation on, including on failure.
4. Switch Wi-Fi to mobile data mid-call. Verify two-way speech after recovery. In staging
   repeat with TURN_RELAY_ONLY=true. Record device, OS, languages, dropped phrases and
   playback-start p50/p95 across at least 20 turns per direction, excluding setup time.

Run `npm run load:local --prefix server -- 50` for a separate, synthetic 50-pair
signaling check. It uses loopback and disposable MongoDB. It does not test audio,
translation latency, push delivery, NAT traversal or production capacity.

### Railway backend

Use `server` as the service root, Node.js 24, `npm start` as the start command, and `/api/health` as the health check. The health check returns 503 when MongoDB is unavailable. Set these backend variables.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `JWT_SECRET` | A random secret of at least 32 characters |
| `MONGODB_URI` | MongoDB connection string. Use a private Railway variable reference if both services share a project. |
| `FRONTEND_URL` | The exact HTTPS Netlify origin. Use a comma-separated list for multiple frontends. |
| `TRUST_PROXY_HOPS` | The number of trusted proxy hops, if the service runs behind a proxy that controls the forwarded IP headers. |

The Socket.IO service keeps active calls in memory. Start with one Railway replica. Both participants need the same service instance. Existing account, contact, and call history collections work with this release.

### Netlify frontend

Use the settings in [client/netlify.toml](client/netlify.toml). Build the `client` package with `npm run build` and publish its `build` directory. Set `REACT_APP_BACKEND_URL` to the public HTTPS origin of the Railway backend. Release the frontend and backend together because their signaling protocol changed.

### TURN relay

Provision a coturn relay for networks that block a direct peer connection. Configure `use-auth-secret` and `static-auth-secret` on the relay. Set the relay URLs in `TURN_URLS` and the matching secret in `TURN_SHARED_SECRET` on Railway. The API issues signed three-hour credentials to authenticated clients. Use a relay with quotas and appropriate egress restrictions. [coturn TURN REST API](https://github.com/coturn/coturn/wiki/turnserver#turn-rest-api)

### Live captions

Set `DEEPGRAM_API_KEY` and `GOOGLE_TRANSLATE_API_KEY` on the backend to enable captions. Use provider projects with usage limits that fit the expected traffic. Each participant can share their speech explicitly during the call. The app reads audio from the same microphone track used by WebRTC and sends the caption stream to Deepgram. Google Cloud Translation receives text. The app stores completed call metadata in MongoDB. The application processes audio and captions in memory during the call. Urdu is supported as a caption target. Speech capture for Urdu is currently unavailable. [Deepgram language support](https://developers.deepgram.com/docs/nova-3-language-prompting), [Cloud Translation Basic](https://docs.cloud.google.com/translate/docs/reference/rest/v2/translate)

Original voice calls can run without the caption provider keys. Existing voice-clone metadata and any previously created provider assets are outside the new call flow. The release runs no deletion or migration of that data.

## Release checks

1. Register or sign in from two separate browser sessions. Add the second user by email and confirm their online status.
2. Accept a call. Verify the original audio both ways, mute and unmute, then end the call and check that both accounts see one history entry.
3. Enable translation on both devices. Speak Bangla and English in turn, then enable captions and check both screens.
4. Repeat on Android and iOS with devices on separate networks. Test a Wi-Fi to mobile-data handoff. In staging, set `TURN_RELAY_ONLY=true` and repeat to verify that the relay works.
