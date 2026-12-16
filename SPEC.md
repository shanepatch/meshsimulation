# Maritime Mesh Planner — SPEC

**Owner:** Shane, Aeron Solutions · **Project:** NMP1983 (AeroPM) · **Status:** spec v1.9, 16 Dec 2026 · **Companion to:** UAS Range Planner (`../uasrange`, deployed at aeronsolutions.com/uasrange) · **Live:** https://aeronsolutions.com/meshsimulation/

This is the source of truth for the build. `CLAUDE.md` in the repo root points here. Read this file in full and use Plan Mode before writing code. Accuracy of the physics and the network model matters more than features: every number the app shows must be traceable to an equation in this spec, a cited datasheet value, or a parameter clearly labelled as assumed or calibrated.

## 1. Purpose

A planning and analysis tool for maritime mesh networks of DTC BluSDR radios. The nodes can be ground stations, uncrewed surface vessels (USVs), relay UAVs and logistics UAVs. The tool answers four questions:

1. **Links:** for every pair of nodes, what is the received signal, SNR and achievable data rate over the sea, including sea-surface reflection, earth curvature and the effects of small, moving USVs?
2. **Mesh:** given those links, how does traffic actually flow through the mesh? What end-to-end throughput and latency does each flow get, accounting for the shared radio channel, multi-hop relaying and per-node overhead?
3. **Scenarios:** as nodes move over time (a logistics UAV flying to a ship, USVs holding station or transiting), where and when does the required service hold or fail?
4. **Optimisation:** what is the smallest or cheapest mix and placement of USV and UAV relays, at what altitudes, that keeps the logistics UAV connected to its controlling station for the whole mission?

A future add-on (section 12) feeds live positions in and recommends relay movements to the ground control software.

## 2. Relationship to the UAS Range Planner

- The propagation core (geometry, free-space loss, spherical-earth two-ray with seawater reflection, Ament roughness, divergence factor, knife-edge obstacles) already exists in the Range Planner at `../uasrange/src/model/`, with its validation cases in `validation.test.ts` (Range Planner spec §9). For v1, copy that module into this repo as `src/model/propagation/` together with its tests, and record the source commit in `src/model/propagation/SOURCE.md`. Do not edit `../uasrange` from this project. Once both apps are stable, the two copies should be merged into one shared package; flag any divergence you introduce.
- The Range Planner's DAH airspace parser and `public/data/airspace.geojson` (R421A/B, M440A–P, M441, M442A–E, M444A–C from the 26 Nov 2026 DAH) can be reused the same way for permitted-area constraints.
- Everything below that is new (USV effects, air-to-air links, SNR-to-rate mapping, mesh capacity, routing, optimisation) is added to that shared core, with its own tests.
- Same deployment approach: static site, no server, libraries bundled locally, map tiles the only external request. The optimiser runs in a Web Worker so the UI stays responsive.

## 3. Nodes

Each node has:

| Field | Notes |
|---|---|
| Name, type | Ground station / USV / Relay UAV / Logistics UAV / Ship (fixed or moving) |
| Position | Fixed lat/long, or a track (waypoints with times or speeds), or a station-keeping box for USVs |
| Radio | Preset (BluSDR-6, BluSDR-30, BluSDR-90, Custom): Tx power per chain, chains, noise figure, bands |
| Antennas | Type (omni / directional / sector), gain, horizontal and vertical beamwidth, boresight (fixed bearing or tracking a named node), feeder loss, number of antennas and their vertical spacing |
| Antenna height | AMSL for ground stations; above waterline for USVs and ships; altitude AMSL for UAVs |
| Role | Controlling station (C2 source), relay only, or endpoint |
| Platform limits | USV: max speed, sea-state limits, endurance. UAV: altitude range, cruise speed, endurance. Used by the optimiser. |

Presets: ARACE Phoenix as relay or logistics UAV; a generic 2.5 m USV with antenna 1.0–1.5 m above waterline; the Beecroft and Bellambi ground stations from the Range Planner.

## 4. Link physics

All calculations are in SI units internally (m, s, Hz, dBm). Every link is computed in both directions, because Tx power and antennas can differ.

### 4.1 Base model (from the Range Planner, unchanged)

- **Geometry:** spherical earth, R = 6,371 km, effective radius a = k·R with k a scenario setting (default 4/3).
- **Free-space loss:** FSPL = 20·log10(d) + 20·log10(f) − 147.55 dB.
- **Two-ray over sea:** bisection for the reflection point on the curved earth; effective heights; grazing angle ψ; path difference Δ = 2·h1′·h2′/d; seawater permittivity from the single-Debye model (ε∞ = 4.9, εs = 69, τ = 8.6 ps, σ = 5 S/m); Fresnel reflection coefficient for the chosen polarisation (vertical default, horizontal selectable); divergence factor D; Ament roughness ρ = exp(−2·(2π·σh·sinψ/λ)²); excess gain 20·log10|1 + Γ·D·ρ·e^(−j2πΔ/λ)|.
- **Radio horizon:** √(2a·h1) + √(2a·h2). Beyond it, no link.
- **Named obstacles:** single knife-edge per path, ITU-R P.526 J(v), largest obstacle only.

### 4.2 Sea state as one setting

The user picks a sea state (Douglas 0–6) or enters significant wave height Hs directly. Derive the RMS surface height σh = Hs/4. σh feeds the Ament roughness term. Hs also drives USV motion (4.3) and wave blockage (4.4), so all three effects stay consistent.

Sea-state table (v1.3, **assumed**, agreed 15 Dec 2026): Hs is the midpoint of the Douglas band; the default peak period is the fully developed Pierson–Moskowitz value Tp = (2π/0.877)·√(Hs/(0.21·g)) ≈ 4.99·√Hs. That is local wind sea; offshore swell is often longer (8–12 s), so Tp is editable. The heave σz and σh can also be overridden.

| Douglas | Band (m) | Hs (m) | Tp (s) |
|---|---|---|---|
| 0 Calm (glassy) | 0 | 0 | – |
| 1 Calm (rippled) | 0–0.1 | 0.05 | 1.1 |
| 2 Smooth | 0.1–0.5 | 0.3 | 2.7 |
| 3 Slight | 0.5–1.25 | 0.875 | 4.7 |
| 4 Moderate | 1.25–2.5 | 1.875 | 6.8 |
| 5 Rough | 2.5–4 | 3.25 | 9.0 |
| 6 Very rough | 4–6 | 5.0 | 11.2 |

### 4.3 USV antenna motion

A small USV's antenna moves vertically with the swell, by a large fraction of its height. At 1.2 m above the waterline, ±0.5 m of heave changes the interference pattern a lot.

- Model the antenna height as h = h0 + z, with z normally distributed, mean 0 and standard deviation σz. Default σz = 0.25·Hs, user-adjustable, with a note that roll and pitch on a small hull add to this.
- Compute the two-ray gain at a set of heights and report three things per link. Use 64 equal-probability heights (normal quantiles at (i + ½)/64, weight 1/64) for all three; 7-point Gauss–Hermite quadrature is kept as a cross-check of the mean only, because its weights are too coarse for a 5th percentile (v1.3, agreed with Shane 15 Dec 2026). When both ends move, their motions are independent (a 64 × 64 grid):
  - **mean received power**, the power average over the height distribution;
  - **outage probability**, the fraction of time the received power is below the threshold for the chosen data rate;
  - **5th-percentile received power**, used as the planning value for C2.
- Clamp h at a minimum of 0.3 m.
- The same method applies to UAV altitude hold error (default σ = 5 m), which mainly matters for air-to-air links.

### 4.4 Wave blockage of the direct path (low antennas)

When the antenna is only a metre or two above the water, nearby wave crests can block part of the direct path and the first Fresnel zone.

- Treat the wave crest as a knife edge at distance x_c from the USV, of height h_c = Hs/2 (a typical crest above mean level), with x_c = the wavelength of the dominant swell, which is 1.56·Tp² metres for peak period Tp in seconds (deep-water dispersion). Default Tp from the sea state.
- Ray height at x_c follows the 4/3-earth geometry used for obstacles; compute v and J(v) as in 4.1.
- Apply this loss only to the direct ray. Average it over the heave distribution of 4.3, which captures the antenna rising above and dropping below the crests.
- Show it as its own term in the link breakdown, labelled "wave blockage (approx.)", with a note that it is a simplification.

### 4.5 Air-to-air links

- Use the same two-ray model. Both ends are high, so the reflection point is far from both, the grazing angle is small and the divergence factor is strong. The model already handles this.
- Add elevation antenna patterns: for UAV omni antennas, a vertical pattern with gain falling off away from the horizontal, defined by vertical beamwidth (default 60°) with a −10 dBi floor. Shape (assumed): loss = 12·(θ/θ3dB)², as the Range Planner's horizontal pattern. Apply the pattern to the direct and the sea-reflected ray separately, each at its own departure angle (v1.3). This matters for steep geometry, for example a relay UAV almost directly above a USV.
- Optional bank-angle loss: a constant penalty in dB applied while a UAV is turning (default 0 dB; typical 5–10 dB), so the user can test sensitivity.

### 4.6 Height diversity and MIMO

If a node has two antennas at different heights, compute the two-ray gain for each and combine the branches with maximal-ratio combining: the SNRs add in linear terms. The single-antenna case uses one branch plus the fixed MIMO combining gain setting (default 3 dB), matching the Range Planner. With two heights, MRC of the two branches replaces the 3 dB rather than adding to it, because the two antennas are the two chains (as the Range Planner's budget does; agreed 15 Dec 2026). Height diversity is modelled at one end of a link only. The 3 dB itself is assumed: a 2×2 link with space-time coding could gain about 6 dB, depending on DTC's MIMO mode (§13).

### 4.7 Ducting (optional, off by default)

In the Australian summer, evaporation ducts over the sea are common and can extend low-level links well beyond the normal horizon. Do not model duct propagation physically in v1. Instead, give the user a k-factor sweep (1.0 to 4.0, plus an "infinite k" flat-earth case) and a visible warning that real ranges for low-height links can be much longer or shorter than predicted on a given day.

## 5. From received power to data rate

The Range Planner used a single sensitivity threshold. The mesh planner needs the data rate each link can carry, because that is what limits the mesh. Work in SNR, not received power.

### 5.1 Noise and SNR

Noise power in the channel: N = −174 + 10·log10(B_occ) + NF dBm, where B_occ is the occupied bandwidth in Hz and NF is the receiver noise figure. SNR = Pr − N, after the diversity combining in 4.6.

Calibrate NF against the datasheet: −98 dBm sensitivity at 2.5 MHz with QPSK rate 1/2 implies NF + required SNR ≈ 12 dB. With the assumed SNR thresholds below, that gives NF ≈ 7 dB. Store NF per radio preset and mark it "derived, to be confirmed with DTC".

Add an optional interference-and-noise rise setting per site, in dB (default 0), for busy ports or co-channel users.

### 5.2 Adaptive modulation and coding

The BluSDR radios adapt modulation (BPSK, QPSK, 16QAM, 64QAM) and code rate (1/2, 2/3) to the link. Model each link's PHY rate as the highest mode whose SNR threshold is met, with a hysteresis margin (default 2 dB) to reflect how the radio steps down before errors climb.

COFDM PHY rate: R = N_data × bits_per_symbol × code_rate × (1/T_symbol) × (1 − overhead). Keep N_data, the symbol time with guard interval, and the overhead factor in the radio preset file, because DTC's exact numerology is not public. Calibrate against DTC's published figure of up to 87 Mbps mesh capacity at 20 MHz. Rates must scale linearly with bandwidth.

v1.4 (16 Dec 2026): 87 Mbit/s is a marketing peak ("up to", no test conditions) and is only available on MeshUltra-M/-80; the 144-node MeshUltra-X runs at 1.25–5 MHz. One stream at 4 bits/symbol cannot reach it (it would need more than one OFDM symbol per hertz), so the model adds two-stream versions of 16QAM 2/3 and 64QAM 2/3 (threshold + 3 dB, no combining gain). Numerology is assumed 802.11a-like (52 data subcarriers, 4 µs symbol at 20 MHz, scaled with bandwidth), and the overhead (16.3 %) is calibrated so 64QAM 2/3 ×2 gives 87 Mbit/s at 20 MHz. That makes 87 Mbit/s the PHY ceiling only; delivered throughput comes from SNR, the 95 % rule and §6. Do not tune toward expected throughputs: replace with DTC data or flight-test calibration (§11.1). The 2 dB hysteresis is applied as a margin (mode used when SNR ≥ required + 2 dB) in a single snapshot. Presets: `public/data/presets/*.json`.

Default mode table (all values editable, flagged as assumptions until DTC confirms):

| Mode | Bits per symbol × code rate | Required SNR (dB) |
|---|---|---|
| BPSK 1/2 | 0.5 | 3 |
| QPSK 1/2 | 1.0 | 5 |
| QPSK 2/3 | 1.33 | 7 |
| 16QAM 1/2 | 2.0 | 11 |
| 16QAM 2/3 | 2.67 | 14 |
| 64QAM 2/3 | 4.0 | 19 |

With USV motion (4.3), compute the mode per quadrature height and report the time-averaged rate and the fraction of time each mode is in use. The planning rate for C2 is the rate available 95% of the time.

### 5.3 Link record

For every ordered pair of nodes, at every time step, store: distance, bearing, elevation angle, path terms (FSPL, two-ray excess, obstacle, wave blockage, antenna pattern), mean and 5th-percentile received power, SNR, PHY mode, PHY rate, outage probability, and a usable flag (rate at or above the minimum mode). This is the input to the mesh model and is shown in a link inspector panel.

## 6. Mesh network model

This is the most important new part. It must be physically honest about the main effect: every node shares one radio channel, so relaying costs airtime, and airtime is the scarce resource.

### 6.1 What is known and what must be confirmed

DTC MeshUltra is a self-forming, self-healing IP mesh of up to 144 nodes on a single frequency, using COFDM. Its exact medium access scheme (how airtime is shared, how slots are allocated, overhead per node) is not public. The model therefore uses a well-established, scheme-neutral approach, the conflict-graph airtime model, with its parameters exposed so they can be calibrated against DTC data or flight test. Every parameter below carries the label "assumed" in the UI until confirmed.

### 6.2 Topology graph

- A directed edge u→v exists if the u→v link is usable. Its capacity is c_uv = PHY rate of that link.
- For routing, use bidirectional edges: both directions must be usable, because C2 needs acknowledgements and the mesh needs control traffic both ways.

### 6.3 Interference and the conflict graph

Two transmissions on the single channel conflict if they cannot succeed at the same time. Use the protocol interference model:

- A transmitter t is heard by a receiver r if the t→r received power exceeds the interference threshold, set to the noise floor plus a margin (default: 6 dB below the lowest mode's required SNR). This is the interference range, and it is normally longer than the usable link range.
- Link (a→b) conflicts with link (c→d) if they share a node, or if c is heard at b, or a is heard at d (the RTS/CTS-style two-sided rule).
- Build the conflict graph: one vertex per active link, an edge between conflicting links.

At the scales in this project (tens to a few hundred km, with high relay UAVs), most links will conflict with each other, which means the network behaves as one shared channel. The model should show this rather than assume it.

### 6.4 Airtime capacity: the core constraint

Let f_l be the traffic on link l in bits per second. The fraction of airtime link l needs is f_l / c_l. Within every maximal clique Q of the conflict graph (a set of links that all conflict with each other), only one can transmit at a time:

```latex
\sum_{l \in Q} \frac{f_l}{c_l} \le \eta(N)
```

where η(N) is the usable airtime fraction after MAC overhead with N active nodes in that collision domain. Clique constraints are the standard, slightly optimistic bound; use them, and add a scheduling inefficiency factor (default 0.85) because real schedulers do not achieve the bound exactly.

**Overhead model.** η(N) = η0 − N·δ, floored at 0.1, where η0 is the airtime efficiency for a pair of nodes (default 0.80) and δ is the per-node airtime cost for beacons, routing, slot management and guard times (default 0.01 per node). These two numbers capture the effect Shane described: adding nodes reduces the bandwidth available to everyone, even nodes that carry no traffic. Expose both, and plot throughput against N so the effect is visible.

**Worked check (must be a unit test).** A linear chain of k hops with equal link rate c, all in one collision domain, carrying one flow, gives end-to-end throughput c·η/k. With different link rates c1…ck it gives η / Σ(1/ci): the slowest hops dominate. With spatial reuse (hops beyond the interference range of each other), the limit is set by the busiest clique, typically three consecutive hops, giving about c·η/3 for long uniform chains.

### 6.5 Traffic and flows

Traffic is defined as flows from a source node to a destination node, each with a class:

| Class | Default rate | Priority | Notes |
|---|---|---|---|
| C2 uplink (GCS to UAV) | 20 kbit/s | 1 (highest) | MAVLink commands plus mesh overhead |
| C2 downlink (telemetry) | 50 kbit/s | 1 |  |
| Payload video | 2 Mbit/s | 3 | H.264/H.265, rate editable |
| Relay status | 10 kbit/s per node | 2 | Health of each relay |
| Mesh control | modelled inside η(N) | – |  |

The C2 requirement for a logistics mission is that both C2 flows are met at the 95% rate (5.2) with a margin (default 2× the required rate), and that latency stays below a limit (v1.7: a C2 **round-trip** limit, default 2.0 s, set by Shane 16 Dec 2026 so that GEO at both ends, about 1.7 s, passes; it replaces the earlier 500 ms one-way default).

### 6.6 Routing

- Route each flow on the path that minimises total airtime, using the expected transmission time metric: the sum over hops of 1/c_l, with a penalty for links whose outage probability is above 5%. This mirrors how capacity-aware mesh routing behaves and avoids long, slow hops.
- Also compute and display the minimum-hop route for comparison, since some mesh implementations prefer it.
- Provide an "ideal" mode that solves the multi-commodity max-flow linear programme under the clique constraints, splitting flows across paths. This gives the theoretical best and shows how close single-path routing gets. Use a bundled LP solver (for example javascript-lp-solver or HiGHS compiled to WebAssembly).

v1.6: implemented with HiGHS (npm `highs` 1.16.0, WebAssembly, bundled). One LP per priority class maximises the class's common scale t with higher classes fixed at their served rates, over the maximal cliques of the conflict graph of all usable links; achievable = t·d, served = min(t, 1)·d, and for C2 t is the ideal margin. Only the common level is maximised (first step of max-min). Unroutable flows are served 0 rather than forcing t = 0.

### 6.7 Allocation and results

- Given routes, find the largest common scale factor α such that every flow can be carried at α times its demand within all clique constraints, serving priority 1 first, then 2, then 3 (strict priority, max-min fair within a class).
- Report per flow: delivered rate, whether its requirement is met, hops, bottleneck link, bottleneck clique and airtime used.
- Report per node: airtime it transmits, airtime it hears (busy fraction), and the flows it relays.
- **Latency:** per hop, a frame or slot delay (default 10 ms, editable), plus queuing from a simple M/D/1 approximation at each hop's airtime load, plus serialisation time. The UI shows end-to-end latency per flow.

### 6.7a Interpretation (v1.5, agreed with Shane 16 Dec 2026)

- Link capacity c is each direction's 95 % planning rate (§5.2). Routes use only pairs usable both ways, so no routed link has outage above 5 % and the §6.6 outage penalty never applies.
- Interference uses mean received power: t is heard at r when the mean SNR ≥ lowest mode's required SNR − 6 dB.
- N in η(N) for a clique counts every node within hearing range (either direction) of the clique's nodes, including idle nodes.
- Strict priority by each class's priority number (default C2 1, relay status 2, video 3; **assumed**, editable in `public/data/presets/mesh.json`). Within a class, flows share a common scale α of their demand, max-min fair by progressive filling, served at most up to demand. Reported separately: the C2 margin (the largest common α the C2 flows could reach; requirement ≥ 2×) and each flow's achievable rate in the airtime left by higher classes. Video rate is per flow; camera/codec presets come with the UI.
- Relay status flows run from each relay to the controlling station.
- v1.8: a C2 flow with no route makes the C2 margin 0 (single-path and ideal); before, unrouted C2 flows were left out of the minimum, which could show ∞.
- Latency per hop: slot delay + serialisation (packet/c) + queueing wait. v1.7: the wait is the non-preemptive priority M/G/1 (Cobham) formula with deterministic service, W_k = W0 / ((1 − σ_<k)(1 − σ_≤k)), W0 = Σ u_i·S_i/2, where u_i is each flow's share of the constraint's capacity and σ sums the shares of the classes served before (or with) class k; the worst containing constraint (clique or satellite resource) counts. With one class it equals the v1.5 M/D/1 wait ρ·S/(2(1−ρ)). This keeps C2 latency finite when video saturates a clique, as strict priority implies. Packet sizes (**assumed**): C2 64 B, telemetry 128 B, video 1,316 B.

### 6.8 Validation of the mesh model

Unit tests must cover at least: the single-hop case (throughput = c·η(2)); equal and unequal chains in one collision domain (6.4); a long chain with spatial reuse; two flows sharing a relay; the effect of adding idle nodes through η(N); and the LP ideal matching the analytical result for chains. Each test compares against a hand-calculated value in the test file.

### 6.9 Satellite links

Satellite links are a second kind of link alongside the mesh. They do not share mesh airtime, so model them as separate, fixed-capacity links in the network graph, with their own latency, availability and cost.

**Link types (presets, all values editable):**

| Preset | Orbit and band | Typical use | Notes |
|---|---|---|---|
| Viasat Velaris | GEO, L-band | Primary candidate: low-rate C2, telemetry and highly compressed video for the logistics UAV | Lightweight UAS terminals available (for example the Gotonomi Velaris module). Data rates, terminal mass and power, and costs to be confirmed with Viasat. |
| Amazon Leo (Leo for Government) | LEO, Ka-band, dense constellation | Candidate high-rate path for video, and possibly C2, alongside Velaris | Formerly Project Kuiper; government arm operating as Amazon Leo for Government since 13 Nov 2025. To confirm: usage terms for UAS C2 and defence use, Australian and offshore NSW coverage status, terminal mass and power for a VTOL, data rates, latency and cost. Model latency as LEO (about 30–50 ms per pass, editable) with a handover-outage parameter. |
| Viasat / Inmarsat maritime | GEO, L-band or Ka-band | Dedicated ship terminal for the UAS operation | Alternative to the ship's welfare system |
| Ship welfare satcom | Varies (often Starlink LEO or GEO VSAT) | Internet path to the ships' ground control stations | Untrusted transport, shared with crew traffic |
| Generic LEO | LEO, user-defined | Comparison only | Shane's Iridium Certus trials found poor satellite availability. Starlink is excluded as a UAS link because its terms now prohibit drone control use. |
| Custom | User-defined |  |  |

**Per-link parameters:** uplink and downlink data rate; availability (a percentage, or an outage model of mean outage duration and frequency); terminal mass, power and cost; airtime cost per MB or per month; and look-angle limits.

**Latency, computed from geometry:**

- For GEO, compute the slant range from each terminal to the chosen satellite, given its orbital longitude, and from the satellite to its gateway. Propagation delay = total path length ÷ c, typically about 240–280 ms for one ground-to-satellite-to-ground pass.
- Add terminal and network processing delay (default 150 ms per pass, editable), then any terrestrial internet path from the gateway to the ground control station, and that station's own link if it is also via satellite.
- Report the end-to-end command round trip. If both the drone and the ship's ground station connect via GEO, the round trip often exceeds 1 second; the UI must show this clearly.
- Elevation angle to the satellite: Australian east-coast latitudes see Indo-Pacific GEO satellites at moderate elevations. Allow a masking check for airframe shadowing at high bank angles and for the ship's superstructure.

**Modelling in the network:**

- A satellite path is a chain: UAV terminal → satellite → gateway → internet → ship internet link (welfare or dedicated) → ship ground control station. The capacity is the minimum along the chain; latency is the sum.
- Routing and allocation (6.6, 6.7) treat satellite and mesh paths together. The default policy sends C2 over the mesh when the mesh meets the requirement, and over satellite otherwise. Let the user choose between: mesh preferred, satellite preferred, or both at once (redundant C2).
- Video over satellite is limited to the satellite rate after C2. Show the resulting video rate, and flag when it falls below a usable minimum (default 64 kbit/s).
- Flag any C2 failsafe timeout that is shorter than the satellite round trip plus a margin.

### 6.9a Interpretation (v1.7, agreed with Shane 16 Dec 2026)

- **Geometry:** spherical earth (6,378.137 km) and GEO radius 42,164.172 km; look angles from ECEF vectors (checked against the closed-form formulas). One GEO pass = (terminal slant + gateway slant)/c + processing (0.15 s, **assumed**). LEO and terrestrial services use a fixed one-way pass delay including processing (LEO 40 ms, **assumed**).
- **Defaults:** Velaris on Inmarsat-4 F1 Asia-Pacific (143.5°E) with a Canberra gateway (both **assumed**; Shane believes there is a Canberra gateway, published Inmarsat lists show Perth and Merredin; the choice moves one pass by ≤ 1.5 ms). Velaris 128 kbit/s in each direction (Shane; applied per direction). Availability 99.75 % (Gotonomi datasheet). Ship internet default: Starlink welfare (LEO), option Ka-band non-classified GEO. C2 failsafe timeout 20 s (Shane), flagged when shorter than the round trip + 1 s margin (**assumed**).
- **Backhaul edges:** every pair of nodes with a usable internet attachment (satellite terminal or terrestrial) gets a directed edge A→B: latency = pass(A) + internet (10 ms, **assumed**) + pass(B); availability = product; it consumes A's up and B's down rate, which are shared resources (Σ flows on edges using a resource ≤ its rate). Backhaul uses no mesh airtime. Example: offshore NSW at 400 ft via Velaris to a ship on Starlink welfare: 0.398 + 0.01 + 0.04 = 0.448 s one way, ≈ 0.91 s C2 round trip; with Ka-band GEO welfare ≈ 1.63 s.
- **Visibility:** GEO service needs elevation ≥ minimum (5°, **assumed**); an airframe at bank φ masks the satellite when its elevation above the tilted antenna plane falls below a mask angle (pitch ignored); ship superstructure is entered as sectors relative to the bow with a masking elevation.
- **Policy:** applies to C2 flows. Mesh preferred (default): C2 stays on the mesh when its route meets the C2 margin and round-trip limit, else it moves to a route that includes backhaul. Satellite preferred: C2 on a backhaul route where one exists. Both: a redundant C2 copy on each, both loads counted; the C2 margin takes each flow's better copy. Other flows use the mesh when it has a route, else backhaul. The ideal LP applies no policy: backhaul edges are extra variables under their resource limits.
- **Over time (v1.9, M6):** LEO handover outages arrive as a Poisson process at `outagesPerHour` with exponentially distributed durations of mean `outageMeanS` (both **assumed**; Starlink welfare 4 per hour, 2 s), drawn from the scenario's seed; during an outage the node has no internet attachment. GEO availability stays a static factor. The UAV's bank in turns (§7a) feeds the airframe masking test.
- **Not yet modelled:** costs (optimiser, M7); the preset file already holds the fields (unknown costs are null).

**Cost model for the optimiser (8.1):** each satellite terminal, whether on a UAV, a USV or a ship, adds its capital cost and airtime cost to the objective. This lets the optimiser compare, on the same basis: radios on both ships plus satellite C2 in the middle; a high relay UAV; USV relays with or without satellite backhaul; and dedicated ship terminals against using the welfare system.

**Security (shown as guidance in the UI; not modelled):** treat the welfare satcom and the internet as untrusted transport. The ground control station sits on its own network segment behind its own firewall, never bridged to ship systems. Traffic is carried in an end-to-end encrypted VPN, with MAVLink 2 message signing for commands. The ship's IT security approval is required.

## 7. Scenarios and time stepping

- A scenario holds the nodes, their tracks, the environment (frequency, bandwidth, k-factor, sea state), the flows and the requirements. Save and load as JSON; share via the URL hash.
- Time-step the mission (default 5 s). At each step: update positions, recompute links (5.3), recompute routes and allocation (6.6, 6.7), and record whether each requirement is met.
- **Mission template: logistics delivery to a ship.** The logistics UAV flies from a launch point to a receiving ship, which may itself be moving, at a set altitude and speed, holds over the ship for a delivery period, and returns. The C2 source is a named ground station or ship. Relays are placed by the user or by the optimiser.
- **Parameter sweeps.** Any numeric input can be swept: relay UAV altitude (for example 1,000 to 8,000 ft), logistics UAV altitude, USV antenna height, sea state, k-factor, number of relays, and bandwidth. Show the result as a heatmap of the chosen metric, for example the minimum C2 margin over the mission or the percentage of time the requirement is met.
- Keep link computation fast: precompute two-ray gain against range on a grid per antenna-height pair and interpolate, and cache links whose end positions have not changed.

### 7a Interpretation (v1.9, M6)

- **Mission template.** Phases: vertical climb from the launch deck to cruise altitude; cruise at the set speed to the receiving ship, intercepting it if it steams (fixed-point iteration on the meeting time); vertical descent to the hover height (or to the deck when landing); hold for the delivery period, following the ship; vertical climb; cruise back to the launch ship (intercepting it if it moves); vertical landing. Climb and descent rate 2.5 m/s and hold 300 s are **assumed**. Horizontal paths are great circles; heights are antenna heights. Ships move on a steady course and speed from their start position.
- **Bank.** Turns are coordinated at a constant rate ω (3°/s, **assumed**): bank = atan(V·ω/g), held for |Δψ|/ω centred on the track vertex, + for a right turn. The turn radius (≈ 300 m at 16 m/s) is ignored for link geometry. Heading changes made in the hover (vertical legs) are yaw, not bank.
- **Endurance.** Usable endurance and range = published figure × (1 − landing reserve). Phoenix (operator manual, via Shane): 16 m/s, up to 6 h, up to 340 km; landing reserve 30 % (**assumed**, Shane) → 4.2 h and 238 km. Hover and climb are counted as time only (no power model).
- **Time stepping.** Steps at the mission step (default 5 s) from 0 to the end, plus the final instant. Each step stands for the interval to the next one in time fractions. A step meets the C2 requirement when every C2 flow has a route and there is no C2 margin, round-trip or failsafe flag; video is met when every video flow has a route and no video-minimum flag. The ideal LP is not solved per step. Links whose two ends (and any tracked node) are unchanged are reused from a cache within a run.
- **Single-moment view.** With a mission, the static analysis shows the chosen time; the default is the middle of the outbound cruise, which reproduces the M5 midpoint snapshot.
- **Sweeps.** Each cell is a full mission run with the scenario's seed, at a coarser step (default 30 s, **assumed** adequate; the coarse step under-samples short outages). Inputs: cruise altitude, hover height, ship separation, any node's antenna height, sea state, k-factor, bandwidth. Number of relays is not yet sweepable (needs the optimiser's placement, M7).

### 7.1 Reference mission: ship-to-ship parts delivery

v1.8 (Shane, 16 Dec 2026): the built-in scenario places ship A 20 km east of Beecroft and ship B 100 km further east (100 km apart) as a placeholder until Aeron Solutions supplies the mission geometry; the 150 km below remains the original example. The M5 snapshot puts the logistics UAV at 400 ft midway; both ships use Starlink welfare internet and the UAV carries Velaris. Default video: H.265 at 1 Mbit/s (Shane; replaces 2 Mbit/s in §6.5), with camera/codec presets in `mesh.json`.

This is the scenario that motivated the tool. Ship it as a built-in example scenario, and use it for end-to-end tests.

- **Geometry:** two ships 150 km apart (default: both stationary; option for the receiving ship to steam at a set speed and heading). Ship radio antennas on the mast, default 25 m above the waterline.
- **Logistics UAV:** VTOL carrying a 6 kg payload. Launches from the sending ship's flight deck (about 30 ft above the waterline), cruises at 400 ft to keep separation from helicopters, then either lands on the receiving ship's deck (about 30 ft) or hovers at about 200 ft above the water to lower the load on a long strop. The descent and the hover are the most demanding parts of the mission for the radio link, because the UAV is low.
- **Relay options to compare:**
  - radios on both ships only (each ship's mesh node covers its own end);
  - one or two high relay UAVs near the midpoint, at 4,000–5,000 ft, rotating to cover endurance;
  - a tethered relay drone on each ship at about 150 m;
  - a chain of small USVs (about 2.5 m hull, antenna 1.0–1.5 m above the waterline);
  - USVs with their own low-rate L-band satellite backhaul;
  - geostationary satellite C2 for the UAV in the middle leg (Viasat Velaris), with the ships reaching each other's ground station over the internet (6.9).
- **The question the team is debating:** cheap, persistent USV relays versus fewer high relay UAVs versus satellite C2. The optimiser and the comparison view must make this trade-off explicit in terms of assets, cost, C2 margin, latency, video rate and single-failure robustness. The app should present the evidence, not take a side.

**Radio horizon sanity checks (4/3 earth; must be unit tests).** Horizon distance to sea level √(2·a·h): 25 m mast 20.6 km; 30 ft deck 12.5 km; 400 ft 45.5 km; 200 ft 32.2 km; USV antenna 1.5 m 5.0 km (1.0 m 4.1 km); 150 m tether 50.5 km; 4,000 ft 143.9 km; 5,000 ft 160.9 km. Link horizons are the sums of the unrounded distances (v1.2: two rows corrected from sums of rounded values), for example:

| Link | Radio horizon |
|---|---|
| Ship mast (25 m) ↔ UAV at 400 ft | 66.1 km |
| USV (1.5 m) ↔ UAV at 400 ft | 50.6 km |
| USV (1.5 m) ↔ ship mast (25 m) | 25.7 km |
| USV (1.5 m) ↔ USV (1.5 m) | 10.1 km |
| Relay at 5,000 ft ↔ UAV at 400 ft | 206.4 km |
| Relay at 5,000 ft ↔ ship mast (25 m) | 181.5 km |
| Ship mast (25 m) ↔ UAV hovering at 200 ft | 52.8 km |

These show why the geometry favours height: two ships with mast radios cover all but about 20 km in the middle of a 150 km gap at 400 ft, a USV chain needs several hops because USV-to-ship and USV-to-USV links are short, and a high relay is limited by link budget (about 75 km to each end) rather than horizon. The full model must reproduce these horizons exactly; whether each link actually closes depends on the link budget and data rate (sections 4–6).

## 8. Optimisation

Goal: find the smallest or cheapest set of relays, and their placements, that meets the C2 requirement for the whole mission at a chosen confidence.

### 8.1 Problem statement

- **Decision variables:** the number of USV relays and UAV relays; each USV's station point, or its track and speed; each UAV relay's orbit centre, orbit radius and altitude.
- **Constraints:** USVs stay at sea and within their sea-state and speed limits; UAV relays stay within their altitude band and endurance; all assets stay inside user-drawn permitted areas (for example the active M440 sectors, imported from the Range Planner's airspace GeoJSON) and outside exclusion zones.
- **Objective:** minimise total cost, where each asset type has a user-set cost weight (default USV = 1, relay UAV = 2, reflecting crew, endurance and airspace burden), subject to the C2 requirement being met at every time step. A secondary objective maximises the worst-case C2 margin.

### 8.2 Method

1. **Construct a feasible start.** Walk along the logistics UAV's route. Where the C2 path would fail, place a relay at the best point between the last connected node and the failing segment, searching along a line and at the permitted altitudes. Repeat until the whole route is connected. This greedy chain usually gives a good first answer.
2. **Refine.** Improve positions with a derivative-free optimiser (CMA-ES or simulated annealing) on the secondary objective, keeping the asset count fixed.
3. **Try removing assets.** Remove each asset in turn, re-optimise, and keep the removal if the requirement is still met. Then try swapping a UAV relay for one or two USVs and the reverse, keeping the cheaper result.
4. **Report a Pareto front:** the best worst-case C2 margin for each total asset count and mix. This answers "how many of each do I need" as a curve, not a single number.

Run the optimiser in a Web Worker, with progress and a stop button. Results must be reproducible: seed the random number generator and store the seed in the scenario.

### 8.3 Robustness

- Evaluate candidate solutions across a set of environment cases, not one: by default k = 1.0, 4/3 and 2.0, crossed with the scenario sea state and one sea state higher. A solution is accepted only if it meets the requirement in all cases, or in a user-chosen fraction of them.
- Report which case is the binding one.
- Add a single-failure check: for each relay, remove it and report whether C2 survives. Flag solutions with no redundancy.

## 9. User interface

- **Map** (Leaflet): nodes with type icons; tracks; links drawn as lines coloured by PHY mode and weighted by traffic, with failing links dashed; interference range shown on demand; airspace layer from the Range Planner's GeoJSON; a time slider with play and pause.
- **Node panel:** all fields in section 3, with presets and copy or duplicate.
- **Link inspector:** click a link to see the full budget (section 5.3), its PHY mode against time, and its contribution to any bottleneck clique.
- **Network panel:** flows with delivered rate against required rate, routes highlighted on the map, bottleneck link and clique, airtime per node as bars, and η(N) with the node count.
- **Charts:** received power and PHY rate along the logistics UAV's route for each candidate relay; C2 margin against time; throughput against number of nodes; sweep heatmaps; optimiser Pareto front.
- **Units:** global selector as in the Range Planner (km or NM; m/s, kt or km/h; m or ft), plus data rates in kbit/s or Mbit/s. Internal values are always SI.
- Disclaimer as in the Range Planner, extended to say that the mesh model uses assumed MAC parameters until calibrated.

## 10. Build plan

1. Extract the shared propagation core from the Range Planner; keep its tests passing.
2. Add sea state, USV heave, wave blockage, elevation patterns and diversity combining, with tests.
3. SNR, PHY mode and rate mapping, with tests.
4. Topology, conflict graph, clique enumeration (Bron–Kerbosch with pivoting), airtime allocation and routing, with the tests in 6.8.
5. Map, node and link UI; static (single time step) analysis.
6. Time stepping, mission template and sweeps.
7. Optimiser with Pareto output and robustness checks.
8. Scenario save, load and share; print view; README.

Use Plan Mode and confirm the plan with Shane at the start of each milestone.

## 11. Validation and calibration

- **Propagation:** the Range Planner's validation cases must still pass. Add cases for a USV at 1.2 m antenna height in sea states 2 and 4, with values generated from the Python reference implementation and checked by hand. Cases (v1.3, proposed): far end a 25 m ship mast or the logistics UAV at 400 ft (σ = 5 m), at 2, 5, 10 and 20 km, 2.4 GHz; reference script `scripts/reference/usv_reference.py`.
- **Mesh:** the analytical cases in 6.8.
- **Calibration hooks:** import a flight-test log (CSV of time, node positions, RSSI or SNR per link, throughput per flow) and plot it against the prediction, with a fitted offset per link class (ground to air, sea to air, air to air). This is how the assumed MAC and radio parameters get replaced by measured ones.

### 11.1 Calibration from flight-test logs

The model's assumed parameters must be replaceable with measured ones. The main data sources are the DTC software's built-in logging from the Beecroft range test and the later mesh test, plus earlier Silvus test data as a starting point. Build calibration as its own module, shared by the Range Planner and the Mesh Planner.

**Import**

- One adapter per log source, converting to a common internal record: time (UTC), node ID, peer node ID, received power, SNR, noise level, PHY mode (modulation and code rate), throughput per flow or per link, packet loss, latency where logged, and the radio's own reported position if present.
- **DTC adapter:** written once a sample log is available; the format is not yet known. **Silvus adapter:** for the earlier data, with its results labelled "Silvus-derived". **Generic CSV adapter:** with a documented column schema, so any other source can be mapped by hand.
- **Position join:** if the radio log lacks positions, merge them from the autopilot log (ArduPilot DataFlash .bin or MAVLink .tlog) and from ground station or USV positions, by interpolating to the radio log's timestamps. Report the time offset found between logs, and allow manual adjustment.
- Apply data-quality filters: drop samples during takeoff and landing, flag samples with high bank angle (from the attitude log) so they can be excluded or analysed separately, and mark gaps.

**Compare**

- For every logged sample, run the model with the logged geometry and the test-day settings, and store predicted and measured values side by side.
- Plots: measured against predicted signal along range for each link, with the predicted null bands shaded; residual histograms; residual against range, elevation angle and bank angle; PHY mode used against measured SNR; and throughput against hop count and node count.
- Summary statistics per link class (ground to air, sea to air, air to air): mean error (bias), standard deviation, and the percentage of samples within ±3 dB and ±6 dB.

**Fit**

- Parameters that can be fitted, each with a sensible range and a default prior: per-link-class power offset (lumping antenna gains, cable and airframe loss); receiver noise figure; sea roughness σh or sea state per sortie; k-factor per sortie; USV heave spread; SNR threshold per PHY mode (from the mode the radio chose against measured SNR); MAC airtime efficiency η0 and per-node overhead δ (from throughput against node count and hops); per-hop latency.
- **Method:** bounded, robust least squares (Huber loss) so dropouts and outliers do not dominate. Fit the slowly varying power offsets first, then the parameters that move the null pattern: k-factor and effective antenna height. Match those by aligning the measured and predicted signal patterns along range, because the null positions carry the information, not just the average level.
- Report each fitted value with its uncertainty, and warn when a parameter is poorly determined by the data, for example k-factor from a sortie flown at only one altitude.

**Validate and manage**

- Hold-out validation: fit on one data set (for example the range test) and test on another (the mesh test, or a different sortie or altitude). Show the before-and-after error on the held-out data, so improvement is demonstrated rather than assumed.
- Store each calibration as a named, versioned parameter set, recording its source logs, date, fitted values and validation scores. Scenarios record which parameter set they use, and the UI shows it.
- Produce an exportable calibration report (PDF or HTML) with the plots, statistics and fitted parameters, suitable for a formal test report.

**What to log on test days**

The test plan should make sure these are captured: DTC radio logs on every node, at the highest practical logging rate; autopilot logs with GPS and attitude; GCS and USV positions; radio settings (frequency, bandwidth, power, mode limits); antenna heights and spacings as installed; sea state and swell period observed at the start and end of each sortie; and times of any configuration changes. Fly each leg at two or more altitudes where possible, because that is what lets the fit separate refraction from antenna height.

## 12. Future add-on: live recommendations to ground control

Out of scope for v1, but design for it now.

- Keep the model and optimiser in a package that can run headless under Node, so a ground control station plug-in can call it.
- **Inputs:** live node positions and link statistics (from MAVLink and the DTC radio's management interface), through a small adapter.
- **Outputs:** recommended station points or waypoints for relay assets, with the predicted C2 margin before and after each move, sent as suggestions.
- **Human in the loop:** a recommendation only becomes a command when an operator accepts it. Moves must respect geofences, collision avoidance and vessel limits, and the system must fail safe: if the planner stops, the assets continue their last approved plan. Keep an audit log of every recommendation and decision.
- Recompute only on meaningful change, for example a link margin dropping by more than 3 dB or a node moving more than a set distance, so recommendations stay stable.

## 13. Information needed

**From DTC (Codan):**

- MeshUltra medium access method, frame and slot timing, per-node overhead, and how airtime is shared between nodes and flows.
- PHY numerology: subcarriers, symbol time, guard interval, and data rate per mode and bandwidth.
- SNR thresholds per mode, receiver noise figure, and Tx power per band for BluSDR-6, 30 and 90.
- Routing metric used by the mesh, and the maximum recommended hop count.
- Traffic prioritisation: does MeshUltra prioritise C2 over video, and how (the model assumes strict priority, §6.7a)?
- Interference behaviour with many nodes in range, and any spatial reuse.
- MIMO mode (space-time coding, MRC or spatial multiplexing) and the resulting combining gain (the model assumes 3 dB, §4.6).
- Is "up to 87 Mbps" a two-stream figure, PHY rate or after MAC overhead? (If after MAC, §6.4 would count overhead twice.) Which MeshUltra variant (-M, -80 or -X) will NMP1983 use, and at what channel bandwidth?
- BluSDR-90 band variant: DTC lists 1.98–2.55 GHz; Flight Technologies quote 1.98–2.70 GHz.

**From the USV operator:**

- Hull length and type, antenna make and model, antenna height above waterline, and whether two antennas can be mounted with vertical spacing.
- Typical heave, roll and pitch by sea state, if known.
- Speed, endurance and the sea-state limit.

**From the logistics and relay UAV teams:**

- Phoenix: realistic endurance and range with a 6 kg payload and the landing reserve, climb and descent rates, and hover power (the model takes the operator-manual figures × (1 − 30 %), §7a).

- Altitude bands, cruise speeds, endurance, and orbit capability of relay UAVs.
- Required C2, telemetry and video data rates, and the latency limit.
- Antenna installation and any pattern measurements.

**Flight-test data (for 11.1):**

- A sample DTC software log from the Beecroft range test (format unknown until then), and later the mesh test logs.
- Earlier Silvus StreamCaster test data (StreamSniffer was not running on that test, so the data comes from the Silvus/ground station logs). Use it to calibrate the propagation model and as a first estimate of mesh overhead, labelled "Silvus-derived".

**From the satellite providers:**

- Viasat: Velaris data rates, latency, terminal mass and power, and costs.
- Amazon Leo for Government: usage terms for UAS C2 and defence use, offshore NSW coverage, terminal mass and power, rates, latency and cost.
- Viasat: which satellite and which ground station (Canberra, Perth or other) carry Velaris traffic off NSW; is 128 kbit/s per direction or shared; Velaris end-to-end latency.
- Ship operators: do Starlink's terms allow UAS C2 traffic over a ship's Starlink welfare link (the drone's own link is excluded); what share of the welfare link the UAS operation can use.

**From Aeron Solutions:**

- Mission geometry: launch points, receiving ship routes, permitted areas and exclusion zones.
- Asset cost weights for the optimiser, and the confidence level required.
