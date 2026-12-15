# Source of `src/model/propagation/`

Copied verbatim from the UAS Range Planner.

| | |
|---|---|
| Repository | `shanepatch/uasrange` (sibling folder `../uasrange`) |
| Path | `src/model/` (all files, including `fixtures/` and the tests) |
| Commit | `d032cf369786fda6b8550fc6b59f821012f85b27` (Release v0.1.4, 2 Dec 2026) |
| Copied | 15 Dec 2026, Maritime Mesh Planner milestone 1 (SPEC §10) |

The whole module was copied, not just the propagation functions, so that every Range Planner test
(including `validation.test.ts`, which depends on `profile`, `events` and the fixtures) runs here
unmodified, and a later merge into one shared package is a straight diff. The Range Planner's
scenario, coverage and leg-event code is not used by the mesh planner.

**Never edit `../uasrange` from this project.** New mesh planner code lives beside this folder in
`src/model/`, not inside it.

## Divergence log

Any change to a file in this folder must be listed here (file, date, reason), and its hash below updated.

- None. All files are byte-identical to the source commit.

## Adapted outside this folder

These sit outside `src/model/propagation/` but were copied from uasrange at the same commit:

- `vite.config.ts`: PUBLIC_BUILD plugin renamed, and its fixture path changed to `src/model/propagation/fixtures/`.
- `scripts/verify-public.mjs`: fixture path changed to `src/model/propagation/fixtures/nmp1983.ts`.
- `src/env.d.ts`, `tsconfig.json`: unchanged.

## File manifest (SHA-256 at the source commit)

```
f9527275f9c965822f8703bc35646c4e6ede857f12e55ff60d950aed68913cb8  analyse.ts
fbda962dd2e8d6349b99aebc007a3572ae4a2c10c1b581a09ce687d6ec0b9104  budget.ts
dbecf0cda1f8c4e5d1c2da725264e634db73481f4aa4f7cd862db02174a66751  complex.ts
d41ab831271b60d26498b6487c792f1254a62ae44bc4fc38de642f63e309eb0c  constants.ts
2968ced3f4da1215d1040eb375e206fbee22899fc8b3073cd6dac559064b1fb8  coverage.test.ts
ecab59d57317373c548ed1103b909b2b388629664cb77d916e4c0f9bfd0d969c  coverage.ts
a10241c9b8dc52bb2709c7c76699eeb15dd30f446508ee96e9a904edc251355f  diffraction.ts
5e4d8cdb620ad6a03238f6a6a9e2d91326128e2b9e4edf0119ee416ca6da75d2  events.ts
86b976707c238dcbfc0d7d27b2b3ba8e40084527a562c323883b0ce28c8c03dc  fixtures/nmp1983.ts
8e93a700fdde97c062d992e751edefa03d834675a710640299156eed68929eba  fixtures/obstacles.ts
1cd86a9f54ca2617a0481e32143895b5c56b05e6be433b5fa8d1cabd0a531065  fixtures/scenario.ts
4ac722dc9b0c220f2dd3c6ee3b8441d440e59d6b32373627f3b5394c0312777d  fspl.ts
6598efdfb9bcb338d2961ea880456df928f793fba12203f659340621b183559c  geo.ts
6bd60f503bc4a3da80391083c4902bda77c6c4fe930532e8d94dbccb6eeb3058  index.ts
38f69f86ae5211161cae931c09c0c2e8774ebd5c81243a2ac6c9cba91805f057  legEvents.test.ts
4f8386d73a62f59ec57fb8b965609581c0bef7945493379c24b1f185a5bc75cc  legEvents.ts
9348c2bea5380382c7bd24048f30c03146d8ccc4d0a786f8cf0b4706760118df  lowalt.test.ts
848e832d5c95937568ad5934d2f74ad1feb2e0d9195aef193f84dfa627927af3  model.test.ts
292700991bbc13eb676a36344340593458afe86e431980890708f0419387cc2f  obstacles.test.ts
8726210bd4bc98b5549297fae54b8953e3110691510e42815323b8425951e79f  obstacles.ts
482166691b4542fbb291e7331e94c582a749afd2d3f1e669e84e1467fabc4c93  pattern.ts
026f86c10997e2f9e3b153863a989683f76caa1ff86921e274b7f28b8e315a3b  profile.ts
e06bb67df37d01bab2c49e8744f5fb1e40bcf6886b8977bd6403dee922b2acdd  scenarioIO.test.ts
53d0e551fa6c3dd15089f272d1578e003c94eb93cbfd788e26f61ef86ef743cc  scenarioIO.ts
7181eda8b6a66829d1339fd1dcd02266d516dca60826d4dcec89a9d30248a8c4  seawater.ts
84a6c70723e0994fd25fd169108636649dca4f70d8ab591356c3222361837ca9  sweep.ts
56e052d58a576ab3247f86eda8be918054c0ac9667a184970a1d12a7b69b8048  tworay.ts
35e97fed12b503929544aa53049e2347b79d1cee42b93661ca10824c38f14cf1  types.ts
a4a548b492f6ae19449162b64fcc6c93d25379f32fb122c5bef9d7a4c0e00d83  units.ts
e1c1a1d9b2a58d91340d7b01fa4c65602e1897e1ede8568d3b598a33ec4bad33  validation.test.ts
```
