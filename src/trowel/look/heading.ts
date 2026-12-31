import { Invalid } from '../model.ts'
import { claimIn, claims } from '../pages/support.ts'

export const headingLimit = 120
// A comparison of prices is a statement about a price, also without a number. The editor checks with the same list.
export const headingClaims = [...claims, /\b(?:cheap(?:er|est)?|lowest|affordable|bargains?)\b/i]
export const headingRefusal = (claim: string) =>
  `Leave “${claim}” out of a heading in your own words. Use the sourced copy for a number, price, time, offer or promise.`

/** A heading in the company's own words stands without a source. So it may greet, name and invite, and it may not
 * state what a visitor would hold the company to. */
export function checkOwnHeading(value: string) {
  if (/[\r\n]/.test(value)) throw new Invalid('Use one line for the heading')
  const claim = claimIn(value, headingClaims)
  if (claim) throw new Invalid(headingRefusal(claim))
  return value
}
