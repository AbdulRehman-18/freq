![FREQ. — Your family’s private radio station](docs/freq-banner.png)

# FREQ.

**Your family, on the same frequency.**

It's hard to find a time when everyone is free to call. FREQ. brings your family's short voice updates together into a private daily radio broadcast. Hear the people who matter, follow captions in your language, reply to a moment, and keep each episode as a cassette.

**Sarvam Year-End Hackathon 2026 · Resolution06: Call Family More**

[Try FREQ. without an account](https://freq-gjhq.onrender.com/?demo=sample) · [Project landing page](https://freq-gjhq.onrender.com/landing/) · [Open full app](https://freq-gjhq.onrender.com/) · [60-second reviewer path](#reviewer-path) · [Sarvam integration](#sarvam-integration) · [Architecture](#architecture) · [Privacy](#privacy) · [Run](#run) · [Evidence](#evidence)

> **Deployment checkpoint (28 December 2026):** hosted v8 (`cca041a`) was deployed after a verified database/media backup and restore rehearsal. HTTPS, schema 8, current JS, worker health and signed-out denial were verified; the existing signed due-work Cron job is active. Realtime is not enabled on this deployment (authorized polling works). Render Free can take about a minute to wake. On 29 December, the public health endpoint again returned schema 8 with the worker online and recent; the served app references matched the checked-in `radio.712b58e9d55d.js` and `session.a53bed1f94b0.css`, the landing page was reachable, and the public fictional sample audio matched its checked-in SHA-256 digest.

## Reviewer path

**Try without an email:** [Open the sample station](https://freq-gjhq.onrender.com/?demo=sample), or visit `http://127.0.0.1:8000/?demo=sample` after [local setup](#run). Allow roughly a minute for a cold Render Free instance to wake. This is the same interactive radio, with two existing fictional synthetic voices, not a mockup or a live AI run. No email, microphone permission, private family data, or Sarvam credits are needed for this sample.

1. Press **Play** to hear the 17-second sample cassette. Use **CC**, Next/Previous and the scrubber; tap Mum or Dad to jump to their actual contribution.
2. Open **Archive** and load the cassette again. **Replies** illustrates the private inbox; sample mode is read-only and cannot record, invite, send, or run AI.
3. **Optional full-app trial:** choose **Exit sample**, sign in by email code, create a station, and invite a second test account. Use fictional information, record a short voice drop with AI consent off, and select **Broadcast now**. Hear the original recordings and try a private timestamped reply. A subsequent broadcast creates another same-day edition without replacing the earlier cassette. Narration and translated captions depend on separate consent and configured, available providers; the no-account sample does not make these requests.

The sample has no authentication, microphone access, backend data or provider calls; preferences exist only in memory. Its English captions match the original fictional fixtures. Real multi-account testing and live Sarvam evidence are documented [below](#evidence).

## Experience

| | What FREQ does |
| --- | --- |
| **Your station** | Set a private FM frequency, daily broadcast time, time zone and language. Invite family with expiring, limited-use links. |
| **Voice drops** | Record up to 60 seconds, see a live meter, preview and explicitly share. AI processing is optional and off by default. |
| **Daily broadcast** | One automatic cassette per station-local day; the owner can explicitly broadcast a new edition today when more shared voices arrive. Original episodes remain separate and unchanged. Clear numbered editions, pending counts and next automatic slot. |
| **Listen early** | An author may explicitly let current station members listen to a queued original voice before its broadcast. Off by default; author preview, revoke and expiry work without AI. |
| **Member voices** | Tap a family member's portrait to browse their actual contributions by cassette date, edition and moment. |
| **Private voices and replies** | Select one family member to send a standalone private voice note, or reply to a particular speaker and timestamp. Neither enters the family broadcast or AI processing. |
| **Together, live** | Family, archive and recipient-only reply updates arrive through private signals when enabled; secure foreground polling recovers missed updates. |
| **Cassette archive** | Revisit past episodes, seek or skip segments, select available captions and restore listening position without autoplay. A new cassette is offered without interrupting a deliberately loaded older show. |
| **Memory Finder** | Find an author-opted-in story by words or meaning, filter reviewed topics and jump to its original cassette timestamp. |
| **Private notes** | Write a note for your own recording, or explicitly request a Dictate draft from a clip up to 30 seconds; review, edit and save it privately. |
| **Family letters** | Scan one handwritten recipe or letter, review its private OCR draft, and share only the corrected text with your station if you choose. |
| **Localized recordings** | Request one preset-voice translation of your own 1–15 second, single-speaker recording. Keep the original and privately review the audio and timed captions before choosing to share. |
| **Story coach** | Optional one-minute live spoken rehearsal before making a voice drop. Explicit mic permission, no practice-session recording or sharing in FREQ, and normal recording works independently. Requires an approved deployed agent. |

A real interactive radio built with Three.js: machined tuning knob, recessed mechanical buttons, live LCD, recording lamp and moving cassette reels. Responsive semantic controls, keyboard navigation, reduced motion and a CSS fallback remain available. No static device screenshot powers the interface. A skippable first-run visual guide highlights the real controls and can be replayed in Settings or Profile; it never starts recording or playback.

**10 Indian languages + English:** Hindi, Kannada, Bengali, Gujarati, Marathi, Punjabi, Tamil, Telugu, Malayalam and Odia. Choose the spoken language and broadcast language separately; the caption picker shows only translations actually produced. The interface is currently English.

## Sarvam integration

**10 product integrations · 4 live-tested · 6 offline-tested.** Cowork adds a manual review handoff and a conditional, offline-tested CLI adapter for an immutable fictional packet; its independent entitlement and live execution remain unverified. No new provisioning or paid requests were made.

| Sarvam product | Status | Purpose |
| --- | --- | --- |
| [Saaras](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/overview) | **Integrated** | `saaras:v4` · `POST /speech-to-text` — consented voice transcription. |
| [Mayura / Sarvam Translate](https://docs.sarvam.ai/api/api-guides-tutorials/text-processing/overview) | **Integrated: translation API** | `sarvam-translate:v1` · `POST /translate` — localized and English captions. The actual model used is Sarvam Translate, not `mayura:v1`. |
| [Sarvam 105B](https://docs.sarvam.ai/api/token-factory/chat-completions) | **Integrated** | `sarvam-105b` · `POST /v2/chat/completions` — choose a predefined, validated host transition without inventing quotes. |
| [Bulbul](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/overview) | **Integrated** | `bulbul:v3` · `POST /text-to-speech` — render available multilingual host narration. |
| [Token Factory](https://docs.sarvam.ai/api/token-factory/models/embeddinggemma-2) | **Implemented · offline-tested** | `embeddinggemma-2` · `POST /v2/embeddings` — opted-in archive semantic search, keyword fallback and actual timestamp. |
| [Sarvam Prism](https://docs.sarvam.ai/api/token-factory/decisions-api) | **Implemented · offline-tested** | `sarvam-prism` · `POST /v2/systemone` — bounded story-topic suggestions; uncertain results stay Uncategorized, author reviews and saves. |
| [Dictate](https://docs.sarvam.ai/api-reference/dictate/clip) | **Implemented · offline-tested** | `dictate-v1-2026-11-04` · `POST /v2/dictate` — explicitly selected recording (up to 30 seconds), editable private note and optional raw transcript review. Manual notes work without AI. |
| [Document AI](https://docs.sarvam.ai/api-reference/doc-ai/job/parse) | **Implemented · offline-tested** | `sarvam-vision-v1` · `POST /doc-ai/v1/job/parse` and bounded status/results reads — one selected photo, editable private text, separately reviewed sharing. |
| [Voice Agents](https://docs.sarvam.ai/voice-agents/deploy/sdks/web) | **Implemented · offline-tested · deployment-gated** | Official browser ConversationAgent SDK and signed WebSocket runtime via a private same-origin relay — consented live multilingual story coaching, bounded 60-second session, separate from recorded voice drops. |
| [Content Studio](https://docs.sarvam.ai/api-reference/creative-agents-dubbing/create-dub) | **Implemented · offline-tested** | Dubbing jobs · `POST /dubbing/jobs` → upload → start → status and audio/VTT exports. Single own-speaker clip, one language and preset Ishita; cloning explicitly disabled. Private review before sharing. |
| [Indus Cowork](https://docs.sarvam.ai/cowork/overview) | **Manual handoff + conditional CLI · offline-tested** | Station-owner editorial QA: explicitly authorized, de-identified source/caption packet → operator-run Cowork review → matching structured report. Optional separate [official CLI run](https://docs.sarvam.ai/managed-agents/cli/commands) is gated to an actual Cowork-created agent and a fixed fictional sample only. No live entitlement or execution claimed. |

Implementation: [`backend/worker.py`](backend/worker.py) (`captions`, `host`, `produce`) · [language profiles](shared/languages.json) · [manifest-based host status](frontend/host-status.ts). [Memory provider adapter](backend/memory.py) implements separate embedding search and Prism decisions; this is not another claim for the existing 105B call. [Dictate adapter](backend/dictate.py) implements an independent multipart clip request; [Document AI adapter](backend/document_ai.py) handles asynchronous one-page OCR. [Content Studio adapter](backend/dubbing.py) uses documented one-job preset-voice localization with bounded polling and exact signed media paths. [Voice Agents relay](backend/voice_coach.py) and [pinned MIT SDK subset](frontend/vendor/sarvam-voice/README.md) implement the optional live coach with no browser provider key. [Editorial review](backend/editorial.py) is a separate Cowork handoff and gated official CLI contract; no application content is automatically sent.

## Architecture

```mermaid
flowchart TD
    A["Expo Exact · TypeScript · Three.js"] --> B["FastAPI · authenticated upload"]
    B --> C["SQLite demo / Supabase Auth, Postgres, private Storage"]
    C --> D["Durable episode worker"]
    S["Supabase Cron · due work only"] -. signed wake .-> B
    C -. committed refresh only .-> R["Private account Broadcast"]
    R -. refresh via REST .-> A
    D --> O["Original voice recordings"]
    D --> Q{"AI consent?"}
    Q -->|Yes| T["Saaras → Translate → 105B → Bulbul"]
    Q -->|No| O
    T --> M["Available captions and spoken host"]
    O --> F["FFmpeg · episode MP3 + manifest"]
    M --> F
    F --> E["Radio player · cassette · private replies"]
    F --> P{"Separate author memory consent?"}
    P -->|Explicit search| MF["EmbeddingGemma 2 · Memory Finder"]
    P -->|Author requests| PR["Prism · editable topic"]
    MF --> E
    O -->|Author explicitly requests| DI["Dictate · review-only draft"]
    DI -->|Author edits and saves| PN["Author-only private note"]
    A -->|Selected photo + explicit consent| DOC["Document AI · private OCR draft"]
    DOC -->|Author reviews| FL["Family letters · optional text sharing"]
    O -->|Single own voice + explicit consent| DU["Content Studio · separate preset voice + captions"]
    DU -->|Author reviews and explicitly shares| LC["Localized recordings"]
    A -->|Explicit mic permission + consent| VC["FREQ bounded WebSocket relay"]
    VC <-->|Speech only · optional configured agent| VA["Voice Agents"]
```

| Layer | Source |
| --- | --- |
| Adaptive interface and model | [Exact contract](radio/app.contract), [client](frontend/web.ts), [hardware](frontend/hardware3d.ts), [CSS](frontend/radio.css) |
| Privacy, identity, durable jobs | [API](backend/api.py), [security](backend/server_security.py), [worker](backend/worker.py) |
| Scheduled recovery | [Cron SQL](scripts/sql/supabase-cron.sql), [Render supervisor](scripts/serve-render.py) |
| Private real-time updates | [Realtime SQL](scripts/sql/supabase-realtime.sql), [client coalescing](frontend/private-updates.ts) |
| Memory Finder | [Memory adapter](backend/memory.py), [private v3 migration](scripts/sql/memory-v3.sql) |
| Private notes | [Dictate adapter](backend/dictate.py), [private v4 migration](scripts/sql/private-notes-v4.sql) |
| Family letters | [Document AI adapter](backend/document_ai.py), [private v5 migration](scripts/sql/family-letters-v5.sql) |
| Localized recordings | [Content Studio adapter](backend/dubbing.py), [private v6 migration](scripts/sql/localized-drops-v6.sql) |
| Editorial review | [Owner-only packet and report adapter](backend/editorial.py), [Cowork operator gate](docs/RENDER.md#phase-6g-optional-cowork-editorial-review) |
| Story coach | [Voice Agents relay](backend/voice_coach.py), [client audio interface](frontend/voice-coach.ts), [official SDK notice](frontend/vendor/sarvam-voice/LICENSE.txt) |
| Hybrid mobile clients | [iOS](ios/), [Android](android/), [native guide](docs/NATIVE-CLIENTS.md) |

Unique station/day/edition keys, station locks, explicit request IDs, episode leases and idempotent uploads protect against duplicate jobs and stale media. FFmpeg assembles actual audio with segment timings. One web client serves browser and native development hosts.

## Privacy

- Email OTP, server-verified membership, private storage and RLS-protected hosted tables. Invitation links last 24 hours and allow up to five new members.
- AI consent is per recording, default off. Original voices remain playable even if AI processing fails. Private replies and separately addressed voice notes bypass Sarvam, are delivered solely to their sender and selected recipient while both remain members, and never enter public station counts or archive manifests.
- Real-time notifications contain only a refresh hint. No station rows, recording metadata, captions or private replies travel through the socket; authorized REST reads remain the source of truth.
- Provider keys are server-only; cached captions and bounded requests limit consumption. Host status reflects actual narration in the episode manifest.
- Memory Finder has separate, default-off author consent. Search by words stays on FREQ; explicit meaning search sends the query and permitted ready captions to Sarvam. Private replies and unconsented recordings are excluded. Revocation/deletion clears derived data; earlier provider requests cannot be recalled.
- Private notes are accessible only to the recording author while authorized. Each Dictate request needs separate consent, sends only that selected recording, and keeps provider text unsaved until review. Notes never enter Memory Finder or private replies. Removal of the source recording, consent withdrawal or member removal clears its note.
- Family letters accept only one JPEG/PNG photo (≤4 MB, ≤12 MP), strip its metadata before explicit Document AI submission, and never persist the original in FREQ. [Sarvam’s API docs specify an eight-day retention window](https://docs.sarvam.ai/doc-ai/parse/response-format); its [general retention guide](https://docs.sarvam.ai/doc-ai/resources/data-retention) lists 45 days by default, so policy may vary. OCR text is a private author-only draft until the author reviews and explicitly shares it with current members. It is never indexed or added to broadcasts; delete or make it private again at any time. Already viewed copies and submitted photos cannot be recalled.
- Localized copies require explicit permission for one recording containing only the author’s voice (1–15 seconds). One different language, one preset synthetic voice, cloning and editor workflow disabled. The original recording and broadcast never change. Audio/VTT review is private until separate explicit sharing within current membership; making private, source deletion, withdrawal or membership removal revoke future FREQ access. The provider may retain submitted audio under its policy; [current listed price](https://docs.sarvam.ai/creative/api/dubbing/overview) is ₹40/minute per target (about ₹10 before GST for 15 seconds). No automatic resubmission or live proof of this integration.
- Story coach is separately opt-in and never starts before a successful mic grant. The server exchanges single-use 30-second FREQ capabilities for a pinned, separately reviewed Sarvam agent; one active call, 60-second server cap, three grants per account and twelve total per UTC day. No provider ID/key/signed URL leaves the server. It does not save or share practice audio/text in FREQ, but Sarvam may retain call recordings and transcripts under its workspace policy. Current [Voice Agents PAYG price](https://docs.sarvam.ai/voice-agents/pricing): ₹3.50/minute excluding GST. No phone calls or tools; normal recording always works without this feature.
- Deleting a voice drop or withdrawing consent invalidates and rebuilds affected episodes. Previously downloaded copies and already-submitted provider requests cannot be recalled.
- No always-on microphone, automatic public sharing, voice cloning or claim of end-to-end encryption.

## Run

<details open>
<summary><b>Quick local preview</b> — existing checked-in static release</summary>

Install [uv](https://docs.astral.sh/uv/) and FFmpeg with `libmp3lame`.

```sh
uv venv --python 3.13
uv pip install -r requirements.txt
.venv/bin/python scripts/serve-local.py
```

Open **http://127.0.0.1:8000**. Ctrl+C stops the API and worker. This is a SQLite demo with fictional recordings and AI disabled by default; do not use real family data in demo mode.

</details>

<details>
<summary><b>Developer build</b> — build or edit the actual Exact client</summary>

Requires Git, Rustup, Bun, uv, Node.js and FFmpeg. Reuse the matching [pinned Exact CLI](https://github.com/expo/exact/tree/e847056f08953b9848944a4e9662119c3f382dab) checkout with `EXACT_HOME` if available; its first Rust build can use roughly 10 GB of development storage.

```sh
sh setup.sh
sh dev.sh
# Regenerate static client after source changes
sh build.sh
```

Use a clean shell with hosted credentials unset. The build bundles TypeScript, checks Exact and creates the fingerprinted `dist/` output.

</details>

<details>
<summary><b>iOS / Android</b> — standalone development hosts</summary>

The same app runs in mobile Safari/Chrome over HTTPS. It uses Exact web output, **not Expo Go**. With the local server already running:

```sh
# Xcode and an authorized booted iPhone simulator
FREQ_ORIGIN=http://127.0.0.1:8000 sh ios/build-simulator.sh
xcrun simctl install booted ios/build/FREQ.app
xcrun simctl launch booted fm.freq.family.hybrid.dev

# Android SDK 36, Build Tools 36, JDK 17
sh android/build-debug.sh
```

Android debug output: `android/build/FREQ-debug.apk`. Use the intended authorized USB device with `adb reverse tcp:8000 tcp:8000` for the localhost build. For actual hosted use, rebuild with the exact trusted HTTPS `FREQ_ORIGIN`. These are hybrid development hosts, not App Store/Play Store releases.

See [native clients](docs/NATIVE-CLIENTS.md) for installation, microphone permissions, OTP handoff and device gates.

</details>

<details>
<summary><b>Deploy with Supabase + Render Free</b></summary>

1. Configure the dedicated Supabase Auth project, custom SMTP and code-only **Confirm sign up** and **Magic link** templates with `{{ .Token }}`; set the exact HTTPS redirect origin.
2. Keep the existing private `freq` Storage bucket. This release requires **schema v8**, with 19 RLS-protected server-only tables. Follow the ledger in order: [v2→v3](scripts/sql/memory-v3.sql), [v3→v4](scripts/sql/private-notes-v4.sql), [v4→v5](scripts/sql/family-letters-v5.sql), [v5→v6](scripts/sql/localized-drops-v6.sql), [v6→v7](scripts/sql/queued-listens-v7.sql), [v7→v8](scripts/sql/editions-private-voices-v8.sql), skipping already-completed versions. Coordinate backup, idle maintenance and the matching deploy. Existing cassettes retain every ID, audio object and manifest and receive edition 1; no old private recording becomes shared. No silent hosted migration; old runtimes cannot restart against newer schemas. [Deployment gate](docs/RENDER.md#phase-6h4-editions-and-private-voices-v8).
3. Deploy the reviewed `dist/` to one Docker web service; [the supervisor](scripts/serve-render.py) starts one API and one bounded episode worker. Configure runtime Secret Files, not client variables or committed keys.
4. Optional: on schema v3 through v8, install [private Realtime](docs/RENDER.md#phase-6b-private-realtime-optional). On v8 rerun the reviewed Realtime installer to add the tenth private refresh trigger (recipient only); polling remains available until verified.
5. Optional: configure the [reviewed dedicated Voice Agents deployment](docs/RENDER.md#phase-6f-optional-story-coach) separately (no new DB migration or public socket). Leave disabled if unavailable.
6. Optional: use the [Cowork editorial review handoff](docs/RENDER.md#phase-6g-optional-cowork-editorial-review); the separate fictional CLI path is disabled unless independently reviewed and configured. No CLI is installed in the standard container.
7. Optional: install the [due-work SQL](scripts/sql/supabase-cron.sql), create a distinct signing key in Vault and the separate runtime `freq-scheduler.key` Secret File, verify the deployed endpoint, then activate one Cron job.

See the [exact deployment and Cron setup guide](docs/RENDER.md). Cron wakes the service only for eligible or recoverable jobs, not artificial keep-alive traffic. Free-tier sleeping, project pausing, cold starts and quotas mean exact broadcast time is not guaranteed.

</details>

## Evidence

| Checkpoint | Verified result |
| --- | --- |
| **Live Sarvam** | 5/5 initial synthetic calls + 40/40 ten-language target calls, actual provider responses and decodable episodes. Live input ASR in Hindi, Kannada, Bengali, Tamil and Telugu; five other native-input paths are offline-tested only. |
| **Backend** | 29 Dec: **68 non-PostgreSQL tests passed** and **10/10 disposable PostgreSQL tests passed** in a separate rerun with `LC_ALL=C` after the Mac PostgreSQL startup reported a missing locale. Same-day edition concurrency, immutable historical cassettes, recipient-only voice access, membership revocation, migrations, RLS and scheduler logic covered. |
| **Client** | 29 Dec: TypeScript and all **8/8 unit/control checks** passed. The earlier v8 checkpoint passed **44/44 ordinary Chromium scenarios**; eight guarded provider-fixture cases passed at the preceding checkpoint. Native source checks are separate. |
| **Reviewer sample** | 29 Dec: **2/2 fresh isolated Chromium tests passed**. WebGL radio playback, captions, segment seek, member contributions, archive and sample entry verified at 320/390/1440 pixels. Network guard and storage sentinel tests confirmed no real Auth, private API, provider requests, microphone calls or changes to normal session data; mixed invitation navigation correctly returns to ordinary sign-in and survives reload. The public sample MP3 digest matched the audited fictional fixture. |
| **Synthetic end-to-end** | Distinct local users: two separate same-day cassettes, unchanged first manifest, member-specific timestamp navigation and terminal-Next prevention. Three accounts: recipient pills → simulated microphone → private delivery and playback, nonrecipient denied. Existing mocked-provider host/voice/record/reply and archive flows also passed. |
| **Hosted** | Dedicated Supabase Auth/private storage and outsider denial verified with disposable synthetic accounts; HTTPS preview and one code-email delivery confirmed. v8 deployment and restored due-work Cron activation verified on 28 Dec; on 29 Dec public health was OK (schema 8, recent worker), the served asset fingerprints matched the release and the landing page was reachable. No new live provider calls or authenticated v8 production journey/scheduled-delivery smoke was run. Realtime is not enabled; foreground polling is the fallback. |

<details>
<summary><b>Test commands and reproducibility</b></summary>

```sh
LC_ALL=C .venv/bin/python -m pytest -q
bun run typecheck
bun run test:unit
.venv/bin/python scripts/check-render-release.py
```

Browser tests require a fresh disposable local fixture on port 4187, with real hosted/Sarvam credentials unset. Run:

```sh
TEST_ORIGIN=http://127.0.0.1:4187 bun run test --workers=1
```

To reproduce just the two no-account reviewer-sample checks without using the normal `.data` directory, create a fresh disposable fixture (leave port 4187 unused by other apps):

```sh
# Terminal 1: ephemeral SQLite, no inherited hosted or provider credentials
QA_DIR=$(mktemp -d)
env -i HOME="$HOME" PATH="$PATH" LC_ALL=C DATA_DIR="$QA_DIR" DIST_DIR="$PWD/dist" \
  .venv/bin/python -m uvicorn backend.api:app --host 127.0.0.1 --port 4187 --no-access-log

# Terminal 2: same checkout
TEST_ORIGIN=http://127.0.0.1:4187 bun run test --workers=1 tests/browser/reviewer-sample.spec.ts
```

Stop the temporary server with Ctrl+C when done. A full ordinary browser suite also needs the isolated episode worker; do not point tests at a real station.

The harness rejects port 8000 and hosted origins. Dedicated AI fixtures use [a guarded mocked worker](tests/fixtures/fake-sarvam-worker.py) and [mocked memory/Dictate/Document AI/Content Studio/Voice Agents/Cowork API](tests/fixtures/fake-memory-api.py), never real credentials; ordinary browser runs skip the guarded provider cases. Local PostgreSQL tests use a private temporary socket cluster and skip if the server toolchain is absent.

Optional real-provider smoke commands require explicit authorization and confirmed prepaid credit:

```sh
FREQ_ALLOW_LIVE_SYNTHETIC=1 .venv/bin/python scripts/sarvam-smoke.py
FREQ_ALLOW_LIVE_SYNTHETIC=1 .venv/bin/python scripts/sarvam-languages-smoke.py --prepaid-confirmed --max-calls 40
```

Use an approved private server key and synthetic audio only. These cap requests at five and forty respectively, and do not top up credit. [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing).

The Phase 6H4 v8 TypeScript bundle was emitted through Bun and reproduced byte-for-byte; only the verified existing Exact HTML's script fingerprint changed because the pinned CLI was unavailable. A fresh full Exact check is pending, not claimed. See [system design](docs/system-design.md) for the precise evidence and checkpoint history.

</details>

**Remaining gates:** a new authenticated end-to-end hosted v8 recording/broadcast/reply and scheduled-delivery smoke; separate Cowork entitlement/live synthetic verification; approved live Voice Agents/Content Studio/Document AI/Dictate/Memory Finder/Prism; native photo selection (use the hosted web client for scanning; Android's existing hybrid needs a secure system picker); private Realtime; real-family workloads and capacity; physical iPhone/Android microphone/playback/interruptions; native OTP autofill and signed native distribution. No production uptime or native-level performance guarantee.

---

[System design](docs/system-design.md) · [Implementation status](docs/IMPLEMENTATION-STATUS.md) · [Frontend UX](docs/FRONTEND-UX.md) · [Render runbook](docs/RENDER.md) · [Native clients](docs/NATIVE-CLIENTS.md) · [Three.js notice](docs/THREE-LICENSE.txt)
