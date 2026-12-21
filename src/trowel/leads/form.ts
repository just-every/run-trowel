// Live verification removes this exact, release-bound envelope. A split
// supplies a stable reference for each explicitly measured presentation.
const form = /<form method="post" action="\/lead\/[a-z0-9-]+">/
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
export const requestKey = new RegExp('^' + uuid + '$')
export const measuredRequest = /^[0-9a-f]{64}$/

// Keep the random bits but omit the separators on an unmeasured form.
// Even a rolled-back .24 Worker must reject this key rather than count
// a first POST that no longer carries the refusal header.
const compact = '[a-f0-9]{12}4[a-f0-9]{3}[89ab][a-f0-9]{15}'
export const unmeasuredRequest = new RegExp('^' + compact + '$')
export function publicRequest(measure: boolean) {
  const id = crypto.randomUUID()
  return measure ? id : id.replaceAll('-', '')
}

export const ordinaryMeasurement = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export const notice = 'The company uses your email to respond to your request. Contact details expire after 30 days or sooner.'
const fields = (release: string, request: string) =>
  `<input type="hidden" name="release" value="${release}"><input type="hidden" name="request" value="${request}">`

export function leadPage(html: string, release: string, request: string = crypto.randomUUID()) {
  if (!requestKey.test(release) || (!requestKey.test(request) && !unmeasuredRequest.test(request) && !measuredRequest.test(request)) || !form.test(html)) return null
  return html.replace(form, opening => opening + fields(release, request))
}

export function withoutLeadEnvelope(html: string, release: string) {
  if (!requestKey.test(release)) return null
  const envelope = new RegExp(form.source + fields(release, '(?:' + uuid + '|' + compact + ')'))
  if (!envelope.test(html)) return null
  return html.replace(envelope, match => match.slice(0, match.indexOf('<input')))
}
