# Render Free: FREQ hosted preview

One Docker web service, one FastAPI process, one episode worker in the same container. Singapore is close to the existing Supabase project region. No new Render Postgres, paid worker, persistent disk, custom domain or cron resource is required.

Render Free provides 0.1 CPU and 512 MB RAM. It sleeps after 15 minutes without inbound traffic and generally takes about a minute to wake. The worker sleeps along with the server. The optional Supabase Cron integration below wakes it only for actual due broadcasts or durable recovery work; timing remains **best effort on Free infrastructure**, never an always-on guarantee. The durable database and audio remain in Supabase. An interrupted episode lease is renewed in five-minute increments; a crashed attempt can be reclaimed after its current lease expires. Manual Broadcast Now and a small number of short recordings are the recommended demo workflow. Do not use artificial keep-awake traffic. Check the workspace's free-hour, build-minute and bandwidth allowances and set a no-paid-overage/spend limit where the account supports it before launch. Do not add payment or upgrade without owner approval. This is a limited hosted preview, not capacity-tested production hosting.

Official references: [Free instances](https://render.com/docs/free), [compute plans](https://render.com/docs/compute-plans), [Docker](https://render.com/docs/docker), [secret files](https://render.com/docs/configure-environment-variables#secret-files), [web service ports](https://render.com/docs/web-services).

## Release preparation

The checked-in `dist/` consists only of two generated HTML documents and content-fingerprinted browser JavaScript and critical CSS bundles. This avoids rebuilding the pinned large Rust/Exact toolchain on Render and ensures that a fresh Git clone contains the actual reviewed client. `radio/assets/` supplies the licensed fonts and three separate fictional-avatar illustrations; the 3D hardware is created by the bundled source code, not bitmap assets. The prior reference crop directory is excluded from Git and the Docker context. Local media, app binaries, debug keys, caches, `.env*`, `freq-runtime.env` and `freq-scheduler.key` are excluded from Git and the Docker context.

On an existing working checkout use the normal Exact build. On a clean checkout or if the emitter refuses an existing generated output, build into a fresh temporary output path via `DIST_DIR`, inspect the result, and replace only the reviewed generated files under the canonical `dist/`. Do not commit local compiler outputs or stale hashed bundles. Before each approved release:

```sh
.venv/bin/python -m pytest -q tests/backend
node_modules/.bin/tsc --noEmit
.venv/bin/python scripts/check-render-release.py
git diff --check
```

Review the actual staged file paths and diff; the lightweight secret-pattern audit is not a substitute for human review or credential rotation. Never commit a real credential, signing key, database, or personal audio. Push the reviewed main branch only after the owner's approval.

## First deploy (Dashboard)

1. In Render, select **New → Web Service**, use the existing public FREQ repository URL (Public Git Repository avoids granting broad repository access), select the `main` branch and **Docker** runtime. Use `./Dockerfile` and root Docker context. Choose Singapore, **Free** plan, and **one instance**. Disable automatic deploys for controlled updates. Ensure you are not creating an additional paid worker, disk, database or preview environment. A corresponding `render.yaml` Blueprint is supplied as an alternative; use only one of these creation paths and don't create another service with the same app.
2. Under Advanced, set Docker Command to `python scripts/serve-render.py`, and health check path to `/healthz`. The command binds `0.0.0.0:$PORT` and reads Render's assigned HTTPS service URL. The same supervisor is now the Dockerfile default, so omitting the optional Docker Command cannot start an API-only container. `HOSTED=1` and `FREQ_RENDER_PROFILE=1` are forced in the entrypoint; it refuses a non-Render runtime or mismatching origin, missing static release or incomplete credentials. There is no demo fallback. No secrets are required during image build.
3. In Environment → **Secret Files**, add a file named `freq-runtime.env`. Populate it via the owner's existing private configuration, not through a pasted public command, Git, a build argument or a browser client:

```dotenv
SUPABASE_URL=<existing HTTPS project origin>
SUPABASE_ANON_KEY=<existing browser publishable key>
SUPABASE_SERVICE_KEY=<existing server-only key>
DATABASE_URL=<existing postgresql+psycopg session-pooler URI with TLS>
SARVAM_API_KEY=<existing server-only key; omit this line if AI disabled>
```

Use actual unquoted values with a URL-encoded database password, one per line. The first four fields are required. The runtime checks modern publishable/secret key types and requires the project URL and TLS session-pooler username to share the same Supabase project reference; actual credential validity is established by the hosted Auth/Storage/DB checks. At runtime Render mounts the file at `/etc/secrets/freq-runtime.env`. The secret file is explicitly excluded from Docker's deny-by-default build context and is never copied into the image, parsed as shell code, returned by the API or printed in logs. Do not enter the privileged values as ordinary Docker environment variables: Render translates those into build arguments. The service starts both child processes with runtime-only credentials. If the service has already started without this file, it fails closed; save the file and deploy again. Rotate previously shared privileged keys when selecting a long-lived production configuration.
4. Phase 6F retains the dedicated FREQ schema v6 with all 16 expected RLS-enabled tables and no direct client grants. Apply the [reviewed sequential operator migrations](#phase-6e-localized-recordings-migration) immediately before deploying the matching release. Normal hosted startup now verifies this state without changing schema or grants. An absent or unexpected namespace fails closed; operator migration is separate and requires explicit approval. Deploy the reviewed commit. Once Render assigns its real HTTPS `*.onrender.com` URL, verify that `/healthz` responds with `status: ok`, schema version 6 and worker online/recent (busy long episodes may temporarily age the worker timestamp), `/` renders the current fingerprinted client, and `/config` contains only mode/public capability metadata, Supabase public project URL and publishable key (no server secret). The explicit `PUBLIC_ORIGIN` used inside FREQ is derived from Render's trusted `RENDER_EXTERNAL_URL` runtime setting, **never** from request headers. A manually specified `PUBLIC_ORIGIN` must match that exact assigned HTTPS origin. This profile intentionally rejects a custom domain until explicitly configured.
5. In the dedicated Supabase project's Auth URL Configuration, use the assigned exact HTTPS service origin as the Site URL and exact allowed redirect URL. The browser's magic-link request returns to `location.origin`; avoid wildcard/loopback redirects for hosted use. **Public signup requires an actual email delivery configuration.** Supabase's built-in mailer accepts only project-team recipients and limits email sends to two per hour. Set up an owner-approved transactional SMTP provider or Send Email hook, verify the sending domain and provider limits, and retain rate/abuse controls before inviting anyone outside the team. Do not claim general family signup works merely because the Auth settings endpoint reports email enabled. The current FREQ UI uses code-first sign-in. With approved custom SMTP, configure both **Confirm sign up** and **Magic link / OTP** templates using only `{{ .Token }}` for the six-digit code; then explicitly test an owner-approved recipient. The legacy browser-link handler remains supported. On a cross-browser return, reopen the private invitation in that browser or paste its code while signed in. Existing bucket and schema are already configured; do not reset or create another database. See [SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp), [passwordless Auth](https://supabase.com/docs/guides/auth/auth-email-passwordless), and [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
6. Verify with a disposable authorized owner/member/outsider flow: sign-in, invitation, a short fictional voice drop, playback, archive, private reply, denial for an uninvited account, deletion and retry after restart. Separately check worker/Render resource metrics using small test clips. Do not run another schema-creation smoke against a live user namespace. The explicitly authorized pre-launch `scripts/hosted-smoke.py --verify-empty-existing` harness additionally refuses any nonempty dedicated application namespace, uses only confirmed fictional Auth identities and exact fixture-owned media, disables Sarvam, and never starts the global scheduler. Its exact project-reference and opt-in environment gates remain mandatory. It is not a public email or browser/Render test. The existing backend has already passed a real Supabase synthetic isolation and private-object roundtrip; the actual Render cold-start, public HTTPS, email delivery and resource measurements are not proven until this deploy is exercised.

## Phase 6A private memory migration

Historical v3 checkpoint only. For the latest v6 release, follow the sequential operator plan in [Phase 6E](#phase-6e-localized-recordings-migration).

Existing deployed v2 and the new v3 release use strict, different schema manifests. Coordinate them in one maintenance window, while idle: an old binary restarting after migration will refuse v3. Back up the dedicated project through the approved operator process, and commit/push the matching source, test, static and SQL files first.

1. Verify the exact dedicated FREQ Supabase project and healthy v2 release. Review [`scripts/sql/memory-v3.sql`](../scripts/sql/memory-v3.sql) then execute only that file in the project SQL Editor. Its transaction validates the v2 ledger, exact tables, RLS and grants; it adds only private `freq.story_memory` and ledger version 3. No recording is indexed, no API call is made, no other table or Storage policy is changed. Unexpected manifests fail closed; correct v3 is idempotent.
2. Immediately manually deploy the exact matching commit. Verify `/healthz` schema version 3 and recent worker, existing Auth/bucket, and the archive Memory Finder action. If deployment fails, inspect before any rollback; never blindly drop the new table or migration ledger after new permissions exist.
3. Test with an explicitly opted-in fictional captioned recording. Keyword search works without Sarvam. Meaning search and Prism suggestion are explicit user gestures using the existing server-only key, bounded to one request per gesture, no automatic retries. The new adapters have genuine offline contract and browser proof; live credit/hosted verification remains pending. No private replies or automatic backfill.

## Phase 6C private notes migration

Historical v4 checkpoint only. For the latest v6 release, follow the sequential operator plan in [Phase 6E](#phase-6e-localized-recordings-migration).

The Phase 6C release requires schema v4. The only new persistent table is private `freq.private_notes`; it is RLS-enabled, has no direct client/service-role grants and references the source voice drop with cascade deletion. Hosted startup does not create, migrate or weaken it.

1. Review the exact dedicated FREQ project, schema ledger, backup/rollback plan and current deployed commit. Stop or drain writes during an approved maintenance window. If the project is still at v2, first apply [memory-v3.sql](../scripts/sql/memory-v3.sql); if already v3, skip that earlier migration. Never rerun v3 after v4.
2. Review and execute [private-notes-v4.sql](../scripts/sql/private-notes-v4.sql) in the dedicated project's SQL Editor. This transaction validates the v3/v4 ledger, table manifest, RLS and grants; adds only the private notes table and version 4; and is idempotent on a valid v4. No earlier recording is processed, no note is backfilled, no Sarvam call is made, and no bucket policy is changed. Stop on a failed validation.
3. Immediately deploy the reviewed matching v4 source and generated static release. Verify HTTPS `/healthz` schema version 4, worker and existing service behavior. If deploy fails, investigate or perform the approved operator rollback; never blindly drop notes or ledger rows. The already-installed optional private Realtime triggers continue to exclude notes.
4. Dictate uses the existing server-only Sarvam credential (no new browser or deployment secret). It is explicit per selected author-owned recording (≤30 seconds), with one bounded request and no retries; a provider result must be reviewed and separately saved as a private note. Manual notes work without Sarvam. Verify using authorized fictional accounts and no provider transport first; real live Dictate requires separate request/credit approval.

Local PostgreSQL migration, RLS, author-only API, revocation and guarded synthetic Dictate flow have been tested. The actual hosted v4 migration and new Sarvam endpoint have not been executed in this checkpoint.

## Phase 6D family letters migration

Historical v5 checkpoint. The Phase 6D runtime requires schema v5; use the Phase 6E plan below for the latest release. It adds only private `freq.family_letters` and one station lookup index, with RLS, no direct client/service-role access, and station deletion cascade. New letters are created only by explicit user actions; there is no backfill, photo storage, API call or new Storage policy in this migration.

1. Review and back up the exact dedicated Supabase project through the approved operator process. Verify its existing ledger and stop/drain writes in an approved idle maintenance window. Commit/push the reviewed matching code+dist first. If at v2, apply [memory-v3.sql](../scripts/sql/memory-v3.sql), then [private-notes-v4.sql](../scripts/sql/private-notes-v4.sql), then [family-letters-v5.sql](../scripts/sql/family-letters-v5.sql). If at v3, start at v4; if at v4, apply only v5. The newer scripts refuse unexpected or out-of-order schemas. Do not rerun older migrations after their successor.
2. Review the v5 SQL then execute its one transaction as the dedicated-project administrator. Verify ledger v5 and its 15 expected RLS-enabled server-only tables, no direct client grants, and no changes to the pre-existing private bucket or Cron job. The script is idempotent on valid v5. Stop on any failure; do not drop tables or bypass RLS.
3. Immediately manually deploy the reviewed matching v5 commit; verify HTTPS `/healthz` schema version 5 and recent worker plus existing account, recording, broadcast and letters behavior. **Do not roll back to an old binary expecting v2/v3/v4 after migrating.** Old runtimes fail closed on v5. Roll forward a matching fix or use a separately reviewed restore compatible with the chosen runtime; never delete a migration ledger or existing letter data blindly.
4. Document AI uses the existing server-only Sarvam credential but requires per-photo informed permission. Only one normalized still image (JPEG/PNG ≤4 MB, ≤12 MP) is sent to `POST /doc-ai/v1/job/parse`; original metadata is stripped and the original is not stored in FREQ. The API docs specify eight days, while [general retention documentation](https://docs.sarvam.ai/doc-ai/resources/data-retention) lists 45 days by default; actual provider policy may vary. The actual job is polled only within an authorized active view, capped at 24 status reads and one hour; no automatic resubmission. Original photos cannot be recalled from an already submitted request. Review OCR privately and separately choose whether to share the corrected text. Existing member permissions and deletion protect the private draft; no letter is indexed or added to radio broadcasts. Local tests intercept the provider; any live Document AI test requires separate credit approval. Provider price currently ₹0.50/page excluding GST per the [official overview](https://docs.sarvam.ai/api/api-guides-tutorials/document-ai/overview).
5. Existing optional private Realtime triggers remain unchanged: no letter text or OCR draft is sent over a socket, and letters refresh via their authorized REST panel. Do not alter/recreate working Cron or rotate keys just for v5.

No hosted v5 mutation, live Document AI submission or new billing has been performed in this phase. Local PostgreSQL v5 and real-browser offline fixture verification are separate release evidence. The scan is a web-client feature; the existing Android hybrid has no secure file chooser, and physical iOS selection is unverified. See [native photo-selection gate](NATIVE-CLIENTS.md#family-letters-photo-selection).

## Phase 6E localized recordings migration

The latest matching release requires schema v6. It adds one private RLS-enabled table, `freq.localized_drops`, with one copy per source and a cascading source-drop foreign key; no direct browser/client/service-role grants, no backfill, new Storage policy or provider request by this migration.

1. Review the exact dedicated project, its ledger and backup; arrange an approved idle maintenance window and drain writes before schema changes. Review and commit/push matching source and static output first. From v2 apply [memory-v3.sql](../scripts/sql/memory-v3.sql), [private-notes-v4.sql](../scripts/sql/private-notes-v4.sql), [family-letters-v5.sql](../scripts/sql/family-letters-v5.sql) and [localized-drops-v6.sql](../scripts/sql/localized-drops-v6.sql) in order, skipping completed versions. From v5 run only v6. The scripts reject unexpected schema/ledger order; never rerun older version scripts against later schemas.
2. Execute the reviewed v6 migration transaction; verify ordered ledger 1–6 and 16 expected RLS-enabled server-only tables. Check no grants were added to private tables. Leave the existing private bucket, scheduler credentials and Cron job intact. Stop on unexpected existing data/schema, grants or migration failure; do not remove tables or disable RLS.
3. Immediately manually deploy the matching v6 commit; verify HTTPS `/healthz` schema version 6 with the worker recent/online, expected static fingerprint, and existing OTP, invitation, recording, broadcast, notes and letter behavior. **Never restart a v2–v5 binary against v6.** Roll forward a matching fix or separately reviewed compatible restore.
4. Content Studio uses the existing server-only Sarvam key. The author explicitly attests one own-speaker recording of 1–15 seconds, picks one different language, and agrees to provider processing/retention and price (currently ₹40/minute per target, approximately ₹10 before GST for the maximum clip). The adapter requires `voice_cloning:false`, `num_speakers:1`, preset Ishita, `editor_flow:false`; it verifies the create receipt before upload. A durable request tombstone and stage fence prevent duplicate create/start; an ambiguous start is checked, never reissued. The same-origin signed upload/download paths are validated with no redirects or privileged key on signed URLs. Unknown alternative storage origins fail closed. Bounded foreground author polling (24 attempts/one hour) retrieves genuine completed audio and VTT; review is private, then human-controlled sharing within current membership. Original audio, broadcast and captions stay unchanged. Removing permission/source/member or deleting a copy revokes FREQ access; provider-submitted bytes and already downloaded media cannot be recalled. [Official Dubbing API](https://docs.sarvam.ai/creative/api/dubbing/overview).
5. No changes to existing Realtime or Cron triggers; localized recordings are read through authorized REST. This phase's tests use synthetic local audio and intercepted provider transport. No live dubbing request, charge, hosted v6 migration/deploy or physical device playback has been performed; any live test requires separate credit and synthetic-clip approval.

## Phase 6F optional Story coach

This release retains schema v6, no new migration. Ordinary recording, scheduled episodes, captions and local/demo flows work when Voice Agents is unavailable. Nothing is provisioned automatically. Voice Agents (Samvaad) is a separately enabled product; the existing speech API key alone does not prove entitlement. No actual Voice Agents session, agent creation, production configuration or charge was made in this phase.

Before enabling, the owner must approve the product’s [PAYG pricing](https://docs.sarvam.ai/voice-agents/pricing) (currently ₹3.50/minute before GST), retention and access settings, and separately create/review a dedicated committed private Story Coach agent using the official [Voice Agents console](https://docs.sarvam.ai/voice-agents/quickstart). Suggested instruction: “You are FREQ’s optional family story coach. Help the caller think of one small memory to share later in their own recording. Ask one brief friendly question at a time in their chosen language; never claim their practice is saved, ask for secrets or sensitive identity details, give medical/legal advice, or contact other people. Respect stop requests and suggest recording separately.” No tools, KB, API calls, webhooks, telephony channels, call transfers, or automatic campaigns. Set the provider’s maximum call length to one minute, configure silence hangup, enable only reviewed languages, pin the committed numeric version, review workspace call recording/transcript retention and disable public signed links/exports where available. Do not enable if the retention policy is unacceptable.

Only after reviewing the dedicated agent and authorizing a bounded fictional live test, append the following server-only settings to the existing Render **runtime Secret File** (never in Git, Docker build arguments or client settings):

```env
FREQ_VOICE_COACH_ENABLED=1
SARVAM_VOICE_API_KEY=<approved Voice Agents workspace key>
SARVAM_VOICE_ORG_ID=<reviewed org ID>
SARVAM_VOICE_WORKSPACE_ID=<reviewed workspace ID>
SARVAM_VOICE_APP_ID=<reviewed dedicated committed agent ID>
SARVAM_VOICE_VERSION=<positive committed numeric version>
FREQ_VOICE_COACH_LANGUAGES=en-IN,kn-IN
```

Select only languages allowed by the reviewed agent. Missing or malformed configuration leaves the UI in a truthful unavailable state. Test HTTPS, authenticated consent, actual browser playback and microphone release with the owner’s explicit synthetic-session credit authorization. Remove the enable flag to disable new sessions; no changing other project credentials or existing Cron.

The client uses the official MIT SDK 0.0.42 protocol through a FREQ same-origin relay. The server obtains a signed upstream URL only after explicit consent, a valid current member's single-use grant and an actual socket start; it sends only a random session identifier and fixed language, never account name/email, family data, agent variables or arbitrary tool messages. It accepts only exact `wss://apps.sarvam.ai/api/app-runtime/…` signed paths and rejects redirects/proxies/alternate origins; the genuine account's returned WSS path is not live-verified. If the receipt differs, leave disabled and review the official endpoint before making a narrowly scoped change. The local ticket is negotiated in a WebSocket subprotocol, not logged URL parameters. One active/reserved call, 30-second grant expiry, durable three-per-account/twelve-total daily grants, hard 60-second server relay timeout, frame/byte limits and membership recheck every three seconds. No auto-reconnect, no practice media/text persistence; server ledger retains minimal request/budget metadata. Stop/close, logout, app background, offline, microphone interruption and provider disconnect end the session. The provider may retain the conversation, and provider billing/retention are governed by its own policies; never claim our time cap guarantees an invoice amount. Physical WebKit and Android audio remain unverified.

## Phase 6B private Realtime (optional)

Use the same dedicated FREQ project after the reviewed v3, v4, v5 or v6 migration and matching release. This is an optional notification transport, not a new data store, worker, public feed or keep-awake service. Without the SQL, the app remains fully functional using foreground REST polling.

1. Verify the dedicated project's Realtime service is available and review its existing `realtime.messages` client policies. The [Supabase private Broadcast](https://supabase.com/docs/guides/realtime/broadcast) and [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization) mechanisms are required. Do not add FREQ tables to any public Realtime publication or grant browser access to the private `freq` schema. Do not overwrite other applications' policies; this installer intentionally refuses unexpected client policies. Disable public channel access only if the dedicated project's owner has reviewed the consequences; FREQ always requests a private channel regardless.
2. Review and execute exactly [scripts/sql/supabase-realtime.sql](../scripts/sql/supabase-realtime.sql) in the dedicated SQL Editor as administrator. The transaction validates schema v3, v4, v5 or v6, existing RLS and Realtime interfaces, installs only its three named `realtime.messages` policies, three functions and eight triggers. It is idempotent, changes no application rows, adds no schema migration version, and requires no new secrets. A committed mutation can send only `{ "type": "refresh" }` to the affected account's private topic; replies notify the intended recipient only. A removed member gets a final revocation hint and no later station refreshes. Delivery is best effort; ordinary notification exceptions are caught instead of failing the underlying mutation.
3. Deploy the reviewed Phase 6B source/static commit, or refresh the client if already deployed. Check `/config` for `realtime_configured: true`, not a private credential. The client uses the pinned Supabase SDK with its current Auth token and the exact project WSS endpoint; no browser service key. If false, do not weaken RLS or enable a public feed: inspect the named policy/trigger installation, or leave polling enabled. Free-tier limits still apply.
4. With separately authorized fictional test accounts, join the same station, submit a short original-only recording, observe live member/episode updates, reply and verify only the recipient's inbox updates. Remove the second account, confirm its access clears, disconnect/reconnect, and ensure a current REST read reconciles any missed events. Do not use live family recordings or incur model charges for this verification. Inspect the connection status (`data-realtime=live`/`polling`/`paused` on the app root) in the browser if necessary. No actual hosted WebSocket or SQL install has been exercised during implementation.

The notification carries neither station identity nor private content. Supabase authenticates its account-specific topic; the REST API verifies membership and authorization anew on every read. At most 128 recipients per DB transaction are nudged, deduplicated; missed/oversized fan-out relies on REST. While actively viewing the app, polling is slower when Realtime is connected (45 seconds idle, 12 seconds for a busy broadcast), and otherwise reconciles every 6.5 seconds idle or 1.5 seconds busy. Events are coalesced and failed sockets reconnect with bounded backoff. Offline/background/logout stop normal refreshes; foreground and reconnection cause a catch-up read. No additional Render service, paid feature, synthetic ping or public row subscription is introduced. A connected foreground app naturally makes authenticated product reads; do not misuse it to prevent Free-tier sleep.

## Optional due-work scheduler (Supabase Cron)

A single SQL job checks for work each minute *inside the existing database*, even while Render is asleep. It sends an HTTPS POST only when a local-time broadcast cutoff has elapsed with eligible unassigned drops and no existing episode for that station/day, or when a queued/expired episode needs recovery. An online worker heartbeat within 90 seconds suppresses the wake, and a durable operations row limits wake retries to once per three minutes. Empty stations, future cutoffs, finished episodes, and a live worker cause no external traffic. The job does not query or send media, does not bypass consent, and is not a keep-alive ping.

### Prepare without activating a job

1. In the existing **dedicated FREQ Supabase project**, enable Cron (`pg_cron`), `pg_net`, `pgcrypto` in the `extensions` schema, and Vault if not already present. In SQL Editor, verify installed versions and required interfaces (no secrets/records returned):

```sql
select extname, extversion, extnamespace::regnamespace
from pg_extension where extname in ('pg_cron','pg_net','pgcrypto','supabase_vault');
select to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') as http_post,
       to_regprocedure('extensions.hmac(text,text,text)') as hmac,
       to_regclass('vault.decrypted_secrets') as vault_view;
```

   All three interface results must be non-null. See [Cron](https://supabase.com/docs/guides/cron/quickstart), [pg_net documented interface](https://supabase.com/docs/guides/database/extensions/pg_net) and [Vault](https://supabase.com/docs/guides/database/vault). No Edge Function, new database or Render Cron resource is needed. Use current extension versions offered by the dashboard; the installer checks named function signatures rather than guessing an installed version.
2. Review and execute exactly [scripts/sql/supabase-cron.sql](../scripts/sql/supabase-cron.sql) in SQL Editor as the dedicated project's administrator. It installs three private invoker functions with explicit revoked client execute grants; it creates no new FREQ tables, secrets, job or user data and does not change the schema migration ledger. **Do not run the wake function yet.** If an interface check or schema is wrong, the install fails and can be reviewed without touching recordings.
3. Generate one fresh 32-byte random secret (64 lowercase hexadecimal characters). For example, on an owner's private Mac terminal, `openssl rand -hex 32 | tr -d '\n' | pbcopy` copies it without printing. In Supabase Vault's dashboard UI create exactly these two named values:

   - `freq_scheduler_url`: the exact existing HTTPS Render service URL followed by `/internal/scheduler/wake` (for the current service, `https://freq-gjhq.onrender.com/internal/scheduler/wake`).
   - `freq_scheduler_secret`: the new private value, entered manually through Vault UI. Do not place the secret in SQL Editor history, a migration, Git, a screenshot or a chat.

4. In Render's existing service, add a **separate runtime Secret File** named `freq-scheduler.key` containing only the same value (one optional trailing newline). Do not open or modify `freq-runtime.env` and do not use ordinary Docker environment variables or build arguments. The new launcher reads `/etc/secrets/freq-scheduler.key` at runtime, validates its format, and ignores any inherited `FREQ_SCHEDULER_SECRET`. Missing file disables the endpoint; a malformed file refuses startup. The file is gitignored and excluded by the Docker allowlist. Keep secrets out of logs and the browser.
5. Commit/push the reviewed server update, then **Manual Deploy → Deploy latest commit** on the same Free service. The current static UI is unchanged. Check the new deployment's health normally once, then confirm the endpoint rejects a one-off unsigned test without any work:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'X-Freq: 1' -H 'Content-Type: application/json' -d '{}' \
  https://freq-gjhq.onrender.com/internal/scheduler/wake
```

   Expect **403** after the correct deployment and separate secret file are loaded. A 404 means the new path or secret is missing, and a cold-start 5xx means wait for normal startup. Never include the secret in this command.

### Activate the single job only after deployment

```sql
select cron.schedule('freq-due-broadcast-wake-v1', '* * * * *',
                     'select freq.cron_wake_due();');
select jobid, jobname, schedule, active
from cron.job where jobname='freq-due-broadcast-wake-v1';
```

Expect exactly one active job. This is a SQL job, not an unconditional Cron HTTP request. To inspect without waking Render, `select freq.cron_has_due(now());` returns only a boolean. Cron's job-run records show SQL success, not HTTP completion or a ready episode; `pg_net` is asynchronous. Use the existing job history and private `net._http_response` status/timed_out fields (never display queued headers or secrets) to distinguish delivery from cold-start/network failure. Use FREQ's actual episode status for product evidence. Review accumulated Cron history for this job against the Free database size; remove only its old completed diagnostic rows if separately needed.

The outbound request uses a timestamp and operation-specific HMAC-SHA256 signature, not the Vault secret or a Supabase API key. The API verifies the signature (up to five minutes old, at most 30 seconds ahead), requires the fixed empty payload and ordinary FREQ request boundary, consumes a signed timestamp transactionally, and uses the same station-locked, unique-day enqueue function as the worker. It never calls Sarvam, starts another worker, processes media or resets attempts. A 120-second asynchronous HTTP timeout allows for a normal Render cold start; a failed/lost network request is retried by a later Cron tick only while real due work remains and the worker is stale. A longer spin-up, service suspension, Supabase's Free project pause, network failure, or exhausted quotas can still delay/stop delivery. A worker crash after an already-sent provider request cannot guarantee exactly-once vendor billing, but overlapping Cron requests neither create another episode nor claim the worker lease, and existing attempt/AI-call budgets stay in force. No paid services or artificial uptime traffic are required. [Render Free limits](https://render.com/docs/free), [Supabase Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing) and [Supabase signed-job guidance](https://supabase.com/kb/troubleshooting/how-to-stop-pg_cron-jobs-from-running-on-a-restored-project-or-branch).

**Disable/rotate:** To stop only this job use `select cron.unschedule('freq-due-broadcast-wake-v1');` and verify no row of that name remains. Normal worker scheduling while awake still works. To change/rotate the key, stop this job, update the two private copies in Vault and Render's separate Secret File, deploy, and re-enable only after verification. Disable copied jobs and rotate the production key when cloning/restoring the database; no scheduler secret or production URL is seeded by the SQL installer.

## Mobile preview

Open the assigned HTTPS URL in Android Chrome or iOS Safari; the secure context permits the browser microphone after explicit permission. To package a standalone hybrid preview for that same origin, rebuild the existing canonical development hosts:

```sh
FREQ_ORIGIN=https://your-actual-service.onrender.com sh android/build-debug.sh
FREQ_ORIGIN=https://your-actual-service.onrender.com sh ios/build-simulator.sh
```

The Android APK is development-signed and the iOS build is simulator-only. Neither is Expo Go or a signed store distribution; the existing localhost APK cannot reach the remote service without rebuilding its origin. The same web experience is served without an app installation.

## Resource and failure behavior

The Render entrypoint supervises exactly one API and one background worker; if either exits it stops and reaps both process groups so Render can restart the container. It uses an ephemeral per-boot temporary directory, a non-root image user, no copied local database, and private durable Supabase persistence. The Render profile cannot inherit or turn on the fresh-schema migration flag. The low-resource profile caps request concurrency at 8, concurrent upload and playback at 1 each, FFmpeg conversion at 1 per process, FFmpeg threads at 1, two database pool connections per process with no overflow, and the worker's idle polling at five seconds. HTTP access logs are disabled, SQL parameters hidden, and startup failures emit fixed error text. Health checks remain independent of the media response semaphore. Supabase Auth, server-side membership checks, consent and private object access remain mandatory. These are conservative limits, not a measured performance guarantee on Render. For real public use larger traffic requires tested rate/abuse limits, retention controls and sufficient always-on compute.


## Phase 6G optional Cowork editorial review

Schema remains **v6**. Normal Archive → Editorial review has no service credential requirement. Only the station owner can prepare an unpublished review packet after confirming permission from each author and removing identifiers. FREQ reads no stored recordings, captions, private replies or family profile; use only the bounded pasted text. Copy it into your own reviewed private [Indus Cowork workspace](https://indus.sarvam.ai/indus) only after confirming it has no tools, connectors, knowledge, schedules or external actions; then paste the returned plain JSON into FREQ. If you cannot verify that workspace, use the fictional example only or review your draft locally. The matching digest, schema and evidence validation are not proof that a pasted answer was generated by Cowork or is accurate. Results are advisory and not saved, edited or published. See [pricing](https://www.sarvam.ai/indus-cowork/plans) and [retention](https://docs.sarvam.ai/api/platform/data-retention): retention may be indefinite; even a local copy does not authorize external disclosure.

### Optional fictional CLI gate — disabled in the default image

The official [Sarvam CLI commands](https://docs.sarvam.ai/managed-agents/cli/commands) explicitly support running agents created in the Cowork app. That is not a claim that Managed Agents are Cowork. The reviewed package was `@sarvam/cli@0.2.0` (MIT); it was inspected only, not installed or run. Entitlement to an owned private **Cowork-created** agent is separate; paid tiers and existing API credits cannot be assumed to enable it. No account was created, plan purchased or CLI provisioned by FREQ.

An operator must independently approve plan, potential costs, retention and a dedicated private Cowork agent explicitly restricted to editorial QA, with no tools, web, plugins, external connectors, knowledge, files, actions, schedules or subagents. Cowork updates are immediately live, not pinned drafts, so inspect changes before enabling this test. Review the official CLI binary/dependencies and install a standalone executable privately; the standard Render Docker image intentionally does **not** include it. Only a fixed fictional English garden packet can reach the adapter, even if roles or settings change. The adapter requests the official exact-host GET metadata/settings; rejects other agent types, non-owned/non-user-scoped agents, missing policy information, non-empty warnings or a changed policy fingerprint. It requires `tool_choice=none`, all seven built-in tools false, default deny with no exceptions, max turns 1, tool calls at most 1, max tokens per turn ≤8000 and output ≤1600. Independently review all other settings as well. Contract/availability on an actual Cowork account and tool enforcement have not been live-tested; the gate fails closed when unsupported. The settings check and run are not atomic.

Optional values are exclusively runtime-only (in the existing Render secret file **only after separate operational approval**, never in source/build logs/client):

```
FREQ_COWORK_ENABLED=1
SARVAM_COWORK_API_KEY=<independently approved dedicated credential>
SARVAM_COWORK_AGENT_ID=<owned, private Cowork-created agent>
FREQ_COWORK_CLI_PATH=<absolute verified executable path>
FREQ_COWORK_CLI_SHA256=<sha256 of reviewed executable>
FREQ_COWORK_SETTINGS_SHA256=<sha256 of UTF-8 canonical settings JSON>
```

Canonical settings JSON here means exactly Python `json.dumps(settings, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)`. Use only the `settings` object of the documented settings response, no credential-bearing output. A reviewed digest is not a substitute for human review. The CLI uses a clean temporary home, fixed host, no existing session, explicit one-time owner click, bounded JSONL and 35-second CLI deadline; at most one local active execution, two grants per account/four globally per UTC day. Request replays are rejected; uncertain completion, approvals, tool events, output mismatch or deadline are not retried automatically. Disabling the runtime flag leaves the private manual handoff usable; a locally interrupted turn does not guarantee remote cancellation or zero cost.

No remote Cowork call or production configuration was made. Verify a separately approved fictional turn before advertising live support. No actual family text is transmitted by the CLI path.
