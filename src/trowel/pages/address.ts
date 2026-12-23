// What NFKD leaves whole, then everything an address cannot hold, then the cut at 80, between two words where there are two.
// The editor shows the result with the same steps.
export const addressSteps: [RegExp, string][] = [
  [/[\p{M}'’]+/gu, ''], [/ß/g, 'ss'], [/æ/g, 'ae'], [/œ/g, 'oe'], [/ø/g, 'o'], [/ł/g, 'l'], [/đ/g, 'd'],
  [/[^a-z0-9]+/g, '-'], [/^-|-$/g, ''], [/^(?=.{81})(.{1,80})-.*$/, '$1'], [/^(.{80}).+$/, '$1'],
]
/** The page address a person's words make. Empty when they hold no letter from a to z and no number. A valid address stays as it is. */
export const pageAddress = (words: string) =>
  addressSteps.reduce((text, [from, to]) => text.replace(from, to), words.normalize('NFKD').toLowerCase())
