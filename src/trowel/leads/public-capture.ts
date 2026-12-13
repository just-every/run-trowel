import { Invalid, type Context, type Release } from '../model.ts'
import { receiptHash } from '../outcomes/receipts.ts'
import { requestKey } from './form.ts'
import { emailAddress } from './email.ts'

export async function submittedForm(request: Request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new Invalid('Check form format', 415)
  }
  const reader = request.body?.getReader()
  if (!reader) throw new Invalid('Missing form')
  const decoder = new TextDecoder()
  let text = '', size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 4096) throw new Invalid('Form too large', 413)
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return new URLSearchParams(text)
}

// Repeatable, release-bound visitor submission. The two inserts share the
// transaction and the same current-release predicate. Retiring or replacing
// the route before this transaction prevents both writes.
export async function accept(ctx: Context, release: Release, form: URLSearchParams, measure: boolean) {
  const request = form.get('request')
  const answers = (name: string) => form.getAll(name)
  if (form.get('release') !== release.id || answers('release').length !== 1) {
    throw new Invalid('This form has changed. Open the current page.', 409)
  }
  if (!request || !requestKey.test(request) || answers('request').length !== 1) {
    throw new Invalid('Open the current page to send a request')
  }
  if (answers('email').length !== 1 || answers('consent').join(',') !== 'on' || answers('consent').length !== 1) {
    throw new Invalid('Email and processing consent are required')
  }
  const marketing = answers('marketing')
  if (marketing.length > 1 || (marketing.length === 1 && marketing[0] !== 'on')) {
    throw new Invalid('Check marketing consent')
  }
  const email = emailAddress(form.get('email'))
  const id = await receiptHash(release.id, 'lead', 'capture:' + request)
  const outcome = await receiptHash(release.id, 'lead', request)
  const active = `FROM lead_forms f JOIN tw_routes route ON route.current_id=f.release_id
    JOIN tw_releases r ON r.id=route.current_id WHERE f.release_id=? AND r.action!='unpublish'`
  const count = ctx.db.prepare(`INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at)
    SELECT f.release_id,'lead',?,? ${active} AND NOT EXISTS (SELECT 1 FROM lead_receipts WHERE id=?)
    ON CONFLICT (release_id,kind,receipt_hash) DO NOTHING`).bind(outcome, Date.parse(ctx.now), release.id, id)
  const capture = ctx.db.prepare(`INSERT INTO lead_receipts
    (id,release_id,destination_id,delivery_id,email,marketing,synthetic,captured_at)
    SELECT ?,f.release_id,f.destination_id,?,?,?,0,? ${active}
    ON CONFLICT (id) DO NOTHING`)
    .bind(id, crypto.randomUUID(), email, Number(marketing.length > 0), ctx.now, release.id)
  // A redacted lead still has its deduplication key. After retirement even a
  // retry cannot report success for an obsolete form.
  const accepted=ctx.db.prepare(`SELECT 1 ${active} AND EXISTS (SELECT 1 FROM lead_receipts WHERE id=?)`)
    .bind(release.id, id)
  const result = await ctx.db.batch(measure ? [count,capture,accepted] : [capture,accepted])
  if (!result.at(-1)?.results.length) throw new Invalid('This form has changed. Open the current page.', 409)
  return { id }
}
