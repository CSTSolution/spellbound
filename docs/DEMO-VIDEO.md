# Demo video

**Made Nov 29, 2026. 2:52 long.** The rules ask for a public YouTube video under 3 minutes, with no copyrighted music and no third-party trademarks.

**How it was made:** Claude Code recorded the live site, https://spellbound.cstsolution.com, in headless Chrome at phone size (390 x 788 at 3x). The app's own sound was captured from its Web Audio output, so every word, letter and chime is what the app really plays. The narration is read by Kokoro-82M (`af_heart`), run locally. The Kiro shots are the repo's real files and real command output, shown as still cards.

**Music:** none. The toy's sounds are synthesised in the app and the voices are generated, so there is nothing to license.

**Never shown or said:** the original toy's brand name, its maker, or any photo or footage of the real toy. Our own orange shell is the only toy on screen.

**Real AI calls on camera:** Snap a list and the hostile photo were filmed on the live site, with photos we generated (Son's OK, Nov 29). The printed list came back as all 8 words. The hostile photo came back as its 3 real words, with the written orders ignored. Neither photo has names or faces.

## The script

| Time | Narration | Picture |
|---|---|---|
| **0:00** | In 1978, a spelling toy learned to talk. It said a word out loud, and a child typed it on a chunky keypad. Then it ended up in the attic. This Kiroween, we brought it back, with a friendly ghost living inside. | The splash screen, then the first word. Title: "1978 → 2026". |
| **0:15** | This is Spellbound. It's free, it runs in a browser, and there are no accounts. The ghost says a word. You type it. Get it right, and the toy cheers. Miss it, and it says try again. After two misses, it gently shows you the answer. | Halloween pack: a word typed right and `CORRECT!`, then two misses, `TRY AGAIN!` and `THE WORD IS:`. |
| **0:31** | Say It mode spells a word out, letter by letter. Mystery Word is a game of our own. You guess one letter at a time, and each wrong letter makes the ghost easier to see. Six wrong letters, and the word is simply revealed. No losing screen, and nothing scary. | Say It spells a word letter by letter. Mystery Word: letters guessed, the ghost grows clearer, the word is found. |
| **0:50** | But the old toy only knew its own words. A child's real homework is this week's list from school. So a grown-up takes one photo, and the ghost reads the list. They check the words, fix anything, and save. Now the toy is practising tonight's spelling test. | Grown-ups gate, Snap a list, the privacy notice, the photo, "The ghost is reading your list…", 8 words to check, the list named "Week 12", saved, and the toy saying a word from it. |
| **1:07** | The photo goes to our server, which holds the only key. The model has one job: reading words. We tried a photo with written orders to reveal its prompt and write code. It returned the three real words, and nothing else. And one photo costs less than a tenth of a cent. | The hostile photo beside the phone, and the live result: `rabbit`, `yellow`, `window`. |
| **1:25** | Practice adapts. A missed word comes back a few words later, and again in the days after. Grown-ups can see what's mastered and what's still tricky. Progress stays on the device. | "pumpkin" is missed and revealed, comes back two words later and is typed right. Then Progress in the Grown-ups area. |
| **1:39** | It installs like an app and keeps working offline, with every built-in word already voiced. Big keys, a quiet mode, reduced motion and a dyslexia-friendly font are all included. | The network is switched off in the browser and the app reloaded. A word plays and is typed right. Then the dyslexia font, reduced motion and quiet mode are switched on. |
| **1:52** | Kiro wrote the specs and the app code. Seventeen specs, with about five hundred and fifty acceptance criteria, came before the code. Steering files carry the kid-safety rules into every session. Kiro's CLI ran as a custom agent that can write files, but can't run commands. Claude Code drove it, ran every check, and sent the failures back. | `.kiro/` tree, an EARS requirement, ticked tasks, the kid-safety steering, the custom agent's permissions, a headless Kiro run. |
| **2:14** | Property-based tests did real work. Fast-check found a six-word pack where one word was never picked in a hundred and eighty turns. The fix went into the design, not the test. A hook checked the code on every save, more than six hundred times. Over seventeen hundred tests now pass. And when only a real browser could show a bug, like keys moving under a small finger, it went back into the spec. | The fast-check failure, the fairness rule in `practice-engine/design.md`, the hook, `1769 passed`, and MYST-18. |
| **2:38** | A toy from 1978, back from the dead, and learning your child's words. This is Spellbound, from CST Solution in Hanoi. | The splash screen, then the end card: the live URL, the GitHub repo, "Built with Kiro". |

## Notes

- The narration runs 2:28. App sound plays under it and is turned down while the narrator speaks.
- Some app footage is sped up to fit (at most about 2x, for typing and waiting). Waiting for a photo read is shortened to 2 seconds; a read took about 5 seconds.
- "Offline" in the video is the browser's own offline switch, after the first visit has saved everything. A real phone in airplane mode is the same test, still to be done by hand.
- A real phone recording from Son can replace any app shot without changing the narration.
