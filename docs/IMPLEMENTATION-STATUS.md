# FREQ. — Functional platform and deployment checkpoint

**Scope:** One canonical repository. Preserve the approved radio visual language and the existing privacy-first family flows. Local web and small installable iOS hybrid development host are the immediate deliverables; hosted services and pure-native product distribution each have explicit verification gates.

## Architecture and product plan

| Layer | Current design | Next release gate |
|---|---|---|
| Interface | Six named Expo Exact Contract components (header, radio face, tonight, cassette, player, broadcast), TypeScript browser interaction adapter. Real controls and separate photographic casing/metal/decals. Responsive safe-area layout, polar rotary gesture with detents, keyboard navigation, live LED and transport instead of baked UI state. | Measure real device touch, dynamic text, mic interruption, battery, Android rendering; optimize based on evidence. |
| Client playback/recording | Protected Blob fetch with metadata-aware seek, MediaRecorder, measured microphone waveform, preview and explicit upload. | Real native WebKit and Android device tests, audio route/interruption and long private archive paging. |
| Installable iOS development | Tiny Swift/WKWebView host uses the same trusted web origin; navigation restricted; microphone prompt only for that main origin; actual visible native status/home area. | Signed physical-device target, real hosted email callback/account recovery, microphone and audio lifecycle, App Store privacy/distribution. |
| Pure Exact native | Web/iOS/Android source admission checks, typed portable rotary math, identified native `@exact/media` recording and file-grant operations. | Move state, resources and actions to Contract, translate responsive styling to Forma, build native auth/secure storage + authenticated multipart audio/file playback modules, test on real iOS and Android. Current app.ts/web.ts DOM state is not portable by magic. |
| API and media | FastAPI; bearer identity checked server-side; opaque immutable media identifiers; private proxy rechecks access before and after slow fetch. SQLite demo loopback; hosted PostgreSQL TLS and private Supabase bucket. | Dedicated hosted project, actual Auth/Storage integration tests, reverse-proxy TLS/quotas, operational monitoring and retention. |
| Data | Additive v6 in code: v2 ledgers/GC/heartbeat, v3 private story permission and caches, v4 author-only note/version/lease, v5 private and shared reviewed family letters, v6 private/explicitly shared localized recordings. RLS/grants/schema are fail-closed. | Disposable PostgreSQL migration verified; existing hosted v2/v3/v4/v5 requires reviewed sequential operator migrations and matching v6 deploy. |
| Memory Finder | Opted-in ready captions, keyword/EmbeddingGemma 2 search, exact timestamp; author-only Prism suggestion, manually reviewed topic and revocation. | Actual provider adapters verified with intercepted transport; live credit/hosted verification pending. |
| Private notes | Author-only editable notes, explicit one-request Dictate clip consent, unsaved reviewed drafts, manual fallback and deletion/revocation. | Actual multipart adapter tested with intercepted transport; live Dictate and hosted v4 remain unverified. |
| Family letters | Consent-based one-photo Parse, asynchronous private OCR draft, edit and optional text-only sharing with current members. Manual entry, revoke/delete. | Actual local image normalization and intercepted asynchronous provider contract; no live Document AI or hosted v5 yet. |
| Localized recordings | Explicit single own-speaker 1–15s, one target, no cloning, preset-voice audio and VTT, durable bounded jobs, private review and optional sharing. | Local intercepted provider contract and v6 migration; no live dubbing request, hosted v6 deployment or physical playback. |
| Story coach | Opt-in one-minute guided voice rehearsal through official SDK and bounded private server relay; normal recording unchanged, no FREQ practice media persistence. | Offline mock upstream/browser verification; requires approved committed provider agent, entitlement, credentials and actual HTTPS device test. |
| Worker | Deterministic daily queue, bounded episode batch, attempts+revision fences and retry limit; optional consent-gated Sarvam; offline original voices remain playable. | Live fictional-provider smoke, real scheduling/worker failover, background provider data retention and deletion policy. |

## Why not a separate 3D/rendering library?

At the pinned [Expo Exact revision](https://github.com/expo/exact/tree/e847056f08953b9848944a4e9662119c3f382dab), Expo/RN components such as Expo GL and React Three Fiber are **not** drop-in Contract components. The native media package has specific restrictions, including the iOS Canvas-drawer/world compatibility limitation described in [Exact modules](https://github.com/expo/exact/blob/e847056f08953b9848944a4e9662119c3f382dab/modules/PACKAGES.md#exactmedia). The radio uses independent lightweight layered materials instead of adding a second 3D engine or a duplicate app. Genuine controls are semantic and stateful. A later native-only, profiled 3D surface is possible only after proving it works with microphone, audio, accessibility and performance.

## Hosted preflight (not performed against a real project)

1. Create a dedicated Supabase project. Enable email magic links and allow the exact HTTPS return URL. Create a private non-versioned `freq` Storage bucket, with Storage RLS enabled and **no direct-client public/anon/authenticated object policies** in this project. Startup checks both bucket metadata and direct policy presence. FREQ must be the exclusive data-plane owner of its dedicated schema; do not point it at a shared database without a separate review.
2. Export the server-only `DATABASE_URL` (`postgresql+psycopg`, TLS, connection role owning the dedicated schema), `SUPABASE_SERVICE_KEY`, and `SARVAM_API_KEY` if AI is required. Set `SUPABASE_URL`, browser-publishable `SUPABASE_ANON_KEY` and `PUBLIC_ORIGIN`. Incomplete hosted settings fail closed; secrets are never sent to the browser. Modern secret API keys use the `apikey` header; the user's JWT is checked with the public key on Auth.
3. Build the web client once (`sh build.sh`), then run the Compose configuration behind a private HTTPS reverse proxy. Preserve the configured Host; do not trust arbitrary forwarded peer headers. Enforce a request limit at or below 8.256 MB, request timeouts, connection and per-user/IP limits. API and worker are non-root, bounded by Compose, and only API loopback 8000 is mapped. No public port/tunnel automatically created.
4. Run two independent hosted accounts with fictional recordings: invite/revoke, direct unauthenticated Storage access denied, private replies visible only to participants, consent off produces no provider calls, consent on generates translated captions and an actual spoken host, remove a member then verify old invitations and private media blocked. Exercise deletion/regeneration, storage failures, duplicate retries, worker lease expiry/restart, upload size caps, real HTTPS microphone prompts. Verify staged object GC with two test accounts before any real family uses the service.
5. Run the opt-in fictional live Sarvam smoke (`scripts/sarvam-smoke.py`), with actual API quota approval. The live token, storage project, database and Docker runtime are not configured or tested by this checkpoint. No keys are stored in the repository. Relevant contract verified against [Sarvam TTS REST](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/rest-api), [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys), [private authenticated downloads](https://supabase.com/docs/guides/storage/serving/downloads).

## Security boundaries and residual risks

- Local demo is synthetic and loopback-only; hosted requires TLS, explicit origins, verified Supabase identity, server-only Storage and DB credentials. Demo IDs are not production accounts. The device's browser/WebKit storage is separate.
- All mutating API requests require same-origin protection/custom header. Audio payloads, concurrent ffmpeg conversion, duration, user recordings per hour, pending station clips and clips per episode are bounded. No upload until explicit Share; private replies never invoke AI. Arbitrary transcript text cannot cause arbitrary host narration: the model may choose only fixed transitions.
- Duplicate request IDs cannot move between stations or resurrect deleted recordings. Objects are staged before remote I/O and garbage-collected if unpublished. Media access is double-checked and not a reusable public/signed URL. Removing a member invalidates known invitation links and their private replies; create a new invitation for future joiners.
- Server logs intentionally exclude transcript/key/content. A previously downloaded audio file or audio already disclosed to an explicitly consented AI provider cannot be recalled. FREQ still requires a formal data-retention/deletion SLA, account deletion/recovery, abuse/rate-limit perimeter, station scale pagination, storage lifecycle review, production provider incident handling, and verified database rollback before public operation. This is not an end-to-end-encrypted messenger.
- Native host has no arbitrary JS/native bridge and only its configured origin can be navigated. Microphone capture is not silently granted; no camera or external pages. Simulator smoke script is restricted to fixture port 4187, not production data. Hosted magic-link deep links and real device signing are not verified.

## Evidence and acceptance

Complete-source structural checks, local backend regression, isolated browser recording workflows, responsive geometry, and actual iOS simulator rendering are distinct tests. A structural admission pass alone is not a successful native app. Record native playback/recording checks separately from Playwright's simulated microphone. Do not describe unconfigured live services, a hybrid wrapper, or a material texture as a tested production native/3D application.

### Verified on 25 Dec 2026 (local fixture and simulator)

- **9/9 pytest** tests: two identities/invite and revoke, permission boundary, private replies, consent/AI provider contracts, valid voiced host segment from mocked provider, stale attempt fencing, upload replay/tombstones, stage GC, removed member reply purge/old invitation revocation, media revocation during fetch, strict body/origin and mocked hosted Auth/Storage header/endpoint contract. Actual remote Supabase and Sarvam are not represented by these mock results.
- **4/4 Playwright** browser tests using a disposable data directory: two browser identities exchanged a recording and private reply; protected playback/seek and captions, deletion/regeneration and broadcast; denied microphone/retry/15s preview/discard; 320px navigation and consent default-off; real pointer rotary gesture, numeric station order, keyboard frequency tuning, active mic LED, 320×720, 390×844, 844×390 landscape and 1440×900 viewport checks. The browser microphone was simulated. Screens inspected for clipping/material fidelity.
- **2/2 pure control checks**, TypeScript, Exact web/iOS/Android structural check, actual static build. Web JS bundle approximately 0.33 MB before network compression.
- The **same iPhone 17 Pro/iOS 26.1 simulator** installed and ran the Swift hybrid host. A fixture-only UI driver pressed its normal volume and play controls with the normal media gesture policy; actual playback elapsed advanced to 0:02 of 0:17 and the player paused. App framebuffer screenshot inspected. That is an actual hybrid playback smoke, not a microphone capture test or native Exact parity claim. No microphone was activated in the user's environment.
- The existing local preview was upgraded only after verifying zero pending/working episodes and an idle Mac. One mode-0600 SQLite checkpoint was made; integrity and **all original table counts matched** before starting the replacement worker. No originals reset, no hosted requests, no user recordings processed by Sarvam. New local server reports schema v2 and recent worker heartbeat at `http://127.0.0.1:8000/healthz`. Temporary 4187 server stopped. The same simulator dev app identity now points at 8000; existing Safari login remains separate.
- Canonical development app: `ios/build/FREQ.app` (ad-hoc signed, iPhone Simulator target; depends on local backend and system WebKit). This is the sole generated development app in the project. User can test it immediately on the existing iPhone simulator.

**Post-promotion source-only hardening:** Manual retry of a failed episode now advances the revision as well as resetting attempts. A dedicated regression proves a stale earlier attempt with the same restarted attempt number cannot issue a provider call or publish; the fresh attempt completes. Backend suite is **10/10 passing**. The already-running, single-worker local preview and simulator were intentionally not restarted again; this narrowly scoped future multi-worker safety guard takes effect on the next normal backend restart.

### Supabase client connection checkpoint (25 Dec 2026)

The owner supplied the new project's public URL and publishable key. Both have been saved in the ignored, owner-only `.env.supabase.local`, under the actual existing FREQ names `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the latter accepts a modern publishable key). A single read-only request to the project's public Auth settings endpoint returned HTTP 200 with valid JSON, reporting email authentication enabled. This does **not** verify an actual user sign-in, database connection, private media storage, or hosted app.

The existing Expo Exact web client and WKWebView hybrid host already initialize `@supabase/supabase-js` from the server's `/config`; their browser storage is appropriate. No React Native AsyncStorage or example Todo architecture was added. The staged public configuration intentionally is not auto-loaded by the local demo or standalone host: partial hosted settings fail closed.

Before enabling hosted mode, supply the server-only secret (`SUPABASE_SERVICE_KEY`, modern `sb_secret_` from Settings > API Keys), the database connection string (`DATABASE_URL`: direct PostgreSQL or session pooler, PostgreSQL/psycopg with TLS), and exact HTTPS `PUBLIC_ORIGIN`. Configure the exact Auth redirect URL and a dedicated private `freq` Storage bucket with no direct client object policies. `SARVAM_API_KEY` is separate and server-only for optional consented AI. Do not expose secrets in client configuration or commit env files. No remote mutations or account creation performed.

Official references: [Supabase key types](https://supabase.com/docs/guides/getting-started/api-keys), [Database connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres), [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals).

**Server credential checkpoint:** The owner also provided the correct Supabase server secret. It is saved only in the existing ignored, owner-only env file without altering the public fields. Read-only Auth settings with that server credential returned HTTP 200. Metadata for precisely the proposed `freq` bucket returned a bucket-not-found response; no bucket or other cloud resources were created. Database TLS connection string and HTTPS origin are still required; hosted mode remains disabled. Rotate the privileged key following setup because it was shared in chat.

### Actual live Sarvam AI integration (25 Dec 2026)

The owner's subscription key is stored only in the ignored, mode-0600 local credential file with previously staged Supabase settings preserved. A user-approved live worker run used a locally synthesized fictional Kannada sentence (2.95 seconds) in an isolated temporary SQLite database. All five real requests returned HTTP 200, with no retries:

| Request | Verified result |
| --- | --- |
| Saaras v4 STT | Actual Kannada transcript |
| Sarvam Translate v1 | English translated caption correctly mentions garden/flowers |
| Sarvam Translate v1 | Hindi caption in Devanagari |
| Sarvam 105B V2 Chat Completions | Accepted constrained transition selection; no free-form narration, reasoning disabled, 128-token completion limit; reported 789 prompt + 70 completion tokens (859 total) |
| Bulbul v3 TTS | Actual 3.07-second spoken Hindi host segment using the selected allowlisted line |

The resulting composed episode was decoded successfully; host segment was present and correctly adjacent to the 2.95-second source voice. This is genuine live provider proof, not a fallback-only MP3. Offline backend suite: **11/11 tests passed**. The reproducible smoke hard-caps requests at five and stops on any failed provider response. Actual monetary charge was not read; request counts and provider-reported chat token counts are the evidence.

The temporary synthetic DB/audio were cleaned after the run. The real local DB, user audio, preview and hosted Supabase were not accessed or modified. Hosted mode still requires the PostgreSQL connection string, exact HTTPS origin and private `freq` bucket/setup. Rotate the supplied privileged credentials after setup because they were shared in chat.

### Actual Supabase Storage setup (25 Dec 2026)

Verified the requested project's exact `freq` bucket was absent; created just that private standard bucket (HTTP 200), no additional resources. The exact metadata reread returned HTTP 200, `public=false`, `versioning_status=DISABLED`, a 24,000,000-byte limit, and the audio/opaque-object MIME allowlist defined in `server_security.py` (opaque bytes are required for validated raw/normalized/final audio objects). Both unauthenticated and publishable-key bucket metadata requests and a public-object probe returned HTTP 400, with no object uploaded. This verifies the private bucket configuration, not a signed-in cross-user existing-object access test. Actual Storage RLS policy inspection and authenticated object round-trip are pending database connectivity.

Hosted startup now validates the exact bucket identity, privacy, modern/legacy non-versioning status, size and MIME restrictions. Local mocked backend regressions **12/12 pass**. No direct client Storage policies added, no existing bucket/global limit settings altered, no real audio uploaded, no remote PostgreSQL schema changes, no preview start. The remaining hosted prerequisites are the TLS PostgreSQL connection string and selected HTTPS origin/redirect setup.

### Hosted Supabase end-to-end verification (25 Dec 2026)

The provided session-pooler connection and existing database password were securely stored in the ignored owner-only configuration, with SQLAlchemy/psycopg and required TLS. Read-only preflight verified TLS negotiated, correct database/role/project, no pre-existing FREQ namespace, Storage RLS enabled, zero direct-client object policies, and permission to create the dedicated schema.

The existing additive migration ran, resulting in exactly **12 FREQ tables**, schema migration ledger v2, RLS enabled on every table and no anon/authenticated schema/table grants. The hosted smoke used local TestClient with the nonpublic origin `https://freq.test`, no public server, no user-account emails or Sarvam calls. Three admin-confirmed fictional Auth users authenticated and exercised invite/redeem, protected raw and normalized media upload, idempotent upload repeat, actual composed MP3 broadcast, authorized playback, direct anonymous/public/signed-in Storage denial on a real synthetic object, private reply sender/recipient playback and nonparticipant denial, removed-member revocation, old invite invalidation and removal. All four observed fixture Storage object IDs, fixture FREQ rows, and three temporary Auth accounts were cleaned. Actual hosted storage/Auth/PostgreSQL integration is therefore verified; this is not email magic-link delivery or physical mobile testing. `scripts/hosted-smoke.py` refuses a non-fresh namespace, to avoid touching later user data. Do not rerun blindly after launch.

The actual HTTPS origin / redirect URL and hosting reverse proxy remain pending; no production domain, DNS, redirect or public deployment changed. Stored credentials should be rotated after setup because they were shared in chat.

### Android debug preview and refreshed iOS (25 Dec 2026)

Installed Android SDK Build Tools 36, platform 36 and JDK were used with no Gradle/downloads. Built the single `android/build/FREQ-debug.apk`, 29,261 bytes, min SDK 26 / target 36, package `fm.freq.family.hybrid.dev`, signed with the project-local development key (APK v2/v3 verified). The actual binary contains only the localhost web preview origin, no environment file, credentials, database project identifier or keystore data. Exact-origin test passed, Android security config permits cleartext only for localhost in this explicit debug build, and camera/foreign-origin requests are denied by the native host. Android physical runtime and microphone were not accessed/tested. USB reverse instructions are in README; ordinary Wi-Fi use needs a chosen trusted HTTPS origin, not Expo Go. Browser regression with the new host-background recording hook: **5/5 passed**, preserving stopped recording preview without auto-upload. Prior backend suite **12/12 passed**.

The latest web client and same existing signed iOS simulator bundle were rebuilt and installed on the existing iPhone 17 Pro simulator. The sole canonical local preview uses the non-hosted SQLite database and session-only launch job `io.freq.preview.local8000`; worker starts only locally. Existing consent-pending count was zero, so Sarvam is available only for newly explicitly opted-in recordings; user data was preserved, no hosted credentials loaded. Native foreground screenshot inspected; previous iOS playback smoke verified, physical mic test still pending. No separate app copies, simulator resets or public ports. Preview stop command: `launchctl remove io.freq.preview.local8000`.

### Render Free deployment preparation (25 Dec 2026)

Prepared a single explicit Free Docker web service in Singapore (`render.yaml`), no paid background worker or additional database/disk. The current Exact static JS fingerprint is verified and generated release assets are Git-visible, avoiding a large Rust build on the hosting service. Docker context is allowlisted. The Render entrypoint uses a private runtime secret file, derives the exact trusted HTTPS origin from platform configuration, binds the platform port, refuses local demo fallback, supervises API and worker together, and limits resource concurrency. All **15/15** current offline backend and launcher tests passed, TypeScript passed, Blueprint YAML parsed, and candidate-path/secret-pattern/static release audit passed. Docker CLI is installed but no daemon was available; no container build or remote runtime test was claimed during preparation. See `docs/RENDER.md` for the actual deployment/configuration instructions and free-tier sleeping limitation.

### Real 3D hardware and tactile interaction (25 Dec 2026)

The runtime uses one Three.js 0.186 WebGL2 context and programmatic semantic HTML/vector controls. A continuous sculpted bronze case, recessed display, full front-facing circular machined rotor and concentric rotating 660-tooth knurled shoulder, orange index, disjoint recessed key seats, cassette body and independently turning hubs are live 3D geometry. The original FREQ. wordmark is editable vector contours from the supplied design reference. Only the three standalone fictional demo portraits are bitmap art; no reference hardware crops or old assets are used or published. The original non-musical mechanical dial foley is generated as short 58 ms filtered-noise buffers with a quiet gain cap, only during real user turns; no sound on load/idle, during mute, recording or family playback. Unsupported WebGL or audio policy degrades gracefully without changing the actual workflows. Reduced motion, CSS fallback, on-demand drawing and bounded pixel buffers remain supported.

Verified **10/10** Playwright tests covering two-listener/private reply, playback, consent, recording permission/retry/discard, responsive navigation, physical gesture/keyboard tuning, 320px and 390px non-overlapping controls, real orange-index pixel movement from 0° to 90°, correct station selection on release, physical plunger travel, playback-driven reels, no raster hardware requests, idle frame stop, WebGL-disable fallback, original noise buffers, real Web Audio scheduling/gain/throttle, and suppression during mute/playback/recording. TypeScript and Exact checks passed, and the existing iPhone 17 Pro simulator rendered the final app with its known fictional demo. Physical-device speaker audibility/microphone capture and GPU performance remain unverified; browser audio was instrumented at the actual AudioBufferSourceNode, and browser microphone was simulated. At 390px the upper radio measured 40,514 triangles/66 draw calls with a 724×342 buffer, not a physical-phone benchmark. The previous **15/15** offline backend/Render tests remain the separate backend coverage. Public hosting is still pending; local preview and data remained intact.


### Multilingual proof (25 Dec 2026)

One `shared/languages.json` profile table drives the web language selectors, server validation and localized prewritten transitions. Hindi, Kannada, Bengali, Gujarati, Marathi, Punjabi, Tamil, Telugu, Malayalam, Odia (`od-IN` for these REST APIs) and English are supported for selected input/host language. Each consented drop generates its original transcript plus the station's chosen broadcast language and English when different; cached successful variants are reused, no fan-out to all ten locales. The total episode budget is 144 actual provider attempts and quota/auth rejection suppresses further calls in that attempt. Unavailable player captions are visibly labeled instead of misrepresenting another language. No database schema migration is required.

**Actual live test, exactly 40/40 approved requests, all HTTP 200, no retries or top-up:**

| Broadcast language | Synthetic ASR input | Captions / selected 105B transition / localized host TTS / decoded episode | Host seconds |
|---|---|---|---:|
| Hindi | Hindi | Pass / Pass / Pass / Pass | 2.22 |
| Kannada | Kannada | Pass / Pass / Pass / Pass | 1.96 |
| Bengali | Bengali | Pass / Pass / Pass / Pass | 1.88 |
| Gujarati | English | Pass / Pass / Pass / Pass | 3.75 |
| Marathi | English | Pass / Pass / Pass / Pass | 3.58 |
| Punjabi | English | Pass / Pass / Pass / Pass | 2.47 |
| Tamil | Tamil | Pass / Pass / Pass / Pass | 2.73 |
| Telugu | Telugu | Pass / Pass / Pass / Pass | 2.39 |
| Malayalam | English | Pass / Pass / Pass / Pass | 4.27 |
| Odia | English | Pass / Pass / Pass / Pass | 2.65 |

Each row used the actual local FREQ API to upload a 2.81–3.34 second fictional synthesized clip, queue and process the episode with Saaras v4, Sarvam Translate v1, Sarvam 105B and Bulbul v3, and fetch and decode the completed MP3. Target script, source transcript, English caption, validated model choice, host audio interval and bounded caption set passed. This is genuine live ten-language **target** support; native-input ASR was live verified for five (Hindi, Kannada, Bengali, Tamil, Telugu); the other five native-input mappings are offline contract-tested, not live verified. No real user/family audio, hosted data, payment or top-up; all disposable media removed. Do not rerun this billable-credit matrix without explicit authorization.


### Phase 2: hosted release hardening and real Supabase proof

- Verified the clean prior release and static bundle at the existing public GitHub remote; no frontend or UI changes in this phase.
- Hosted boot now checks the dedicated existing v2 schema/RLS/ledger/role grants without altering an existing namespace. Fresh migration is explicitly opt-in; Render strips that flag. Same-project session-pooler TLS configuration and modern credential types are checked before starting. The Dockerfile default now runs the same one-API/one-worker supervisor as the Free Blueprint.
- The actual dedicated hosted database was empty before testing, with twelve expected RLS tables and no direct client grants; the exact private bucket policy and email-enabled Auth settings were verified. The pre-launch synthetic proof used three real disposable confirmed Auth identities, private media, idempotent station/invite/upload retries, composed/decode-tested episode audio, outsider/direct-storage denial, author withdrawal and reassembly, sender-only reply delete, member leave and stale invite revocation. All six fixture-owned objects and three Auth users were removed. Aggregate application counts returned to zero. No live email, real family data or additional Sarvam request was used.
- Local checks: **25/25 backend tests**, TypeScript, clean diff, static release fingerprint and secret-pattern audit; one Free service in parsed Blueprint. Current Phase 1 localhost preview remains untouched and healthy. Docker daemon unavailable, so container build/runtime not claimed. Actual Render service URL, approved SMTP/email recipient delivery, exact hosted redirect and measured deployment/device operation remain pending. See [RENDER.md](RENDER.md) for safe deployment steps and the official SMTP limitation.


## Phase 6E localized recordings

Commit-ready local source and static v6 release. Validation: 55 backend tests, 8 unit checks, TypeScript, 32 ordinary and 5 guarded provider browser scenarios. Exact new bundle radio.4034eb5dde0e.js; no live Content Studio or hosted v6 mutation. Complete an approved v5→v6 migration (or ordered earlier versions), matching deployment and separately authorized synthetic provider proof before claiming live operation. See [Phase 6E design](system-design.md#phase-6e-localized-recordings-checkpoint).


## Phase 6F optional Story coach

Commit-ready schema-v6 release. Validation: 61 backend, 8 unit checks, TypeScript, 33 ordinary and 7 guarded provider-browser scenarios. Final radio.1b22c1f89fda.js. Story coach is disabled without a separately approved dedicated Sarvam agent profile, server runtime settings and entitlement; no real conversation/charge or hosted deployment was performed. Actual Chromium SDK/PCM/playback/teardown verified using synthetic upstream. [Deployment gate](RENDER.md#phase-6f-optional-story-coach).


## Phase 6G Cowork editorial review

Local schema-v6 checkpoint, no new migration. The station owner can explicitly prepare a de-identified unpublished source/proposal packet and manually import a matching advisory report. Distinct optional official CLI contract accepts only an immutable fictional sample behind Cowork-created-agent identity, owner-reviewed deny-all settings, one-use and daily-limit gates. Standard container has no CLI and no live entitlement is assumed. No automated publication or family-data transfer.

Verification: **67 backend**, **8 unit**, TypeScript, **34 ordinary + 8 guarded Chromium scenarios**, actual responsive review proof at 320/390/1440. Exact bundle `radio.b6f84d39b5cd.js`. No new real Cowork calls or hosted changes. See [operator gate](RENDER.md#phase-6g-optional-cowork-editorial-review). Owner commit and matching hosted deployment remain separate.


## Phase 6H radio experience polish

No new features, provider requests, schema changes or hardware redesign. The radio/cassette pixels at rest are identical; stable in-place playback, current host status, cassette-first Archive, native-sized key hit regions, in-place recorder, cancelable mic permission, confirmed retry-safe upload feedback, keyboard join and a short 10ms detent. Shared WebGL initialization is deferred until the authorized shell is visible; no startup speed claim. The first-time station timezone note now has a consistent full-width row.

Isolated synthetic proof: 390px case and cassette crops pixel-identical (62,264 and 30,940 pixels). Cassette stays at y316 during playback instead of jumping to y230, record/stop keys both y670, first archive cassette begins y357 instead of y685. No horizontal overflow at 320/390/1440. One local software-WebGL run: mic-ready 919→599ms, preview 165→117ms; hardware startup remained expensive. Physical device and live hosting are separate verification gates.

Validation: **67/67 backend**, **8/8 unit**, TypeScript, **37 ordinary + 8 guarded Chromium scenarios** passed; additional actual synthetic invitation keyboard redemption and before/after pixel proofs. Final reproducible bundle `radio.912633e7ac36.js`, critical CSS `session.a53bed1f94b0.css`. No real model calls, production modifications or native device rebuild. Owner commit and deployment remain separate.


## Phase 6H2 interactive radio guide

The actual radio is the tutorial. Six responsive controls have short visual coachmarks with Next/Back/Skip/Done, keyboard focus and reduced-motion support. The first station opens directly into the radio, existing listeners can replay from Settings/Profile, and progress stays local to that account. Highlighted controls remain inert throughout; no automatic microphone, playback or write. No provider, hosted data, backend/schema, hardware or introduction artwork change.

Verification: **67/67 backend** (one fresh complete run), **8 unit/control**, TypeScript, **39 ordinary + 8 guarded Chromium scenarios**. Actual compact frosted popover, small anchor pointer, 44px navigation, concise copy and subtle focus motion photographed at 320/390/1440; all six anchors verified at 320×568 and 320×720 with no overlap, zero automatic microphone/playback or write, reload/account isolation and keyboard focus. Exact bundle `radio.ae78d3f6fcd6.js` reproduced byte-for-byte, unchanged critical CSS `session.a53bed1f94b0.css` and 404. Full Exact CLI and physical/native-device tests remain unverified. No hosted changes, external provider calls, local preview restart, commit or push.


## Phase 6H3 broadcast visibility (schema v7)

Implemented the stranger-test reliability changes in the existing black radio: explicit daily broadcast receipt, truthful exact next slot/queued contributors, a new cassette notification that preserves a deliberately loaded/playing tape, and single-part Next safety. Separate author-controlled early-listening permission (default off, no historical backfill) exposes only authorized still-queued voices; native WAV preview is bounded and permission-checked before and after storage retrieval. No additional provider calls, duplicate daily episodes or media objects. One new server-only table and optional ninth private Realtime trigger; production schema migration and matching deploy remain separately gated.

Verification: **72/72 backend**, including nine actual disposable PostgreSQL SQL/RLS/Realtime cases; **8/8 unit/control** and TypeScript; **41 ordinary + 8 guarded Chromium scenarios** on the final v7 release, including the actual two-account early-listen/revoke/regrant/close flow, real WAV decode, later daily receipts, newest notification without old selection loss, and one-part terminal Next before/after actual playback. Actual distinct synthetic voice/tone uploads produced identical shared manifests, and narrow 320/390px screenshots were inspected. No hosted or physical native verification; no new paid/live provider requests. Static `radio.96544b56004d.js` SHA-256 `96544b56004d2467e9ad380474cd7e4af970b9705f3047b708a71a97a3b07866` reproduced byte-for-byte, unchanged critical CSS `session.a53bed1f94b0.css` and 404. Full Exact CLI remains unavailable. Existing source commit `2f1cb67` needs this matching generated-artifact follow-up before any separately approved v7 migration/deploy.
