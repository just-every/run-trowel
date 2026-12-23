import { Invalid } from '../model.ts'
import { claimIn, claims } from '../pages/support.ts'

export const headingLimit = 120
// A comparison of prices is a statement about a price, also without a number. The editor checks with the same list.
export const headingClaims = [...claims, /\b(?:cheap(?:er|est)?|lowest|affordable|bargains?)\b/i]
export const headingRefusal = (claim: string) =>
  `Leave “${claim}” out of a heading in your own words. A number, price, time, offer or promise needs its source and its terms, which stand in the answer.`

/** A heading in the company's own words stands without a source. So it may greet, name and invite, and it may not
 * state what a visitor would hold the company to. That stays in the answer, where its source and its terms stand. */
export function checkOwnHeading(value: string) {
  if (/[\r\n]/.test(value)) throw new Invalid('Use one line for the heading')
  const claim = claimIn(value, headingClaims)
  if (claim) throw new Invalid(headingRefusal(claim))
  return value
}
