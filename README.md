# FREQ.

A private family radio station built with [Expo Exact](https://github.com/expo/exact/tree/e847056f08953b9848944a4e9662119c3f382dab), FastAPI and FFmpeg.

## Run locally

Install Git, Rustup, Bun, uv, Node and FFmpeg with libmp3lame. Run from this directory.

```sh
sh setup.sh
sh dev.sh
```

Open [the radio](http://127.0.0.1:8000). Stop it with Ctrl+C. Use the same hostname for both listeners. Each new browser profile gets its own SQLite demo identity with a fictional station and two synthetic English recordings. The browser stores the only local access key. Do not use real family data in demo mode.

The setup script builds the pinned Exact CLI from source. Allow several minutes and approximately 10 GB for the Rust build. Set EXACT_HOME to reuse an existing checkout. This workspace has an ignored .exact-home file for the temporary checkout used during development. If that checkout expires, rerun setup. The web build runs Exact's web checker and static publisher. Run `sh build.sh` and reload after changing the faceplate or script.

## Walkthrough

1. Press Play and open captions. Skip to the next recording or drag the timeline. The dial switches stations once you've joined more than one.
2. Create an invite and paste the full link into a private browser window. Choose a distinct display name from the profile circle in each window.
3. Press REC, start recording, stop and preview. Choose whether Sarvam may process the clip. Only Share with station uploads it.
4. In the host window, choose Broadcast now. The first daily job claims queued clips in submission order. Later recordings wait until the next local date. The worker checks the station time every minute when idle.
5. Play the episode from the other account, press Reply during the speaker's segment and send a private recording. Reopen Inbox on the speaker's account after the next refresh. The time link returns to the original moment.
6. Eject opens earlier cassettes. The settings icon opens station settings for owners and recordings for members. Deleting a recording removes linked replies and withdraws the episode until rebuilt. Already downloaded audio cannot be recalled.

## Architecture

- `radio/app.contract` and `radio/app.json` are the sole client entry point. Exact compiles the routes, radio structure, controls and panel targets. Its web head loads a bundled TypeScript adapter from `web.ts`. This adapter owns live state, browser MediaRecorder, the level meter, playback, dialogs, authentication and API calls. Keeping the Contract tree static avoids two runtimes rewriting the same controls. `radio.css` provides the responsive 2D faceplate and reduced-motion mode. There is no React or Next.js client.
- `api.py` creates the database schema, verifies users, enforces membership, digests expiring invitations and checks reply participants. Original and normalized audio remain private. Clients fetch authenticated audio into temporary blob URLs. No public or signed object URLs are issued. The entire selected episode downloads for playback.
- `worker.py` uses the episode row as the daily job and lease. FFmpeg normalizes audio and makes a single MP3 with segment timings. Immutable clip IDs key cached captions. Deletion increments the episode revision so a stale render cannot publish. Failed object cleanup is retried by the worker.
- With SARVAM_API_KEY, only opted-in drops use Saaras v4, Translate, Sarvam 105B and Bulbul v3. Model output can select a predefined transition by source ID and index. The app never reads arbitrary model text aloud. Without a key or on provider failure, original speech remains playable and neutral host text appears in captions. Private replies bypass AI. Episode counters track aggregate plays, replies and API attempts.
- UI labels are English. Spoken language, captions and host options include English, Hindi and Kannada. The demo sample captions were supplied with the fictional scripts.

## Hosted configuration

Use a dedicated Supabase project. Enable email magic links with the HTTPS origin allowed as a return URL. Create a private Storage bucket named `freq` with no public read policies. Configure the variables in .env.example in a private .env file for Compose. Use a PostgreSQL connection URL with the `postgresql+psycopg` driver, TLS and a role able to create and own the freq schema. The API enables RLS with no direct client policies. Only the project URL and public anon key are returned to the browser.

```sh
sh build.sh
docker compose up --build
```

Place the loopback port behind HTTPS with request size and rate limits. Run one worker. The image requires hosted credentials. The local development script uses exported environment variables. Keep secrets and media out of source control. Review data retention, abuse controls and storage policies before production use.

## Checks and limits

```sh
.venv/bin/python -m pytest -q
node_modules/.bin/tsc
node_modules/.bin/playwright install chromium
# With the local demo running in another shell
npm test
```

Verified on Apple silicon macOS 26.5.2 with the pinned Exact CLI and Playwright Chromium 161. The static page measured 5 kB before the approximately 275 kB browser bundle and 87 kB of local fonts. Desktop and 390 px layouts were inspected. Two isolated browser sessions exercised joining, playback, segment skipping, captions, upload, manual generation, replies, inbox, deletion and archive access. A simulated microphone covered denial, retry, 15 seconds of capture, playback and discard.

Backend tests exercise authorization, revocation, retries, idempotency, late clips, consent, provider timeouts, daily scheduling and deletion during rendering. Multilingual provider results are mocked. The FastAPI test client currently emits a Starlette deprecation warning about httpx.

Physical microphones, iOS Safari, Android Chrome, interruption recovery, device frame rates, native packaging, live Supabase, Sarvam, Docker and HTTPS deployment remain unverified. The user selected Exact even with open phone checks. No GLB, synchronized listening, PWA, public deployment or hackathon submission is included.
