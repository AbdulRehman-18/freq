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
4. Phase 6D requires the dedicated FREQ schema v5 with all 15 expected RLS-enabled tables and no direct client grants. Apply the [reviewed sequential operator migrations](#phase-6d-family-letters-migration) immediately before deploying the matching release. Normal hosted startup now verifies this state without changing schema or grants. An absent or unexpected namespace fails closed; operator migration is separate and requires explicit approval. Deploy the reviewed commit. Once Render assigns its real HTTPS `*.onrender.com` URL, verify that `/healthz` responds with `status: ok`, schema version 5 and worker online/recent (busy long episodes may temporarily age the worker timestamp), `/` renders the current fingerprinted client, and `/config` contains only the mode, AI-configuration capability, Supabase public project URL and publishable key (no server secret). The explicit `PUBLIC_ORIGIN` used inside FREQ is derived from Render's trusted `RENDER_EXTERNAL_URL` runtime setting, **never** from request headers. A manually specified `PUBLIC_ORIGIN` must match that exact assigned HTTPS origin. This profile intentionally rejects a custom domain until explicitly configured.
5. In the dedicated Supabase project's Auth URL Configuration, use the assigned exact HTTPS service origin as the Site URL and exact allowed redirect URL. The browser's magic-link request returns to `location.origin`; avoid wildcard/loopback redirects for hosted use. **Public signup requires an actual email delivery configuration.** Supabase's built-in mailer accepts only project-team recipients and limits email sends to two per hour. Set up an owner-approved transactional SMTP provider or Send Email hook, verify the sending domain and provider limits, and retain rate/abuse controls before inviting anyone outside the team. Do not claim general family signup works merely because the Auth settings endpoint reports email enabled. The current FREQ UI uses code-first sign-in. With approved custom SMTP, configure both **Confirm sign up** and **Magic link / OTP** templates using only `{{ .Token }}` for the six-digit code; then explicitly test an owner-approved recipient. The legacy browser-link handler remains supported. On a cross-browser return, reopen the private invitation in that browser or paste its code while signed in. Existing bucket and schema are already configured; do not reset or create another database. See [SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp), [passwordless Auth](https://supabase.com/docs/guides/auth/auth-email-passwordless), and [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
6. Verify with a disposable authorized owner/member/outsider flow: sign-in, invitation, a short fictional voice drop, playback, archive, private reply, denial for an uninvited account, deletion and retry after restart. Separately check worker/Render resource metrics using small test clips. Do not run another schema-creation smoke against a live user namespace. The explicitly authorized pre-launch `scripts/hosted-smoke.py --verify-empty-existing` harness additionally refuses any nonempty dedicated application namespace, uses only confirmed fictional Auth identities and exact fixture-owned media, disables Sarvam, and never starts the global scheduler. Its exact project-reference and opt-in environment gates remain mandatory. It is not a public email or browser/Render test. The existing backend has already passed a real Supabase synthetic isolation and private-object roundtrip; the actual Render cold-start, public HTTPS, email delivery and resource measurements are not proven until this deploy is exercised.

## Phase 6A private memory migration

Historical v3 checkpoint only. For the latest v5 release, follow the sequential operator plan in [Phase 6D](#phase-6d-family-letters-migration).

Existing deployed v2 and the new v3 release use strict, different schema manifests. Coordinate them in one maintenance window, while idle: an old binary restarting after migration will refuse v3. Back up the dedicated project through the approved operator process, and commit/push the matching source, test, static and SQL files first.

1. Verify the exact dedicated FREQ Supabase project and healthy v2 release. Review [`scripts/sql/memory-v3.sql`](../scripts/sql/memory-v3.sql) then execute only that file in the project SQL Editor. Its transaction validates the v2 ledger, exact tables, RLS and grants; it adds only private `freq.story_memory` and ledger version 3. No recording is indexed, no API call is made, no other table or Storage policy is changed. Unexpected manifests fail closed; correct v3 is idempotent.
2. Immediately manually deploy the exact matching commit. Verify `/healthz` schema version 3 and recent worker, existing Auth/bucket, and the archive Memory Finder action. If deployment fails, inspect before any rollback; never blindly drop the new table or migration ledger after new permissions exist.
3. Test with an explicitly opted-in fictional captioned recording. Keyword search works without Sarvam. Meaning search and Prism suggestion are explicit user gestures using the existing server-only key, bounded to one request per gesture, no automatic retries. The new adapters have genuine offline contract and browser proof; live credit/hosted verification remains pending. No private replies or automatic backfill.

## Phase 6C private notes migration

Historical v4 checkpoint only. For the latest v5 release, follow the sequential operator plan in [Phase 6D](#phase-6d-family-letters-migration).

The Phase 6C release requires schema v4. The only new persistent table is private `freq.private_notes`; it is RLS-enabled, has no direct client/service-role grants and references the source voice drop with cascade deletion. Hosted startup does not create, migrate or weaken it.

1. Review the exact dedicated FREQ project, schema ledger, backup/rollback plan and current deployed commit. Stop or drain writes during an approved maintenance window. If the project is still at v2, first apply [memory-v3.sql](../scripts/sql/memory-v3.sql); if already v3, skip that earlier migration. Never rerun v3 after v4.
2. Review and execute [private-notes-v4.sql](../scripts/sql/private-notes-v4.sql) in the dedicated project's SQL Editor. This transaction validates the v3/v4 ledger, table manifest, RLS and grants; adds only the private notes table and version 4; and is idempotent on a valid v4. No earlier recording is processed, no note is backfilled, no Sarvam call is made, and no bucket policy is changed. Stop on a failed validation.
3. Immediately deploy the reviewed matching v4 source and generated static release. Verify HTTPS `/healthz` schema version 4, worker and existing service behavior. If deploy fails, investigate or perform the approved operator rollback; never blindly drop notes or ledger rows. The already-installed optional private Realtime triggers continue to exclude notes.
4. Dictate uses the existing server-only Sarvam credential (no new browser or deployment secret). It is explicit per selected author-owned recording (≤30 seconds), with one bounded request and no retries; a provider result must be reviewed and separately saved as a private note. Manual notes work without Sarvam. Verify using authorized fictional accounts and no provider transport first; real live Dictate requires separate request/credit approval.

Local PostgreSQL migration, RLS, author-only API, revocation and guarded synthetic Dictate flow have been tested. The actual hosted v4 migration and new Sarvam endpoint have not been executed in this checkpoint.

## Phase 6D family letters migration

The matching latest release requires schema v5. It adds only private `freq.family_letters` and one station lookup index, with RLS, no direct client/service-role access, and station deletion cascade. New letters are created only by explicit user actions; there is no backfill, photo storage, API call or new Storage policy in this migration.

1. Review and back up the exact dedicated Supabase project through the approved operator process. Verify its existing ledger and stop/drain writes in an approved idle maintenance window. Commit/push the reviewed matching code+dist first. If at v2, apply [memory-v3.sql](../scripts/sql/memory-v3.sql), then [private-notes-v4.sql](../scripts/sql/private-notes-v4.sql), then [family-letters-v5.sql](../scripts/sql/family-letters-v5.sql). If at v3, start at v4; if at v4, apply only v5. The newer scripts refuse unexpected or out-of-order schemas. Do not rerun older migrations after their successor.
2. Review the v5 SQL then execute its one transaction as the dedicated-project administrator. Verify ledger v5 and its 15 expected RLS-enabled server-only tables, no direct client grants, and no changes to the pre-existing private bucket or Cron job. The script is idempotent on valid v5. Stop on any failure; do not drop tables or bypass RLS.
3. Immediately manually deploy the reviewed matching v5 commit; verify HTTPS `/healthz` schema version 5 and recent worker plus existing account, recording, broadcast and letters behavior. **Do not roll back to an old binary expecting v2/v3/v4 after migrating.** Old runtimes fail closed on v5. Roll forward a matching fix or use a separately reviewed restore compatible with the chosen runtime; never delete a migration ledger or existing letter data blindly.
4. Document AI uses the existing server-only Sarvam credential but requires per-photo informed permission. Only one normalized still image (JPEG/PNG ≤4 MB, ≤12 MP) is sent to `POST /doc-ai/v1/job/parse`; original metadata is stripped and the original is not stored in FREQ. The provider documents an eight-day retention window. The actual job is polled only within an authorized active view, capped at 24 status reads and one hour; no automatic resubmission. Original photos cannot be recalled from an already submitted request. Review OCR privately and separately choose whether to share the corrected text. Existing member permissions and deletion protect the private draft; no letter is indexed or added to radio broadcasts. Local tests intercept the provider; any live Document AI test requires separate credit approval. Provider price currently ₹0.50/page excluding GST per the [official overview](https://docs.sarvam.ai/api/api-guides-tutorials/document-ai/overview).
5. Existing optional private Realtime triggers remain unchanged: no letter text or OCR draft is sent over a socket, and letters refresh via their authorized REST panel. Do not alter/recreate working Cron or rotate keys just for v5.

No hosted v5 mutation, live Document AI submission or new billing has been performed in this phase. Local PostgreSQL v5 and real-browser offline fixture verification are separate release evidence. The scan is a web-client feature; the existing Android hybrid has no secure file chooser, and physical iOS selection is unverified. See [native photo-selection gate](NATIVE-CLIENTS.md#family-letters-photo-selection).

## Phase 6B private Realtime (optional)

Use the same dedicated FREQ project after the reviewed v3, v4 or v5 migration and matching release. This is an optional notification transport, not a new data store, worker, public feed or keep-awake service. Without the SQL, the app remains fully functional using foreground REST polling.

1. Verify the dedicated project's Realtime service is available and review its existing `realtime.messages` client policies. The [Supabase private Broadcast](https://supabase.com/docs/guides/realtime/broadcast) and [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization) mechanisms are required. Do not add FREQ tables to any public Realtime publication or grant browser access to the private `freq` schema. Do not overwrite other applications' policies; this installer intentionally refuses unexpected client policies. Disable public channel access only if the dedicated project's owner has reviewed the consequences; FREQ always requests a private channel regardless.
2. Review and execute exactly [scripts/sql/supabase-realtime.sql](../scripts/sql/supabase-realtime.sql) in the dedicated SQL Editor as administrator. The transaction validates schema v3, v4 or v5, existing RLS and Realtime interfaces, installs only its three named `realtime.messages` policies, three functions and eight triggers. It is idempotent, changes no application rows, adds no schema migration version, and requires no new secrets. A committed mutation can send only `{ "type": "refresh" }` to the affected account's private topic; replies notify the intended recipient only. A removed member gets a final revocation hint and no later station refreshes. Delivery is best effort; ordinary notification exceptions are caught instead of failing the underlying mutation.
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
