import { field, Invalid, type Context, type CopySupport, type Input, type Release, type Revision } from '../model.ts'
import { https, json, list, object, sha256, string } from './input.ts'
import { readSource, sourceLimit, type Source } from './source.ts'
import { planId, type PlanRow } from './store.ts'

export const archiveLimit = 8_000_000
const maxSources = 16
const maxRevisions = 64
const maxReleases = 128

interface SourceRecord {
  id: string
  createdAt: string
  actor: string
  appliedAt: string | null
  appliedBy: string | null
  source: Source
}

export interface Artifact {
  revision: Revision
  html: string
}

export interface Archive {
  version: 1
  campaign: string
  selectedRevisionId: string | null
  sources: SourceRecord[]
  revisions: Artifact[]
  releases: Release[]
}

// Preserve historical annotations alongside the saved HTML. Importing a
// record does not create an observation or establish a new site read.
function support(value: unknown): CopySupport {
  const record = object(value, 'copy support')
  const citations = object(record.citations, 'field citations')
  const quote = (name: string) => field(citations, name, 2000)
  return {
    siteReadId: field(record, 'siteReadId', 64), companySite: https(record, 'companySite'),
    question: field(record, 'question', 250),
    ...(record.topic !== undefined && { topic: field(record, 'topic', 80) }),
    terms: record.terms === null ? null : field(record, 'terms', 2000),
    citations: {
      heading: quote('heading'), offer: quote('offer'), answer: quote('answer'),
      title: quote('title'), description: quote('description'), cta: citations.cta === null ? null : quote('cta'),
    },
  }
}

function revision(value: unknown): Revision {
  const input = object(value, 'revision')
  const observation = object(input.observation, 'revision observation')
  const read = observation.siteRead === undefined ? null : object(observation.siteRead, 'site read')
  const brief = object(input.brief, 'revision brief')
  const fact = object(brief.fact, 'revision fact')
  const copy = object(input.copy, 'revision copy')
  function counter(value: unknown): number | null {
    if (value === null || (typeof value === 'number' && Number.isFinite(value))) return value
    throw new Invalid('Check revision observation count')
  }
  if (typeof copy.indexed !== 'boolean') throw new Invalid('Check revision indexing intent')
  return {
    id: field(input, 'id', 500),
    slug: field(input, 'slug', 500),
    ...(input.requestReceiver !== undefined && { requestReceiver: https(input, 'requestReceiver') }),
    ...(input.omitGoalReference === true && { omitGoalReference: true as const }),
    previous: input.previous === null ? null : field(input, 'previous', 500),
    observation: {
      ...(read && { siteRead: { companySite: https(read, 'companySite'), assertion: field(read, 'assertion', 2000) } }),
      id: string(observation.id, 'observation ID', 500),
      query: string(observation.query, 'query', 4096),
      url: string(observation.url, 'observation URL', 4096),
      source: string(observation.source, 'observation source', 4096),
      capturedAt: string(observation.capturedAt, 'observation capture time', 100),
      start: string(observation.start, 'observation start', 100),
      end: string(observation.end, 'observation end', 100),
      impressions: counter(observation.impressions),
      clicks: counter(observation.clicks),
      ...(typeof observation.position === 'number' && { position: counter(observation.position)! }),
      coverage: string(observation.coverage, 'coverage', 4096),
    },
    ...(input.support !== undefined && { support: support(input.support) }),
    brief: {
      audience: string(brief.audience, 'audience', 4096),
      channel: string(brief.channel, 'channel', 4096),
      offer: string(brief.offer, 'offer', 8192),
      fact: {
        assertion: string(fact.assertion, 'assertion', 8192),
        source: string(fact.source, 'fact source', 4096),
        capturedAt: string(fact.capturedAt, 'fact capture time', 100),
      },
      goal: string(brief.goal, 'goal', 4096),
      cta: string(brief.cta, 'CTA', 4096),
      href: string(brief.href, 'CTA URL', 4096),
    },
    copy: {
      title: string(copy.title, 'title', 4096),
      heading: string(copy.heading, 'heading', 4096),
      answer: string(copy.answer, 'answer', 64_000),
      description: string(copy.description, 'description', 4096),
      indexed: copy.indexed,
    },
    rationale: string(input.rationale, 'rationale', 16_000),
    createdAt: field(input, 'createdAt', 100),
    actor: field(input, 'actor', 500),
  }
}

function releases(value: unknown, revisionIds: Set<string>): Release[] {
  const ids = new Set<string>()
  return list(value, 'releases', maxReleases).map(value => {
    const input = object(value, 'release')
    const record = {
      id: field(input, 'id', 500),
      revision: field(input, 'revision', 500),
      url: https(input, 'url'),
      digest: field(input, 'digest', 500),
      actor: field(input, 'actor', 500),
      publishedAt: field(input, 'publishedAt', 100),
      verifiedAt: input.verifiedAt === null ? null : field(input, 'verifiedAt', 100),
    }
    if (ids.has(record.id) || !revisionIds.has(record.revision)) throw new Invalid('Use unique release IDs and campaign revisions')
    ids.add(record.id)
    return record
  }).sort(byId)
}

function byId(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

function artifact(input: Input, campaign: string): Artifact {
  const record = revision(input.revision)
  if (record.slug !== campaign) throw new Invalid('A revision belongs to another campaign')
  return { revision: record, html: string(input.html, 'revision HTML', 1_500_000) }
}

export async function readArchive(value: unknown, campaign: string): Promise<Archive> {
  const input = object(value, 'archive')
  if (input.version !== 1 || input.campaign !== campaign) throw new Invalid('Check archive campaign and version')
  const sources: SourceRecord[] = []
  const sourceIds = new Set<string>()
  for (const value of list(input.sources, 'archive sources', maxSources)) {
    const item = object(value, 'archived source')
    const id = field(item, 'id', 64)
    const source = readSource(item.source)
    if (sourceIds.has(id) || id !== await planId('source', campaign, JSON.stringify(source))) {
      throw new Invalid('Check archived source identity')
    }
    const appliedAt = item.appliedAt === null ? null : field(item, 'appliedAt', 100)
    const appliedBy = item.appliedBy === null ? null : field(item, 'appliedBy', 500)
    if ((appliedAt === null) !== (appliedBy === null)) throw new Invalid('Check archived source attribution')
    sourceIds.add(id)
    sources.push({ id, source, createdAt: field(item, 'createdAt', 100), actor: field(item, 'actor', 500), appliedAt, appliedBy })
  }
  const revisions = list(input.revisions, 'archive revisions', maxRevisions)
    .map(value => artifact(object(value, 'archived revision'), campaign))
  const ids = new Set(revisions.map(item => item.revision.id))
  const selectedRevisionId = input.selectedRevisionId === null ? null : field(input, 'selectedRevisionId', 500)
  if (ids.size !== revisions.length || (selectedRevisionId && !ids.has(selectedRevisionId))) {
    throw new Invalid('Check archived revision identities')
  }
  const archive: Archive = {
    version: 1, campaign, selectedRevisionId, sources: sources.sort(byId),
    revisions: revisions.sort((a, b) => byId(a.revision, b.revision)), releases: releases(input.releases, ids),
  }
  json(archive, archiveLimit, 'Campaign archive')
  return archive
}

export async function loadArchive(ctx: Context, campaign: string, input: Input): Promise<Archive> {
  // Cap the bytes returned by SQLite before transferring the HTML and captures to the Worker.
  const sourcesQuery = ctx.db.prepare(
    'WITH picked AS (SELECT * FROM tw_move_plans WHERE campaign = ? AND kind = ? LIMIT ?) ' +
    'SELECT id, created_at, actor, applied_at, applied_by, ' +
    'CASE WHEN sum(length(CAST(body AS BLOB))) OVER () <= ? THEN body END AS body FROM picked ORDER BY id',
  ).bind(campaign, 'source', maxSources + 1, archiveLimit)
  const revisionsQuery = ctx.db.prepare(
    "WITH picked AS (SELECT id, body, html FROM tw_revisions WHERE json_extract(body, '$.slug') = ? LIMIT ?) " +
    'SELECT id, CASE WHEN sum(length(CAST(body AS BLOB)) + length(CAST(html AS BLOB))) OVER () <= ? THEN body END AS body, ' +
    'CASE WHEN sum(length(CAST(body AS BLOB)) + length(CAST(html AS BLOB))) OVER () <= ? THEN html END AS html FROM picked ORDER BY id',
  ).bind(campaign, maxRevisions + 1, archiveLimit, archiveLimit)
  const [saved, stored] = await Promise.all([
    sourcesQuery.all<Pick<PlanRow, 'id' | 'actor' | 'created_at' | 'applied_at' | 'applied_by'> & { body: string | null }>(),
    revisionsQuery.all<{ id: string; body: string | null; html: string }>(),
  ])
  if (saved.results.length > maxSources || stored.results.length > maxRevisions ||
      saved.results.some(row => row.body === null) || stored.results.some(row => row.body === null)) {
    throw new Invalid('Campaign archive exceeds the size limit', 413)
  }
  const sources = saved.results.map(row => ({
    id: row.id, actor: row.actor, createdAt: row.created_at, appliedAt: row.applied_at,
    appliedBy: row.applied_by, source: JSON.parse(row.body!) as Source,
  }))
  const revisions = stored.results.map(row => {
    const item = artifact({ revision: JSON.parse(row.body!), html: row.html }, campaign)
    if (item.revision.id !== row.id) throw new Invalid('Stored revision identity is inconsistent', 409)
    return item
  })
  const ids = new Set(revisions.map(item => item.revision.id))
  const published = releases(input.releases ?? [], ids)
  const newestRelease = latestRelease(published)
  const newestRevision = revisions.reduce<Revision | null>((best, { revision }) =>
    !best || revision.createdAt > best.createdAt ? revision : best, null)
  const selectedRevisionId = input.revisionId == null
    ? newestRelease?.revision ?? newestRevision?.id ?? null
    : field(input, 'revisionId', 500)
  if (selectedRevisionId && !ids.has(selectedRevisionId)) throw new Invalid('Campaign revision not found', 404)
  const archive: Archive = { version: 1, campaign, selectedRevisionId, sources, revisions, releases: published }
  json(archive, archiveLimit, 'Campaign archive')
  return archive
}

export function latestRelease(records: Release[], revisionId?: string): Release | null {
  return records.reduce<Release | null>((best, item) =>
    (!revisionId || item.revision === revisionId) && (!best || item.publishedAt > best.publishedAt) ? item : best, null)
}

export function restoreSources(ctx: Context, archive: Archive) {
  return archive.sources.map(row => ctx.db.prepare(
    'INSERT INTO tw_move_plans (id, campaign, kind, body, created_at, actor, applied_at, applied_by) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ' +
    'applied_at = excluded.applied_at, applied_by = excluded.applied_by ' +
    'WHERE tw_move_plans.applied_at IS NULL AND excluded.applied_at IS NOT NULL',
  ).bind(row.id, archive.campaign, 'source', json(row.source, sourceLimit, 'Archived source'), row.createdAt, row.actor, row.appliedAt, row.appliedBy))
}

export async function reviewArchive(archive: Archive) {
  return {
    selectedRevisionId: archive.selectedRevisionId,
    sources: archive.sources.map(({ id, source, appliedAt }) => ({
      id, appliedAt, provider: source.provider, variants: source.pages.map(page => page.variant),
    })),
    revisions: await Promise.all(archive.revisions.map(async ({ revision, html }) => ({
      id: revision.id, previous: revision.previous, title: revision.copy.title, sha256: await sha256(html),
    }))),
    releases: archive.releases.map(({ id, revision, url }) => ({ id, revision, url })),
    requiresCommonRestore: !!(archive.revisions.length || archive.releases.length),
  }
}
