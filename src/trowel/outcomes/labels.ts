import type { Handoff } from './handoff.ts'

// The names an advertisement or a mailing gives itself. Nothing else is read from a visitor's address:
// utm_term is left out because it can hold what the visitor searched for.
const names = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const

export type Labels = Partial<Record<typeof names[number], string>>

// An address or a sentence is not a campaign name. A repeated label says two things, so it says nothing.
// Some letters show as nothing at all, and two campaigns that look the same would be counted apart.
const value = /^(?!.*\p{Default_Ignorable_Code_Point})[\p{L}\p{N}][\p{L}\p{N} ._~:|-]{0,99}$/u

export function readLabels(address: string): Labels {
  const query = new URL(address).searchParams
  return Object.fromEntries(names.flatMap(name => {
    const given = query.getAll(name)
    return given.length === 1 && value.test(given[0]) ? [[name, given[0]]] : []
  }))
}

export function labelQuery(labels: Labels) {
  return Object.entries(labels).map(([name, given]) => name + '=' + encodeURIComponent(given)).join('&')
}

/** An address inside the page that keeps the labels until the visitor leaves. */
export function labelled(path: string, labels: Labels) {
  const query = labelQuery(labels)
  return query ? path + '?' + query : path
}

/** A destination with labels of its own keeps them, and the signed receiver compares its address exactly. */
export function carryLabels(target: URL, labels: Labels, handoff?: Handoff) {
  const query = labelQuery(labels)
  if (!query || target.href === handoff?.destination || names.some(name => target.searchParams.has(name))) return
  // URLSearchParams.append would also re-encode the existing query.
  target.search += (target.search ? '&' : '?') + query
}
