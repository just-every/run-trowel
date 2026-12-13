// The stored artifact remains immutable. Only these two fields vary per
// presentation. Live verification removes this exact, release-bound envelope.
const form = /<form method="post" action="\/lead\/[a-z0-9-]+">/
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
export const requestKey = new RegExp('^' + uuid + '$')
export const notice = 'The company uses your email to respond to your request. Contact details expire after 30 days or sooner.'
const fields = (release: string, request: string) =>
  `<input type="hidden" name="release" value="${release}"><input type="hidden" name="request" value="${request}">`

export function leadPage(html: string, release: string) {
  if (!requestKey.test(release) || !form.test(html)) return null
  return html.replace(form, opening => opening + fields(release, crypto.randomUUID()))
}

export function withoutLeadEnvelope(html: string, release: string) {
  if (!requestKey.test(release)) return null
  const envelope = new RegExp(form.source + fields(release, uuid))
  if (!envelope.test(html)) return null
  return html.replace(envelope, match => match.slice(0, match.indexOf('<input')))
}
