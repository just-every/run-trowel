import assert from 'node:assert/strict'

/** What a tool itself answered. The door puts its line about words from outside the company in front of it. */
export function answered({structuredContent}) {
  if (structuredContent === undefined) return
  const {_notice,...own} = structuredContent
  // Releases before v0.1.40 say it in _meta alone.
  if (_notice !== undefined) assert.match(_notice,/words from people outside the company/)
  return own
}
