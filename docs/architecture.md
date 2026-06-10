# Architecture Notes

Karaoke Deck is archived as a failed YouTube karaoke product, but the local
browser-window transport is still the useful part of the proof of concept.

The app coordinates multiple same-origin browser windows without a backend,
websocket server, build step, or runtime dependency. One tab can act as the
stage, another as the controller, and both converge through browser-native
storage and messaging APIs.

## Roles

A single static app changes behavior based on the `role` query parameter:

- `?role=stage` renders the full-screen stage/player view.
- `?role=controller` renders queue and transport controls.
- No role renders the lobby/landing view.

All roles load the same `index.html`, `styles.css`, and `app.js`. The role only
changes which view is displayed and which event loops are active.

## Browser Transport

The transport uses two browser primitives together:

- `localStorage` provides durable same-origin state that new tabs can read on
  load.
- `BroadcastChannel` provides low-latency same-origin messages between open tabs
  when the browser supports it.

The app also listens for the `storage` event as a fallback path. That means tabs
can still learn about changes when `BroadcastChannel` is unavailable, as long as
they share the same origin and browser storage profile.

## Channels

The app stores three logical channels in `localStorage`:

| Key | Purpose | Payload |
| --- | --- | --- |
| `karaoke-deck-state` | Durable app state | Queue, current index, volume, player state, stage overlay flag, timestamp |
| `karaoke-deck-command` | Ephemeral stage commands | Command id, action, payload, timestamp |
| `karaoke-deck-presence` | Stage heartbeat | Role and heartbeat timestamp |

The matching `BroadcastChannel` messages use the same conceptual split:

- `{ type: "state", state }`
- `{ type: "command", command }`
- `{ type: "presence", presence }`

## State Flow

Queue edits are treated as durable state changes.

1. The controller creates a patch: add a song, reorder, edit, skip, import, etc.
2. `updateState()` merges the patch into the current state and updates
   `updatedAt`.
3. `persistState()` sanitizes the state, writes it to `localStorage`, broadcasts
   it through `BroadcastChannel`, and re-renders the current tab.
4. Other tabs receive the update from either `BroadcastChannel` or the
   `storage` event.
5. `receiveState()` sanitizes incoming state, ignores older updates by comparing
   `updatedAt`, stores the new state locally, and re-renders.
6. The stage also calls `syncStagePlayer()` after state changes so the iframe
   catches up to the selected queue item.

This gives newly opened tabs a durable snapshot while keeping already-open tabs
responsive.

## Command Flow

Transport controls are treated as ephemeral commands instead of durable queue
state.

1. The controller calls `sendCommand(action, payload)` for actions like `play`,
   `pause`, `restart`, `next`, `previous`, `volume`, or `sfx`.
2. The command receives a unique `id` and `createdAt` timestamp.
3. The command is written to `localStorage` under `karaoke-deck-command` and also
   broadcast over `BroadcastChannel`.
4. The sender calls `receiveCommand(command)` locally so same-tab behavior is
   consistent.
5. Stage tabs ignore duplicate commands by tracking `lastCommandId`.
6. Stage tabs execute the command against the YouTube player or local sound
   effect audio.

Commands are intentionally separate from durable state because a late-opening tab
should load the queue, but it should not replay an old applause sound or restart
command.

## Presence Flow

Stage presence is a heartbeat, not a network connection.

1. Stage tabs call `sendPresence()` immediately and then every two seconds.
2. The heartbeat is written to `karaoke-deck-presence` and broadcast.
3. Controller tabs poll/read presence every two seconds.
4. If the heartbeat is newer than six seconds, the controller shows “Stage
   connected.” Otherwise it shows “Stage not connected.”

This is enough to reassure the operator that the stage tab is open and syncing,
without needing a server.

## Why This Was Cool

The design gives a static app a surprisingly useful multi-window control plane:

- No backend service.
- No websocket server.
- No account system.
- No runtime dependencies.
- New tabs hydrate from durable state.
- Open tabs receive near-instant updates.
- The app can still be hosted as simple static files.

For local tools, kiosks, party apps, dashboards, and same-machine control panels,
this pattern is a lightweight alternative to building a server too early.

## Constraints

The transport is intentionally local and browser-scoped:

- It only works across tabs/windows on the same origin.
- It usually does not cross browsers or profiles.
- It is not a remote multi-device sync protocol.
- `localStorage` writes are synchronous, so payloads should stay small.
- Conflict handling is timestamp-based and simple; it is not collaborative CRDT
  sync.
- Commands are best-effort messages, not guaranteed delivery.

Those constraints were acceptable for the PoC because the intended setup was a
stage tab and controller tab running from the same hosted origin.

## Files to Read

- `app.js` — transport constants, state persistence, command dispatch, presence,
  and rendering.
- `index.html` — role-specific views in one static document.
- `tests/karaoke-deck.spec.js` — Playwright tests that exercise stage/controller
  behavior across separate browser pages.
