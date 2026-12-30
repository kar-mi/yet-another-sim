# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Crystals, statues and black holes are now authored in one `entities:` block and referenced by id from
  events and bot patterns. This replaces `crystals:`, `line_link.visual`, `hazard.blackHole`/`spots`,
  `fromBlackHoleOrb` and `originCrystal`. The replay format is now 4, so older replays are listed as
  unsupported.
- The welcome flow is now a guided tour that runs inside the simulator: the overview card is
  followed by spotlight steps on the HUD edit button, the raid selector and the replay button, with
  the rest of the screen dimmed and gameplay input blocked. Reopen it any time via ? -> Getting
  Started; outside the simulator it queues the spotlights for the next live entry.
- Replays moved out of the lobby. The session host now opens them from a new play-icon button in
  the top-right toolbar, without leaving the session or giving up their claimed slot.
- Upgraded the pinned Bun toolchain to 1.5.0 (Docker image, `packageManager`, `@types/bun`). Styles
  now target Chrome/Edge 111, Firefox 114 and Safari 16.4 or newer.
- The Docker image is built in stages and no longer ships Babylon.js or other client-only packages.
- `bun run typecheck` uses `bun check`; the `typescript` dependency is gone.
- Replay files are now read as a stream, record by record, instead of being loaded whole. Listing
  replays no longer retains any frames, cutting the memory a long pull needs to summarize.
- Removed the unused `optionals.orderSwap` raid option and the `fallingCylinder` tower visual; use
  `fallingObject: cylinder`. Unknown keys under `optionals` and a tower's `visual` are now rejected.

### Added

- `bun run test:parallel` (everything but the server suite across 4 workers) and
  `bun run build:analyze` (production build plus a Markdown module-graph report in `.analyze/`).

### Fixed

- Selecting or stopping a raid with a saved waymark preset no longer makes the host and server rebuild
  the pull in an endless loop.
- Changing raid options while a pull is paused no longer resets it and corrupts its replay; the change
  applies to the next pull.
- A player who disconnects while a raid is loading no longer leaves a claimed slot that nobody can
  release.
- Unknown bot pattern ids are rejected instead of being stored.
- `avoidable: true` is now recorded for `effect_burst` and carrier `gaze` mechanics.
- Leaving a replay shows the current raid and options instead of those from when the session was entered.
- Zooming the minimap or switching the hotbar no longer reverts saved HUD layout, font and UI scale
  changes.
- Settings no longer throw when browser storage is unavailable.
- `logs/sim.log` is emptied when the server starts. It used to be overwritten in place, leaving parts of
  the previous run's lines after the new ones.

## [0.6.0] - 2026-07-06

### Added

- Per-session replay system: every pull is recorded and can be browsed and watched from the lobby, with a timestamp seek/scrub bar for playback.
- Black Hole encounter (Dancing Mad Ultimate) with its mechanics, placements, and bot solutions.
- New mechanics and content: earth crystal (plus crystal updates), and RNG variation for boss dashes.
- 3D hand rendering with a "big Kefka" boss variant and a per-mechanic hand indicator.
- Shared tick scheduler and batched frame logging.
- First-time welcome screen that appears on the first lobby visit, explaining settings, UI customization, raid loading, and replays. Reopenable anytime via "Getting Started" in the About panel.

### Changed

- Upgraded Colyseus to 0.17.
- Refactored debuffs and reworked debuff movement.
- Updated the readable UI font.
- Removed AoE animations and added dodge logic for bot patterns.
- Reduced build time.
- Added deterministic-lockstep authoring docs.
- Removed the old `deploy.sh`, the ultima blaster placeholder, and stale session state; general code cleanup.

### Fixed

- Fixed a lobby issue and Bowls of Agony timing.
- Fixed Chaos AoE behavior.
- Deployment safety and permission hardening.

## [0.5.0] - 2026-06-27

### Added

- Colyseus-backed multiplayer transport with reconnect support.
- Static build path with generated raid data and loopback single-player transport.
- RNG variants for Bowls of Agony debuffs and swap order.

### Changed

- Split relay room logic so multiplayer and static single-player modes share the core message flow.
- Improved animation rendering, asset loading, and boss ring placement.

### Fixed

- Fixed static build and single-player interaction regressions.
- Fixed Bowls bot positions and debuff RNG behavior.

## [0.4.0] - 2026-06-24

### Added

- New raid content: Bowls of Agony, plus Exdeath and Chaos bosses with their models.
- Multi-boss support via a boss registry, enabling encounters with more than one boss.
- New mechanics: limit cut, earthquake, white hole, dive bombs, boss dash, head wind/tailwind, entropy dynamic fluid, swap target, and generic assignment.
- Raid encounter timer.
- Generic double-trouble debuff and a swappable raid selector.
- Authoring support for angles in degrees, solving on position, and static-value bot intents.
- HUD rewrite and general UI updates, including a session-expired message and removal of the targeting ring from non-targeted players.
- Expanded debug tooling and debug button.

### Changed

- Client and general performance optimizations.
- Improved bot positioning, particularly for the Bowls encounter.
- Split the deployment workflow and adjusted version handling in CI.
- Moved asset loading to startup.

### Fixed

- Fixed knockback and limit cut behavior.
- CORS and security hardening.
- Fixed a Windows compatibility issue.

## [0.3.0] - 2026-06-16

### Added

- Observability stack: OpenTelemetry tracing and metrics, plus spectator/observer functionality.
- Controller support improvements: configurable keybind rebinding, legacy vs. standard control schemes, and player animations.
- Generic raid authoring via YAML, boss-specific raid definitions, and a reusable mechanics resolver (replacing Forsaken-specific code).
- New mechanics and content: debuff tower, far/near stored bait, link IDs, and an "active" status icon.
- Bot solver with a configurable gap option.
- Session and message limits to protect server resources.
- Animated floor patterns with asset preloading, static images, and additional color options.

### Changed

- Swapped Sentry for OpenTelemetry as the observability backend.
- Shifted rendering focus to the client engine.
- Refactored the server: split `session.ts`, reorganized server files, and consolidated the simulation.
- Removed the cast bar timer, flipped the debuff image, and removed movement inertia.
- World logging and asset loading optimizations.

### Fixed

- Input delay improvements and removal of state resync.
- Client, engine, and model cleanup, plus additional environment protection.
- Dead code cleanup.

## [0.2.0] - 2026-06-08

### Added

- Direct link/tether mechanics, rendering, raid schema support, and authoring docs.
- Inverse, gaze, forced march, spread/stack, lightning variant, and generic debuff mechanics with tests and debug raids.
- Graven Image 3 raid content, including bot coverage and related raid metadata.
- Deployment assets for Docker Compose and `deploy.sh`.

### Changed

- Refactored client UI code into focused modules for the main menu, raid HUD selection, settings panel, DOM helpers, and render meshes.
- Cleaned up action bar drift behavior and HUD presentation.
- Expanded raid authoring documentation for the new mechanics and encounter patterns.

### Fixed

- Fixed HUD transparency styling.
- Fixed debuff RNG behavior.
- Fixed final Graven Image mechanic behavior.

## [0.1.0] - 2026-06-06

### Added

- Base raid simulator for FFXIV.
