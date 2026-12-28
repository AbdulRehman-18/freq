# FREQ. — standalone landing page

An editorial, responsive marketing page with the approved v8 FREQ. interface
shown exactly as captured from the isolated fictional demo station. No live
accounts, recordings or provider calls were used. It is separate from the app's
runtime: no build dependencies, backend, trackers or new settings. All screenshots,
typefaces and brand assets are local; the two external destinations are the
existing live application and GitHub repository.

## Preview

From the repository root:

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory landing
```

Open http://127.0.0.1:4173/ and Ctrl+C to stop the server. The landing page can
also be hosted as static files when separately approved. The hosted container serves the allowlisted public resources at `/landing/`;
`/` remains the authenticated radio app. The app CTA links to the existing
hosted app. This route is available only after the matching release is deployed.

## Asset provenance

Screenshots were captured from the approved v8 static revision `cca041a`,
`radio.b6d6fe6ef65f.js`, using a private local SQLite demo fixture in a
browser at 390×782 for the phone frames. A decorative 46px status area and 16px home area produce the 390×844 display proportion without stretching the captured app content. Fictional sample accounts and existing
synthetic voices only; no real family data. Detail images are crops of those
same screenshots. Wordmark geometry and favicon are from the original
FREQ. application. Inter font assets are copied from the app with their
license included. No generated device art substitutes for working UI.

The page does not claim that all provider-dependent integrations are enabled
or verified live. The screenshots use AI-off demo mode.
