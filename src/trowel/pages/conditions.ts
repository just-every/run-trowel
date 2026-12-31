import type { Revision } from '../model.ts'

// Plain pages historically used the entire quotation as their offer.
// Keep that evidence off the page when the author shortens the answer.
export function shownOffer({ brief, copy, support }: Revision) {
  if (!brief.offer) return ''
  if (!support && (brief.offer === brief.fact.assertion || brief.offer === copy.answer)) return ''
  return brief.offer
}

// English clues for review only. Look in the entire source, including
// conditions outside the sentences selected for individual citations.
const negative = /n['’]t\b|\b(?:cannot|no|not|never|none|without)\b/i
const restriction = /\b(?:only|exclud\w*|unavailable|require\w*|necessary|needed|eligible|qualif\w*|limited|maximum|minimum|extra|separately|surcharge|in advance|by appointment|terms apply|closed|(?:call|book|ring) (?:ahead|first)|in stock|permitting)\b/i
const proviso = /\b(?:if|unless|when|until|except|excluding|subject to|depending on|provided that|as long as|while|before|after|per|billed|plus|applies to|by (?=\d)|(?:for|on) (?=.+\bonly\b|members|most|standard|new customers))\b.+/i
const modifier = /\b(?:must|usually|typically|normally|approximately|may|might|up to|at least|at most|from(?=\s+[\p{Sc}\p{N}]))\b/giu
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

function attachedCondition(clause: string) {
  const tail = clause.match(proviso)?.[0]
  if (tail) return tail.replace(/^(?:for|on) /i, '')
  // “£12 with a new tube” and “£12 including a new tube” share the same item.
  return clause.match(/(?:^|\p{Sc}.*?\b)(?:with|includes?|including)\s+(.+)/iu)?.[1]
}

export function conditionNotes(page: Revision) {
  const { brief, copy, ownHeading } = page
  // Search metadata, hidden headings and the evidence itself cannot
  // supply a condition that the person on the page will never see.
  const visible = [ownHeading ?? copy.heading, shownOffer(page), copy.answer, brief.cta].map(value => new Set(words(value)))
  const present = (phrase: string) => {
    const terms = words(phrase)
    return visible.some(field => terms.every(word => field.has(word)))
  }
  const notes = new Set<string>()
  for (const clause of brief.fact.assertion.split(/(?<=[.!?])\s+|[,;]\s+|\n+/)) {
    const condition = clause.trim()
    if (present(condition)) continue
    // The author can reword the main sentence and keep just its qualifier.
    const tail = attachedCondition(condition)
    const missing = tail ? !present(tail) : restriction.test(condition)
    if (missing || negative.test(condition) || condition.match(modifier)?.some(word => !present(word))) {
      notes.add('Source condition that may be missing from the page — “' + condition + '”')
    }
  }
  return [...notes]
}
