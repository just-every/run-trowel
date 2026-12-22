import { field, Invalid } from '../model.ts'
import { date, entries, escapeHtml, https, json, list, object, string } from './input.ts'
import { inspect, type Inventory } from './html.ts'

export interface Asset {
  url: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  base64: string
  bundlePath: string | null
}

interface Page {
  url: string
  targetPath: string
  variant: string
  html: string | null
  screenshots: { desktop: string | null; mobile: string | null }
}

/** One line of the company's own record of its searches and changes, as it wrote it. */
export interface Note {
  date: string | null
  url: string | null
  query: string | null
  change: string | null
  result: string | null
  by: string | null
}

export interface Source {
  provider: 'unbounce' | 'instapage'
  pages: Page[]
  assets: Asset[]
  goals: { id: string; name: string; definition: string }[]
  history: { variant: string; goal: string; start: string | null; end: string; visits: number | null; conversions: number | null }[]
  /** Absent when the plan has none, so the identity of earlier plans holds. */
  notes?: Note[]
}

export const sourceLimit = 1_500_000
export const pageLimit = 40
export const noteLimit = 1000

/** The page here that a target path names. Any other path is only a record of where the page went. */
export const slugOf = (targetPath: string) => /^\/p\/([a-z0-9-]+)\/?$/.exec(targetPath)?.[1] ?? null

function asset(value: unknown): Asset {
  const input = object(value, 'asset')
  const url = new URL(https(input, 'url')).href
  const mediaType = input.mediaType
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/gif' && mediaType !== 'image/webp') {
    throw new Invalid('Use PNG, JPEG, GIF or WebP captures')
  }
  const base64 = string(input.base64, 'asset base64', 740_000)
  if (base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Invalid('Check asset base64')
  const bytes = atob(base64)
  const raster = mediaType === 'image/png' ? bytes.startsWith('\x89PNG\r\n\x1a\n')
    : mediaType === 'image/jpeg' ? bytes.startsWith('\xff\xd8\xff')
    : mediaType === 'image/gif' ? /^GIF8[79]a/.test(bytes)
    : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP'
  if (!raster || btoa(bytes) !== base64) throw new Invalid('Asset bytes do not match their declared type')
  const bundlePath = input.bundlePath == null ? null : field(input, 'bundlePath', 180)
  if (bundlePath) {
    const extension = bundlePath.split('.').at(-1)?.toLowerCase()
    const expected = mediaType.slice(6)
    if (!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.[a-z]+$/i.test(bundlePath) ||
        (extension !== expected && !(expected === 'jpeg' && extension === 'jpg'))) {
      throw new Invalid('Check asset bundlePath')
    }
  }
  return { url, mediaType, base64, bundlePath }
}

function page(value: unknown): Page {
  const input = object(value, 'page')
  const url = https(input, 'url')
  const targetPath = field(input, 'targetPath', 500)
  if (!/^\/(?:[a-z0-9_-]+\/)*(?:[a-z0-9_-]+(?:\.html)?)?$/i.test(targetPath)) throw new Invalid('Check targetPath')
  const variant = field(input, 'variant', 100)
  const html = input.html == null ? null : string(input.html, 'page HTML', 480_000)
  if (html !== null && !html.trim()) throw new Invalid('A source page needs captured HTML')
  const shots = input.screenshots == null ? {} : object(input.screenshots, 'screenshots')
  return {
    url, targetPath, variant, html,
    screenshots: {
      desktop: shots.desktop == null ? null : new URL(https(shots, 'desktop')).href,
      mobile: shots.mobile == null ? null : new URL(https(shots, 'mobile')).href,
    },
  }
}

function count(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Invalid('Check history count')
  return value
}

function note(value: unknown): Note {
  const input = object(value, 'note')
  const optional = (name: string, max: number) => input[name] == null ? null : field(input, name, max)
  const row = {
    date: optional('date', 10), url: input.url == null ? null : https(input, 'url'), query: optional('query', 500),
    change: optional('change', 1000), result: optional('result', 1000), by: optional('by', 200),
  }
  if (row.date !== null && !date(row.date)) throw new Invalid('Give note dates as YYYY-MM-DD')
  if (row.query === null && row.change === null) throw new Invalid('A note needs a query or a change')
  return row
}

export function readSource(value: unknown): Source {
  const input = object(value, 'source')
  const provider = input.provider
  if (provider !== 'unbounce' && provider !== 'instapage') throw new Invalid('Check source provider')
  const pages = entries(input.pages, 'source pages', pageLimit, page)
  const notes = entries(input.notes ?? [], 'notes', noteLimit, note)
  const variants = new Set(pages.map(item => item.variant))
  if (!pages.length && !notes.length || variants.size !== pages.length) throw new Invalid('Supply pages with distinct variant names, such as "trial A" and "pricing A"')
  const assets = list(input.assets ?? [], 'source assets', 32).map(asset)
  const urls = new Set(assets.map(item => item.url))
  const paths = assets.flatMap(item => item.bundlePath ? [item.bundlePath.toLowerCase()] : [])
  if (urls.size !== assets.length || new Set(paths).size !== paths.length) throw new Invalid('Use distinct asset URLs and bundle paths')
  for (const { screenshots } of pages) {
    if ([screenshots.desktop, screenshots.mobile].some(url => url && !urls.has(url))) {
      throw new Invalid('Supply the raster assets referenced by screenshots')
    }
  }
  const goals = list(input.goals ?? [], 'goals', 32).map(value => {
    const item = object(value, 'goal')
    return { id: field(item, 'id', 100), name: field(item, 'name'), definition: field(item, 'definition', 2000) }
  })
  const goalIds = new Set(goals.map(goal => goal.id))
  if (goalIds.size !== goals.length) throw new Invalid('Use distinct goal IDs')
  const history = entries(input.history ?? [], 'aggregate history', 500, value => {
    const item = object(value, 'history row')
    const variant = field(item, 'variant', 100)
    const goal = field(item, 'goal', 100)
    // Null when the old product shows a running total and nobody knows since when.
    const start = item.start === null ? null : field(item, 'start', 10)
    const end = field(item, 'end', 10)
    if (!variants.has(variant) || !goalIds.has(goal) || start !== null && !date(start) || !date(end) || end < (start ?? '')) {
      throw new Invalid('Check history variant, goal and date range')
    }
    return { variant, goal, start, end, visits: count(item.visits), conversions: count(item.conversions) }
  })
  const source: Source = { provider, pages, assets, goals, history, ...(notes.length && { notes }) }
  json(source, sourceLimit, 'Source capture')
  return source
}

function image(asset: Asset, alt: string): string {
  return '<img alt="' + escapeHtml(alt) + '" src="data:' + asset.mediaType + ';base64,' + asset.base64 + '">'
}

function preview(title: string, contents: string, rebuilt: boolean): string {
  return '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<meta name="robots" content="noindex,nofollow"><title>' + escapeHtml(title) + '</title>' +
    '<style>body{margin:0;font:1rem/1.5 system-ui,sans-serif;background:#fff;color:#18212a}main{margin:auto;padding:1rem;max-width:72rem;overflow-wrap:anywhere}' +
    'img{display:block;max-width:100%;height:auto}main>section{margin-block:1.5rem}.mobile{display:none}' +
    '@media(max-width:600px){.desktop{display:none}.mobile{display:block}}' +
    (rebuilt ? 'main{max-width:48rem;padding:clamp(1rem,5vw,4rem)}h1{font-size:clamp(2rem,6vw,4rem);line-height:1.1}h1,h2{color:#123e40}' : '') +
    '</style><main>' + contents + '</main></html>'
}

function outline(details: Inventory, supplied: Map<string, Asset>) {
  const copy = details.copy.map(({ tag, text }) => {
    const element = tag === 'button' ? 'p' : tag
    const content = escapeHtml(text)
    return element === 'li' ? '<ul><li>' + content + '</li></ul>' : '<' + element + '>' + content + '</' + element + '>'
  }).join('')
  const pictured = new Set<string>()
  let available = 500_000
  let omittedImages = false
  const images: string[] = []
  for (const item of details.assets) {
    const asset = supplied.get(item.reference.url ?? '')
    if (item.kind !== 'img' || !asset || pictured.has(asset.url)) continue
    pictured.add(asset.url)
    if (asset.base64.length > available) omittedImages = true
    else {
      available -= asset.base64.length
      images.push(image(asset, item.alt))
    }
  }
  const forms = details.forms.map(form => '<section><h2>Form fields</h2><ul>' + form.fields
    .map(item => '<li>' + escapeHtml(item.name || item.type) + (item.required ? ' (required)' : '') + '</li>')
    .join('') + '</ul></section>').join('')
  return { content: copy + images.join('') + forms, omittedImages }
}

export function reviewSource(source: Source) {
  const supplied = new Map(source.assets.map(item => [item.url, item]))
  return {
    provider: source.provider,
    pages: source.pages.map(({ url, targetPath, variant, html, screenshots }) => {
      const { assets, ...details } = inspect(html ?? '', url)
      const captured = assets.map(item => {
        const asset = supplied.get(item.reference.url ?? '')
        return { ...item, supplied: !!asset, bundlePath: asset?.bundlePath ?? null }
      })
      const desktop = supplied.get(screenshots.desktop ?? '')
      const mobile = supplied.get(screenshots.mobile ?? '')
      const { content, omittedImages } = outline({ ...details, assets }, supplied)
      const sourceHtml = desktop && desktop === mobile
        ? image(desktop, 'Source capture')
        : desktop || mobile
        ? '<div class="desktop">' + (desktop ? image(desktop, 'Desktop source capture') : content) + '</div>' +
          '<div class="mobile">' + (mobile ? image(mobile, 'Mobile source capture') : content) + '</div>'
        : content
      const title = details.metadata.title || variant
      return {
        url, targetPath, variant, ...details, assets: captured,
        preview: {
          desktop: { width: 1440, height: 900, source: desktop ? 'screenshot' : 'extracted outline' },
          mobile: { width: 390, height: 844, source: mobile ? 'screenshot' : 'extracted outline' },
          sourceHtml: preview(title, sourceHtml, false),
          rebuiltHtml: preview(title, content, true),
        },
        gaps: [
          ...(slugOf(targetPath) ? [] : ['Visitors to this old address are not led on. Give targetPath as /p/ and the slug of the new page.']),
          ...(!desktop || !mobile ? ['A source viewport without a screenshot uses extracted copy and supplied images.'] : []),
          ...(captured.some(item => !item.supplied) ? ['Some referenced assets were not supplied.'] : []),
          ...(omittedImages ? ['Some supplied images exceeded the preview budget.'] : []),
          ...(details.responsiveSources ? ['Responsive srcset candidates require separate mapping.'] : []),
          ...(details.truncated ? ['The bounded HTML inventory omitted excess content.'] : []),
          ...(html === null ? ['No capture supplied. The old copy of this variant is not kept here.'] : !details.copy.length ? ['The capture carried no extractable page copy.'] : []),
          ...(details.scripts.length || details.embeds.length ? ['Reconfigure scripts and embeds with their authorized equivalents.'] : []),
          ...(details.forms.length ? ['Confirm privacy, fields and a live form destination before publishing.'] : []),
          'Source layout, style rules and traffic allocation require manual mapping.',
        ],
      }
    }),
    goals: source.goals,
    history: source.history,
    ...(source.notes && { notes: source.notes }),
    gaps: [
      ...(!source.goals.length ? ['The capture supplied no goal definitions.'] : []),
      ...(!source.history.length ? ['The capture supplied no aggregate history.'] : []),
      'Historical leads require a separate CSV staging plan.',
    ],
  }
}
