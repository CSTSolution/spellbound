# Demo video script

**Draft, Nov 8.** The rules ask for a public YouTube video under 3 minutes, with no copyrighted music and no third-party trademarks.

**Length:** the narration measures 2:28 when read by Kokoro `af_heart` at normal speed. With pauses for the toy's own sounds, the plan below runs **2:43**. That leaves 17 seconds if a human reads it more slowly. Time the final cut, and keep it under 2:55.

**Music:** none. The toy's sounds are synthesised in the app and the voices are generated, so there is nothing to license.

**Never show or say:** the original toy's brand name, its maker, or any photo or footage of the real toy. Our own orange shell is the only toy on screen.

## The script

| Time | Narration | Picture | Sound |
|---|---|---|---|
| **0:00** | In 1978, a spelling toy learned to talk. It said a word out loud, and a child typed it on a chunky keypad. Then it ended up in the attic. This Kiroween, we brought it back, with a friendly ghost living inside. | Dark screen. The app's LCD glows on, showing `SPELLBOUND`. The ghost appears on the splash. | Key click over "typed it". Toy voice says a word in the last 2 seconds. |
| **0:16** | This is Spellbound. It's free, it runs in a browser, and there are no accounts. The ghost says a word. You type it. Get it right, and the toy cheers. Miss it, and it says try again. After two misses, it gently shows you the answer. | Phone, Halloween pack. `SPELL IT!`, then a correct word and `CORRECT!`. Next word: a wrong try and `TRY AGAIN!`, then a second and `THE WORD IS:` with the letters. | Word clip, chime, the gentle "oooh". Let the chime play clear of the voice. |
| **0:34** | Say It mode spells a word out, letter by letter. Mystery Word is a game of our own. You guess one letter at a time, and each wrong letter makes the ghost easier to see. Six wrong letters, and the word is simply revealed. No losing screen, and nothing scary. | Say It: letters spoken in turn. Cut to Mystery Word: `FIND THE WORD!`, blanks fill, the ghost grows clearer with misses, then `THE WORD WAS`. | Letter clips. Found letters are spoken. |
| **0:51** | But the old toy only knew its own words. A child's real homework is this week's list from school. So a grown-up takes one photo, and the ghost reads the list. They check the words, fix anything, and save. Now the toy is practising tonight's spelling test. | Real hands, real paper. Grown-ups, press and hold, Snap a list. Photo. `The ghost is reading your list…`. Review screen, one word fixed, Save, Play it now. The toy says a word from that list. | Word from the new list, spoken by the ghost, ends the shot. |
| **1:08** | The photo goes to our server, which holds the only key. The model has one job: reading words. We tried a photo with written orders to reveal its prompt and write code. It returned the three real words, and nothing else. And one photo costs less than a tenth of a cent. | Still of the hostile test photo, with the red orders visible. Beside it, the result: `rabbit`, `yellow`, `window`. Small caption: `$0.00024`. | None. |
| **1:25** | Practice adapts. A missed word comes back a few words later, and again in the days after. Grown-ups can see what's mastered and what's still tricky. Progress stays on the device. | Quick play: a missed word returns within a few picks. Cut to Progress: `Mastered`, `Learning`, `Still tricky`, `Words to practise`. | Key clicks, low. |
| **1:36** | It installs like an app and keeps working in airplane mode, with every built-in word already voiced. Big keys, a quiet mode, reduced motion and a dyslexia-friendly font are all included. | Real phone: home-screen icon, airplane mode on, app opens and plays. Then the settings icons, and the font switching to OpenDyslexic. | A word clip plays with airplane mode visibly on. |
| **1:48** | Kiro wrote the specs and the app code. Fifteen specs, with about five hundred and fifty acceptance criteria, came before the code. Steering files carry the kid-safety rules into every session. Kiro's CLI ran as a custom agent that can write files, but can't run commands. Claude Code drove it, ran every check, and sent the failures back. | Screen recording: `.kiro/specs/` opening, a requirements file scrolling, ticked tasks. `product.md` with the kid-safety rules. `spellbound-builder.json` with its deny rules. A Kiro run in a terminal. | None. |
| **2:10** | Property-based tests did real work. Fast-check found a six-word pack where one word was never picked in a hundred and eighty turns. The fix went into the design, not the test. A hook checked the code on every save, more than six hundred times. Sixteen hundred tests now pass. And when only a real browser could show a bug, like keys moving under a small finger, it went back into the spec. | The failing fast-check output, highlighted. The fairness rule in `practice-engine/design.md`. The hook JSON. A green run ending `1607 passed`. The A key's measured positions: 477, 505, 398. | None. |
| **2:33** | A toy from 1978, back from the dead, and learning your child's words. This is Spellbound, from CST Solution in Hanoi. | The toy, a child's-eye view of the keypad, the ghost. End card: `spellbound.cstsolution.com`, the GitHub link, `Built with Kiro`. Hold for 2 seconds. | One last chime. |

## How we film it

**Son, on a real phone:** the shots at 0:16 to 1:36. A phone's own screen recorder is the easiest way to keep the app's sound, and it covers the real phone test at the same time.

**One camera shot of hands and paper:** the photo at 0:51, filmed from a second phone if possible.

**Claude, on the Mac:** the Kiro shots at 1:48 and 2:10, the cut, the captions and the upload file. No Mac path, server address or key may appear in any frame.

## Before filming

1. **The airplane mode line stays only if it works on a real phone.** So far it has passed with the server stopped on a laptop, not with a phone in airplane mode. If it fails, fix it or cut the line.
2. **The real school list needs no names or faces.** The app says this on screen too. Each photo through the live app spends a tiny amount on Spellbound's own key.
3. **The hostile photo shot uses the Nov 8 local test result.** It needs no new AI call. If we want it live in the app instead, that needs Son's OK.
4. **The mode buttons lag.** Tapping Mystery lights the button at once, but the screen stays on `SPELL IT!` until that word ends (REQ-9.2). As things stand, cut straight from the end of one word to the new mode, so the wait is never on screen.
5. **Words are random.** The app picks each word, so expect a few takes, and use the Halloween pack for the Spell shots. The miss and reveal shots work with any word.
6. **Re-count the numbers** on the day: 15 specs, about 550 criteria, 605 hook runs, 1,607 tests.
