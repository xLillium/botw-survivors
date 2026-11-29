# AGENTS.md - Hyrule Survivors: Wild Echoes

A 3D Breath-of-the-Wild-styled "survivors" game (auto-attacking weapons, waves, level-up
blessings, Blood Moon, bosses) for the browser. Read this file before every task.

## Stack and commands

- TypeScript (strict) + Vite 6 + three.js **0.170** (`WebGLRenderer`). No other runtime deps.
- `npm run dev` (port 5173) · `npm run build` · `npm run typecheck` · `npm run preview` (4173).
- Deploy: Vercel static (`vercel.json`, output `dist/`). Git remote `origin` = GitHub.
- three.js API guidance for LLMs: `docs/threejs-llms.txt`. It targets the latest release
  (r187); this project is pinned to 0.170, so check every API you use exists in 0.170
  (`node_modules/three`). Do not switch to `three/webgpu` / TSL or bump three unless the task
  is explicitly "upgrade three" and the build, typecheck and a gameplay capture pass after it.
- Everything is procedural: hero, enemies, props, grass, VFX, music and SFX are generated in
  code. There are no model, texture or audio files. Adding assets is allowed (put them in
  `public/assets/`, compress GLB with gltf-transform, CC0 or self-generated only).

## Map

| Path | Owns |
|---|---|
| `src/main.ts` | Boot: creates `Game(canvas, uiRoot)` |
| `src/types.ts` | Shared types and metadata: `GamePhase`, `BiomePhase`, `WeaponId`, `RelicId`, `EnemyKind`, `WEAPON_META`, `RELIC_META`, manager interfaces |
| `src/game/Game.ts` | Renderer setup, main loop, phase machine, hit-stop, collisions, `window.__game` debug API |
| `src/game/CameraController.ts` | Title / showcase / gameplay cameras |
| `src/game/InputManager.ts` | WASD/arrows move, Space/Shift dash, Esc/P pause, 1-3 pick upgrade, M mute, pointer-follow |
| `src/game/WaveDirector.ts` | Timed wave events, biome phases (`morning`, `noon`, `dusk`, `bloodmoon`), bosses |
| `src/game/Progression.ts` | XP curve, upgrade choices |
| `src/game/Pickups.ts` | XP gems, hearts, rupees, chests |
| `src/character/*` | Hero model (procedural), rig, animator, cel materials, spring physics, sword trail |
| `src/enemies/*` | Enemy meshes (`EnemyFactory`), materials, AI/update (`EnemyManager`) |
| `src/weapons/*` | Weapon definitions, firing logic, weapon VFX |
| `src/world/*` | Terrain, instanced grass/flowers, props, sky and lighting, toon shaders, particles |
| `src/ui/*` | DOM HUD, menus, level-up cards, icons, `styles.css` |
| `src/audio/*` | WebAudio synth SFX + procedural music engine |
| `src/showcase/ShowcaseMode.ts` | Hero showcase camera mode on the title screen |
| `qa/capture.mjs` | Playwright + CDP screencast capture to MP4 (git-ignored folder) |
| `art-reference/botw/` | Real BotW screenshots = visual authority (see its README) |

## Debug API (use it for every QA run)

`window.__game`: `startGame()`, `openShowcase()`, `exitShowcase()`, `triggerLevelUp()`,
`selectUpgrade(i)`, `openChest()`, `spawnWave(kind: EnemyKind)`, `triggerBloodMoon()`,
`setPlayerInvulnerable(bool)`, `getState()` (phase, biome, time, player, enemyCount, boss,
weapons, relics). Extend it when you add systems (e.g. seed, draw calls, fps); never remove calls.

## Art direction (nonnegotiable)

Authority: `art-reference/botw/` governs palette, light, materials, silhouettes and VFX
language. The game's design (top-down survivors camera, waves, upgrades) governs mechanics.
Do not copy BotW's third-person camera.

- Painterly cel-shaded look: soft two-to-three-band toon lighting, warm sun, cool sky fill,
  blue-grey aerial haze with distance. No plastic PBR shine, no pure black shadows.
- Ground: yellow-green grass with warm ochre dirt; mid-low saturation. Saturation and
  brightness are reserved for gameplay-relevant things.
- Readability order (contrast and saturation, highest first): hero > enemies and danger
  telegraphs > pickups > interactables > decor. Decor particles (petals, butterflies) must
  never compete with enemies.
- Sheikah language: cyan (#38e8ff-ish) emissive with bloom on dark teal stone; orange accents.
- Blood Moon: crimson sky and fog, black ash, red rim light on enemies, glowing eyes.
- UI: dark translucent panels, gold serif titles, minimal corner HUD (hearts top-left).
- The hero must stay clearly readable in gameplay at desktop and phone sizes.

## Budgets

- 60 fps on a mid-range laptop iGPU at 1080p with 300 enemies on screen; 30+ fps on a
  mid-range phone. Draw calls < 300 in a full swarm; no per-frame allocations in hot loops.
- Enemies, projectiles, pickups, damage numbers and VFX are pooled; repeated meshes use
  `InstancedMesh`. Dispose geometries/materials/render targets you replace.
- Initial load < 3 s on broadband; JS bundle growth needs a reason.

## How to work

1. Plan first; one goal per step. Keep each change scoped to the files it needs.
2. After every visual or feel change, run the game and look at it: capture screenshots at
   1920x1080 and 390x844 and a 10 s gameplay clip (title, early fight, level-up, swarm,
   Blood Moon, boss) with `__game` driving state and the player invulnerable. Compare
   against `art-reference/botw/` at equal display size and fix the largest mismatch first.
   Headless browsers without a GPU (SwiftShader) give meaningless fps: measure performance in
   a headed browser on a real GPU.
3. `npm run typecheck` and `npm run build` must pass before you call a step done.
4. Commit each verified step separately with a descriptive message; never commit
   `art-reference` images, captures or `dist/`.
5. Report honestly: what changed, the before/after evidence, what still looks wrong.
