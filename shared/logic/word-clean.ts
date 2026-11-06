/**
 * Word-list cleaning module for Spellbound.
 *
 * Cleans raw OCR / AI output into a canonical list of valid spelling-list words.
 * Pure function; no I/O, no side effects, no DOM references.
 *
 * Accepted characters in output: letters [A-Za-z], apostrophe ('), hyphen (-).
 * All output is lowercased.
 * Every output string must contain at least one letter.
 *
 * Refs: REQ-10.4 (alternatives from OCR may contain noise)
 */

/** Strip any character that is not a letter, apostrophe, or hyphen. */
const STRIP_RE = /[^A-Za-z'\-]/g;

/** A valid clean word: at least one character, all allowed chars, at least one letter. */
const CLEAN_WORD_RE = /^[a-z'\-]+$/;

/** Ensures the string contains at least one letter. */
const HAS_LETTER_RE = /[a-zA-Z]/;

/**
 * Clean a raw array of strings (e.g. from OCR or AI JSON output) into a
 * canonical word list:
 *
 * 1. Trim each string.
 * 2. Remove strings that are empty after trim.
 * 3. Strip characters not in [A-Za-z'\-].
 * 4. Remove strings that are empty after stripping.
 * 5. Remove strings that contain no letter (e.g. bare "---").
 * 6. Lowercase.
 * 7. Deduplicate (case-insensitive, preserve first occurrence).
 *
 * @param words - Raw strings from OCR / AI output.
 * @returns Cleaned, deduplicated, lowercased word list.
 */
export function clean(words: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of words) {
    // Step 1: trim
    const trimmed = raw.trim();

    // Step 2: skip if empty after trim
    if (trimmed.length === 0) continue;

    // Step 3: strip disallowed characters
    const stripped = trimmed.replace(STRIP_RE, '');

    // Step 4: skip if empty after stripping
    if (stripped.length === 0) continue;

    // Step 5: skip if no letter character remains (e.g. "---")
    if (!HAS_LETTER_RE.test(stripped)) continue;

    // Step 6: lowercase
    const lower = stripped.toLowerCase();

    // Step 7: deduplicate (key is already lowercase)
    if (seen.has(lower)) continue;

    seen.add(lower);
    result.push(lower);
  }

  return result;
}

/**
 * Test whether a string is a valid clean word (all allowed chars, has a letter).
 * Useful for post-clean validation.
 */
export function isCleanWord(s: string): boolean {
  return CLEAN_WORD_RE.test(s) && HAS_LETTER_RE.test(s);
}
