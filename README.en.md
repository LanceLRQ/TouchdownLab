# TouchdownLab — Spacecraft Landing & Recovery Simulator

<p align="center">
  <a href="./README.md">中文</a> · <strong>English</strong> · <a href="https://rocket.hutao.wiki/"><strong>Live Demo</strong></a> · <a href="https://lancelrq.github.io/TouchdownLab/">GitHub Pages Mirror</a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/License-GPLv3-blue.svg" /></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6.svg" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-WebGL2%20HDR-000000.svg" />
  <img alt="Zero Framework" src="https://img.shields.io/badge/Frontend-Zero%20Framework-2ea44f.svg" />
  <a href="https://edgeone.ai"><img alt="Hosted on Tencent EdgeOne Makers" src="https://img.shields.io/badge/Hosted%20on-EdgeOne%20Makers-0052D9.svg" /></a>
</p>

<p align="center">
  <img src="./docs/images/lobby-cz10b.webp" alt="TouchdownLab lobby — Long March 10B at Hainan Commercial Space Launch Site LC-2" width="100%" /><br />
  <sub>Mission Lobby Showcase · Long March 10B at Hainan Commercial Space Launch Site LC-2</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/tianwen2-sampling.webp" alt="Tianwen-2 co-rotating descent over tumbling asteroid 2016 HO3 with tumble inset and mechanics guides" width="100%" /><br />
      <sub>Tianwen-2 · Co-Rotating Descent at Asteroid 2016 HO3 &amp; Non-Principal-Axis Tumble Inset</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/cz10b-net-catch.webp" alt="Long March 10B offshore net capture on Linghangzhe" width="100%" /><br />
      <sub>Long March 10B · Offshore net capture on Linghangzhe</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="./docs/images/superheavy-liftoff.webp" alt="Super Heavy 33-Raptor methalox liftoff from Starbase" width="70%" /><br />
      <sub>Super Heavy · 33-Raptor methalox liftoff</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/ce4-15km-follow.webp" alt="Chang'e-4 · 15 km powered descent in follow view" width="100%" /><br />
      <sub>Chang'e-4 · 15 km powered descent in follow view</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/ce4-2km-hazard.webp" alt="Chang'e-4 · Optical hazard avoidance at 2 km" width="100%" /><br />
      <sub>Chang'e-4 · Optical hazard avoidance at 2 km</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/tw1-descent.webp" alt="Tianwen-1 · Powered descent over Utopia Planitia" width="100%" /><br />
      <sub>Tianwen-1 · Powered descent over Utopia Planitia</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/tw1-selfie.webp" alt="Zhurong and the landing platform seen from the deployed camera" width="100%" /><br />
      <sub>Zhurong and the landing platform seen from the deployed camera</sub>
    </td>
  </tr>
</table>

TouchdownLab simulates spacecraft landing and recovery in the browser. Its **12 vehicles and 29 mission profiles** span 13 recovery flights for 8 Earth vehicles, 3 Tianwen-2 missions at asteroid 2016 HO3 (469219 Kamoʻoalewa), 4 Chang'e-4 lunar landings, 5 Chang'e-5 sample return and reentry profiles, and 4 Tianwen-1 missions from parking orbit to surface exploration with Zhurong.

**Closed-loop simulation** computes position, attitude, ignition timing and propellant use in real time. A live log shows how guidance commands respond to six-degree-of-freedom dynamics, changing mass and actuator limits. The Tianwen-2 historical replay uses 548 reconstructed poses and lets you jump directly to a time on the timeline.

> [!WARNING]
> **AI Generation & Simulation Disclaimer**: This simulator was built with AI assistance and generation throughout. All equations of motion, propulsion and aerodynamic models, guidance/control laws, and terrain elevations use engineering simplifications and numerical approximations based on public literature and reporting. **Simulation data do not represent real spaceflight environments, actual tracking/telemetry, or internal rocket design parameters. This project makes no guarantee of accuracy or engineering suitability and is not suitable for real aerospace engineering design, safety assessment, or operational decisions; it is provided "AS IS" at the user's own risk.** See [NOTICE.md](./NOTICE.md) for the full disclaimer, third-party trademark/livery IP notice, and third-party component licenses.

---

## Quick Start

```bash
pnpm install
pnpm dev          # Listens on 0.0.0.0:5180 by default (local & LAN access)
```

> Use Node.js 24 and pnpm ≥ 10. Run `nvm use` at the project root to select the version in [.nvmrc](./.nvmrc). For the regular Web build, see [.env.example](./.env.example) to configure `VITE_HO3_MEDIA_BASE_URL` for optional Tianwen-2 comparison footage. Without it, you can still use the 3D model or drag in a local MP4.

Common commands:

```bash
pnpm dev          # Start dev server (http://localhost:5180)
pnpm test         # Run full unit & trajectory test suite (Vitest)
pnpm typecheck    # Strict TypeScript check
pnpm build        # Typecheck + production bundle
pnpm preview      # Preview production build
pnpm pack:toy     # Build, validate and zip Bilibili Toy (also requires Python 3)
```

On a push to `main`, the [GitHub Pages workflow](./.github/workflows/deploy-pages.yml) tests app controls, localization and the lobby, then builds and deploys under `/TouchdownLab/`. Run `pnpm test` locally for the full simulation suite.

### Bilibili Toy

After installing dependencies, run `pnpm pack:toy` from the project root. The script uses the Python 3 standard library to check resources, paths and sizes. It writes the build to `dist-toy/` and creates `release/touchdownlab-toy-<version>.zip`. Git ignores both outputs. The command does not upload or publish anything. The regular `pnpm build` still writes to `dist/` and runs without the Toy SDK.

- **Share** opens the same page. Flight links start paused at the beginning of the mission. Super Heavy supports skipping to landing ignition. Tianwen-2 replay links open at the shared time and camera angle.
- **Save screenshot** in the flight tools menu captures the main viewport. The Bilibili app saves a JPEG to the photo library when supported. Browsers download a PNG.
- **My Lab** in the lobby opens the most recent mission, the latest settings per profile and the saved replay position. Toy also remembers language, volume, mute and lighting. Signed-in users have private cloud saves. Guest saves stay on the device.

Toy includes all 29 profiles. The Tianwen-2 replay uses local 3D reconstruction with external footage and local MP4 comparison disabled. Verification on physical devices in Bilibili is pending. See the [Toy build and verification guide](./docs/26-bilibili-toy-integration.md) (Chinese).

---

## Supported Vehicles & Mission Profiles

<table>
  <tr>
    <td align="center" width="8%"><img src="./src/assets/vehicles/falcon9.svg" alt="Falcon 9 Block 5" height="86" /><br /><sub><strong>Falcon 9</strong><br />Kerolox · RTLS/ASDS</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/falcon-heavy.svg" alt="Falcon Heavy" height="86" /><br /><sub><strong>Falcon Heavy</strong><br />27-Engine · 4 Profiles</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/super-heavy.svg" alt="Super Heavy" height="86" /><br /><sub><strong>Super Heavy</strong><br />Methalox · Tower</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/starship.svg" alt="Starship" height="86" /><br /><sub><strong>Starship</strong><br />Methalox · Entry</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/new-glenn.svg" alt="New Glenn" height="86" /><br /><sub><strong>New Glenn</strong><br />Methalox · Hover ASDS</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/new-shepard.svg" alt="New Shepard" height="86" /><br /><sub><strong>New Shepard</strong><br />Hydrolox · Dual VTVL</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/zhuque3.svg" alt="Zhuque-3" height="86" /><br /><sub><strong>Zhuque-3</strong><br />Methalox · Land</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/cz10b.svg" alt="Long March 10B" height="86" /><br /><sub><strong>Long March 10B</strong><br />Kerolox · Net Catch</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/tianwen2.svg" alt="Tianwen-2" height="86" /><br /><sub><strong>Tianwen-2</strong><br />Asteroid 2016 HO3</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/change4.svg" alt="Chang'e-4" height="86" /><br /><sub><strong>Chang'e-4</strong><br />Moon · HDA</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/change5.svg" alt="Chang'e-5" height="86" /><br /><sub><strong>Chang'e-5</strong><br />Sample return</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/tianwen1.svg" alt="Tianwen-1" height="86" /><br /><sub><strong>Tianwen-1</strong><br />Mars · Zhurong</sub></td>
  </tr>
</table>

| Vehicle | Mission ID | Launch / Entry | Recovery Mode & Target | Highlights |
|---|---|---|---|---|
| **Falcon 9 Block 5** | `F9_RTLS` | LC-39A | Return to Launch Site (LZ-1) | 9× Merlin 1D, titanium grid fins, folding carbon-fiber landing legs, hoverslam landing |
| **Falcon 9 Block 5** | `F9_ASDS` | LC-39A | Autonomous Spaceport Drone Ship | Downrange ocean recovery, automated barge placement, animated ocean waves & deck touchdown |
| **Falcon Heavy** | `FH_TRIPLE` | LC-39A | Dual Side RTLS (LZ-1 / LZ-2) + Core ASDS (OCISLY) | 27× Merlin 1D coupled ascent, center-core throttle bucket, 3 independent 6-DOF closed-loop recoveries, natural staggered twin landings & double sonic booms |
| **Falcon Heavy** | `FH_EXPENDABLE_CORE` | LC-39A | Dual Side RTLS (LZ-1 / LZ-2) + Expendable Core | Higher-payload profile (46 t); stripped expendable center core burns to depletion while both side boosters land at LZ-1 / LZ-2 |
| **Falcon Heavy** | `FH_TRIPLE_ASDS` | LC-39A | Triple Offshore ASDS (ASOG / OCISLY / JRTI) | Three-barge curvature-aligned Atlantic placement solver with independent offshore landings for all three cores |
| **Falcon Heavy** | `FH_DUAL_ASDS_EXPENDABLE` | LC-39A | Dual Side ASDS (ASOG / JRTI) + Expendable Core | Maximum-payload profile (54 t); dual-barge placement solver, dedicated deck camera + PiP framing, and planned expendable core |
| **Super Heavy** | `SH_CATCH` | Starbase Pad 2 | Mechazilla tower catch | V3 configuration, 33 Raptors (3/10/20 rings), three grid fins, hot staging, pulsed RCS jets, Catch Side view and tower catch criteria |
| **Starship** | `SHIP_CATCH` | 120 km entry interface (EI) | Reentry → Belly flop → Flip → Tower catch | Four flaps steer the descent. Three sea-level Raptors flip the ship, two brake and one guides it between the arms. The three vacuum engines are visual only. |
| **New Glenn 7×2** | `NG_ASDS` | Cape Canaveral LC-36 | Offshore Landing on LPV1 *Jacklyn* | 7× BE-4 methalox engines, 2 aft strakes + 4 fixed-mount articulated forward aero fins, 6 hydraulic landing legs, off-barge 3-engine braking → single-engine hover & lateral translation onto deck |
| **New Shepard** | `NS_SUBORBITAL` | West Texas Corn Ranch | Booster VTVL Pad + Capsule Parachute Dual Recovery | Single BE-3PM hydrolox (18% deep throttle), ring fin + 8 drag brakes, no-flip suborbital VTVL, reusable multi-stage chute engine + retro-cushion capsule, and dual-body director view |
| **Zhuque-3 (ZQ-3)** | `ZQ3_RTLS` | Jiuquan LC-96B | Return to Launch Site (Jiuquan Pad) | 9× TQ-12A methalox engines, stainless-steel hull, grid fins, faceted folding landing legs |
| **Zhuque-3 (ZQ-3)** | `ZQ3_DOWNRANGE` | Jiuquan LC-96B | Downrange Land Recovery (Minqin Pad) | Gobi desert terrain, 60 m × 60 m concrete landing pad, downrange entry & landing gear deploy |
| **Long March 10B (CZ-10B)** | `CZ10B_NET_CATCH` | Hainan Commercial Space Launch Site LC-2 | Downrange net capture on Linghangzhe in the South China Sea | Platform placement solver, cable cinching, four latching hooks, and damped suspension |
| **Tianwen-2** | `TW2_SAMPLING` | 34 m above 2016 HO3 | Co-rotating descent, contact sampling, and ascent | 6-DOF tumbling-site guidance, boom compression, sample mass, and solar-array clearance monitoring |
| **Tianwen-2** | `TW2_REHEARSAL_300M` | 300 m above 2016 HO3 | Descend via 100 m and 34 m, turn back at 3.6 m | Full non-contact descent rehearsal (up to `256×` warp with timeline alarms) |
| **Tianwen-2** | `TW2_REHEARSAL_REPLAY` | 2026-11-20 rehearsal (4h) | 548 reconstructed poses | Scrubbable timeline, attitude-matched 3D view, tumble inset and up to `512×` playback. The regular Web build also supports local MP4 and external comparison footage |
| **Chang'e-4** | `CE4_ORBITAL_DESCENT` | 100 km circular lunar orbit | Deorbit and land on the far side | Apolune burn and nadir-pointing cruise in a 100 × 15 km ellipse |
| **Chang'e-4** | `CE4_ELLIPTICAL_APPROACH` | 240 s before perilune | Final elliptical approach | Nadir pointing, reorientation and braking ignition at 15 km |
| **Chang'e-4** | `CE4_FULL_DESCENT` | 15 km perilune | Powered descent and soft landing | 7,500 N variable-thrust engine, optical avoidance at 2 km and fine lidar scanning at 100 m |
| **Chang'e-4** | `CE4_HOVER_HDA` | 200 m above the surface | Hover, divert and touch down | Four site selectors, gamma cutoff at 4 m and four-leg impact absorption |
| **Chang'e-5** | `CE5_FULL_MISSION` | 200 km circular lunar orbit | Full sample return | Land, collect samples, ascend, phase through four burns, dock and transfer |
| **Chang'e-5** | `CE5_LUNAR_DESCENT` | 200 km circular lunar orbit | Mons Rümker landing | Two-stage hazard avoidance, 8° launch limit, sampling and flag deployment |
| **Chang'e-5** | `CE5_SURFACE_ASCENT` | Lander deck | Lunar surface ascent | 3,000 N engine, tilt and thrust bias experiments, adaptive or open-loop guidance |
| **Chang'e-5** | `CE5_ORBITAL_RENDEZVOUS` | 100 m or 5 km | Lunar orbit rendezvous | LVLH approach, sensor handovers, 21 s claw sequence and 626 mm transfer |
| **Chang'e-5** | `CE5_SKIP_REENTRY` | 5,000 km separation or 120 km EI | Semi-ballistic skip reentry to Siziwang | Online NPC bank-angle skip guidance, lateral S-reversals, dual blackouts, two-stage chute recovery and live altitude–time inset |
| **Tianwen-1** | `TW1_ORBIT_SEP` (Mars default) | 15 s before separation | Orbit Separation | Follow the orbiter burn and Sun-tracking arrays while the capsule coasts to the 125 km interface, then watch landing and rover egress. |
| **Tianwen-1** | `TW1_FULL_EDL` | 15 s before the 125 km interface | Utopia Planitia landing | Lifting entry, plasma glow with continuous relay coverage, bank reversals, supersonic parachute and powered descent |
| **Tianwen-1** | `TW1_CHUTE_TO_LAND` | 20.80 km, Mach 3.41 | Trim, chute and backshell release | Watch heatshield release and leg deployment, choose an evasive direction and see the engine ignite about 1 s after backshell separation |
| **Tianwen-1** | `TW1_HOVER_HDA` | 200 m above the surface | 100 m hover and Zhurong egress | Edit hazards, compete with AI on landing site selection and drive off the twin ramps |

---

## Key Features

- **Watch the full Tianwen-1 flight.** Select Mars → Orbit Separation in the lobby. Leave manual EDL gates and manual site selection off, then start the simulation. Keep Auto on for up to `4×` cruise and `1×` at key events. Selecting `4×` manually disables Auto. Swap the orbiter inset with the main view or press `6` for the orbital view. [Flight guide in Chinese](./docs/24-tianwen1-mars-edl.md#自动飞行观察指南)

- **Tianwen-1 and Zhurong on Mars** (`MARS_EDL`) give you three ways to take control. Fly the entry gates with `A/D` for bank, `R` for reversal and `T/P/J` for trim, chute and backshell release. The legs stay stowed at parachute deployment and start extending about 10 s after heatshield release. Place boulders and craters in the fine scan area, then pick a site at 100 m and compare your landing with the AI from the same hover. The surface demo compresses the wait for rover deployment. Drive Zhurong with `W/A/S/D` or touch controls and save a PNG of the rover alongside the lander. The [mission notes](./docs/24-tianwen1-mars-edl.md) cover flight data, modeling assumptions and manual flight times.
- **Chang’e and Tianwen propulsion effects** share the rocket renderer’s plume expansion, ignition, shutdown and shock spacing calculations. Shock patterns fade in vacuum. Local density and nozzle clearance shape the Mars plume. Thruster commands drive the jets during rendezvous, capsule roll control and Tianwen-2 sampling. [Rendering notes in Chinese](./docs/12-render-modernization.md#跨任务推进特效)

- **Chang'e-5 lunar sample return & skip reentry** covers the full return chain from a 200 km circular lunar orbit back to Siziwang Banner. After drilling, scooping and flag deployment at Mons Rümker, the ascender inherits the lander's position and tilt, climbs into a 15 × 180 km orbit via adaptive explicit guidance, completes four phasing burns and docks via the 21-second three-claw lock and 626 mm sample transfer. From the completion banner—or directly from the lobby—`CE5_SKIP_REENTRY` continues from 5,000 km orbiter separation or 120 km entry interface with online numerical predictor-corrector (NPC) bank-angle guidance, lateral S-reversals, dual blackouts, skip vs direct-ballistic comparison, day/snow-night Siziwang lighting, multi-Worker Monte Carlo sweeps, and a live altitude–time skip-profile inset.

- **Lunar soft landing and autonomous hazard avoidance (Chang'e-4)** begins with a deorbit burn from a 100 km circular orbit and a nadir-pointing cruise in a 100 × 15 km parking orbit. Optical screening at 2 km hands off to 3D lidar at 100 m. Place obstacles manually or scatter them by seed, then compare four HDA strategies on the same terrain with one click. Overlay their ghost trails and touchdown sites in 3D. Orbit, LCAM / 3D Moon and hazard insets follow the descent through elastoplastic compression of the four legs. Queqiao telemetry and synthesized structure-borne sound can be toggled independently.

- **Asteroid Sampling & 4h Pose-Reconstructed Replay** builds on Zhuoxiao's MIT-licensed 2016 HO3 polyhedral shape, non-principal-axis tumbling reference, and 548-frame pose index. Six-degree-of-freedom guidance tracks a moving surface target, paired with single-WebGL-context offscreen **3D Model View**, **Tumble Inset**, granular **Mechanics Guides Legend** (inertial/body-fixed trajectory, LOS, Sun vector, angular momentum `L`, body axes, and target zone), scrubbable 4h timeline, and, in the regular Web build, local MP4 drag-and-drop or optional external comparison media (`VITE_HO3_MEDIA_BASE_URL`). Switch among chase, body-fixed, navigation, sampler, selfie, and split views with keys `1–6`.

### 1. Deterministic 6-DOF Physics & Multi-Phase Closed-Loop GNC

- **Bitwise Reproducible**: No `Math.random()`, no wall-clock dependence—identical configurations produce bitwise-identical runs. Executed in a dedicated Web Worker with fixed-rate scheduling (200 Hz RK4 physics, 100 Hz control, 10 Hz guidance, 20 Hz telemetry; guidance steps up to physics rate below 20 m altitude).
- **Hoverslam / Suicide Burn**: Because Falcon 9 and Zhuque-3 have a thrust-to-weight ratio greater than 1 even at minimum single-engine throttle, hovering is physically impossible. The guidance computer solves the unique ignition instant online via bisection and combines ZEM/ZEV optimal energy guidance, terminal throttle bisection, and touchdown cutoff.
- **Five-Phase Closed-Loop Guidance**:
  - **Ascent**: Gravity turn, Max-Q throttle bucket, axial g-limit, and backward MECO propellant budget planning
  - **Boostback**: Impact-point prediction with secant solver for burn duration and azimuth
  - **Entry**: 1D bisection for target entry velocity with peak dynamic-pressure protection (plus heating, g-load, and L/D flap trim for Starship)
  - **Aero Descent**: Grid-fin / aero-flap trim feedforward and lateral miss-distance correction
  - **Powered Descent & Capture** uses ZEM/ZEV optimal guidance and online ignition bisection, with touchdown, tower-arm catch, or net-catch criteria for each mission.
- **Multi-Worker Monte Carlo Dispersion & Telemetry Export**: Parallel Web Worker pool batch dispersion sweeps (wind, dry mass, thrust, entry dispersion) for single-booster missions with bitwise-identical seeded aggregation, landing scatter statistics, and JSON/CSV telemetry export (multi-booster Falcon Heavy Monte Carlo is not yet enabled).

### 2. Three.js 3D Visualization

- **Procedural Models and Liveries** use Three.js `BufferGeometry` and Canvas textures for vehicles, sites, and recovery facilities. The Chang’e-4 lander and Tianwen-1 orbiter also use [GLB models included in the repository](./public/models/). The distant Earth view uses NASA Blue Marble imagery.
- **Detailed Vehicle Modeling**:
  - Dedicated pristine factory liveries with an optional **Sooty Livery (Easter Egg)** toggle in view settings (including Falcon 9 leg-shadow masking and Zhuque-3 stainless/painted aft skirt details)
  - Vehicle-specific grid fins, folding/deploying A-frame landing legs with telescoping struts, Merlin 1D / Raptor engine clusters, hot-stage ring, chines, heat-shield tiles, and aero flap hinge covers
  - Long March 10B has a seven-engine layout. Four hooks latch onto the cinching cable grid during recovery, and a second-order spring–damper model drives the animation as the suspended booster settles.
  - The Long March 10B and Zhuque-3 specifications support additional vehicle variants with different fairing and stack dimensions.
- **WebGL2 + HDR Post-Processing & Procedural Audio** includes MSAA, 4-mip Dual-Kawase Bloom, AgX tone mapping, on-demand tracking shadows, single-pass 3-layer cumulus clouds, propellant-coded methalox blue / kerolox yellow plumes with logarithmic high-altitude vacuum expansion, launch/impact particles, ocean wave normals, and synthesized engine roar, double sonic booms, and multi-booster spatial audio. You can switch lighting and rendering quality during flight.
- **Earth mission cameras** include Chase, Onboard, Pad, Orbit, Split, Tower or Recovery Platform, and Entry. Falcon Heavy adds Director, Twin Pads and Triple Split. Super Heavy adds Catch Side to the camera menu.

### 3. Aerospace Broadcast UI (Bilingual ZH / EN)

- **Playback controls** include pause, a 0.5 s step, restart, camera selection and event replay. Manual speeds reach `16×` for Earth rockets, `16×` to `64×` depending on the lunar profile, `64×` for Tianwen-1 and `512×` for Tianwen-2 historical replay.
- **Auto-Warp** speeds up coasts and slows down before milestones. Select **Skip wait** to end an observation early. Selecting any speed manually disables Auto-Warp. Tianwen-1 caps automatic playback at `4×`. The default limit is `32×` for Chang’e-4 orbital descent and Chang’e-5 lunar descent, full mission and skip reentry. Other lunar profiles default to a `16×` limit. Chang’e-4 hover starts in manual playback.
- **Right Engineering Panel (4 Tabs)**:
  - **Propulsion**: Live engine cluster diagram, thrust/TWR, throttle, propellant & RCS status
  - **Guidance**: Impact/ZEM radar, `t_go`, ZEM/ZEV, ignition margin, side-by-side pitch/AoA gauges, dynamic pressure `q`, Mach number, and control surfaces, with a header shortcut to the full decision log
  - **Charts**: Altitude profile, speed–altitude suicide-burn boundary, throttle history, and dynamic pressure (plus reentry heat flux and g-load for Starship), with compact bottom JSON/CSV telemetry exports
  - **Settings**: Timeline alarms, camera mode, render quality, night lighting, camera shake, sooty livery toggle, and engine audio volume
- **HUD Layers & Custom Keybindings**: The top-bar Layers menu controls every overlay (with left-side Flight Controls (`F`) and right-side Guidance Telemetry (`G`) hidden by default for a clean 3D view; Guidance Telemetry automatically shifts below the Director PiP when active), alongside Clean View (`H`) and rebindable keyboard / Xbox gamepad controls inside the Guide modal.
- **Tools Menu, Avionics Ghost Buttons & Vector Wordmark**: Features low-glare deep-space avionics ghost controls, unified dark frosted dropdowns, and a zero-flash inline SVG brand wordmark. The top-bar Tools menu gathers three dedicated frosted-glass modals—**Parameters**, **Monte Carlo** (parallel worker-pool scatter & statistics with background persistence and single-run replay), and **Decision Log** (active-phase filters, saturated-only toggle, keyword search, and `L` shortcut)—plus one-click live switches for **Day/Night Lighting** and **High Quality / Balanced**. The interface switches seamlessly between Chinese and English with self-hosted offline fonts.

---

## Architecture

Strict one-way layered dependencies: `guidance/` and `control/` **never import `physics/`** (guidance relies solely on its own predictor, never ground-truth physics), and `render/` **never imports `physics/`, `guidance/`, or `sim/`**.

```text
src/
├── core/       Math (vectors/quaternions/solvers) · RK4 integrator · constants · site definitions
├── physics/    US1976 atmosphere · J2 gravity · aerodynamics · variable-mass rigid body · frames
├── vehicle/    Vehicle specs & variants · engines/gridfins/flaps/RCS/actuators · state machine · mission registry
├── guidance/   Ascent · boostback · entry · aero descent · landing/catch · online trajectory predictor
├── control/    Attitude control · control allocation (TVC / grid fins / flaps / RCS) · throttle
├── sim/        Simulation runner · Web Worker · telemetry · Monte Carlo · tower and net catch · export
├── render/     Three.js scene · procedural vehicle models & liveries · plumes/particles/world · cameras
├── audio/      Web Audio synthesis · rocket acoustics · structure-borne lander sound
├── toy/        Bilibili Toy SDK integration, sharing, screenshots, saved data and My Lab
├── ui/         Broadcast HUD · event arc · engineering panel · engine diagram · charts · standalone modals
└── app/        Application bootstrap, routing & state coordination
```

The project uses strict TypeScript and native DOM APIs. Asteroid, lunar, skip reentry and Mars physics and scenes load on demand. The regular Web build also defers loading the Tianwen-2 replay data. Run `pnpm test` for current test counts. Set `LUNAR_BENCHMARK`, `CATCH_MATRIX` or `SHIP_MATRIX` to `1` to enable the corresponding benchmark or dispersion matrix.

---

## Known Boundaries & Documentation

- All physical, propulsion, and aerodynamic parameters are simplified engineering approximations from public sources; payload margins and extreme crosswind landing attitudes differ from real operational vehicles.
- High-detail terrain surrounds the launch and recovery sites. The distant globe uses satellite imagery with a procedural fallback.
- The Queqiao link and structure-borne sounds are illustrative models. The four-strategy comparison uses the same 200 m terminal profile for each run and excludes orbital fuel use.
- Detailed design specs, engineering notes, and verification reports live in [`docs/`](./docs/README.md) (primarily in Chinese):
  - [docs/01–05](./docs/README.md): Vehicle parameters, flight profiles, GNC algorithms, and system architecture
  - [docs/06-open-issues.md](./docs/06-open-issues.md): Engineering lessons learned and known boundaries
  - [docs/12-render-modernization.md](./docs/12-render-modernization.md): Rendering pipeline and HDR visual design
  - [docs/13-starship-tower-catch.md](./docs/13-starship-tower-catch.md): Starship flip, engine step-down and tower clearance
  - [docs/15-falcon-heavy-multi-booster.md](./docs/15-falcon-heavy-multi-booster.md): Falcon Heavy multi-booster recovery, multi-barge solver & broadcast director design
  - [docs/16-new-glenn-recovery.md](./docs/16-new-glenn-recovery.md): New Glenn 7×2 parameter calibration, off-barge hover-translate guidance, LPV1 *Jacklyn* & LC-36 modeling
  - [docs/17-new-shepard-recovery.md](./docs/17-new-shepard-recovery.md) · New Shepard booster and capsule recovery, parachutes
  - [docs/18-change4-lunar-hda.md](./docs/18-change4-lunar-hda.md) · Lunar terrain, lidar and site selection
  - [docs/19-change4-full-descent.md](./docs/19-change4-full-descent.md) · Powered descent from 15 km and optical hazard avoidance
  - [docs/20-change4-orbital-descent-and-ui.md](./docs/20-change4-orbital-descent-and-ui.md) · Lunar orbits, HUD, Queqiao, lander audio and HDA comparison
  - [docs/21-change5-sample-return.md](./docs/21-change5-sample-return.md) · Chang'e-5 sampling, ascent, orbital rendezvous and sample transfer
  - [docs/22-change5-skip-reentry.md](./docs/22-change5-skip-reentry.md) · Chang'e-5 5,000 km separation, semi-ballistic skip reentry NPC guidance and Siziwang recovery
  - [docs/23-lunar-interactive-gameplay.md](./docs/23-lunar-interactive-gameplay.md) · Manual lunar site selection and docking
  - [docs/24-tianwen1-mars-edl.md](./docs/24-tianwen1-mars-edl.md) · Tianwen-1 Mars EDL gates, landing site selection and Zhurong surface operations
  - [docs/25-super-heavy-v3-flight-16.md](./docs/25-super-heavy-v3-flight-16.md) · Super Heavy V3 boostback, tower catch and Flight 16 comparison
  - [docs/26-bilibili-toy-integration.md](./docs/26-bilibili-toy-integration.md) · Bilibili Toy packaging, features and verification

---

## A Few Personal Notes

This project began on August 19, 2026, the day Zhuque-3 achieved its first successful booster recovery. On a whim, I asked Claude to look up public references on Falcon 9 and build a recovery simulator anyone could open straight in a browser.

Most of the research and coding has been driven autonomously by AI. I hope this little tool shares some spaceflight knowledge and lets more people experience the beauty of engineering and science firsthand. It certainly still has rough edges—if you spot an issue, feel free to open one or send a PR to help improve it.

Whether it is China or the United States, a commercial startup or a national agency, successfully recovering an orbital rocket is a remarkable achievement in its own right. Every technology has its pioneers and those who follow, yet the progress ultimately belongs to all of humanity. Objective discussion is always welcome—please leave sarcasm and fanboy tribalism at the door.

## Contributing

Contributions, issues, and technical discussions are welcome! Whether you want to add new reusable vehicles or recovery profiles, refine GNC guidance and control algorithms, improve procedural Three.js modeling and visuals, or expand tests and bilingual documentation, feel free to open a Pull Request:

1. Fork the repository and create a feature branch (e.g. `feat/new-vehicle` or `fix/landing-guidance`)
2. Respect the layered architecture boundaries (`guidance/` and `control/` must not import `physics/`; `render/` must not import `physics/`, `guidance/`, or `sim/`)
3. Verify typechecks and tests pass before opening a PR:
   ```bash
   pnpm typecheck
   pnpm test
   ```
4. Open a Pull Request describing your changes and verification results

> **Contributing Guide & Licensing**: See [CONTRIBUTING.md](./CONTRIBUTING.md) for full guidelines and licensing terms. By opening a PR, you agree that your contribution is licensed under GNU GPL-3.0, subject to the Section 7 Unmodified Embedding & Display Exception and the free special-licensing policy for education, public outreach, and spaceflight organizations detailed in Section 2 of [NOTICE.md](./NOTICE.md).

---

## License, AI Disclaimer & Trademarks

- **License**: The original source code of this project is licensed under the [GNU General Public License v3.0 (GPL-3.0)](./LICENSE); derivative works must also be released under GPL-3.0 (preventing closed-source rebranding and resale).
- **Embedding Exception & Free Special Licensing** (see Section 2 of [NOTICE.md](./NOTICE.md)):
  - **Unmodified Embedding & Display Exception (GPL-3.0 Section 7)**: Spaceflight creators, classrooms, science museums, and organizations are welcome to record, livestream, self-host, or embed the unmodified build via `iframe` / WebView—provided all copyright, attribution, and disclaimer notices remain visible—without triggering GPL copyleft on the host system.
  - **Free Non-GPL Special Licensing**: Universities, non-profit exhibitions, and aerospace or commercial spaceflight organizations wishing to deeply integrate or customize modules inside closed-source systems may contact the author via GitHub to request a **free written non-GPL license**.
- **AI Assistance Disclosure**: This project was designed and built with AI assistance throughout (including GPT 6.3 Astra, Gemini 4 Neon, Claude Fable, and Claude Opus; special thanks to [@cycsics](https://github.com/cycsics/) for AI subscription support).
- **Engineering Safety Disclaimer**: Intended for spaceflight education, algorithm demonstrations, and technical discussion. **All models are simplified approximations with no guarantee of accuracy or engineering suitability, and are not suitable for real aerospace engineering design, safety assessment, or operational decisions; the software is provided "AS IS" without warranty of any kind.**
- **Trademarks & Liveries** belong to their respective owners. These include SpaceX and its vehicles, Blue Origin and New Glenn / LPV1 *Jacklyn*, LandSpace and Zhuque-3, CASC, CALT, CHINAROCKET, Long March 10B, Linghangzhe, Hainan Commercial Space Launch Site, Tianwen-2, Chang'e-4, and CNSA. The project has no official affiliation, authorization, sponsorship, or endorsement from those organizations. See [NOTICE.md](./NOTICE.md) and [THIRD-PARTY-LICENSES.txt](./public/THIRD-PARTY-LICENSES.txt).
- **Public Sources & Third-Party Open-Source Credits** include `exoplanet5/tianwen-2` (MIT License, 2016 HO3 shape and pose reconstruction), `three-globe` (MIT License), NASA Blue Marble, public Chang'e-4 imagery from the Chinese Lunar Exploration Program, LandSpace, Xinhua, People’s Daily, CCTV News, China Pictorial, Wikipedia, HuijiWiki’s Satellite Wiki, Weibo contributors @空天逐梦 and @卡尔达瓦里希, and Bilibili creator @云上天镜SpaceLens. See [NOTICE.md](./NOTICE.md) for source links.
- **Hosting**: The primary live demo is hosted and accelerated by [Tencent EdgeOne Makers](https://edgeone.ai), with a fallback mirror on GitHub Pages.
