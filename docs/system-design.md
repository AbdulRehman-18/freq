# FREQ. — application flow and system design

This is the execution plan for the existing Expo Exact web client, iOS/Android hybrid hosts, FastAPI service, episode worker and Supabase integration. **Preserve the approved UI and radio hardware.** A local demo is not a hosted account. No real endpoint credentials, user records, audio, or contact details belong in source, logs or fixtures.

## Product flow and acceptance

| Stage | Actual behavior and expected safeguards |
| --- | --- |
| Start | Fetch the server configuration before showing station content. Explicit loopback demo has fictional seeded voices and a browser-local random bearer. Hosted mode accepts only the configured Supabase Auth identity; a new account has no stations, recordings or invites. Incomplete config fails closed; no fallback to demo on production HTTPS. |
| Identity | Branded introduction, email OTP/magic-link, resend/error, session restore using Supabase SDK, private station data only after server-verified authentication. Native wrapper uses exact trusted HTTPS origin. Email redirect must be allowlisted; the email code flow is useful when email opens in a different browser. Logout clears private state, media object URLs and local session; hosted data remains. |
| Station | Create actual name/frequency, IANA time zone, daily time and language; stable creation request ID prevents duplicate retries. Owner is host/admin. Owner manages settings, invites, members, broadcast/retry. Members can record, listen, reply and explicitly leave; owner cannot leave while ownership transfer is unavailable. New and returning hosted users must explicitly accept a private invitation. |
| Invitation | Owner creates a cryptographically random, expiring multi-use link; database stores only its digest, with bounded remaining uses. Consume once per new member under station lock; retry by a current member is safe while token is valid. Owner may revoke any link; removal/leave invalidates old links; no public directory. |
| Voice drop | Request mic only on Record; record at most 60 seconds, stop/release on interruption, preview and discard locally. Share is the explicit upload event. AI processing is a separate unchecked opt-in per drop; private replies are never sent to AI. Server validates membership, duration/size, language, idempotent actor+request and quotas. Original and normalized objects are immutable and private. |
| Schedule | One episode per station-local calendar day. Scheduled cutoff is the chosen wall-clock time converted using IANA zone (ambiguous DST chooses earlier occurrence; nonexistent wall time follows the zone's normalized instant). On wake, catch up the latest due day only, and include only the FIFO drops recorded by its cutoff (max 24); later drops wait for the next show. Owner's manual broadcast uses today and current time. Existing daily episode remains unique; failed manual retry fences old attempts. |
| Process | Worker claims a durable job, revision and attempt fence, bounded renewable lease, periodic heartbeat, retry backoff and call budget. FFmpeg joins normalized original voices; only consented clips can reach Saaras transcription, selected caption translations, bounded 105B choice of approved host line and Bulbul narration. Existing translations cached; all nonconsented or unavailable-AI originals still play. Only spoken audio creates a host segment; no invented narration or translated caption. |
| Listen | Authorized members retrieve private audio through API, Blob playback with metadata-aware seek; real voice/host timeline and selected-language captions; unavailable captions labeled honestly. Archive shows prior ready broadcasts. A reply references source drop and relative time; only sender and recipient, while both have station access, may fetch it. |
| Privacy | Author may delete own drop and related replies and invalidate/rebuild affected episode. Author can withdraw AI consent: remove cached AI captions and previously assembled host audio, requeue original voices; cannot recall prior provider requests or copies already downloaded. Sender can delete own sent reply. Explicit member removal/leave removes their station contributions/replies, invalidates invitations and access; never perform automatically. |

## Runtime and trust boundaries

```
iOS WKWebView / Android WebView / browser (Exact static assets)
    │ HTTPS, Supabase authenticated bearer, X-Freq request header
    ▼
FastAPI RequestGuard → verified Supabase Auth user → per-operation membership/owner check
    │ Postgres via TLS (or local demo SQLite, loopback only)
    │ private immutable Storage object IDs; never a public object URL
    ▼
Durable episode state and staging/garbage tables ──► single bounded worker
    │                                                    │ optional consent
    │ FFmpeg normalization + original speech             ▼
    └──────────────────────────────────► Saaras / Translate / 105B / Bulbul
```

Supabase uses the dedicated **freq** schema, RLS enabled on all tables, no anon/authenticated grants on those server-only tables; the private **freq** bucket denies direct-client object reads/writes. The server alone has the service key/database credentials. Public config contains only the publishable Auth URL/key and nonsecret mode/AI-configuration indicators. Never infer authorization from an email, invite URL, client role, media key or model output. Render runtime obtains exact origin from its assigned HTTPS service address, never request Host/X-Forwarded headers. Requests use no-store, strict same-origin, CSP/frame/referrer/permissions restrictions, size/semaphore limits, server-side FFmpeg protocol/time limits, opaque immutable media IDs and sanitized failures. Real-world abuse protection and additional rate limiting must be measured before scaling.

### Data model (existing additive migration v2; no schema replacement)

- `profiles(id,name)`: server-verified identity; `stations(id,owner,name,freq,zone,alarm,lang)`; `members(station,person)` unique membership. Frequency is a station tuning metaphor, not public discovery/actual FM broadcast.
- `invites(token digest,station,expires,remaining)`; `drops(id,station,author,original,audio,consent,lang,captions,episode,created)`; original and normalized private object IDs.
- `episodes(id,station,day,status,audio,manifest,attempts,lease,revision,calls,listens,sent)` unique station/day. Manifest is the actual segment timing and captions, not guessed transcripts.
- `replies(id,sender,recipient,source,pos,audio,created)`: private reply and source-relative timing. `upload_requests(id,actor,kind,target)` keeps idempotency tombstones even after deletion. `object_staging` reserves uploads before writing media; `garbage` durable deletion queue; `service_status` coarse worker heartbeat; `schema_migrations` ledger.
- Station creation idempotency uses a deterministic, owner-scoped opaque ID from a fresh client request UUID; first successful creation wins, later retries return exact existing station without mutation.

### Job state / failure handling

`queued → working → ready`; bounded retry returns to queued with backoff; after 3 attempts becomes failed. Owner may manually retry a failed episode, same episode ID, new revision. Deletion/AI withdrawal invalidate old revision and ready media with immediate authorization check before and after object fetch; stale worker cannot publish. Job lease renewed at work boundaries and before each paid-provider attempt. A killed worker's expired lease can be reclaimed. The call counter persists across retry/revision, max 144 attempts/episode (usually fewer); auth/balance failures suppress requests during the worker's cooldown. A request already sent to an AI provider cannot be recalled; withdrawal prevents new calls by invalidating the revision and clearing consent. Already downloaded audio cannot be remotely erased.

Transient connection errors give retry, no automatic inferred consent. Media recorder releases tracks on stop/background/error, and never auto-shares. Keep the unshared preview until discard/submit while the sheet exists; destructive app termination can lose an unsent draft. Network submission retry uses same request UUID, preserves originals. Only real status/segments appear: unavailable captions or AI error do not mean playback is unavailable. The UI does not fabricate host speech.

### Performance, cost and observability

- One bounded API + one worker on Render Free; low-resource mode: 8 concurrent requests, one media transmission and one upload/FFmpeg conversion per process, one FFmpeg thread, two DB pool connections/process, no persistent local disk required. Scheduling checks only stations with queued drops; no empty show generation. Preserve current offline/cross-language behavior.
- Render Free sleeps when inactive, so scheduled jobs cannot promise exact time. Catch-up is on the next wake; an always-on worker/scheduler is required for reliable daily delivery. No paid upgrade or external ping service without authorization. Exact external HTTPS path and native app origin must match.
- Consent/default off and 24-clip limit, 60-second input cap, 20 seconds maximum generated narration, selected target + English/source caption variants only, no fanout to ten languages per clip, bounded model output, per-episode persisted call budget. Zero live calls during this development pass.
- Public health endpoint exposes only status, schema and coarse worker freshness; no account identifiers, secrets, transcript, raw provider response or exact object keys. Sanitized failures and worker warnings. Track queue latency, failure rates, AI cost/attempts, storage lifecycle and real resource usage in a deployment test before making scale/reliability promises.
- The current private state API loads station episode manifests/replies for a small family; cursor-based archive/reply paging, bounded metadata-only polling, notifications, account erasure/ownership transfer and production-grade monitoring are future capacity/UX work, not silently simulated features.

## Verification / deployment gates

1. **Offline development:** build existing entry point with Exact; isolated SQLite and synthetic fixtures. Exercise auth, new/returning invite confirmation, creation/idempotence, expired/exhausted/revoked links, roles/leave, privacy, record/preview/no consent, manual/scheduled show, crash/retry/revision/lease, real MP3 decode, host/captions only when generated, caption withdrawal, timestamp reply/deletion, archive, all established browser and backend regressions. Mock vendor responses only in tests. Do not call a paid provider or send actual emails.
2. **Hosted infrastructure already verified (prior approved synthetic tests):** exact project TLS/Postgres, 12 tables with RLS and private storage bucket; actual synthetic Auth and protected upload/play/reply/revocation round-trip; all fixtures subsequently removed. Four actual Sarvam products and ten target-languages verified (native-input ASR five languages). This does not prove live email delivery or a public deployment. See [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md).
3. **Public deployment, separately coordinated:** review and commit latest code/static assets (owner commits), validate secret scan and Render Docker allowlist/config; approved Render Free instance, server-only secret file with credentials, bound origin/health. Set Supabase allowed Auth redirect to exact service HTTPS URL. Verify no demo seed, live real signup/OTP once explicitly authorized, private station create/join across two real test devices, short consent-off recording/broadcast and access-denial proof; any live AI re-test requires explicit credit budget approval. Verify endpoint health, actual iOS/Android trusted-origin build and physical audio/mic, cold starts, private link return to same browser/OTP, cleanup of only authorized test data. No claims of native store install or always-on scheduling until separately tested.
4. **Rollback:** existing SQLite demo, existing installed simulator and source history preserved; additive schema only, no reset. Do not rerun the earlier fresh-project hosted smoke against live user data. Existing process must not be restarted while the owner may be recording/playback; defer activation of backend changes until explicit safe idle restart.


## Phased delivery and owner-managed commits

| Phase | Scope and gate | Suggested commit |
| --- | --- | --- |
| 0 — Repository baseline | Canonical project organization, isolated tests and verified demo/server boundaries (existing committed baseline). | `chore: organize FREQ repository and release workflow` |
| 1 — Core product and verified flows | Keep the already-selected UI, complete this reliability/privacy/schedule implementation, add tests, verify Exact and regenerate matching static release. One cohesive checkpoint because existing uncommitted Home/onboarding changes and core flow fixes share the same frontend entrypoint and static bundle. No deployment in this phase. | `feat: complete FREQ core flows and harden privacy and scheduling` |
| 2 — Hosted launch | Review current release, configure exact HTTPS service and Auth redirect, securely supply runtime credentials via Render, verify real hosted auth/isolated media and two-account flow with separately authorized synthetic tests. No live secret in source. Keep runtime and generated bundle synchronized. | `feat: harden hosted release and verify Supabase flows` |
| 3 — Physical client readiness | Actual physical iOS/Android browser/hybrid mic, audio focus/interruption/background behavior, trusted-origin app builds, verified link/email or OTP handoff. Separate platform commits after device verification. | `fix: harden native FREQ session and audio lifecycle` |
| 4 — Reliability at scale | Metadata-only polling and cursor-paged archive/replies, always-on schedule/monitoring, retry/account deletion/ownership policy, measured resource and abuse controls. No fake notification or uptime capability. Split into independently tested commits. | `perf: bound archive and inbox reads`, `feat: add reliable scheduled broadcast operations` |

Owner stages/commits; the agent does not. Commit Phase 1 only after the build's fingerprinted `dist/index.html` and assets correspond to tested current source. Do not stage ignored env files, databases, recordings, dependency/cache folders or native build outputs. The existing local preview may keep serving the prior release until a coordinated idle API/worker restart; new client actions and new backend must be activated together. Subsequent phases start after the owner has committed the checkpoint.

### Phase 1 validation checkpoint

- TypeScript and Exact web contract/build passed. The isolated backend regression suite passed 23/23 tests.
- The isolated Chromium browser suite exercised 20 tests: 18 passed on its initial run and both tests whose harness navigated incorrectly passed a targeted rerun after fixing the harness. No production source or UI change was needed between the runs. The returning-invitation test covers opening a fresh document with an existing session, not an in-app same-document hash change.
- The tested candidate bundle has the same stylesheet fingerprint as the previous overview release; the approved Home at 320 and 390 pixels and several introduction/welcome screenshots also matched the previous synthetic captures byte-for-byte. No new visual redesign was made in this phase.
- No live user media, email, remote account mutation or additional paid AI request was involved in these checks. Browser tests used isolated synthetic SQLite data and mocked hosted authentication; prior real integration evidence is separately recorded.
- Local activation completed after the owner approved an idle restart: the tested static bundle and matching backend were activated together. SQLite integrity check and aggregate record counts were unchanged; schema v2, the single local worker and API health passed, and the existing consent-gated AI configuration remained enabled. This is still the local demo, not a public hosted release. Review the matching generated assets and commit this phase before beginning Phase 2.


### Phase 2 pre-deployment checkpoint

- The existing schema v2 was independently verified in Supabase over TLS: exactly 12 expected RLS-enabled tables, no public API role grants, no broad Storage policies and the required private bucket. Normal hosted boot now validates existing schema and grants without modifying them. An unknown or absent namespace fails closed; a fresh-project migration requires explicit permission and the Render profile strips that permission.
- The existing public release static assets and UI are unchanged. The Render service validates the project URL/session-pooler match and credential types, starts a single API and worker via its default and Blueprint entrypoint, and supports only the assigned secure HTTPS origin.
- Actual pre-launch hosted fixture passed in the empty dedicated namespace: three disposable confirmed Supabase accounts authenticated; no demo seed; station, invite and upload retries; private object storage and decoded broadcast MP3; unauthorized direct/read denial; consent withdrawal and original-only rebuild; private replies, sender deletion, member leave and old invitation revocation. All six exact fixture objects and three accounts were removed, and the FREQ application namespace was confirmed empty. The smoke never started a global scheduler and issued no email or Sarvam request, so this is not evidence of email delivery or a public deployment.
- Local isolated backend suite passed 25/25, TypeScript and release fingerprint/credential audit passed, and the parsed Blueprint specifies one Free service. The Docker daemon was unavailable; image build, actual Render account/service, HTTPS Auth redirect, SMTP recipient delivery, cold-start/resource observations and physical devices remain separate gates. The owner needs to commit/push this reviewed phase and complete authorized hosting configuration; no remote publication was performed in this implementation pass.
