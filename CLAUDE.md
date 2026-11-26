# AI日曆

- `docs/vision.md` is the only source of requirements and only the owner edits it; `docs/spec.md` is
  Claude's reading of it. Anything outside them should not exist: lean towards removing it.
- Build the same result the simplest and cheapest way; use official or open-source tools over
  hand-written code. Fix the main problems; skip fine detail.
- Docs hold only the key points: what is in scope, never lists of what is not.
- Code, comments, commits, README and this file in English. The vision, the spec, everything a
  student reads, and chat replies to the owner in Traditional Chinese (zh-Hant-TW).
- Git stays local: no push. One branch per change, merged into `main`. Ask the owner before adding
  a dependency.
- Before merging, run `/simplify` and then `/code-review` on the branch, and `/security-review`
  too when it touches `src/main/`, `src/preload/` or the agent's tools.
- When reporting work done, give the commands you ran and their real output.
