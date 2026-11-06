# Kiro log

How Kiro was used while building Spellbound. This feeds the submission write-up, the blog post and the social post.

## 2026-11-06: setup
- **Tool:** Kiro CLI 3.1.0 (V3 engine), signed in with Google (Kiro Free). Run headless: `kiro-cli chat --v3 --no-interactive --trust-workspace --trust-tools=fs_read,fs_write "<prompt>"`, model `auto`.
- **Input:** a human-written product brief (`docs/BRIEF.md`).
- **Kiro produced, in one run:**
  - steering: `product.md` and `tech.md` (always included), `design.md` (fileMatch `web/**`)
  - `LICENSE` (MIT) and `README.md`
  - the first spec, `.kiro/specs/toy-core/`:
    - requirements with 30 EARS acceptance criteria
    - a design with correctness properties for property-based tests (grading P1–P6, word cleaning P1–P5, spaced repetition P1–P5)
    - 30 tasks in 9 phases
- **Review notes:** the trademark rule and the AI-guard rules landed as hard rules in steering. Tools were limited to file read and write for this run, so Kiro couldn't run shell commands.
