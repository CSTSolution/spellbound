/**
 * Kid-safety blocklist for Spellbound.
 *
 * DRAFT: a short starting list of clearly offensive English words that a
 * 6-year-old should not see. The product owner reviews and owns the final
 * contents (tasks.md task 5). This list is a safety net; the parent review
 * screen is the main defence.
 *
 * Pure data and one pure function. No I/O, no DOM.
 *
 * Refs: SNAP-12.4, SNAP-14.3.
 */

/** Lowercase letters only, no apostrophes or hyphens. */
export const KID_BLOCKLIST: readonly string[] = [
  'fuck',
  'fucker',
  'fucking',
  'shit',
  'shitty',
  'bitch',
  'bastard',
  'asshole',
  'cunt',
  'pussy',
  'slut',
  'whore',
  'nigger',
  'nigga',
  'faggot',
  'retard',
  'porn',
];

const BLOCKED_SET: ReadonlySet<string> = new Set(KID_BLOCKLIST);

/**
 * True if the word is on the blocklist.
 *
 * The word is lowercased and apostrophes and hyphens are removed before an
 * exact comparison. There is no substring match, so innocent words that
 * contain a blocked word are not blocked.
 */
export function isBlocked(word: string): boolean {
  const normal = word.toLowerCase().replace(/['\-]/g, '');
  return BLOCKED_SET.has(normal);
}
