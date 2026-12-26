// Text as a reader sees it, for matching: one form of each character, no invisible ones, lower case, and letters from other
// alphabets and digits that pass for Latin letters read as those. Used for judging only, never shown or stored.

/** Cyrillic and Greek letters that look like Latin ones, after lower casing. */
const LOOKALIKES: Record<string, string> = {
  а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ѕ: "s", ј: "j", ԁ: "d", ո: "n",
  α: "a", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
};
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", $: "s" };

export function fold(text: string): string {
  const plain = text
    .normalize("NFKC")
    // Zero-width and other invisible characters.
    .replace(/\p{Cf}/gu, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\p{L}/gu, (c) => LOOKALIKES[c] ?? c);
  // Only in a word with two letters or more, so that "10x" and "2x" stay as they are.
  const unleeted = plain.replace(/[a-z0-9@$]+/g, (word) => ((word.match(/[a-z]/g)?.length ?? 0) >= 2 ? word.replace(/[01345@$]/g, (c) => LEET[c] as string) : word));
  // Letters written one by one, "s e e d" or "s.e.e.d", joined again.
  return unleeted.replace(/(?<![a-z0-9])[a-z](?:[ .\-_*][a-z](?![a-z0-9])){2,}/g, (spaced) => spaced.replace(/[^a-z]/g, ""));
}
