# Karaoke Deck

Karaoke Deck is an archived proof of concept for a dependency-free, browser-only
karaoke night controller.

**The product died on YouTube embed restrictions, but the browser-window
transport is still useful:** the app syncs a stage tab and controller tab with
`localStorage`, `BroadcastChannel`, and `storage` events — no backend, websocket
server, build step, or runtime dependency required. See
`docs/architecture.md` for the transport breakdown.

The prototype works as a local static web app: open one browser tab as the
stage, another as the controller, and manage a shared karaoke queue through
`localStorage` and `BroadcastChannel`.

## Status

**Proof of concept only. Not shippable in this form.**

The project hit a hard platform limitation: many YouTube videos, including
karaoke tracks, disable embedded playback on third-party sites. When that
happens, the stage shows:

```text
Video unavailable
Playback on other websites has been disabled by the video owner
Watch on YouTube
```

That restriction is controlled by the video owner and YouTube. A static browser
app cannot bypass it. Because karaoke catalogs depend on arbitrary user-selected
YouTube videos, this makes the core product unreliable for live use.

## What Worked

- Static app architecture with no runtime build step
- Backend-free browser-window transport over `localStorage`, `BroadcastChannel`,
  and `storage` events
- Separate stage and controller views
- Queue persistence through `localStorage`
- Cross-tab sync with `BroadcastChannel`
- YouTube iframe playback for embeddable videos
- Controller transport controls: play, pause, restart, previous, next
- Volume and local sound effects
- Bulk queue entry
- Queue search, edit, reorder, skip, remove, reset, and undo
- Stage connection indicator
- Stage overlay show/hide control
- Export/import queue recovery
- Installable PWA metadata and service worker shell caching
- Playwright coverage for the main browser flows

## What Failed

The fatal assumption was that YouTube could serve as a reliable karaoke playback
backend from inside an embedded player.

That assumption does not hold. Videos can be blocked from embeds at the owner or
platform level. The app can detect or soften the failure, but it cannot make the
video playable inside the stage view.

For a karaoke product, “some songs randomly cannot play during a party” is not a
minor edge case. It breaks the core promise.

## Lessons

- A dependency-free static app is feasible for the controller experience.
- Browser storage and `BroadcastChannel` are enough for same-device or
same-profile coordination.
- The playback backend must be reliable and licensed for the intended context.
- YouTube embed availability is not a product-grade guarantee.
- A shippable version needs a different media strategy before more UI polish
matters.

## Possible v2 Directions

- Use local media files instead of YouTube embeds.
- Integrate with a licensed karaoke catalog API.
- Treat YouTube as an external-launch helper, not the stage player.
- Build a companion native/local app that can control an external player.
- Reframe the project as a queue/host tool rather than an all-in-one player.

## Run the POC

No runtime dependencies are required. Serve the folder as static files:

```sh
python3 -m http.server 4173
```

Then open:

- Stage: `http://localhost:4173/?role=stage`
- Controller: `http://localhost:4173/?role=controller`

Python is only used here as a local static file server. The app itself is plain
HTML, CSS, JavaScript, a web manifest, a service worker, and audio assets.

## Test the POC

The browser test suite is optional dev tooling:

```sh
npm install
npm test
```

These dependencies are not required to run the app.

## Repository Contents

- `index.html` — stage, controller, and lobby markup
- `styles.css` — app styling
- `app.js` — queue, sync, playback, and controller behavior
- `sw.js` — service worker cache strategy
- `manifest.webmanifest` — installable app metadata
- `icon.svg` — app icon
- `sfx/` — local sound effects
- `docs/architecture.md` — browser-window transport architecture and tradeoffs
- `tests/` — Playwright proof-of-concept coverage

## Final Verdict

Karaoke Deck is a useful POC for the host/controller interaction model, but the
YouTube embed limitation kills this implementation as a dependable live karaoke
product.
