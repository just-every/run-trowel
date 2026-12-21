// Live verification removes this exact, release-bound envelope. A split
// supplies a stable reference for each explicitly measured presentation.
const form = /<form method="post" action="\/lead\/[a-z0-9-]+">/
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
export const requestKey = new RegExp('^' + uuid + '$')
export const measuredRequest = /^[0-9a-f]{64}$/
// A UUIDv8 marks a refusal on the original page, even when a later POST
// drops the header. Keep the same random envelope for artifact verification.
// This marker can only suppress measurement. It never grants consent.
export function publicRequest(measure: boolean) {
  const id = crypto.randomUUID()
  return measure ? id : id.slice(0, 14) + '8' + id.slice(15)
}

export function ordinaryMeasurement(request: string) {
  return requestKey.test(request) && request[14] === '4'
}

export const notice = 'The company uses your email to respond to your request. Contact details expire after 30 days or sooner.'
const fields = (release: string, request: string) =>
  `<input type="hidden" name="release" value="${release}"><input type="hidden" name="request" value="${request}">`

export function leadPage(html: string, release: string, request: string = crypto.randomUUID()) {
  if (!requestKey.test(release) || (!requestKey.test(request) && !measuredRequest.test(request)) || !form.test(html)) return null
  return html.replace(form, opening => opening + fields(release, request))
}

export function withoutLeadEnvelope(html: string, release: string) {
  if (!requestKey.test(release)) return null
  const envelope = new RegExp(form.source + fields(release, uuid))
  if (!envelope.test(html)) return null
  return html.replace(envelope, match => match.slice(0, match.indexOf('<input')))
}
