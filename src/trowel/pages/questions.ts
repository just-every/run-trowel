import { labelled, type Labels } from '../outcomes/labels.ts'

// Matches in escaped text, so it takes no character that escaping produces.
// The end of an address like o'brien@ or søren@ is somebody else's mailbox, so such an address stays text.
const address = /(?<![\p{L}\p{M}\p{N}._+\/!#$%*=?^`{|}~-]|[\p{L}\p{M}\p{N}]&(?:#39|amp);)[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?!\.?[\p{L}\p{M}\p{N}-])/gu

/** The draft names the page, so that whoever reads the mail knows what it is about and can answer with the same link. */
const draft = (page: string, labels: Labels = {}) => '?body=' + encodeURIComponent('\r\n\r\n' + labelled(page, labels)) + '">'

/** Turns the company's own mail addresses in an escaped answer into links. */
export function linkQuestions(answer: string, page: string) {
  return answer.replace(address, to => '<a href="mailto:' + encodeURIComponent(to).replace('%40', '@') + draft(page) + to + '</a>')
}

/** A question from an advertisement's visitor names the page with the advertisement's labels. */
export function labelQuestions(html: string, page: string, labels: Labels) {
  return html.replaceAll(draft(page), () => draft(page, labels))
}
