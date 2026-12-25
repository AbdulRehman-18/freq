![FREQ. — Your family’s private radio station](docs/freq-banner.png)

# FREQ.

**Keep close.** A private family radio station made from the voices of the people who matter.

Instead of another group chat, each household gets its own FM-style station. Family members leave short voice drops, a daily broadcast brings them together, and listeners can reply privately to the person speaking. Every broadcast becomes a cassette in the family archive.

> **Hackathon track:** Call Family More
>
> **Status:** Working local web application; hosted services and real-device validation remain in progress.

## How it works

1. **Create your station.** Choose a station name, frequency, daily broadcast time and host language; share an expiring private invitation.
2. **Leave a voice drop.** Record up to 60 seconds, listen to your preview, and choose whether AI may process the recording. Nothing uploads until you explicitly share it.
3. **Tune in.** Listen to the daily episode, seek or skip between speakers, read available multilingual captions, send a private reply, and revisit previous broadcasts in the cassette archive.

The tactile radio is an interactive component system: the rotor follows polar drag and keyboard tuning, the record indicator follows the actual microphone lifecycle, the play key and reels follow playback, and the display and cassette labels use real station data. The chassis, beveled controls, metal tuning rotor, its machined finish, record lamp and cassette reels are now genuinely modeled in Three.js and drawn at runtime. The LCD, text and controls are live semantic UI. Only three standalone fictional demo-person illustrations are bitmap art; real accounts use initials. No photographic hardware components or baked device surfaces are loaded. A code-native CSS fallback works when WebGL2 is unavailable. The front-facing rotor has a physically rotating engraved index, recessed separate keys and a quiet original mechanical detent sound during user turns (suppressed during mute, voice playback or recording).

## Features

| Experience | Local implementation |
| --- | --- |
| Station & membership | Create stations, choose FM frequency, invite/revoke links, remove members, edit display name |
| Voice recording | Browser microphone, measured waveform, preview, discard, opt-in processing, upload |
| Daily show | Time-zone-aware broadcast schedule, immediate host generation, retry, durable job state |
| Player | Play/pause, seek, segment skip, volume, captions, cassette archive |
| Private replies | Timestamped voice replies accessible only to sender and recipient; return to the original moment |
| Privacy | Protected audio access, explicit per-recording AI consent, recording removal and episode regeneration |
| Interface | Procedural 3D radio controls, responsive layout, keyboard and reduced-motion support |

FREQ supports **10 Indian languages plus English** for recording input, translated captions and host narration: Hindi, Kannada, Bengali, Gujarati, Marathi, Punjabi, Tamil, Telugu, Malayalam and Odia. Choose the **Broadcast language** in station settings and the actual **Spoken language** when sharing an opted-in recording. The interface itself is in English. The caption picker shows which translations were genuinely generated; it never substitutes English as though another language were selected.

## Run locally

**Requirements:** Git, Rustup, Bun, uv, Node.js, and FFmpeg with `libmp3lame`.

From this repository:

```sh
sh setup.sh
sh dev.sh
```

Open **http://127.0.0.1:8000**. Press Ctrl+C in the terminal to stop the API and its worker.

The setup script builds the pinned [Expo Exact CLI](https://github.com/expo/exact/tree/e847056f08953b9848944a4e9662119c3f382dab) from source. A first Rust build can take several minutes and approximately 10 GB of development storage. Set `EXACT_HOME` to reuse an existing matching development checkout; avoid rebuilding the CLI unnecessarily.

Without hosted credentials, FREQ uses a SQLite demo identity per browser profile. The initial station and sample recordings are fictional. **Do not use real family recordings in demo mode.** Keep the same localhost hostname so browser identity and invitation links work as intended.

### Rebuild the web client

```sh
sh build.sh
```

This bundles the TypeScript adapter, runs Exact's web checker and generates the static site into `dist/`. Reload after changes.

### Tests

```sh
.venv/bin/python -m pytest -q
bun run typecheck
bun run test:unit
```

For a disposable browser test run, install the Chromium browser if it is not already available, then launch a separate synthetic data session:

```sh
node_modules/.bin/playwright install chromium
fixture="$(mktemp -d)"
DATA_DIR="$fixture/data" DIST_DIR="$fixture/dist" FREQ_PORT=4187 sh dev.sh
```

In another terminal:

```sh
TEST_ORIGIN=http://127.0.0.1:4187 npm test -- --workers=1
```

The test runner defaults to the isolated fixture port 4187 and rejects the normal preview port 8000 or a remote origin. The API and browser tests exercise access controls, invitation revocation, upload and playback, private replies, deletion, retries, broadcast idempotency, AI consent, microphone permission denial and retry, responsive navigation, editable frequency, and reduced motion.

## The AI layer: Sarvam

The worker optionally integrates Sarvam's speech-to-text, translation, chat and text-to-speech APIs:

- **Saaras v4:** transcription of opted-in voice drops.
- **Sarvam Translate v1:** source + selected broadcast-language captions and an English option; only missing chosen translations are generated, not all ten for every clip.
- **Sarvam 105B:** selects a predefined host transition, rather than inventing quotes or narrating arbitrary untrusted text.
- **Bulbul v3:** optional spoken host transitions.

Set `SARVAM_API_KEY` as a **server-side environment variable** only when you intend to test the integration. Private replies bypass AI; only explicitly opted-in shared recordings are processed. Without a key or after a provider failure, original speech remains playable and the app provides its local caption/transition fallback where available.

A bounded live Sarvam smoke test passed on 25 Dec 2026 using a freshly synthesized fictional Kannada sentence: actual transcription, both English/Hindi translations, a valid selected transition, the Hindi host audio, and a decodable composed episode. Exactly five requests succeeded; no family recordings or hosted Supabase data were used. A separate bounded real ten-language run on 25 Dec 2026 succeeded in **40/40 actual provider requests** (no retries). Every Indian target language produced expected-script captions, a valid model-selected host transition, localized Bulbul narration and a decodable composed broadcast. Actual native-input Saaras was verified for Hindi, Kannada, Bengali, Tamil and Telugu. Gujarati, Marathi, Punjabi, Malayalam and Odia were verified using an English fictional recording with real localized target output; the native-input path for those five has controlled contract tests but no live native sample yet. These are functional synthetic integration checks, not native-speaker quality or physical-device benchmarks. No real family recordings or hosted data were involved. The worker caches completed consented caption variants, bounds each episode to 144 provider attempts and stops further calls for the attempt after an auth or prepaid-quota rejection.

Automated regressions remain offline. For an explicitly approved repeat (consumes API quota), pass the key through the private server environment and run:

```sh
FREQ_ALLOW_LIVE_SYNTHETIC=1 .venv/bin/python scripts/sarvam-smoke.py
```

If the credential is already in the ignored owner-only FREQ config, explicitly append `--stored-key` to the smoke command instead of exporting the secret. The smoke injects only the relevant key into the isolated process; it will not use the hosted database or existing demo data. A successful test requires actual transcription, both translations, an accepted bounded transition selection, a nonempty spoken Bulbul host segment and a decodable MP3; a local fallback is NOT counted as a successful live integration. The smoke has a five-call budget, with no automatic retries. To run the entire ten-language target matrix only after separate permission and confirmation that prepaid credit is available:

```sh
FREQ_ALLOW_LIVE_SYNTHETIC=1 .venv/bin/python scripts/sarvam-languages-smoke.py --stored-key --prepaid-confirmed --max-calls 40
```

The matrix halts on provider rejection or invalid response, uses at most four requests per target and never purchases credits or uses a real user recording. See [official supported language codes](https://docs.sarvam.ai/api/getting-started/supported-languages) and [billing policy](https://docs.sarvam.ai/api/platform/billing).

## Architecture

```text
Expo Exact Contract
  └─ responsive web shell + TypeScript interaction adapter
       └─ FastAPI API
            ├─ SQLAlchemy / SQLite (local) or Supabase Postgres (hosted)
            ├─ authenticated audio object storage
            └─ episode worker
                 ├─ FFmpeg audio normalization + MP3 composition
                 └─ optional consented Sarvam processing
```

- `radio/app.contract` and `radio/app.json` define the sole client entry point and routes. The compiled static page loads `frontend/web.ts`, which owns audio playback, the browser recorder, forms and API state. `frontend/radio.css` supplies responsive semantic layout and a code-native reduced-motion/CSS fallback; `frontend/hardware3d.ts` builds and renders actual extruded/cylindrical geometry with procedural material shaders, a shared graphics context and on-demand drawing. Three.js is MIT-licensed (see [notice](docs/THREE-LICENSE.txt)).
- `backend/api.py` validates identity, station membership, expiring invitation digests and private reply participants. Original and normalized audio are not publicly served.
- `backend/worker.py` uses a durable daily episode row and lease; FFmpeg assembles normalized speech with segment timing. An episode revision prevents a stale render from publishing after a recording is removed.
- `tests/backend/`, `tests/browser/` and `tests/unit/` cover backend, browser and deterministic radio controls.

### Repository layout

```text
frontend/      TypeScript UI, CSS, WebGL hardware and mechanical sound
backend/       FastAPI, validated access control, durable episode worker
shared/        Single language profile table used by both frontend and server
radio/         Expo Exact contract, approved UI/portrait/font assets
ios/           Trusted native iOS hybrid host
android/       Trusted native Android hybrid host
scripts/       Local/Render supervisors, smoke checks and build utilities
tests/         browser/, backend/, and unit/ regression suites
docs/          Design notes, deployment guide, notices and social preview
samples/       Fictional local demo voice recordings
dist/          Reviewed Exact static release consumed by the Docker runtime
```

Local data, credentials, dependencies, caches, and native build outputs are ignored and remain outside the tracked release. The API and worker run as `backend.api:app` and `python -m backend.worker`; root `build.sh` and `dev.sh` remain the normal commands. See [application flow and system design](docs/system-design.md), [frontend lifecycle](docs/FRONTEND-UX.md) and [Render runbook](docs/RENDER.md).

No React or Next.js runtime is used, and there is no separate mobile-project copy.

### Standalone iOS simulator development host

The same live Expo Exact web client can also run in an installable iOS simulator app using a small Swift/WKWebView host. It keeps the same FREQ backend and radio components, allows microphone access only after the listener chooses Record, and restricts navigation to its configured origin. It is intentionally a **hybrid** development app, not the pure native Exact renderer or an App Store build.

With Xcode and a running iPhone simulator, start FREQ locally first, then:

```sh
FREQ_ORIGIN=http://127.0.0.1:8000 sh ios/build-simulator.sh
xcrun simctl install booted ios/build/FREQ.app
xcrun simctl launch booted fm.freq.family.hybrid.dev
```

The WebKit sandbox has its own demo identity and storage, separate from Safari; opening the app won't copy the browser's credentials. This build is simulator-only; non-loopback cleartext URLs are rejected. For a native Exact production app, see the [platform and deployment plan](docs/IMPLEMENTATION-STATUS.md).

### Android preview (no Expo Go required)

FREQ uses Expo Exact's web output, not a React Native/Metro/Expo Go bundle. The same client runs in a small signed debug Android WebView host; **this is a hybrid preview, not a pure-native Exact Android runtime or Play Store release**.

Build with the already-installed Android SDK 36, Build Tools 36 and JDK 17:

```sh
sh android/build-debug.sh
```

The existing debug APK is `android/build/FREQ-debug.apk`. The user can install it using their own authorized USB-debugging session:

```sh
# The Mac's FREQ localhost preview must already be running on 8000.
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
"$ADB" devices
"$ADB" install -r android/build/FREQ-debug.apk
"$ADB" reverse tcp:8000 tcp:8000
"$ADB" shell am start -n fm.freq.family.hybrid.dev/.FREQHostActivity
```

If several devices are connected, explicitly select the intended device with `-s <device-serial>`; never install onto somebody else's phone. Use an up-to-date Android System WebView. The APK points to `http://localhost:8000` on the phone; ADB reverse sends that loopback port to the Mac. Android documents why this trusted localhost context is necessary for microphone access. It does **not** make the host public and it does not work over ordinary Wi-Fi without a configured secure endpoint. See [Android's WebView local development guide](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server).

For an actual hosted mobile preview, first provision a trusted HTTPS origin and rebuild the same APK with `FREQ_ORIGIN=https://your-approved-host sh android/build-debug.sh`. The app denies other origins, arbitrary HTTP, camera and geolocation; it requires explicit native microphone permission. Android physical playback/capture has not been verified.

To start a stopped local preview without sourcing any hosted credentials, first build the current web client (`sh build.sh`) then run `.venv/bin/python scripts/serve-local.py`. Add `--with-sarvam` only when the owner explicitly wants live AI for consented new drops. The supervisor reads only the Sarvam key, refuses to activate it when prior opted-in pending material exists, and keeps the Supabase config disabled. If the active session preview was started as the temporary job `io.freq.preview.local8000`, stop it with `launchctl remove io.freq.preview.local8000`; this job is not a login item or permanent agent.

## Optional hosted configuration

For hosted testing, use a dedicated Supabase project:

1. Enable email magic links and allow your HTTPS return origin.
2. Create a **private**, non-versioned Storage bucket named `freq`, with a 24,000,000-byte object limit and the exact server audio/opaque-object MIME allowlist in `backend/server_security.py`. Do not add direct public, anon or authenticated object policies. The dedicated project must keep Storage RLS enabled. The owner's actual `freq` bucket was created and verified on 25 Dec 2026; FREQ validates these settings at hosted startup rather than silently accepting a broad policy.
3. Configure the variables listed in `.env.example` in a private `.env` file for Compose, including the exact HTTPS `PUBLIC_ORIGIN`. Use a PostgreSQL connection URL with `postgresql+psycopg`, TLS, and a database role that can create and own the `freq` schema.
4. Keep the service-role key, database URL and Sarvam credentials on the server. The browser receives only the public project URL and anon key.

```sh
sh build.sh
docker compose up --build
```

The Compose API listener is bound to loopback. Put it behind appropriately configured HTTPS, request-size limits and rate limits before any real use. Run one worker. The app enables RLS on the hosted tables and does not expose direct client policies. The dedicated hosted Supabase schema, private storage and Auth provider were verified end-to-end with disposable synthetic accounts on 25 Dec 2026. The staged private config contains the project, public key, service key, TLS database URI and Sarvam key. The actual HTTPS origin and allowed email return URL remain to be chosen; do not source the staged credentials into ordinary local demo mode. After selecting an approved HTTPS endpoint, configure the private Compose env and reverse proxy. No public deployment or actual email delivery has been verified.

Microphone capture requires a secure browser context (HTTPS or localhost). Review retention, abuse controls, storage policies, account recovery and the consent flow before inviting real families.

## Render Free hosted preview

See [Render deployment runbook](docs/RENDER.md) for the single Docker web service configuration, private runtime credential file, verified static release and free-tier limits. The Render path uses the existing Supabase database, private bucket and Auth; it never starts local demo mode. The actual hosted URL is assigned at service creation, and the exact Supabase Auth redirect must be configured before sign-in.

## Verification and limitations

The current implementation was exercised on Apple silicon macOS 26.5.2 using the pinned Exact CLI and Playwright Chromium. The latest modeled UI is compared with the supplied FREQ concept at equal app-content width, and the browser was exercised at 320, 390 and 1440 px. The radio body preserves the 953:450 concept ratio; its LCD text, controls, archive dates and station values remain dynamic.

- See [current implementation and evidence](docs/IMPLEMENTATION-STATUS.md) for the full test matrix, hosted security gates and platform limitations.
- Two isolated browser identities exercised station invitations, playback, simulated recording, broadcast generation, private replies, deletion and cassette browsing.
- Permission denial/retry, consent default-off, station frequency and reduced motion were tested through the actual browser UI.
- **Not yet verified:** physical microphones, native-host recording permission/capture, Android Chrome on a physical device, real-device frame rate and interruptions, signed native distribution, actual hosted magic-link email delivery and public HTTPS setup, full real-world Sarvam workloads, Docker runtime and HTTPS deployment.
- No synchronized live listening, pure native Exact functional parity, PWA or public deployment is claimed. The modeled client uses WebGL2; actual GPU performance and physical-phone behavior remain unverified.

FREQ is a work-in-progress local web app. No hackathon submission or public launch is implied.
