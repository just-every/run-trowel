import { Invalid, type Command, type Context, type Input, type Revision } from '../model.ts'
import { pictureName, shownHeading } from '../pages/index.ts'
import { propose, revision } from '../revisions.ts'
import { colourChanges, colourNotes, contrasts, palette } from './colour.ts'
import { pictureRules } from './picture.ts'
import { altLimit, companyLook, libraryLimit, pageLook, photosOnPage, saveLook, type CompanyLook, type Picture, type planLook } from './store.ts'

export const applies = 'Page versions made from now on take this look. Pages published so far stay as they are until somebody makes and publishes a new version of them.'

export interface PageRow {
  slug: string
  revisionId: string
  live: boolean
  /** A newer private version than the one listed. */
  newer: string | null
  current: boolean
  page: Revision
}
export const pageLimit = 50

/** Each page once: the version visitors see, or the newest one of a page that is not live. */
export async function pagesByLook(ctx: Context, company: CompanyLook) {
  const { results } = await ctx.db.prepare(`WITH newest AS (SELECT slug,id,row_number() OVER
      (PARTITION BY slug ORDER BY json_extract(body,'$.createdAt') DESC,rowid DESC) AS n FROM tw_revisions),
    chosen AS (SELECT n.slug,n.id AS newest,r.id IS NOT NULL AS live,coalesce(json_extract(r.body,'$.revision'),n.id) AS id
      FROM newest n LEFT JOIN tw_routes t ON t.slug=n.slug LEFT JOIN tw_releases r ON r.id=t.current_id AND r.action<>'unpublish' WHERE n.n=1)
    SELECT c.slug,c.id,c.newest,c.live,p.body FROM chosen c JOIN tw_revisions p ON p.id=c.id
    ORDER BY c.live DESC,json_extract(p.body,'$.createdAt') DESC,c.slug LIMIT ${pageLimit + 1}`)
    .all<{ slug: string, id: string, newest: string, live: number, body: string }>()
  const rows = results.slice(0, pageLimit).map(({ slug, id, newest, live, body }): PageRow => {
    const page = JSON.parse(body) as Revision
    // What a new version would show if nobody chose anything for it.
    const next = pageLook(company, undefined, page)
    return { slug, revisionId: id, live: !!live, newer: newest === id ? null : newest, current: JSON.stringify(next ?? null) === JSON.stringify(page.look ?? null), page }
  })
  return { rows, more: results.length > pageLimit }
}

/** The look in words an agent can pass on, with every contrast that was checked. */
export function describedLook({ version, colour, logo, photos }: CompanyLook) {
  const p = colour ? palette(colour) : null
  return { version, colour, ...(p && { colourChanged: colourChanges(p).length > 0, colourNotes: colourNotes(colour), contrast: contrasts(p) }), logo, photos, applies }
}

/** What an agent asks to change, for the person who says yes. Its pictures can only be named here, not shown. */
export function lookSummary({ before, next, added }: Awaited<ReturnType<typeof planLook>>): string[] {
  const isNew = new Set(added.map(({ id }) => id))
  const line = (what: string, { id, alt, type, width, height, bytes }: Picture) => `${isNew.has(id) ? 'New ' + what : what[0]!.toUpperCase() + what.slice(1)} ${alt ? '“' + alt + '”' : 'that only decorates'} · ${type.slice(6).toUpperCase()}, ${width} × ${height} pixels, ${Math.max(1, Math.round(bytes / 1000))} KB`
  const out = before.photos.filter(({ id }) => !next.photos.some(photo => photo.id === id))
  return [
    ...(next.colour === before.colour ? [] : next.colour ? colourNotes(next.colour) : ['Trowel’s own green instead of ' + before.colour]),
    ...(JSON.stringify(next.logo) === JSON.stringify(before.logo) ? [] : next.logo ? [line('logo', next.logo) + (next.logo.on === 'colour' ? ', on the colour' : ', on the light page')] : ['No logo']),
    ...next.photos.filter(photo => JSON.stringify(photo) !== JSON.stringify(before.photos.find(({ id }) => id === photo.id)))
      .map(photo => line('photo', photo) + (photo.standard ? ', on every new page' : ', only where it is chosen')),
    ...out.map(photo => `Take ${pictureName(photo)} out of the look`),
    'No published page changes. New page versions take this look.',
  ]
}

async function readLook(ctx: Context) {
  const company = await companyLook(ctx.db)
  const { rows, more } = await pagesByLook(ctx, company)
  return { ...describedLook(company),
    limits: { picture: pictureRules, photos: libraryLimit, photosOnOnePage: photosOnPage, altCharacters: altLimit },
    pages: rows.map(({ slug, revisionId, live, newer, current, page }) => ({ slug, revisionId, live, newerRevisionId: newer, hasThisLook: current, heading: shownHeading(page) })),
    ...(more && { morePages: true }) }
}

export const commands: Record<string, Command> = {
  'page.look': readLook,
  'page.set_look': async (ctx, input) => describedLook(await saveLook(ctx, input)),
}

/** The same page again as a private version, in the look of today and with the heading and photos given here. */
export async function newVersion(ctx: Context, id: string, choice: { ownHeading?: string | null, photos?: string[] | null }) {
  const page = (await revision(ctx, id)).body
  const { observation, slug, brief, copy, requestReceiver, omitGoalReference, support } = page
  const input: Input = { observationId: observation.id, previous: page.id, slug, brief, copy, requestReceiver, omitGoalReference,
    ...choice, rationale: 'Show the page in the company’s look.',
    support: support && { siteReadId: support.siteReadId, topic: support.topic, citations: support.citations } }
  return (await propose(ctx, input)).revision
}

/** The photos for one page as they were ticked, or null when they are those of every new page. */
export const chosenPhotos = (company: CompanyLook, ids: string[]) => {
  const standard = company.photos.filter(photo => photo.standard).map(photo => photo.id)
  if (ids.length > photosOnPage) throw new Invalid(`Choose up to ${photosOnPage} photos for one page`)
  // The same photos as every other page: the page then follows the look instead of keeping a choice of its own.
  return JSON.stringify(ids) === JSON.stringify(standard) ? null : ids
}
