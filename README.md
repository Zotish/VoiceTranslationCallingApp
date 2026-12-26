# VoiceTranslate

VoiceTranslate supports one-to-one voice calls and optional spoken translations. WebRTC carries the original microphone audio. The Android on-device mode uses Google Translate through [ML Kit](https://developers.google.com/ml-kit/language/translation) for Bangla and English. See [Cloud Translation](https://cloud.google.com/translate) for Google's translation services.

## Android on-device mode

Use version 1.4.0 or later on both endpoints. The speaker needs Android 13 or later, a compatible on-device speech service, the offline speech pack for their language and microphone access. The listener needs a system TTS voice in the target language. Android prioritizes installed offline voices. Calls still need connectivity for signaling and WebRTC.

Choose different profile languages, connect a call and press **Translate on this phone**. Each speaker controls their own microphone. First use can download the required translation model using mobile data. Wait for the on-device confirmation before speaking. The app sends translated text directly to the other device. **Use cloud translation** opts into server processing separately.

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
