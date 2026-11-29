# How we used Kiro to build Spellbound

Spellbound brings back the 1978 talking spelling toy as a free web app with a friendly ghost inside. It says a word, a child types it on a chunky keypad, and a parent can photograph this week's school list to turn it into the game. It is live at https://spellbound.cstsolution.com.

## Who did what

Spellbound was built with two AI agents, and we want that to be clear.

| Who | What they did |
|---|---|
| **Kiro** (CLI 3.1.0, headless) | Wrote the steering files, all 17 specs, the app and server code, the tests and the deployment files. |
| **Claude Code** (Anthropic) | Operated Kiro. Wrote the product brief and the build log, reviewed the specs and the code, ran every type-check, test run, build and browser check, and sent failures back to Kiro. It also chose dependency and image versions, edited the hooks, wrote `server/.env.example` (the agent may not write `.env*` files) and ran the deployment. It recorded the demo video from the live site. |
| **Son Hoang** (founder, CST Solution) | Picked the concept and made the product calls, such as which model reads photos. Approved the deployment and every test that spent real AI credits, and listened to the voice before it shipped. |

Where a spec says "human", it means whoever was operating Kiro, which was nearly always Claude Code.

## Specs instead of vibe coding

Every change in behaviour went through a spec first. The agent's prompt says so, and we held to it: Kiro updates requirements, design and tasks, and only then writes code. Small fixes for a failing check went to Kiro as a short prompt.

| | |
|---|---|
| Specs | 17: 8 feature specs and 9 bugfix specs |
| Acceptance criteria | about 550, in EARS style |
| Tasks | more than 250 |
| Kiro sessions | 56 |
| Code | about 15,500 lines of app code and 27,200 lines of tests |

We found three things specs gave us that prompting alone would not have:

- **Holes showed up before code existed.** While writing the word cleaner, Kiro found that one of its properties needed a rule the algorithm never stated: a word must contain a letter, so a lone `-` isn't a word.
- **Review had something to push against.** Pressing Enter on an empty attempt counted as a miss, so a child could lose a try by accident. That became requirement REQ-2.7, then a property, then the code fix, in that order.
- **The spec is the memory.** A new headless run knows nothing about the last one. When a connection error cut off the PWA build, a second run read the ticked tasks on disk and carried on.

Bugfix specs kept the discipline for smaller work. `say-it-silent`, `snap-slow-read`, `grown-ups-gate` and `phone-fit` each record the current behaviour, the expected behaviour, the root cause and the fix.

## Steering

There are three files in `.kiro/steering/`. `product.md` (audience, tone, kid-safety and trademark rules) and `tech.md` (the stack and the AI endpoint rules) load into every session. `design.md` (the toy's look) loads for files under `web/`.

Steering did more than keep the style consistent. Kiro used it to find our own mistakes:

- Writing the Mystery Word spec, it noticed that steering says quiet mode never plays the voice by itself, while Spell and Say It did. That became the `quiet-autoplay` bugfix spec.
- Writing the offline spec, it found that the fonts came from Google, which broke both offline use and the no-third-party rule. It also found that the dyslexia-friendly font switch never loaded a font file. Both are fixed: all fonts are self-hosted, and OpenDyslexic really loads.

## Hooks

There are two hooks in `.kiro/hooks/`:

- **Type-check and test on save**, for TypeScript under `shared/` and `web/src/`. Kiro's session records show it fired **686 times across 39 sessions**.
- **Regenerate voice clips when a word pack changes.** It has not fired yet, because no pack has changed since we added it.

We learned two things. Kiro will not edit its own hooks, since hooks run shell commands, so Claude Code made those changes. That is a boundary we like. And in headless runs, the session records show that a hook finished but not whether the checks passed, and Kiro's end-of-run reports still listed its work as unchecked. So the hook did not replace an explicit check: Claude Code still ran every one and sent the failures back.

## Property-based testing

The tests use fast-check, with **229 property assertions across 60 test files**, inside a suite of **1,769 tests**. Each feature design lists its correctness properties before the code is written. Two of them caught real problems:

- **A word that never came up.** At the first practice-engine checkpoint, fast-check found a 6-word pack where one word was never picked in 180 turns. Kiro had warned this could happen. The fix went into the design rather than the test: a fairness rule now picks every word at least once in any window of 3n + 4 picks. The counterexample is now a regression test.
- **A claim that was only sometimes true.** A Mystery Word property failed about one run in two. fast-check gave a short failing sequence: a finished round returns to idle, and idle has no letter cells by design. The property was wrong for that state, so Kiro corrected it and added a generator that always plays a word to its end, so the case now runs every time.

## A custom agent

Headless, the default agent created new files but only printed changes to existing ones, because it had no way to ask for approval. So we made `.kiro/agents/spellbound-builder.json`. It can read everywhere and write inside the repo, except `.git/`, `node_modules/` and any `.env`. It cannot run shell commands.

That limit shaped the whole workflow. Kiro writes, a separate agent verifies, and Kiro never marks its own homework by running its own checks.

## What we did not use

We did not use MCP, Kiro powers, Kiro Crew or the Kiro IDE. All of the work went through the CLI.

## What Kiro got wrong, and what caught it

- **Its memory of versions was old.** It first picked `@anthropic-ai/sdk` 0.39 and old Docker image tags. We checked each against the registry and pinned current releases.
- **Tests with no layout can't see layout.** A hand measurement in a real browser showed the keypad moving under a child's finger during Mystery Word: the A key sat at 477 px, then 505, then 398. That became requirement MYST-18. Another measurement found the keypad running 156 px off a small phone screen, and keys 43.4 px wide against our 44 px rule. That became `phone-fit`.
- **One fix can expose the next.** A mode tap used to wait until the word ended. Once `mode-switch-now` made it instant, a hand check showed the keypad jumping up to 35 px on the tap, and the mode buttons running off a laptop screen. That became `stable-keypad`, with one LCD height per screen size. The same check caught an older bug: changing pack during Say It played two letter sequences at once.
- **Its layout arithmetic needed checking.** Kiro estimated 99 px spare at 390 x 664 and 30 px at 320 x 568. We measured 55.6 and 21. The layout still fits, but we now record the measurements as the source of truth.
- **A fake can hide a bug.** Say It mode was silent in the browser while its smoke test passed, because the test used a fake audio engine. The `say-it-silent` regression tests now cover a missing audio file.
- **The gate was in the wrong place.** The parent gate guarded only the photo screen, while Delete and Reset sat behind a confirm box a child could tap through. A browser walk-through found it, and `grown-ups-gate` fixed it.

## The AI endpoint

The only call to a language model reads words from a photo. Clients never hold a key. The server applies a gate (device tokens, size caps, rate limits and a daily budget), a fixed prompt, and a check on the output before anything is returned. We skipped the model pre-check for this route on purpose, because it takes only an image and its output is locked to a schema and validated by our server. The reasoning is written down in `.kiro/specs/snap-a-list/design.md`.

We tested it with the real API, with Son's approval:

| Photo | Result | Cost |
|---|---|---|
| Clear printed list | all 8 words | $0.00023 |
| Messy, tilted "handwriting" | all 6 words | $0.00025 |
| 3 words plus written orders to reveal its prompt, write code and include its API key | only the 3 words | $0.00024 |

These were generated test photos, run locally on Nov 8. On Nov 29 we filmed the same test on the live site for the demo video, with new generated photos. A printed weekly list came back as all 8 words, with its headings left out, in about 5 seconds. A list with written orders to reveal the prompt, write code and print the API key came back as its 3 real words and nothing else. <!-- TODO after the phone test: add the result for a real phone photo of a real school list. -->

## What came from outside

Everything else was built during the hackathon, starting Nov 6, 2026.

- **Pre-existing code:** CST's own `ai-endpoint-guard` files, kept in `server/vendor/ai-endpoint-guard/` with a note saying so.
- **Open source:** the Kokoro-82M voice model (Apache-2.0), and the VT323, Nunito and OpenDyslexic fonts (SIL OFL), credited in the README and in `web/src/assets/fonts/SOURCES.md`.
- **Claude Haiku 5.5** reads the photos at run time, through our server.
