import { type Context } from '../model.ts'
import { latestRelease, type Archive } from './archive.ts'
import { inspect } from './html.ts'
import { encoder, httpsUrl, sha256 } from './input.ts'
import { type Asset } from './source.ts'
import { zip } from './zip.ts'

export async function bundle(ctx: Context, archive: Archive) {
  const selected = archive.revisions.find(item => item.revision.id === archive.selectedRevisionId)
  if (!selected) return null
  const { revision, html } = selected
  const release = latestRelease(archive.releases, revision.id)
  const base = release?.url ?? new URL('/', ctx.origin).href
  const details = inspect(html, base)
  const attachments = new Map<string, Asset | null>()
  for (const { source, appliedAt } of archive.sources) {
    if (appliedAt === null) continue
    for (const asset of source.assets) {
      if (!asset.bundlePath) continue
      const key = asset.bundlePath.toLowerCase()
      const earlier = attachments.get(key)
      if (earlier === undefined) attachments.set(key, asset)
      else if (earlier && (earlier.base64 !== asset.base64 || earlier.bundlePath !== asset.bundlePath)) attachments.set(key, null)
    }
  }
  const files = new Map([['index.html', encoder.encode(html)]])
  const assets = details.assets.map(item => {
    const { kind, path } = item.reference
    const name = path?.slice(1)
    const supplied = name && attachments.get(name.toLowerCase())
    let coverage = 'missing'
    if (kind === 'embedded') coverage = 'embedded'
    if (kind === 'https') coverage = 'remote'
    if (kind === 'relative' && name && supplied === null) coverage = 'conflicting captures'
    if (kind === 'relative' && name && supplied && supplied.bundlePath === name) {
      coverage = 'bundled'
      if (!files.has(name)) files.set(name, Uint8Array.from(atob(supplied.base64), byte => byte.charCodeAt(0)))
    }
    return { ...item, coverage }
  })
  const cta = httpsUrl(revision.brief.href, base)
  const manifest = {
    version: 1,
    campaign: archive.campaign,
    revision: revision.id,
    sha256: await sha256(html),
    entry: 'index.html',
    archivedRelease: release ? { id: release.id, url: release.url, digest: release.digest } : null,
    cta: {
      label: revision.brief.cta,
      destination: cta?.href ?? null,
      foundInArtifact: !!cta && details.links.some(link => link.destination.url === cta.href),
    },
    forms: details.forms,
    links: details.links,
    scripts: details.scripts,
    embeds: details.embeds,
    assets,
    metadata: details.metadata,
    gaps: [
      ...(details.metadata.base ? ['The artifact declares a base URL that can change dependency resolution.'] : []),
      ...(details.responsiveSources ? ['Responsive srcset candidates are outside this inventory.'] : []),
      ...(details.truncated ? ['The bounded HTML inventory omitted excess content.'] : []),
      'Confirm all destinations, missing assets and host-relative routes on the selected HTTPS host.',
    ],
  }
  files.set('integration-manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n'))
  return {
    filename: 'trowel-page.zip',
    contentType: 'application/zip',
    encoding: 'base64',
    content: zip(files),
    manifest,
  }
}
