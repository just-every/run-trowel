import { field, Invalid, type Context, type Input, type Observation } from '../model.ts'
import { crawlable, requireUrl, urlLimit } from '../sites/urls.ts'
import { verified } from '../sites/index.ts'
import { digest, saveObservation } from './store.ts'
import { instant, keys, object } from './validate.ts'

function pageUrl(input: Input, name: string) {
  const raw = field(input, name, urlLimit)
  if (/[?#]/.test(raw)) throw new Invalid('Use the public page address without parameters or fragments')
  return requireUrl(raw)
}

// A supplied brand source can support a draft before site enrolment (SEARCH-001).
// It never registers a site, grants crawl access or supplies search metrics.
export async function observeSite(ctx: Context, input: Input): Promise<Observation> {
  keys(input, ['companySite', 'question', 'fact'])
  const fact = object(input.fact, 'fact')
  keys(fact, ['source', 'capturedAt', 'assertion'])
  const site = pageUrl(input, 'companySite')
  const page = pageUrl(fact, 'source')
  const scope = { origin: site.origin, scope: site.pathname.replace(/\/$/, '') || '/' }
  if (!crawlable(scope, page)) throw new Invalid('Use a page on the declared company site', 403)
  const enrolled = await ctx.db.prepare('SELECT 1 FROM trowel_sites LIMIT 1').first()
  if (enrolled && !await verified(ctx, page.href)) throw new Invalid('Outside the verified site scope', 403)

  const capturedAt = instant(fact.capturedAt)
  if (Date.parse(capturedAt) > Date.parse(ctx.now)) throw new Invalid('The page read must already have happened')
  const day = capturedAt.slice(0, 10)
  const question = field(input, 'question', 250)
  const assertion = field(fact, 'assertion', 2000)
  if (!/\S\?$/.test(question)) throw new Invalid('End the visitor question with a question mark')
  if (/<\s*[!/?a-z]/i.test(question + '\n' + assertion)) {
    throw new Invalid('Supply the visitor question and quotation as plain text')
  }
  const body = {
    siteRead: { companySite: site.href, assertion },
    query: question, url: page.href, capturedAt, start: day, end: day,
    source: 'Editor-supplied company page · unverified read',
    coverage: 'One page. The visitor question is a hypothesis. Search demand was not measured.',
    impressions: null, clicks: null,
  }
  const record = { id: await digest(['site-read', body]), ...body }
  await saveObservation(ctx, record)
  return record
}
