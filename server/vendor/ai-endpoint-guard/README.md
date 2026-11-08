# Vendored: CST ai-endpoint-guard

These files are copied unchanged from CST Solution's internal `ai-endpoint-guard` skill, dated 2026-10-23. They are pre-existing CST code, not written during the Kiroween submission period, and are disclosed here as the hackathon rules require.

- `guard.mjs`: `scopedSystem`, `wrapUser`, `newCanary`, `precheck`/`precheckAll` and `checkOutput` (the four guard layers)
- `redteam.json`: attack prompts in English and Vietnamese
- `redteam_offline.template.mjs`: an offline red-team template. It uses a fake model, so it costs nothing.

Spellbound's own server code, written with Kiro, lives in `server/src/` and imports these files.
