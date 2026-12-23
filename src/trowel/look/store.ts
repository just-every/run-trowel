import { invalidateTransfersStatements, redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { concealed, field, Invalid, type Context, type Input, type Revision } from '../model.ts'
import { write } from '../write.ts'
import { readColour } from './colour.ts'
import { cleanPicture, fromBase64, pictureLimit, toBase64 } from './picture.ts'

export interface Picture {
  /** SHA-256 of the stored picture. */
  id: string
  type: string
  width: number
  height: number
  bytes: number
  /** What the picture shows, for people who do not see it. Empty when it only decorates. */
  alt: string
}
export type Logo = Picture & { on: 'light' | 'colour' }
/** What one page version shows. It never changes afterwards. */
export interface Look {
  colour: string | null
  logo: Logo | null
  photos: Picture[]
  /** The photos were chosen for this page and stay with it. */
  own?: true
}
/** What the company has chosen. `standard` photos stand on every page that has none of its own. */
export interface CompanyLook {
  version: number
  colour: string | null
  logo: Logo | null
  photos: (Picture & { standard: boolean })[]
}

export const photosOnPage = 3
export const libraryLimit = 12
export const altLimit = 200
export const pictureId = /^[a-f0-9]{64}$/
export const picturesOf = (look?: Look) => look ? [...(look.logo ? [look.logo] : []), ...look.photos] : []

export async function companyLook(db: D1Database): Promise<CompanyLook> {
  const row = await db.prepare('SELECT version,body FROM tw_looks ORDER BY version DESC LIMIT 1').first<{ version: number, body: string }>()
  return row ? { version: row.version, ...JSON.parse(row.body) as Omit<CompanyLook, 'version'> } : { version: 0, colour: null, logo: null, photos: [] }
}

export function pageLook(company: CompanyLook, chosen: unknown, previous: Revision | null): Look | undefined {
  const { colour, logo } = company
  const plain = ({ standard: _standard, ...photo }: CompanyLook['photos'][number]): Picture => photo
  let photos: Picture[], own = false
  if (Array.isArray(chosen)) {
    if (chosen.length > photosOnPage || new Set(chosen).size !== chosen.length) throw new Invalid(`Choose up to ${photosOnPage} different photos for one page`)
    photos = chosen.map(id => {
      const photo = company.photos.find(item => item.id === id)
      if (!photo) throw new Invalid('Choose photos that are in the company’s look')
      return plain(photo)
    })
    own = true
  } else if (chosen !== undefined && chosen !== null) throw new Invalid('Check photos')
  else if (chosen === undefined && previous?.look?.own) {
    // A photo that was taken out of the look leaves the page with its next version.
    photos = previous.look.photos.flatMap(({ id }) => company.photos.filter(item => item.id === id).map(plain))
    own = true
  } else photos = company.photos.filter(photo => photo.standard).map(plain)
  if (!colour && !logo && !photos.length && !own) return undefined
  return { colour, logo, photos, ...(own && { own: true as const }) }
}

function described(input: Input, what: string): string {
  if (input.decorative === true) {
    if (input.alt !== undefined && input.alt !== '') throw new Invalid(`Either describe ${what} or say that it only decorates`)
    return ''
  }
  if (typeof input.alt !== 'string' || !input.alt.trim()) {
    throw new Invalid(`Say in a few words what ${what} shows. People who do not see it hear these words.`)
  }
  const alt = field(input, 'alt', altLimit)
  if (/<\s*[!/?a-z]/i.test(alt) || /[\r\n]/.test(alt) || concealed(alt)) throw new Invalid(`Use one line of plain text for what ${what} shows`)
  return alt
}

type NewPicture = Omit<Picture, 'alt'> & { data: string }
export async function storedPicture(bytes: Uint8Array): Promise<NewPicture> {
  const { type, width, height, body } = cleanPicture(bytes)
  const hash = await crypto.subtle.digest('SHA-256', body)
  const id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  return { id, type, width, height, bytes: body.length, data: toBase64(body) }
}

/** What a look would be after these changes. Nothing is stored yet, so whoever is asked sees it first.
 * A field that is left out stays. null takes it away. */
export async function planLook(db: D1Database, input: Input) {
  const before = await companyLook(db)
  if (input.version !== before.version) {
    throw new Invalid('The look was changed in the meantime. Read it again and repeat your change.', 409)
  }
  const added = new Map<string, NewPicture>()
  let sent = 0
  const known = new Map<string, Picture>([...(before.logo ? [before.logo] : []), ...before.photos].map(item => [item.id, item]))
  async function picture(value: unknown, what: string): Promise<Picture> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Invalid('Check ' + what)
    const item = value as Input
    if ((item.id === undefined) === (item.data === undefined)) throw new Invalid(`For ${what} send either the id of a picture in the look or data for a new one`)
    if (item.id !== undefined) {
      const kept = known.get(String(item.id))
      if (!kept) throw new Invalid(`The id for ${what} is not in the company’s look`)
      const { id, type, width, height, bytes, alt } = kept
      return { id, type, width, height, bytes, alt: item.alt === undefined && item.decorative === undefined ? alt : described(item, what) }
    }
    const bytes = item.data instanceof Uint8Array ? item.data : fromBase64(String(item.data))
    sent += bytes.length
    // One picture that is too large by itself is refused below, with words that fit.
    if (sent > pictureLimit && bytes.length <= pictureLimit) throw new Invalid('Add new pictures one after the other: together they may have up to 750 KB at a time.', 413)
    const alt = described(item, what), { data, ...stored } = await storedPicture(bytes)
    added.set(stored.id, { ...stored, data })
    return { ...stored, alt }
  }
  const colour = input.colour === undefined ? before.colour : input.colour === null ? null : readColour(input.colour)
  let logo = before.logo
  if (input.logo === null) logo = null
  else if (input.logo !== undefined) {
    const on = (input.logo as Input).on ?? before.logo?.on ?? 'light'
    if (on !== 'light' && on !== 'colour') throw new Invalid('Put the logo on the light page or on the colour')
    logo = { ...await picture(input.logo, 'the logo'), on }
  }
  let photos = before.photos
  if (input.photos !== undefined) {
    if (!Array.isArray(input.photos)) throw new Invalid('Check photos')
    if (input.photos.length > libraryLimit) throw new Invalid(`Keep up to ${libraryLimit} photos`)
    photos = []
    for (const [i, item] of input.photos.entries()) {
      const photo = await picture(item, 'photo ' + (i + 1))
      if (photos.some(other => other.id === photo.id)) throw new Invalid(`Photo ${i + 1} is already in the look`)
      const standard = (item as Input).standard ?? before.photos.find(other => other.id === photo.id)?.standard ?? false
      if (typeof standard !== 'boolean') throw new Invalid('Check standard of photo ' + (i + 1))
      photos.push({ ...photo, standard })
    }
  }
  if (photos.filter(photo => photo.standard).length > photosOnPage) {
    throw new Invalid(`Up to ${photosOnPage} photos can stand on every new page. Untick another one first.`)
  }
  const next: CompanyLook = { version: before.version + 1, colour, logo, photos }
  const changed = JSON.stringify({ ...before, version: 0 }) !== JSON.stringify({ ...next, version: 0 })
  return { before, next, changed, added: [...added.values()] }
}

const inLook = "instr((SELECT body FROM tw_looks ORDER BY version DESC LIMIT 1),tw_pictures.id)>0"
const inVersion = "EXISTS (SELECT 1 FROM tw_revisions p WHERE instr(coalesce(json_extract(p.body,'$.look'),''),tw_pictures.id)>0)"

function saveVersion(ctx: Context, { version, ...body }: CompanyLook, condition = '1', args: unknown[] = []) {
  return ctx.db.prepare(`INSERT INTO tw_looks(version,body,saved_at,actor)
    SELECT ?,?,?,? WHERE (SELECT coalesce(max(version),0) FROM tw_looks)=? AND ${condition}`)
    .bind(version, JSON.stringify(body), ctx.now, ctx.actor, version - 1, ...args)
}

export async function saveLook(ctx: Context, input: Input): Promise<CompanyLook> {
  const { before, next, changed, added } = await planLook(ctx.db, input)
  if (!changed) return before
  const [saved] = await write(ctx, saveVersion(ctx, next), [
    ...added.map(({ id, type, width, height, bytes, data }) => ctx.db.prepare(`INSERT INTO tw_pictures(id,type,width,height,bytes,data,added_at,actor)
      SELECT ?,?,?,?,?,?,?,? WHERE ${inLook.replace('tw_pictures.id', '?')} ON CONFLICT(id) DO UPDATE SET data=excluded.data,erased_at=NULL WHERE tw_pictures.data IS NULL`)
      .bind(id, type, width, height, bytes, data, ctx.now, ctx.actor, id)),
    // A picture that neither the look nor any page version uses is not kept.
    ctx.db.prepare(`DELETE FROM tw_pictures WHERE data IS NOT NULL AND NOT ${inLook} AND NOT ${inVersion}`),
  ])
  if (!saved!.meta.changes) throw new Invalid('The look was changed in the meantime. Read it again and repeat your change.', 409)
  return next
}

/** Pictures that left the look and stay with page versions that show them. */
export async function olderPictures(db: D1Database): Promise<Pick<Picture, 'id' | 'alt'>[]> {
  const { results } = await db.prepare(`SELECT id,(SELECT l.body FROM tw_looks l WHERE instr(l.body,tw_pictures.id)>0 ORDER BY l.version DESC LIMIT 1) AS look
    FROM tw_pictures WHERE data IS NOT NULL AND NOT coalesce(${inLook},0) ORDER BY added_at,id`).all<{ id: string, look: string | null }>()
  return results.map(({ id, look }) => {
    const { logo, photos = [] }: Partial<CompanyLook> = look ? JSON.parse(look) : {}
    return { id, alt: [...(logo ? [logo] : []), ...photos].find(item => item.id === id)?.alt ?? '' }
  })
}

/** A page whose picture was deleted cannot come back without it. */
export function picturesGuard(page: Revision) {
  const ids = [...new Set(picturesOf(page.look).map(item => item.id))]
  return ids.length ? { sql: `(SELECT count(*) FROM tw_pictures WHERE data IS NOT NULL AND id IN (SELECT value FROM json_each(?)))=${ids.length}`, args: [JSON.stringify(ids)] }
    : { sql: '1', args: [] }
}
export async function requirePictures(ctx: Context, page: Revision) {
  const guard = picturesGuard(page)
  if (guard.args.length && !await ctx.db.prepare('SELECT 1 WHERE ' + guard.sql).bind(...guard.args).first()) {
    throw new Invalid('A picture of this page version was deleted. Make a new version of the page.', 409)
  }
}
/** The pictures of a page become public in the transaction that publishes it. */
export function showPictures(ctx: Context, page: Revision, releaseId: string) {
  const ids = picturesOf(page.look).map(item => item.id)
  return ids.length ? [ctx.db.prepare(`UPDATE tw_pictures SET public_at=? WHERE public_at IS NULL
    AND id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM tw_releases WHERE id=?)`)
    .bind(ctx.now, JSON.stringify(ids), releaseId)] : []
}

// A page visitors can reach now, or a version a running experiment still shows.
const shownNow = `EXISTS (SELECT 1 FROM tw_routes t JOIN tw_releases r ON r.id=t.current_id AND r.action<>'unpublish'
    JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision') WHERE instr(coalesce(json_extract(p.body,'$.look'),''),?)>0)
  OR EXISTS (SELECT 1 FROM tw_experiments x JOIN tw_releases r ON r.id IN (json_extract(x.config,'$.controlReleaseId'),json_extract(x.config,'$.treatmentReleaseId'))
    JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
    WHERE x.started IS NOT NULL AND x.finished IS NULL AND instr(coalesce(json_extract(p.body,'$.look'),''),?)>0)`

const onLivePage = () => new Invalid('This picture is on a page that is live now. Publish that page without it or retire it first.', 409)

/** Delete one picture for good, also from page versions nobody sees any more. A page that is live keeps it until it changes. */
export async function erasePicture(ctx: Context, id: string) {
  if (!pictureId.test(id)) throw new Invalid('Choose a picture')
  const stands = await ctx.db.prepare(`SELECT (${shownNow}) AS live FROM tw_pictures WHERE id=? AND data IS NOT NULL`).bind(id, id, id).first<{ live: number }>()
  if (!stands) throw new Invalid('Picture unavailable', 404)
  if (stands.live) throw onLivePage()
  const before = await companyLook(ctx.db)
  const next = { ...before, version: before.version + 1, logo: before.logo?.id === id ? null : before.logo, photos: before.photos.filter(photo => photo.id !== id) }
  const [saved] = await ctx.db.batch([saveVersion(ctx, next, `NOT (${shownNow})`, [id, id]),
    ctx.db.prepare(`UPDATE tw_pictures SET data=NULL,public_at=NULL,erased_at=? WHERE id=? AND data IS NOT NULL
      AND EXISTS (SELECT 1 FROM tw_looks WHERE version=? AND saved_at=? AND actor=?)`).bind(ctx.now, id, next.version, ctx.now, ctx.actor),
    // An older backup would bring the picture back, so it is no longer accepted beside this one's journal.
    ...await redactionStatements(ctx.db), ...await invalidateTransfersStatements(ctx.db)])
  if (!saved!.meta.changes) throw onLivePage()
}

const headers = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }

// A Worker from before looks publishes a page without marking its pictures, so the live page itself counts too.
const visible = `(public_at IS NOT NULL OR ${shownNow})`

/** The signed-in owner sees every picture. Anybody else only those of a page that is or was published. */
export async function pictureResponse(db: D1Database, request: Request, id: string, owner = false) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers })
  const row = await db.prepare(`SELECT type,data FROM tw_pictures WHERE id=? AND data IS NOT NULL ${owner ? '' : 'AND ' + visible}`)
    .bind(...owner ? [id] : [id, id, id]).first<{ type: string, data: string }>()
  if (!row) return new Response('Picture unavailable', { status: 404, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(row.data), letter => letter.charCodeAt(0)), { headers: { ...headers,
    'Content-Type': row.type, 'Cache-Control': owner ? 'private, no-store' : 'public, max-age=31536000, immutable' } })
}

/** A private preview has no address of its own to load pictures from, so they stand inside it. */
export async function withPictures(ctx: Context, html: string, page: Revision) {
  const ids = [...new Set(picturesOf(page.look).map(item => item.id))]
  if (!ids.length) return html
  const { results } = await ctx.db.prepare('SELECT id,type,data FROM tw_pictures WHERE data IS NOT NULL AND id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids)).all<{ id: string, type: string, data: string }>()
  return results.reduce((text, { id, type, data }) => text.replaceAll('src="/picture/' + id + '"', () => `src="data:${type};base64,${data}"`), html)
}
