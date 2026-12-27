import { run } from './write.ts'
import { field, Invalid, type Context, type Input } from './model.ts'
import { keys, object } from './observations/validate.ts'
import { digest } from './revisions.ts'
import { briefPrefix, draftText } from './drafts/copy.ts'

type Entry = { id:string, previous:string|null, actor:string, createdAt:string }
type Copy = { title:string, body:string, notes:string|null }

export const draftPath = (id:string) => (id.startsWith(briefPrefix)?'/app?brief=':'/app/drafts?id=') + encodeURIComponent(id)

export async function saveDraft(ctx:Context, input:Input) {
  keys(input, ['draft','previous'])
  const draft = object(input.draft, 'draft')
  keys(draft, ['title','body','notes'])
  const title = field(draft,'title',300)
  const body = field(draft,'body',12000)
  const notes = draft.notes === undefined ? null : field(draft,'notes',2000)
  const previous = input.previous === null ? null : field(input,'previous')
  if (previous?.startsWith(briefPrefix)) throw new Invalid('Edit this offer or page in Editorial drafts to keep its sections.',409)
  return appendDraft(ctx,previous,{title,body,notes})
}

export async function appendDraft(ctx:Context, previous:string|null, {title,body,notes}:Copy, prefix='', expectedOffer?:string) {
  if (previous && !await ctx.db.prepare('SELECT 1 FROM tw_editorial_drafts WHERE id=?').bind(previous).first()) {
    throw new Invalid('Previous draft unavailable',404)
  }
  const id = prefix + await digest(JSON.stringify(['editorial',ctx.actor,previous,title,body,notes]))
  // A duplicate retains its original timestamp. A competing edit with the
  // same predecessor cannot replace the winner, even on concurrent saves.
  const read = () => ctx.db.prepare('SELECT id,previous,actor,created_at AS createdAt FROM tw_editorial_drafts WHERE id=?')
    .bind(id).first<Entry>()
  let entry = await read()
  if (!entry) {
    // A first audience has no unique predecessor to protect it. Refuse
    // an offer successor arriving between comparison and this insert.
    await run(ctx, ctx.db.prepare(`INSERT INTO tw_editorial_drafts(id,previous,title,body,notes,actor,created_at)
      SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=?)
      ON CONFLICT DO NOTHING`).bind(id,previous,title,body,notes,ctx.actor,ctx.now,expectedOffer??null))
    entry = await read()
  }
  if (!entry) throw new Invalid('Draft has a newer version',409)
  return { ...entry, kind:'editorial', path:draftPath(id) }
}

export async function readDraft(ctx:Context, input:Input) {
  const id = field(input,'draftId')
  const row = await ctx.db.prepare(`SELECT d.id,d.previous,d.actor,d.created_at AS createdAt,d.title,d.body,d.notes,n.id AS next
    FROM tw_editorial_drafts d LEFT JOIN tw_editorial_drafts n ON n.previous=d.id WHERE d.id=?`)
    .bind(id).first<Entry & Copy & {next:string|null}>()
  if (!row) throw new Invalid('Draft unavailable',404)
  const {title,body,notes,...entry} = row
  const text=id.startsWith(briefPrefix)?draftText(JSON.parse(body)):body
  return { ...entry, kind:'editorial', path:draftPath(id), draft:{title,body:text,...(notes === null ? {} : {notes})} }
}

// Older writers could append any number of plain edits to a brief. Only
// the ID namespace identifies a structured version, even for JSON prose.
export async function briefAncestor(ctx:Context, id:string) {
  return ctx.db.prepare(`WITH RECURSIVE chain(id) AS (
    SELECT ?1 UNION ALL SELECT d.previous FROM tw_editorial_drafts d
    JOIN chain c ON d.id=c.id WHERE d.id NOT GLOB ?2 AND d.previous IS NOT NULL
  ) SELECT id FROM chain WHERE id GLOB ?2`).bind(id,briefPrefix+'*').first<string>('id')
}

// Use the same status on the drafts list, sibling links and editor. Older
// versions recorded no check marker. Only an actual change of offer link
// or a cleared warning proves a check on that version. A later edit with
// the same link (including an old merge) needs a fresh look.
export type LayoutReview = 'open'|'linked'|'checked'
export const layoutReviewSql = `CASE WHEN d.id GLOB '${briefPrefix}*' THEN CASE
  WHEN json_extract(d.body,'$.kind')<>'page' THEN NULL
  WHEN json_extract(d.body,'$.reviewFrom') IS NOT NULL THEN 'open'
  WHEN json_extract(d.body,'$.checked') IS NOT NULL THEN 'checked'
  WHEN d.previous IS NULL OR json_type(d.body,'$.checked')='null' THEN 'linked'
  WHEN EXISTS (SELECT 1 FROM tw_editorial_drafts p WHERE p.id=d.previous AND
    CASE WHEN p.id GLOB '${briefPrefix}*' THEN json_extract(p.body,'$.offerId')<>json_extract(d.body,'$.offerId')
      OR json_extract(p.body,'$.reviewFrom') IS NOT NULL END) THEN 'checked'
  ELSE 'open' END END`

export async function draftPage(ctx:Context, params:URLSearchParams) {
  const before = params.get('before')
  // Structured drafts expose their history in the editor. Show each once
  // here, while retaining the existing list of plain editorial versions.
  type Listing = Pick<Entry,'id'|'createdAt'> & {title:string, versionName:string|null, review:LayoutReview|null}
  const {results} = await ctx.db.prepare(`SELECT d.id,d.title,d.created_at AS createdAt,
      CASE WHEN d.id GLOB ?1 THEN d.notes END AS versionName,
      CASE WHEN d.id GLOB ?1 THEN CASE WHEN
        EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=json_extract(d.body,'$.offerId'))
        THEN 'open' ELSE ${layoutReviewSql} END END AS review
    FROM tw_editorial_drafts d
    WHERE (d.id NOT GLOB ?1 OR NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=d.id))
      AND (?2 IS NULL OR (d.created_at,d.rowid) < (SELECT created_at,rowid FROM tw_editorial_drafts WHERE id=?2))
    ORDER BY d.created_at DESC,d.rowid DESC LIMIT 21`)
    .bind(briefPrefix+'*',before).all<Listing>()
  const draftId = params.get('id') ?? results[0]?.id
  const selected=draftId === undefined ? null : await readDraft(ctx,{draftId})
  const recover=selected && !selected.next && !selected.id.startsWith(briefPrefix) && selected.previous
    ? await briefAncestor(ctx,selected.previous) : null
  return { selected,recover,
    entries:results.slice(0,20), more:results.length>20, before }
}
