# Development Workflow

This document describes how to develop, test, build, and deploy **Yet Another Sim** — a
server-relayed deterministic FFXIV-style raid simulator built on [Bun](https://bun.sh/) and
[Babylon.js 9](https://www.babylonjs.com/).

If you only want to author encounters (not change code), start with
[Authoring Raids](authoring-raids.md) instead.

## Prerequisites

- [Bun](https://bun.sh/) **1.5.0** (the runtime, package manager, bundler, and test runner — no Node
  toolchain needed). This is the version pinned by `packageManager` in `package.json` and by the
  Docker image; `bun upgrade` if `bun --version` reports anything older.
- For deployment only: Docker + Docker Compose.

Bun is the single toolchain here. `package.json` has no separate bundler, test framework, or
TypeScript build step — `bun build`, `bun test`, and Bun's built-in TypeScript handling cover all
of it.

## Local setup

```sh
bun install        # install dependencies (uses bun.lock)
bun run dev        # build the client bundle, then start the server
```

Then open <http://localhost:3000>. Create or join a session, claim a player slot in the lobby, and
press play.

## Day-to-day loop

| Command            | What it does |
|--------------------|--------------|
| `bun run dev`      | Runs `src/server/server.ts` with `BUILD_ON_START=1`, building the client bundle before serving it. |
| `bun run typecheck`| `bun check` — strict type checking across `src/**` and `docs-site/**`, using Bun's built-in TypeScript checker (no `typescript` package). |
| `bun test`         | Runs the engine + server test suites (`*.test.ts`). |
| `bun run test:parallel`| Same suites, but everything except `src/server` runs across 4 worker processes; server tests stay serial. CI uses this. |
| `bun run build`    | Produces a standalone client bundle in `.bundle/` (the production path). |
| `bun run start`    | Runs `src/server/server.ts` and serves the prebuilt `.bundle/`. |
| `bun run build:analyze` | Production build into the gitignored `.analyze/`, plus a Markdown module-graph report at `.analyze/bundle.md`. |

A typical change cycle:

1. Edit code under `src/`.
2. `bun run typecheck` — the project is `strict`, so this catches most issues before runtime.
3. `bun test` — especially for anything touching `src/engine/` (see *Determinism* below).
4. Reload the browser to see client/render changes.

### Development reloads

`bun run dev` builds the client once at server startup; reload the browser after client changes.
`src/client/main.ts` registers an `import.meta.hot?.dispose(...)` cleanup hook for environments that
provide client-module HMR, but running `bun --hot src/server/server.ts` alone does not rebuild the
browser bundle or establish a client HMR pipeline.

## Project layout

The codebase is split by trust boundary and runtime:

```
src/
  shared/   # primitives with no internal imports: vector math, deterministic math, RNG, constants, logger
  model/    # the serialized World types, wire protocol (zod), replay format, world hash — imported by both sides
  engine/   # the pure deterministic simulation (tick) and mechanic systems; schema/ holds raid loading, bots/ the bot solvers
  server/   # Colyseus host: rooms, frame relay, WebSocket transport, metrics
  client/   # browser: Babylon renderer, input, netcode, prediction, UI
  arena/    # arena types, validation, generators, images, floor queries and rendering
  effects/  # renderer-independent visual primitives the client draws with (see below)
  status/   # buffs and debuffs: catalog, validation, lifecycle and behavior dispatch (see below)
raids/      # YAML-authored encounters, grouped by category folder
docs/       # this folder
```

`@shared/*`, `@model/*`, `@arena`, `@arena/*`, `@effects`, `@effects/*`, `@status` and `@status/*` are TypeScript
path aliases (see `tsconfig.json`). The internal packages are documented separately in
[The arena package](arena-package.md), [The effects package](effects-package.md), and
[The status package](status-package.md); their import boundaries are enforced by tests. Source
files carry no comments: non-obvious rules and workarounds live in
[Code invariants & workarounds](invariants.md). The
**engine runs on both the server and every client** — that shared execution is the heart of the
networking model below.

## How a session works (the data flow)

This project uses **server-relayed deterministic lockstep**. Understanding this is essential before
touching the engine, netcode, or server.

1. **Join / setup.** `ColyseusTransport` joins or creates the filtered `relay` room hosted by
   `src/server/server.ts`, passing a stable per-tab `participantId` in the join options.
   `RelayServerRoom` owns the Colyseus lifecycle, authentication, rate limiting, and boundary
   validation; it delegates session behavior to the transport-independent `RelayRoom`. A session
   moves through three phases — **setup** (slot reservations), **workshop** (the always-joinable,
   unrecorded empty arena; the UI calls it the *waiting lobby*, and it is where the host picks the
   raid and its options), and **raid** (an authored pull).
2. **Start.** The host opens the workshop from setup, then picks a raid, which loads it at tick zero
   in the `stopped` state; START runs it. Starting freezes
   the current reservations into the **pull roster**; the server builds a tick-0 `World` from the
   raid definition and sends it to the rostered clients in a `started` message, alongside the input
   log so far. A reservation made after that point is queued for the next pull. If the host
   disconnects, the host role passes to the next pull participant and the pull continues; only
   losing every participant ends it back into the workshop.
3. **The relay.** The server does **not** run the simulation. `FrameRelay` produces one `Frame` per
   tick at 60 Hz — each frame is just the merged player *intents* for that tick (plus a couple of
   flags). It broadcasts these frames to the pull's participants and keeps an authoritative input log.
4. **Client stepping.** Each client runs `tick()` (`src/engine/sim.ts`) locally, feeding it the
   relayed intents plus locally-computed bot intents. Because every client starts from the same
   seed and applies the same frames in the same order, every client computes a **byte-identical
   world** — no world state is streamed during play.
5. **Workshop join / resync.** A client entering the workshop, or one being resynced, replays the
   input log (optionally from a host snapshot taken every `SNAPSHOT_INTERVAL` ticks) to fast-forward
   to the room's current tick. This is never an admission path into a running authored pull.
6. **Desync detection.** Clients periodically send a `worldHash` (`HASH_INTERVAL` ticks), tagged
   with the pull epoch; the server compares them against the host's via `DesyncTracker` and
   resyncs any client that diverged. There is no reconnect path: a client that drops or misses
   frames leaves the session.
7. **Rendering.** `NetClient` coordinates a `RenderSnapshotBuffer`, which keeps a small snapshot
   history and interpolates a jitter-sized delay behind the latest tick, with the playback rate
   corrected by at most ±8%, for smoothness. The local player is additionally
   client-predicted (`src/client/predictor.ts`) so their own movement feels instant — this is
   render-only and never feeds back into the authoritative world.

```
host + clients          server (Colyseus)             every client
  intents  ───────────►  RelayServerRoom / RelayRoom / FrameRelay
                          merges intents → Frame
                          broadcasts frames  ─────────►  tick() locally → identical World
                          keeps input log                 ├─ interpolate + render (Babylon)
  worldHash ──────────►  DesyncTracker                     └─ predict local player (render-only)
                          resync if diverged ────────────►  replay input log
```

## Determinism: the rule that governs engine changes

Lockstep only works if `tick()` is a **pure, deterministic function of (world, intents, dt)** that
produces identical results on V8, JavaScriptCore, and SpiderMonkey. When editing anything under
`src/engine/`, respect these invariants:

- **No raw transcendentals.** `Math.sin/cos/atan2/acos` are *not* required to be bit-identical
  across JS engines. Use the polynomial approximations in `src/shared/dmath.ts` instead. There is a
  test guarding this (`__tests__/noTranscendentals.test.ts`).
- **Don't reorder systems.** The mechanic systems resolve in a fixed order
  (`src/engine/mechanicRegistry.ts`) because the seeded PRNG (`src/shared/rng.ts`) is drawn in
  sequence. Reordering changes RNG outcomes and breaks reproducibility.
- **No wall-clock, no `Math.random()`, no ambient I/O** inside the tick. All randomness flows
  through the seeded RNG carried in the world state.
- **Keep it serializable.** World state is JSON-relayed and hashed; avoid non-serializable fields in
  the authoritative world (render-only data is attached via a symbol key and excluded from hashing).

The `determinism.test.ts` and `worldHash` machinery exist to catch violations — run `bun test`
after any engine change.

## Testing workflow

- Tests live next to the engine in `src/engine/__tests__/` and beside server modules
  (`*.test.ts`), and run with Bun's built-in runner: `bun test`.
- The engine is pure, so most tests construct a world, step `tick()` a known number of times, and
  assert on the result — fast and deterministic, no mocks or network.
- Add a focused test for any new mechanic system, and prefer asserting on the resulting world over
  internal state.
- Run a single file with `bun test src/engine/__tests__/towers.test.ts`.

### Running tests in parallel

`bun test` runs serially and stays the default. `bun run test:parallel` splits every
suite except the server one across four worker processes and then runs the server suite serially, because
its tests write real session logs into the shared `logs/sessions/` folder. (`logs/sim.log` is opened
only by `serverLogging.start()` in `server.ts`, so tests never touch it.) Both commands must cover
the same files: `test:parallel` lists its folders explicitly, so add any new folder containing tests
to it in `package.json`.

Bun can order files by past duration: write per-file timings once and reuse them so the slowest files
start first.

```sh
bun test --timings=.analyze/timings.json --update-timings   # record per-file durations
bun test --parallel=4 --timings=.analyze/timings.json       # reuse them: slowest files start first
```

### Profiling

Bun writes profiles on process exit, so profile a script that ends — a bench harness, or the server
stopped with SIGTERM. `--cpu-prof-md` also emits a grep-friendly Markdown view of the profile.

```sh
bun --cpu-prof --cpu-prof-md --cpu-prof-dir=.analyze/prof <script>.ts   # CPU profile + Markdown
bun --heap-prof --cpu-prof-dir=.analyze/prof <script>.ts                # .heapprofile
```

These flags apply to `bun <script>`; `bun test` does not emit them.

## Building & deployment

### Production bundle

`bun run build` writes the browser bundle to `.bundle/`. In production the Docker image builds this
once, so each worker only serves the prebuilt bundle.

### Container

The app ships as a Docker image (`Dockerfile`, based on `oven/bun:1.5.0` — keep it in step with
`packageManager`). It builds the client in a full-dependency stage, then copies the bundle into a
slim runtime stage that installs only `dependencies`. Packages the server needs at runtime therefore
belong in `dependencies`; client-only ones such as Babylon.js belong in `devDependencies`. The tracked
`docker-compose.yml` is the local single-worker stack.

- **Windows / local:** create `.env` from `.env.example`, set `METRICS_TOKEN` (the tracked Compose
  file requires it even though the application can disable metrics by leaving it unset), then
  `docker compose up -d --build`.
- **Linux server:** `./deploy.sh [branch]` — fetches, hard-resets to `origin/<branch>`, then runs
  the gitignored server compose file.

Configuration is environment-driven (see `.env.example`):

| Var             | Purpose |
|-----------------|---------|
| `PORT`          | Local single-worker HTTP/WS port (default 3000). |
| `MAX_SESSIONS`  | Local single-worker room cap. |
| `METRICS_TOKEN` | Guards the Prometheus endpoint; unset disables it outside tracked Compose. |
| `METRICS_PORT`  | Local single-worker metrics port (default 9100). |
| `MAX_CONNECTIONS_PER_IP` | Concurrent WebSocket connection cap per client IP. |
| `MAX_WS_MSGS_PER_SEC` | Inbound message rate cap per connection. |
| `ALLOWED_ORIGINS` | Additional comma-separated browser origins allowed to connect. |
| `LOG_LEVEL` | Server logging verbosity. |
| `ENVIRONMENT` | `development` disables raid catalog caching; anything else is production. |
| `YAS_DEBUG_CLIENT` | `1` includes the debug HUD when the client is built with `BUILD_ON_START=1`. |

### Observability

The server emits Prometheus metrics (`src/server/metrics.ts`, served by `metricsServer.ts`).
Per-session replay logs are written to
`logs/sessions/*.jsonl` (a tick-0 world header plus every frame batch), so any pull can be replayed
offline. This directory grows continuously — rotate it host-side.

`src/server/replayReader.ts` reads those files as a stream, parsing JSONL record by record with
`Bun.JSONL.parseChunk()` rather than loading the whole file. Listing therefore counts ticks without
retaining any frames (a 60 MB pull lists in ~88 MB RSS instead of ~285 MB); loading still returns the
full frame array, so it retains what it hands back.

The header carries a replay format version independent of the application package version.
Unversioned or incompatible files remain visible in the replay list but are rejected explicitly
rather than being interpreted as the current `World`/`Frame` shape.

### Replay review

Format **2** carries the review payload in the recorded tick-0 world: `avoidableSources` (the raid's
`avoidable: true` damage tags) and `sections` (authored timeline bookmarks). Both are baked by
`createWorld`, so they travel in the recording and review never depends on the raid file being
unchanged since the pull. Only the current format loads — a recording from any older format stays
visible in the replay list, marked unsupported, and is rejected rather than reinterpreted.

The events themselves are **not** stored. The server relays frames and never runs `tick()`, so it has
nothing to record; instead `src/client/replayInsights.ts` replays the input log once when a replay is
opened and collects the avoidable-hit and death entries the engine emits into `world.log`
(`src/engine/systems/damageLog.ts`). Because the engine is deterministic this reproduces exactly the
pull that was recorded, and because `ReplayTransport` already re-simulates from tick 0 on every seek,
the one-time pass costs less than a single scrub. Nothing is inferred from HP differences, and nothing
is collected again during playback or seeking.

Recorded event ticks follow the transport's seek convention: seeking to an event's tick shows the
state *after* that event resolved. See [Authoring Raids](authoring-raids.md#replay-review) for the
`avoidable` and `sections` fields.

## Conventions

- **Babylon.js imports must be sub-path / tree-shakeable.** Import from specific module paths
  (e.g. `@babylonjs/core/Cameras/arcRotateCamera`) rather than the barrel `@babylonjs/core`, and
  never mix ES6 (`@babylonjs/*`) and legacy (`babylonjs`) packages.
- **The build keeps Babylon's side-effect registrations via `ignoreDCEAnnotations`.** Babylon wires
  engine extensions (alpha blending, texture loading, render targets…), scene-loader plugins
  (glTF), and material shaders through side-effect modules that `@babylonjs/core` marks as
  tree-shakeable. Bun's dead-code elimination would otherwise strip the ones it can't see
  referenced — and *how much* it strips varies by Bun version, so a build can silently lose
  rendering in one environment but not another (no player models, opaque "transparent" materials).
  Both build paths (`BUILD_ON_START=1` in `src/server/server.ts` and the `build` script) set
  `ignoreDCEAnnotations: true` / `--ignore-dce-annotations`, which keeps every side-effect
  registration while still eliminating genuinely-unreachable code (~2% larger bundle). **This is the
  single switch that avoids per-feature registration whack-a-mole** — prefer it over patching each
  case. As defense-in-depth (and so a plain `bun build` without the flag still renders), the engine
  extensions are *also* registered explicitly via `RegisterFullEngineExtensions()` at the top of
  `src/client/render/BabylonRenderer.ts`.
- **Classes for state, functions for calculations.** Code that owns mutable state, a timer, a
  listener, a socket, a DOM node or a mesh is a class with an explicit owner and, when it holds
  resources, a `dispose()`. Code whose output depends only on its inputs is a plain function.

  | Class-based | Function-based |
  |-------------|----------------|
  | `src/server`: rooms, `FrameRelay`/`RelayScheduler`, `ServerLogging`, `ServerCapacity`, rate limits, caches | `src/server`: raid file loading, replay parsing, origin checks |
  | `src/client`: `App`, `SessionController`, `LiveView`/`ReplayView`, `NetClient`, `NetLoop`, `InputController`, `PerfMonitor` | `src/client`: view models and formatting (`replayReviewModel`, `chatModel`, `frameReadout`, `pov`), stored preferences |
  | `src/client/ui`: every panel, modal and widget | `src/client/ui`: `dom`, `hudGeometry`, `hudPresentation`, `guidedTourModel` |
  | `src/client/render`: `BabylonRenderer` and every `*Layer` | `src/client/render/meshes`: mesh builders and updaters |
  | | `src/engine`: `tick`, mechanic systems, pre-roll, bot solver |
  | | `src/status`, `src/model`, `src/shared`, `src/arena`: operations, schemas, hashing, math, geometry |

  - The engine is function-based on purpose. `World` is plain JSON that is relayed, hashed and
    replayed, and `tick()` must be a pure function of it; objects with behavior or hidden state would
    break both. Do not convert it to classes. `FloorAoe` is the one class in the world: an immutable
    value that serializes to plain data.
  - Do not add mutable module-level variables. They create one hidden instance that nothing owns and
    tests cannot isolate. Pass the instance in through the constructor instead. Two exceptions: a
    `WeakMap` or promise that only caches derived data, and a shared default instance of a class
    (`logger`, `perfMonitor`, `replayRepository`, `serverLogging`).
- **Render layers own their meshes.** Each visual family is a `*Layer` class with `sync()` /
  `dispose()`; `BabylonRenderer` composes them and is the only place that creates/disposes the
  engine, scene, and camera. Always dispose what you create.
- **Validate at the boundary.** All client→server messages and raid files are validated with zod
  before reaching trusted code.
- **Prefer the existing platform APIs:** Colyseus for rooms/transport and Bun-native APIs such as
  `Bun.build`, `Bun.file`, `Bun.Glob`, and `Bun.env`.

## Reference docs

- [Authoring Raids](authoring-raids.md)
- [Authoring Bot Patterns](authoring-bot-patterns.md)
- [Movement & Scale](movement-and-scale.md)
- [The Effects Package](effects-package.md)
- [The Status Package](status-package.md)
- [Finding Debuffs](finding_debuffs.md)
