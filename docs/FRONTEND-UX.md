# Frontend experience and lifecycle

The approved FREQ. instrument, italic wordmark, physical dial and keys, cassette, audio and language features are retained. The editorial account redesign deliberately leaves hardware geometry untouched. The frontend still uses Expo Exact's web contract, ordinary TypeScript, CSS and the existing Three.js renderer; there is no new component or animation dependency.

## User experience

- First paint is a black, render-blocking shell with the exact vector wordmark, revealed over 365 ms with a restrained three-keyframe clip/transform/opacity animation. It is interruptible by real readiness and skipped with reduced motion. There is no arbitrary splash timer: the radio remains hidden until the server's authenticated state is successfully loaded. Failed configuration/connection has a useful retry.
- Hosted sign-in uses the existing Supabase email-link flow, with persistent inbox instructions, genuine request errors, a resend cooldown, and optional verification-code entry when the email template includes a code. New listeners create a station or accept a private, prefilled invitation and choose their display name. New hosted invitation redemption requires their visible Join action.
- First-time hosted listeners see three editorial introduction screens: voice drops, a shared daily radio broadcast, and private replies. The overlapping illustrated voice-note cards are original DOM compositions using the existing explicitly fictional portraits, with swipe, Next, Previous, dots and Skip. There is no autoplay, microphone request or account creation until the actual sign-in action. The same fictional tour can be reopened from Profile → Quick guide without signing out. Returning and invited listeners retain the direct path into their intended account or station.
- Station settings retain the physical frequency display and actual controls. Editorial headings, warm ivory primary actions, a deliberately dark, compact field/list system and the visible Save action are coherent with the new login/creation flow. The invitation card shows genuine 24-hour/five-member constraints; all underlying invitation actions remain unchanged. Account and invite views preserve the existing server actions. Local demo sign-out explicitly warns that this browser's access key is unrecoverable; hosted sign-out uses Supabase's device-local sign-out. Account-specific audio URLs, dialogs, station/resume references and access keys are cleared, without deleting the family's remote records or reloading the entire page.
- Press feedback is short; sheet entrances use transform/opacity around 285 ms, exits about 200 ms, and a grip supports direct pointer drag with distance/velocity dismissal. Closing transitions can be superseded and never wait for obsolete timers. Back, Escape, focus restoration, native dialog semantics and reduced motion remain available. No decorative loop or heavyweight motion library is added.
- Playback position is restored only for the same returned account, station and extant episode; audio never autoplays on restore. Backgrounding pauses private playback and stops the microphone, retaining an unshared preview where supported. The Android host and iOS host send only the fixed lifecycle event from their trusted origin, not a general-purpose native bridge.

## App packaging

The native iOS and Android development hosts remain hybrid WebViews around the same trusted Exact web app. The F-shaped launcher icon uses the approved original letterform with the existing orange accent; the vector favicon and native-size icon pipeline are original. Platform launch surfaces are black and the app naturally proceeds as soon as the network state loads. App closing is the operating system's native transition, not a fake web animation.

- `sh ios/build-simulator.sh` creates the existing simulator-only app with bundle ID `fm.freq.family.hybrid.dev`; no distribution signing.
- `sh android/build-debug.sh` creates the existing development APK under `android/build/`. USB localhost preview requires appropriate `adb reverse` setup; a physical Wi-Fi device needs a trusted HTTPS deployment, not the Mac's loopback address.
- A real hosted email link needs the deployed origin in Supabase's redirect allowlist. For standalone WebViews, browser and app storage are separate; a verification-code email template or a separately configured and tested universal-link/app-link callback is needed for a fully native return. No remote auth configuration change or actual email dispatch was made by this UX pass. No claim of App Store compliance or hosted account-deletion workflow is made.

## Privacy of previews

All public/demo proof uses fictional family names, unidentifiable synthetic voices, synthetic email addresses, and UTC. User-specific station names, audio, profile and time-zone settings are never included in public screenshots. Existing station preferences are deliberately not rewritten by a demo change.

## Verification

On disposable, credential-free local synthetic data:
- TypeScript typecheck and Exact web contract check/build succeeded.
- All 17 Playwright tests passed (11 existing radio/hardware/foley/language tests and 6 UX cases). The final runner used a 25-second assertion allowance for cold synthetic demo audio setup, leaving the preexisting language test unchanged. Hosted OTP/invitation transport was explicitly mocked on localhost. Existing actual local recording, private reply, invitation, broadcast, WebGL/fallback, language selection and security-related flows ran against the real local fixture server.
- 17 Python backend/Render regression tests passed. No live Sarvam, email, hosted Supabase mutation or external service request was made.
- Actual browser captures inspected at 390 px, 320 px and 1440 px. The first frame was checked with the JavaScript bundle deliberately delayed; the radio was hidden before authorized state and the actual animation duration/keyframes were verified. Onboarding swipe/back/next/skip, first-run persistence, guide replay, reduced motion, and the invite/create flows were verified through real entry points. Verified keyboard/back and drag, offline retry, sign-out, resume without autoplay, and no desktop clipping of the broadcast title.

Native runtime evidence is separate from browser and mock evidence; the project has no physical-device or store-distribution certification.
