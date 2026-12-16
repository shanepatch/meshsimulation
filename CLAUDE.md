# Maritime Mesh Planner

Planning tool for maritime mesh networks of DTC BluSDR radios: ground stations, ships, USVs, relay UAVs and logistics UAVs, plus satellite C2 links. Part of NMP1983 (Aeron Solutions / AeroPM). Owner: Shane.

**Read `SPEC.md` in full before planning or changing behaviour.** It is the source of truth:
- link physics: §4–5;
- mesh airtime model: §6;
- satellite links: §6.9;
- reference mission: §7.1;
- optimiser: §8;
- calibration: §11.1;
- information still needed: §13.

## How to work
- Use Plan Mode at the start of each milestone in SPEC §10, and confirm the plan with Shane before writing code. Do one milestone at a time.
- Accuracy over features. Every displayed number must trace to an equation in SPEC.md, a cited datasheet value, or a parameter labelled **assumed** or **calibrated** in the UI. Never silently invent a radio or MAC parameter: add it to the preset file, mark it assumed, and add it to SPEC §13 if it needs confirming.
- Run `npm test` before finishing any change. Every analytical check in the spec must stay green: the horizon table in §7.1, the mesh cases in §6.8, and the copied Range Planner validation cases.
- When the spec is ambiguous or a result looks physically wrong, stop and ask. Don't tune numbers to look plausible.

## Relationship to the UAS Range Planner
- Sibling project: `../uasrange` (Vite + TypeScript + Leaflet + uPlot, static site). Its `src/model/` holds the proven propagation core and `validation.test.ts`.
- Copy that core into `src/model/propagation/` along with its tests, and record the source commit in `SOURCE.md` there. **Never modify files in `../uasrange` from this project.**
- The airspace data (`../uasrange/public/data/airspace.geojson`, from the DAH effective 26 Nov 2026) and the DAH parser can be reused for permitted-area constraints.

## Architecture rules
- Same stack and deployment as the Range Planner:
  - static site with relative paths (`base: './'`);
  - libraries bundled locally, no runtime CDNs;
  - map tiles are the only external requests.
- `src/model/` is pure TypeScript in SI units with no DOM. It covers propagation, USV effects, SNR to PHY rate, topology, conflict graph, airtime allocation, routing, satellite links and the optimiser. It must run headless under Node, because the future ground control station add-on (SPEC §12) will call it.
- UI code never does maths. Units are converted only at the UI boundary (km/NM, m/s/kt/km/h, m/ft, kbit/s/Mbit/s).
- The optimiser and parameter sweeps run in a Web Worker, with progress reporting and a stop button. Seed all randomness and store the seed in the scenario.
- Radio, antenna, platform and satellite presets live in JSON data files, with each value's source (datasheet, assumed, Silvus-derived or calibrated).
- Scenarios save and load as JSON, and share via the URL hash.

## Key domain facts (don't re-derive or contradict)
- **Radios:** BluSDR-30 is 1 W per chain, 2 chains, −98 dBm at 2.5 MHz QPSK½. BluSDR-90 is 5 W per chain. BluSDR-6 is 200 mW per chain. Noise figure is derived (≈7 dB) and still to be confirmed with DTC.
- **MeshUltra MAC is not public.** The η₀ and δ overhead model in SPEC §6.4 is a stand-in until DTC data or flight-test calibration replaces it.
- **Satellite options:**
  - Starlink is excluded for UAS C2 because its terms prohibit drone control.
  - Iridium Certus showed poor availability in Shane's trials.
  - Viasat Velaris (GEO, L-band) is the primary satellite C2 candidate.
  - Amazon Leo for Government is a candidate for higher-rate links, pending its usage terms and coverage.
- **Dynamic control (SPEC §12)** is advisory only: an operator approves every move, the planner fails safe, and every recommendation and decision is logged.

## Layout (milestone 1)
- `src/model/propagation/`: verbatim copy of uasrange `src/model` at `d032cf3`. Don't edit; if you must, log it in its `SOURCE.md` and update the hash (`scripts/source-manifest.test.ts` enforces this).
- `src/model/checks/`: spec checks that aren't part of a module (§7.1 horizons, headless run, §11 USV cases).
- `src/model/sea/` (M2): sea-state table → Hs, Tp, σh, heave σ, crest; wave blockage.
- `src/model/link/` (M2): `twoRayDetailed` (H/V pol, per-ray elevation weights, direct-ray loss; equals the copied core for V/no pattern), elevation pattern, height sampling (64 equal-probability; GH-7 cross-check), `pathGain` (heave grid, blockage, MRC → distribution: mean, p5, outage), bank loss.
- `src/model/phy/` (M3): noise floor and NF derivation, mode table + COFDM rate (assumed numerology, overhead calibrated to 87 Mbit/s), rate over motion (mean, mode shares, 95 % planning rate).
- `src/model/links/` (M3): `MeshNode`, `LinkSettings`, `linkRecord` (both directions, §5.3; equals the copied `linkBudget` on the §9 Bellambi case), `allLinkRecords`.
- `src/model/mesh/` (M4a–b): abstract `MeshNetwork` (directed links + `hears`), `meshFromLinks`, conflict graph + Bron–Kerbosch cliques, η(N) with collision domain incl. idle nodes, airtime/min-hop routing, `allocate` (strict priority by number, α-fair progressive filling, C2 margin, achievable rates, latency, per-node airtime). §6.8 cases in `mesh.test.ts`.
- `src/model/mesh/ideal.ts` (M4c): ideal multi-commodity LP per priority class; the solver is injected (`LpSolver`), HiGHS wasm (`highs` 1.16.0) in tests and app. In the browser build (M5+) the wasm file needs `locateFile` to a bundled asset (no CDN).
- `src/model/sat/` (M4d): GEO geometry and masking, `backhaulNetwork` (satellite/internet edges + shared up/down resources), preset conversion. Mesh routing (`use`: mesh/any/requireBackhaul), `allocate` (satPolicy meshPreferred/satPreferred/both; priority M/G/1 latency) and `idealAllocate` take backhaul; `mesh/requirements.ts` flags C2 margin, round trip (2.0 s), failsafe (20 s), video minimum.
- `src/model/scenario/` (M5): `Scenario` (plain JSON, SI), `buildLibrary` (preset JSON → model values), `nodeFromPlatform`, `analyseScenario` (links → mesh → backhaul → allocation → ideal → flags; structured-clone safe), `routeProfile`/`etaCurve` (chart data), `fixtures/reference.ts` (reference mission, `@public-round`).
- UI (M5): `src/worker/` (model worker: analyse, profile; HiGHS via `highs/runtime?url`), `src/ui/modelClient.ts`, `ui/map.ts` (nodes draggable, links by 95 % mode, failed/one-way dashed, hearing layer, schematic satellite paths, route highlight), `ui/panels.ts` (inputs), `ui/bottom.ts` (flows+flags, network, link inspector, charts), `state/` (store, preset loading, localStorage `meshsim.scenario`). `public/data/` holds airspace + coastline copied from uasrange (see `public/data/SOURCE.md`). `npm run smoke` = build + Playwright smoke test (`scripts/smoke.mjs`).
- `src/model/mission/` (M6): `track.ts` (piecewise great-circle tracks, coordinated-turn bank), `logistics.ts` (delivery template, intercept), `run.ts` (`runMission` time stepping with link cache, seeded LEO outages, endurance check, `analyseAt` for one moment, default = mid outbound cruise), `sweep.ts` (`runSweep`, 30 s step), `random.ts` (mulberry32). Scenario gains `mission`, `seed`, node `velocity`. SPEC §7a.
- UI (M6): `ui/timeline.ts` (time strip: play, slider, run summary), `ui/missionViews.ts` (Mission tab, link mode against time, Sweeps tab). Runs and sweeps use a second worker (`runner`); Stop terminates and restarts it.
- `public/data/presets/*.json` (M3): radios, antennas, platforms, phy; every value `{value, source}` (checked by `src/model/checks/presets.test.ts`). Hardware facts from Flight Technologies (Dec 2026) are source `integrator`.
- `scripts/reference/usv_reference.py`: independent Python reference for the §11 cases (`python3 -I`, numpy). New modules go beside `propagation/` with their own tests.
- `npm test` = `tsc` (app) + `tsc -p tsconfig.model.json` (src/model against Node 22 globals only, no DOM) + Vitest. `types/model-node.d.ts` is a type-only shim for `BlobPart`.
- `npm run build:public` rounds fixture positions (same plugin as uasrange) and runs `scripts/verify-public.mjs`.
- No CI yet (local `npm test` only, Shane's choice).

## Status
- Phase 1 (M1–M4d), M5 (static UI) and M6 (time stepping, mission template, sweeps) done (16 Dec 2026). Next: Phase 3, M7 optimiser (plan with Shane first). Deploy: push to `main` → `.github/workflows/deploy.yml` (test, bump version, build, FTPS to https://aeronsolutions.com/meshsimulation/, commit `Release vX [skip ci]`). Pull after each push.
- Shane may change traffic prioritisation later and choose video rates by camera/codec: keep both as data.
- 87 Mbit/s is DTC marketing: a PHY ceiling only. Shane expects ≤ 10 Mbit/s delivered (Silvus trials ≈ 4 Mbit/s with video). Never tune toward these.
- MIMO convention: path gain from `pathGain` is per single branch, or the MRC power sum with two heights; M3 adds `mimoGainDb` for one height and `mimoGainDb − 3` for two.
