# Neon Metro Runner

An original 3D endless-runner browser game. Dodge trains, slide under signs, leap barriers, run across train roofs, grab coins and power-ups, clear districts as day turns to dusk, rain and neon night.

> **Originality note:** This is an original game inspired by the endless-runner genre. It does not use the name, characters, logos, maps, music or assets of Subway Surfers or any other game. All textures are generated procedurally in code and all sounds are synthesized with WebAudio.

## How to run

Any static file server works (ES modules + import map need HTTP, not `file://`):

```bash
cd neon-metro-runner
python3 -m http.server 8000
# open http://localhost:8000
```

Or publish the folder with GitHub Pages (Settings → Pages → deploy from branch, root folder).

## Controls

| Input | Action |
|---|---|
| ◀ ▶ / A D / swipe / touch buttons | Switch lane |
| ▲ / W / Space / swipe up | Jump |
| ▼ / S / swipe down | Slide |
| P / Esc | Pause |

## Features

- Detailed articulated runner with run/jump/slide/lean animation and squash-on-land
- Detailed trains: procedural livery texture mapping (windows, doors, stripe, grime), roof units, pantograph, bogies/wheels, emissive headlights with volumetric beams, glow sprites and pooled spotlights; parked trains with ramps you can run across, plus oncoming trains with horn warnings
- Living city: 3 tracks with rails/sleepers/ballast, tiled station walls with posters, platforms, pillars, overhead wires/gantries, signals, lit buildings, lamps, puddle reflections, fog and particles
- Day → midday → rain → dusk → neon-night district cycle with changing sky, sun, fog, lamp intensity and rain
- Missions/tasks with coin rewards, achievements, daily reward, outfit shop
- Power-ups: coin magnet, shield, 2× score, super sneakers; near-miss bonuses; breakable crates
- Main menu, loading screen, countdown, pause, settings (music/SFX volume, Low/Medium/High quality, camera shake), game over with revive, district-clear victory screen
- Progress (best score, coin bank, outfits, missions, settings) saved in `localStorage`, wrapped in try/catch for incognito mode
- Synthesized music loop + sound effects (no audio files)
- Performance: recycled environment segments, capped pixel ratio, quality scaling, pause on tab hide, portrait + landscape mobile support

## Ads & Poki SDK notes

Ads are **Poki-ready only** — there are no third-party ad networks in this build.

- If `window.PokiSDK` exists, the game calls `init()`, `gameLoadingFinished()`, `gameplayStart()` / `gameplayStop()`, `commercialBreak()` before a restart from game over, and `rewardedBreak()` for the rewarded revive.
- Without the SDK (standalone / GitHub Pages), the rewarded revive shows a clearly-labelled **simulated in-game countdown** instead of a fake external ad.
- For a Poki submission you must additionally:
  1. Bundle Three.js into the build — Poki blocks external requests, so the CDN import map used here must be replaced with a local copy.
  2. Add the official Poki SDK script tag provided by Poki.
  3. Provide thumbnail/screenshots and pass Poki's playtesting / player-fit / web-fit review. Approval is Poki's decision and cannot be guaranteed.

## Tech

Plain HTML/CSS/JavaScript + [Three.js](https://threejs.org/) (CDN import map). No build step.

Files: `index.html` (UI screens), `style.css` (AAA-style glass/neon UI), `game.js` (game engine, procedural textures, audio, missions/shop/ads hooks).
