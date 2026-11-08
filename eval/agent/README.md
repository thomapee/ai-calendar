# Frozen G0 agent set

Copied on 2026-11-08 from `.superpowers/spike/dsh-gate/` (git-ignored spike output; gate G0,
ADR 0005). The agent scored 30/30 against `reference-stub.mjs` with these inputs. **Do not edit
any file here**; a changed file would no longer be the set the gate validated.

| file                 | sha256                                                           | source                       |
| -------------------- | ---------------------------------------------------------------- | ---------------------------- |
| `seed.json`          | 35123ca6665fd0f0e76178ca45c8d10c04d9f7c80516281e2b8b2c2fb92dd220 | `seed.json`                  |
| `requests.json`      | 10485375eecc671c8c5716f03df09dadfcde7e358080c41e12bc9a9b352a712b | `requests.json`              |
| `expected.json`      | c55d834bf37eabb4ae64c89d6d1d4ca79d6a8b539c271b88fbb977461f7ec7d8 | `expected.json`              |
| `check.mjs`          | e5200386a1373c293db8f7c4c3b7ac524e4280cd383bde81d0816c9c6e85aa58 | `check.mjs`                  |
| `reference-stub.mjs` | 8429ba4c60e0bef08565b7d886446ac98bb7d986324f80eb7f8dfc28aecd6ab3 | `planner-mcp.mjs`            |
| `persona.md`         | 6a7b7b58c5333091a9c5bb470acf028b31ae085c37b87ee72120f673ecbedb73 | `persona.md` (not in FROZEN) |

The first five hashes equal the values in the spike's `FROZEN.md`. `persona.md` is not listed
there; its hash is that of the copy and of the spike original.

`check.mjs` imports `./planner-mcp.mjs`, the stub's original name. To run it, copy
`reference-stub.mjs` to that name next to it.

The real planner tools in `src/server/mcp/tools/` keep the stub's tool names, input property
names and output field names; `src/server/mcp/g0-seed.ts` loads `seed.json` into a database.
