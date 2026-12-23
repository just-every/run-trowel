import { labelled, type Labels } from '../outcomes/labels.ts'

// Live verification removes this exact, release-bound envelope. A split
// supplies a stable reference for each explicitly measured presentation.
const form = /<form method="post" action="\/lead\/[a-z0-9-]+">/
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
export const requestKey = new RegExp('^' + uuid + '$')
export const measuredRequest = /^[0-9a-f]{64}$/

// A .24 UUID carries no presentation choice. Accept it for intake only.
// Both new shapes keep all random bits and fail closed on a .24 Worker.
const compact = '[a-f0-9]{12}4[a-f0-9]{3}[89ab][a-f0-9]{15}'
const ordinary = '(?:m-)?' + compact
export const ordinaryRequest = new RegExp('^' + ordinary + '$')
export const ordinaryMeasurement = new RegExp('^m-' + compact + '$')
export function publicRequest(measure: boolean) {
  return (measure ? 'm-' : '') + crypto.randomUUID().replaceAll('-', '')
}


export const notice = 'The company uses your email to respond to your request. Contact details expire after 30 days or sooner.'
const fields = (release: string, request: string) =>
  `<input type="hidden" name="release" value="${release}"><input type="hidden" name="request" value="${request}">`

export function leadPage(html: string, release: string, request: string = crypto.randomUUID(), labels: Labels = {}) {
  if (!requestKey.test(release) || (!requestKey.test(request) && !ordinaryRequest.test(request) && !measuredRequest.test(request)) || !form.test(html)) return null
  return html.replace(form, opening => opening.replace(/\/lead\/[a-z0-9-]+/, path => labelled(path, labels).replaceAll('&', '&amp;')) + fields(release, request))
}

export function withoutLeadEnvelope(html: string, release: string) {
  if (!requestKey.test(release)) return null
  const envelope = new RegExp(form.source + fields(release, '(?:' + uuid + '|' + ordinary + ')'))
  if (!envelope.test(html)) return null
  return html.replace(envelope, match => match.slice(0, match.indexOf('<input')))
}
