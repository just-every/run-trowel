import { run } from './write.ts'
import { field, Invalid, type Context, type Input } from './model.ts'
import { keys, object } from './observations/validate.ts'
import { digest } from './revisions.ts'

type Entry = { id:string, previous:string|null, actor:string, createdAt:string }
type Copy = { title:string, body:string, notes:string|null }

export const draftPath = (id:string) => '/app/drafts?id=' + encodeURIComponent(id)

export async function saveDraft(ctx:Context, input:Input) {
  keys(input, ['draft','previous'])
  const draft = object(input.draft, 'draft')
  keys(draft, ['title','body','notes'])
  const title = field(draft,'title',300)
  const body = field(draft,'body',12000)
  const notes = draft.notes === undefined ? null : field(draft,'notes',2000)
  const previous = input.previous === null ? null : field(input,'previous')
  if (previous && !await ctx.db.prepare('SELECT 1 FROM tw_editorial_drafts WHERE id=?').bind(previous).first()) {
    throw new Invalid('Previous draft unavailable',404)
  }
  const id = await digest(JSON.stringify(['editorial',ctx.actor,previous,title,body,notes]))
  // A duplicate retains its original timestamp. A competing edit with the
  // same predecessor cannot replace the winner, even on concurrent saves.
  const read = () => ctx.db.prepare('SELECT id,previous,actor,created_at AS createdAt FROM tw_editorial_drafts WHERE id=?')
    .bind(id).first<Entry>()
  let entry = await read()
  if (!entry) {
    await run(ctx, ctx.db.prepare(`INSERT INTO tw_editorial_drafts(id,previous,title,body,notes,actor,created_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(id,previous,title,body,notes,ctx.actor,ctx.now))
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
  return { ...entry, kind:'editorial', path:draftPath(id), draft:{title,body,...(notes === null ? {} : {notes})} }
}

export async function draftPage(ctx:Context, params:URLSearchParams) {
  const before = params.get('before')
  const {results} = await ctx.db.prepare(`SELECT id,title,created_at AS createdAt FROM tw_editorial_drafts
    WHERE ? IS NULL OR (created_at,rowid) < (SELECT created_at,rowid FROM tw_editorial_drafts WHERE id=?) ORDER BY created_at DESC,rowid DESC LIMIT 21`)
    .bind(before,before).all<Pick<Entry,'id'|'createdAt'> & {title:string}>()
  const draftId = params.get('id') ?? results[0]?.id
  return { selected:draftId === undefined ? null : await readDraft(ctx,{draftId}),
    entries:results.slice(0,20), more:results.length>20, before }
}
