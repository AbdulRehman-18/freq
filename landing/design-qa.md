# Landing page design QA

**Final result: passed.** Tested the actual standalone page on a local loopback
server with Chromium, not the app's hosted environment.

## Visual review

The supplied editorial reference informed the warm, nearly white canvas,
centered serif headline and navigation, generous product screenshot gallery,
three-column visual feature grid, tabbed walkthrough, upright iPhone-style presentation and simple final call to action. The landing page is an original
FREQ. adaptation, not a copy of the reference's product or branding.

Screenshots are genuine captures of approved app revision `cca041a` in an
isolated fictional station. The original dark radio, dial, physical cassette
and flat tab design remain visible; the screenshots are not redrawn or
synthetic concept mockups. The landing view was inspected full-page and at
normal viewport size. No private information or real user recordings were
used.

| Width | Content width | Feature grid | Interactive hit size |
| ---: | ---: | ---: | --- |
| 1440 px | 1440 px | 3 columns | ≥44 px high |
| 768 px | 768 px | 3 columns | ≥44 px high |
| 390 px | 390 px | 1 column | ≥44 × 44 px |
| 320 px | 320 px | 1 column | ≥44 × 44 px |

Visual and interaction refinements included better tablet card widths,
responsive product screenshots, explicit captions for real fixture content,
44px mobile navigation and tour targets, keyboard tab semantics and
reduced-motion support. All four final captures have zero horizontal overflow.

## Actual verification

- All five gallery selections and five product-tour panels load actual local
  images and change their corresponding text in every tested viewport.
- Arrow keys and Home/End move selected tabs; active tab state is exposed.
- Mobile menu opens, links to the sections, closes on selection and on Escape.
- Technology disclosure expands and collapses.
- Primary CTA links to the exact existing FREQ. hosted URL; GitHub link points
  to the existing source repository. No external navigation or deployment was
  performed during the test.
- Real 180ms image transitions verified; reduced-motion mode disables them.
- All local image files decoded, no browser page errors, failed local requests
  or attempted external resource loads.
- The synthetic app fixture and earlier temporary QA servers were stopped. The user-authorized 127.0.0.1:4173 landing preview remains running.

Test limitations: browser emulation is not physical-device testing. No new
Sarvam requests, microphone use, hosted account tests or deployment were
performed. The page documents the distinction between actual integration code,
fixture-tested optional features and previously live-tested core APIs.

## iPhone-frame revision

All large product previews (hero carousel, walkthrough and alternating product stories) now
use upright, straight-on illustrative iPhone-style housings in restrained
silver graphite. The three-device hero displays a single primary phone on
mobile. The same authentic v8 screen contents were captured at 390×782,
with a decorative 46px status bar and 16px home area outside the app image.
The app area and total display ratios were measured in Chromium at all four
widths (390:782 and 390:844 respectively); no app content was warped, redrawn,
or overlaid by status chrome. The phone displays are marketing mockups, not
claims of native store deployment. All responsive, interaction, animation,
keyboard and no-external-load checks were rerun successfully.

## Final editorial and sticky-navigation revision

The selected Fabric-inspired reference supplied the airy floating artifact hero,
editorial hierarchy and restrained storytelling. Only genuine FREQ. detail
crops are used for the four floating visual fragments; all phone frames remain
upright. The repetitive feature grid and secondary phone lineup were reduced to
three focused feature highlights and alternating archive, interactive tour and
caption stories.

A floating compact header remains sticky through the whole document. Browser
checks at 1440, 768, 390 and 320 px confirmed it stays visible at top, midpoint
and bottom, and the Privacy anchor lands below the header; mobile menu closes
on selection and Escape. Below-fold product media reveal once with a 320 ms
opacity/translate animation. The actual animation and the 180 ms tab image
transition were observed in the browser; reduced motion disables both. Content
is visible without animation or JavaScript, and selected tab screens load
eagerly.

The final mounted FastAPI landing route was separately gated: /landing redirects
to /landing/, 19 exact public files are allowlisted, documentation and arbitrary
paths are denied, and existing / and signed-out API protections are unchanged.
Eleven focused offline backend/Render tests passed. The hosted Docker image was
not built because the local Docker daemon was unavailable; no deployment occurred.
