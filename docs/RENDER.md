# Render Free: FREQ hosted preview

One Docker web service, one FastAPI process, one episode worker in the same container. Singapore is close to the existing Supabase project region. No new Render Postgres, paid worker, persistent disk, custom domain or cron resource is required.

Render Free provides 0.1 CPU and 512 MB RAM. It sleeps after 15 minutes without inbound traffic and generally takes about a minute to wake. The worker sleeps along with the server: nightly broadcasts are **best-effort when the service is awake**, not an always-on schedule. The durable database and audio remain in Supabase. An interrupted episode lease is renewed in five-minute increments; a crashed attempt can be reclaimed after its current lease expires. Manual Broadcast Now and a small number of short recordings are the recommended demo workflow. Do not use artificial keep-awake traffic. Check the workspace's free-hour, build-minute and bandwidth allowances and set a no-paid-overage/spend limit where the account supports it before launch. Do not add payment or upgrade without owner approval. This is a limited hosted preview, not capacity-tested production hosting.

Official references: [Free instances](https://render.com/docs/free), [compute plans](https://render.com/docs/compute-plans), [Docker](https://render.com/docs/docker), [secret files](https://render.com/docs/configure-environment-variables#secret-files), [web service ports](https://render.com/docs/web-services).

## Release preparation

The checked-in `dist/` consists only of two generated HTML documents and content-fingerprinted browser JavaScript and critical CSS bundles. This avoids rebuilding the pinned large Rust/Exact toolchain on Render and ensures that a fresh Git clone contains the actual reviewed client. `radio/assets/` supplies the licensed fonts and three separate fictional-avatar illustrations; the 3D hardware is created by the bundled source code, not bitmap assets. The prior reference crop directory is excluded from Git and the Docker context. Local media, app binaries, debug keys, caches, `.env*` and `freq-runtime.env` are excluded from Git and the Docker context.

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
4. The dedicated FREQ schema v2 must already exist and have all 12 expected tables with RLS enabled and no direct client grants. Normal hosted startup now verifies this state without changing schema or grants. An absent or unexpected namespace fails closed; operator migration is separate and requires explicit approval. Deploy the reviewed commit. Once Render assigns its real HTTPS `*.onrender.com` URL, verify that `/healthz` responds with `status: ok`, schema version 2 and worker online/recent (busy long episodes may temporarily age the worker timestamp), `/` renders the current fingerprinted client, and `/config` contains only the mode, AI-configuration capability, Supabase public project URL and publishable key (no server secret). The explicit `PUBLIC_ORIGIN` used inside FREQ is derived from Render's trusted `RENDER_EXTERNAL_URL` runtime setting, **never** from request headers. A manually specified `PUBLIC_ORIGIN` must match that exact assigned HTTPS origin. This profile intentionally rejects a custom domain until explicitly configured.
5. In the dedicated Supabase project's Auth URL Configuration, use the assigned exact HTTPS service origin as the Site URL and exact allowed redirect URL. The browser's magic-link request returns to `location.origin`; avoid wildcard/loopback redirects for hosted use. **Public signup requires an actual email delivery configuration.** Supabase's built-in mailer accepts only project-team recipients and limits email sends to two per hour. Set up an owner-approved transactional SMTP provider or Send Email hook, verify the sending domain and provider limits, and retain rate/abuse controls before inviting anyone outside the team. Do not claim general family signup works merely because the Auth settings endpoint reports email enabled. Keep the standard magic-link template; if six-digit email-code entry is needed (especially when the link opens in another browser), configure the supported OTP template with the chosen email provider, then explicitly test the owner-approved recipient. On a cross-browser return, reopen the private invitation in that browser or paste its code while signed in. Existing bucket and schema are already configured; do not reset or create another database. See [SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp), [passwordless Auth](https://supabase.com/docs/guides/auth/auth-email-passwordless), and [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
6. Verify with a disposable authorized owner/member/outsider flow: sign-in, invitation, a short fictional voice drop, playback, archive, private reply, denial for an uninvited account, deletion and retry after restart. Separately check worker/Render resource metrics using small test clips. Do not run another schema-creation smoke against a live user namespace. The explicitly authorized pre-launch `scripts/hosted-smoke.py --verify-empty-existing` harness additionally refuses any nonempty dedicated application namespace, uses only confirmed fictional Auth identities and exact fixture-owned media, disables Sarvam, and never starts the global scheduler. Its exact project-reference and opt-in environment gates remain mandatory. It is not a public email or browser/Render test. The existing backend has already passed a real Supabase synthetic isolation and private-object roundtrip; the actual Render cold-start, public HTTPS, email delivery and resource measurements are not proven until this deploy is exercised.

## Mobile preview

Open the assigned HTTPS URL in Android Chrome or iOS Safari; the secure context permits the browser microphone after explicit permission. To package a standalone hybrid preview for that same origin, rebuild the existing canonical development hosts:

```sh
FREQ_ORIGIN=https://your-actual-service.onrender.com sh android/build-debug.sh
FREQ_ORIGIN=https://your-actual-service.onrender.com sh ios/build-simulator.sh
```

The Android APK is development-signed and the iOS build is simulator-only. Neither is Expo Go or a signed store distribution; the existing localhost APK cannot reach the remote service without rebuilding its origin. The same web experience is served without an app installation.

## Resource and failure behavior

The Render entrypoint supervises exactly one API and one background worker; if either exits it stops and reaps both process groups so Render can restart the container. It uses an ephemeral per-boot temporary directory, a non-root image user, no copied local database, and private durable Supabase persistence. The Render profile cannot inherit or turn on the fresh-schema migration flag. The low-resource profile caps request concurrency at 8, concurrent upload and playback at 1 each, FFmpeg conversion at 1 per process, FFmpeg threads at 1, two database pool connections per process with no overflow, and the worker's idle polling at five seconds. HTTP access logs are disabled, SQL parameters hidden, and startup failures emit fixed error text. Health checks remain independent of the media response semaphore. Supabase Auth, server-side membership checks, consent and private object access remain mandatory. These are conservative limits, not a measured performance guarantee on Render. For real public use larger traffic requires tested rate/abuse limits, retention controls and sufficient always-on compute.
