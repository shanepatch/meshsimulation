# Data files copied from the UAS Range Planner

Copied read-only from `shanepatch/uasrange` at `438f592` (v0.3.1) on 16 Dec 2026. Never edit the originals from this project.

- `airspace.geojson`: real DAH SUA areas (R421A/B, M440A–P, M441, M442A–E, M444A–C), DAH effective 26 Nov 2026. Regenerate in uasrange (`npm run airspace`) and copy again when the DAH changes.
- `coastline.geojson`: fallback coastline from Natural Earth (`ne_10m_land`), shown when map tiles are unavailable.
