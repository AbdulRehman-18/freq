# Native client readiness

FREQ's mobile clients are lightweight **hybrid** hosts. They load the same approved Exact interface and FastAPI service; they are not an Expo Go bundle or a pure native Exact rendering of the radio. Source, local build output, and installed applications are separate.

## Trust and sign-in

- Build with one exact trusted origin: HTTPS for a hosted app, or an explicit simulator / USB-loopback development address. Navigation and microphone grants compare scheme, host and effective port. No generic native bridge, arbitrary file access, camera, geolocation or cleartext production origin is enabled. TLS failures are never bypassed.
- Safari/Chrome and the installed hybrid apps do **not** share authentication storage. A magic link opened by a mail client signs into the browser it opens, not an already running FREQ WebView. The supported hybrid sign-in handoff is email OTP: request sign-in inside FREQ, enter the one-time code from the email into that same app. This requires the dedicated Supabase project's Magic Link and Confirm Signup email templates to provide `{{ .Token }}`, with the exact public HTTPS Site URL and permitted redirect origin configured. Do not use the public website URL as an unverified custom-scheme token handoff or paste a bearer token into the app. Browser-only link sign-in remains supported. See [Supabase email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless) and [redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls). No dashboard template changes or email deliveries were performed in Phase 3.
- For OTP delivery, open Authentication → Email Templates in the dedicated Supabase project. New or still-unconfirmed users receive **Confirm sign up** while returning users receive **Magic link**; configure both templates to include `{{ .Token }}` (for example, a paragraph with “Your FREQ sign-in code” and the token). Keep the exact HTTPS redirect settings for link-based sign-in. The app's code field already calls `verifyOtp` with the email and `type: "email"`; it cannot cause the default mail template to contain a code. On Supabase Free projects created on/after 3 June 2026, the built-in email service locks template customization. Configure a custom SMTP sender or Send Email hook before changing templates; no paid upgrade is required solely if an approved custom sender is available. See [email template requirements](https://supabase.com/docs/guides/auth/auth-email-templates) and [OTP sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless). The dedicated hosted project has now been configured with a custom SMTP sender and token-only sign-up and sign-in templates, and one delivery was verified by the owner on 26 Dec 2026. The sign-in UI therefore asks for the code first. It enables OS one-time-code autofill and ordinary input/paste; when explicit clipboard reading is supported, Paste code only fills a valid numeric code and never automatically submits it. If access is denied, ordinary paste or manual entry still works. Legacy browser-link handling remains in the auth SDK. No new email was sent or sender/credential setting changed to test this UI update.
- Family invitation URLs can open in the web browser; in the installed app paste the same trusted-origin invitation URL or code into Join station. The signed-in member must explicitly confirm a hosted join. Never auto-accept invitations or import browser cookies.
- Signed distribution plus verified Universal Links / Android App Links is future work; it needs app identity and domain association, not a permissive custom URL scheme.

## Capture and playback lifecycle

Record remains an explicit gesture. Permission prompts may temporarily interrupt the Activity; an actual departure cancels the pending capture. A late result from an abandoned request releases its own tracks and cannot change a newer recording. Background, unexpected capture loss and output disconnect stop capture; a valid recorded portion remains an unsent preview. Recording is never uploaded or restarted automatically.

Playback pauses on lifecycle interruption rather than continuing privately through the speaker. Received media remains protected. Returning to the app restores state/position where possible but requires another explicit Play. Native hosts do not create a second competing audio session/focus owner; WebKit/Android WebView manage their media playback. iOS additionally observes audio-session interruption and output route disconnect and requests native microphone termination and media pause; Android observes the becoming-noisy route broadcast and dispatches the same trusted lifecycle event. On Android the OS permission callback is not reassigned after cancellation; the original request must finish and the Activity must be foreground before a grant. Neither host grants camera access. If the renderer fails, the retry UI hides stale content from view and accessibility.

References: [Apple audio route changes](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes), [Apple interruptions](https://developer.apple.com/documentation/avfaudio/avaudiosession/interruptionnotification), [WKWebView microphone control](https://developer.apple.com/documentation/webkit/wkwebview/setmicrophonecapturestate(_:completionhandler:)), [Android audio output](https://developer.android.com/media/platform/output).

## Family letters photo selection

The Phase 6D Document AI scan is verified in the shared web client using a synthetic Chromium file input and mocked provider. Use the hosted site in a mobile browser for photo selection. The existing Android hybrid deliberately disables arbitrary file/content URL access and does not implement `WebChromeClient.onShowFileChooser`; [Android's default cancels file requests](https://developer.android.com/reference/android/webkit/WebChromeClient#onShowFileChooser(android.webkit.WebView,%20android.webkit.ValueCallback%3Candroid.net.Uri[]%3E,%20android.webkit.WebChromeClient.FileChooserParams)). A separate native gate must add a user-initiated one-image system picker, validate its scoped read URI and MIME/size, and verify cancellation, rotation, backgrounding and actual JPEG/PNG selection/upload on a physical Android device. Do not enable broad file access, filesystem paths, storage permissions or a generic JS bridge. iOS WKWebView physical photo selection is also unverified. No native binary or permission settings changed in this checkpoint; manual letters remain available without file selection.

## Build and physical test checklist

Use the existing scripts from the repository root. They overwrite their single ignored canonical build outputs; do not make project copies. Building does not install, launch or transfer an app, and does not include server secrets.

```sh
# iOS Simulator; local server must already be running.
FREQ_ORIGIN=http://127.0.0.1:8000 sh ios/build-simulator.sh
# Install/launch only on an explicitly chosen, authorized simulator.
xcrun simctl install booted ios/build/FREQ.app
xcrun simctl launch booted fm.freq.family.hybrid.dev

# Android debug package for a configured and verified hosted HTTPS origin.
FREQ_ORIGIN=https://your-approved-host sh android/build-debug.sh
# Install ONLY on your selected device.
adb -s YOUR_DEVICE_SERIAL install -r android/build/FREQ-debug.apk
```

For Android USB-only local development, use `FREQ_ORIGIN=http://localhost:8000` and `adb -s YOUR_DEVICE_SERIAL reverse tcp:8000 tcp:8000`. LAN HTTP is not a safe microphone origin. The iOS build script is simulator-only; a physical iPhone must use the HTTPS website in Safari or a separately signed/provisioned iOS device build. No App Store or Play Store distribution was attempted. For Android use a current System WebView; the signed debug build targets API 36 and supports API 26+.

Before claiming device-ready, exercise the actual physical phone(s) against the matching latest hosted release using authorized fictional test participants:

| Gate | Expected observable result |
| --- | --- |
| First launch / offline / retry | No private data before authorization; no stale page exposed after transport or renderer failure. |
| OTP and app switching | Request a code in the app, open mail, return, enter code; session restores after suspend/launch. Browser magic link does not silently transfer a session. |
| Invite handoff | Paste link/code, see invitation, approve join once. Invalid/expired/revoked link is rejected. |
| Microphone | Deny, retry, allow; deny while backgrounding; never record after leaving before the permission response, camera denied. Record ten seconds, stop, preview, discard. No accidental upload. |
| Playback and route changes | Actually hear a test episode; unplug headphones, lock/unlock and switch apps. Capture/output stop safely; no automatic restart. Check a real incoming interruption and permission behavior. |
| Real account lifetime | Verify new station creation, consent-off upload, one manual broadcast, second-member access/private reply, archive and logout. Explicitly authorize any provider calls or actual email sends. |
| Family letter photo | Select one fictional JPEG/PNG using the OS picker, cancel safely, verify nothing leaves before explicit consent, review text privately and revoke sharing. Android hybrid picker and iOS physical selection are pending. |
| Packaging | Validate exact HTTPS origin, signatures, version, safe areas and keyboard on multiple devices; no signing secrets in repo. |

Browser fixture tests prove the shared client's behavior; SDK compilation and package signature checks are not proof of device microphone permission, route notifications, real external email delivery, or physical audio focus. In particular, mobile OS interruption/focus behavior must be checked on hardware; do not promise that a generic Android WebView focus event maps to a specific phone's behavior.
