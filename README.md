# ARGOS // OS

Browser-based autonomous drone swarm and aerospace C2 game.

The game runs in plain ES modules, HTML5 Canvas, and WebAudio with no build step and no external assets.

## Run

Start a local server with Nix:

```sh
nix run
```

The server listens on `http://127.0.0.1:4173` by default. Set `PORT` to use a different port.

Or enter the development shell and serve the directory directly:

```sh
nix develop -c python3 -m http.server 4173 --bind 127.0.0.1
```

## Tests

```sh
nix run .#test
```

`nix flake check` runs the same tests. They cover:

- A golden replay (`tests/golden/operation.json`) must reach its recorded state hash. If you change the game on purpose, regenerate it with `nix develop -c node tests/make-golden.mjs`.
- Recorded operations replay to the same state, and presentation listeners do not change the game.
- A seeded scripted player fuzzes every scenario and checks world invariants on every step.
- Unit tests for `rules.js` and the effects layer.

## Replays

The simulation advances in fixed steps of 1/120 s of game time, and all game randomness comes from one seeded generator. A scenario, a seed and the timed player inputs fix a whole operation. In the browser console, `__ARGOS__.replay()` returns the current operation as JSON. `runReplay` in `src/sim/recording.js` plays it back.

## Benchmark

```sh
nix run .#bench
```

Runs the simulation headless with a full fleet and about 45 hostiles. It prints the time per step and per phase, the canvas calls for one render, and a state hash. Set `FRAMES` to change the number of timed steps.

## Controls

| Input | Action |
| --- | --- |
| `1` | Flight Task: drag `A`/`B`/`C` anchor pins, post the active Flight, or click a threat to scramble interceptors. |
| `Q` / `W` / `E` | Select Flight `ALPHA`, `BRAVO`, or `CHARLIE`. |
| `R` | Rebalance airframes by class across all three Flights. |
| `2` | Pulsar EW: deploy an RF denial burst that slows threats, deflects missiles, and strips jammers. |
| `3` | Phantom C2: inject a contagion worm that flips enemy IFF, spoofs nearby drones, and extracts REQ. |
| `4` | Sentry Relay: place a sensor pylon. Click a placed relay to fit Optical Mirror, FARP, or ECCM retrofits. |
| `5` | Aegis DEW: fire a laser sweep from the Hub and through any Optical-Mirror Relays. |
| `Space` / `P` | Toggle `0.22×` tactical time dilation / Pause. |
| `T` | Switch between Foundry Day (light) and Lattice Night (dark) polarity. |
| `M` / `B` | Mute all audio / Toggle the adaptive soundtrack. |
| `?` | Open the operator reference overlay. |
| `` ` `` | Toggle the frame-time readout (sim / render / HUD / audio, mean and max in ms). |
