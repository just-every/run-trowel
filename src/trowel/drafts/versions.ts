import { appendDraft, draftPath } from '../editorial.ts'
import { field, Invalid, type Context } from '../model.ts'
import { briefPrefix, mobile, sections, values, type Brief, type Words } from './copy.ts'

type Row = { id:string, previous:string|null, actor:string, createdAt:string, notes:string|null, body:string }
export type Version = Omit<Row,'body'> & { copy:Brief }
type Related = { id:string, audience:string, offerId:string, reviewFrom:string|null }
const unpack = ({body,...row}:Row):Version => ({...row,copy:JSON.parse(body)})
const columns = 'd.id,d.previous,d.actor,d.created_at AS createdAt,d.notes,d.body'

async function version(ctx:Context, id:string) {
  const row=id?.startsWith(briefPrefix) && await ctx.db.prepare(`SELECT ${columns} FROM tw_editorial_drafts d WHERE id=?`)
    .bind(id).first<Row>()
  if (!row) throw new Invalid('Draft unavailable',404)
  return unpack(row)
}

// Walk the unique successor chain. Neither insert order nor clocks determine
// the current offer, including after an archive has been restored.
async function latest(ctx:Context, start:Version) {
  const row=await ctx.db.prepare(`WITH RECURSIVE newer(id) AS (
    SELECT id FROM tw_editorial_drafts WHERE previous=?
    UNION ALL SELECT d.id FROM tw_editorial_drafts d JOIN newer n ON d.previous=n.id
  ) SELECT ${columns} FROM tw_editorial_drafts d JOIN newer n ON d.id=n.id
    WHERE NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=d.id)`)
    .bind(start.id).first<Row>()
  return row?unpack(row):start
}

async function history(ctx:Context, start:Version) {
  const {results}=await ctx.db.prepare(`WITH RECURSIVE older(id,depth) AS (
    SELECT ?,0 UNION ALL SELECT d.previous,o.depth+1 FROM tw_editorial_drafts d
      JOIN older o ON d.id=o.id WHERE d.previous IS NOT NULL AND o.depth<10
  ) SELECT ${columns} FROM tw_editorial_drafts d JOIN older o ON d.id=o.id ORDER BY o.depth`)
    .bind(start.id).all<Row>()
  return results.map(unpack)
}

const group = (item:Version) => item.copy.root ?? item.id

async function related(ctx:Context, root:string) {
  const {results}=await ctx.db.prepare(`SELECT id,json_extract(body,'$.values.audience') AS audience,
    json_extract(body,'$.offerId') AS offerId,json_extract(body,'$.reviewFrom') AS reviewFrom
    FROM tw_editorial_drafts d WHERE id GLOB ? AND json_extract(body,'$.root')=?
    AND json_extract(body,'$.kind')='page'
    AND NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=d.id)
    ORDER BY created_at DESC,rowid DESC LIMIT 21`).bind(briefPrefix+'*',root).all<Related>()
  return results
}

export async function openBrief(ctx:Context, params:URLSearchParams) {
  const id=params.get('brief')
  const selected=id?await version(ctx,id):null
  const create=params.has('audience')
  if (create && selected?.copy.kind!=='offer') throw new Invalid('Choose an offer to start a draft')
  const base=create?null:selected
  const source=selected?.copy.kind==='page'?await version(ctx,selected.copy.offerId):selected
  const [current,activePage,earlier,siblings]=await Promise.all([
    source?latest(ctx,source):null,
    base?.copy.kind==='page'?latest(ctx,base):null,
    base?.previous?history(ctx,base):[],
    source?related(ctx,group(source)):[],
  ])
  const head=activePage??current
  const comparison=selected?.copy.kind==='page' && selected.copy.reviewFrom && source?.id===current?.id?
    await version(ctx,selected.copy.reviewFrom):source
  const kind=create?'page':base?.copy.kind??'offer'
  const words:Words=base?.copy.values??(create?{...source!.copy.values,heading:source!.copy.values.name,position:'after'}:{})
  return {kind,base,head,source,current,comparison,earlier,siblings,words}
}
export type Editor = Awaited<ReturnType<typeof openBrief>>

// Compare text, never infer that a claim is true. A shorter mobile claim
// can retain a changed amount or a phrase such as "eight sheets" even
// though the complete earlier sentence is gone.
const tokens = (text:string):string[] => text.normalize('NFKC').toLowerCase().match(/\p{N}+(?:[.,]\p{N}+)*|\p{L}[\p{L}\p{M}]*|[\p{Sc}%+−<>-]/gu) ?? []
const includes = (words:string[], part:string[]) => part.length>0 &&
  words.some((_,i)=>part.every((word,j)=>words[i+j]===word))

export function oldWording(before:Words, after:Words, draft:Words) {
  const stale=new Set<string>()
  for (const key of ['claim','terms']) {
    const old=tokens(before[key]), now=tokens(after[key])
    if (!old.length || old.join(' ')===now.join(' ')) continue
    const dropped=old.filter(word=>!now.includes(word))
    // Require context for a partial match. A change from 10 prints to 8
    // prints says nothing about a promise of 10 minutes in the local copy.
    const distinctive=dropped.filter(word=>/^[\p{N}\p{Sc}]/u.test(word) || (dropped.length===1 && word.length>=3))
    const pairs=old.slice(1).map((word,i)=>[old[i],word]).filter(pair=>pair.some(word=>distinctive.includes(word)))
    for (const k of [...sections,...sections.map(mobile)]) {
      if (!draft[k] || k==='position' || k===mobile('position')) continue
      const text=tokens(draft[k])
      if (draft[k]===after.claim || draft[k]===after.terms || (includes(text,now) && includes(now,old))) continue
      if (includes(text,old) || pairs.some(pair=>includes(text,pair))) stale.add(k)
    }
  }
  return [...stale]
}

export type Clash = { base:Version, head:Version, mine:Words, note:string|null }

type Saved = { id:string, path:string, unchanged?:boolean }
export async function saveBrief(ctx:Context, data:Words):Promise<Saved|Clash> {
  const kind=data.editorial
  if (kind!=='offer' && kind!=='page') throw new Invalid('Choose an offer or audience draft')
  const base=data.previous?await version(ctx,data.previous):null
  if (base && base.copy.kind!==kind) throw new Invalid('Choose a version of this draft')
  const words=values(data,kind)
  const note=data.note?.trim()?field(data,'note',160):null
  let copy:Brief, title:string
  if (kind==='offer') {
    title='Offer · '+words.name
    copy={kind,root:base?group(base):null,values:words}
  } else {
    const page=base?.copy.kind==='page'?base.copy:null
    const used=await version(ctx,page?.offerId??data.offerId)
    if (used.copy.kind!=='offer') throw new Invalid('Choose an offer')
    // Bind only the version actually shown for review. A later source
    // arriving while the editor is typing stays outstanding.
    const target=data.review?await version(ctx,data.review):used
    if (target.copy.kind!=='offer' || group(target)!==group(used)) throw new Invalid('Review this draft’s own offer')
    const reviewed=!!data.review && !oldWording(used.copy.values,target.copy.values,words).length
    const source=reviewed?target:used
    // Reversing one field or resolving a collision can reintroduce old
    // wording. Keep the real citation and reopen that comparison.
    let reviewFrom=reviewed?undefined:page?.reviewFrom
    if (source.previous) {
      const superseded=(await history(ctx,source)).slice(1)
      const match=superseded.find(v=>oldWording(v.copy.values,source.copy.values,words).length)
      if (match) reviewFrom=match.id
    }
    title=words.audience+' · '+source.copy.values.name
    copy={kind,root:group(source),offerId:source.id,...(reviewFrom && {reviewFrom}),values:words}
  }
  // Reopening and saving untouched copy must not create a new source
  // version and make every audience review it again.
  if (base && (!note || note===base.notes) && Object.keys(words).every(k=>words[k]===base.copy.values[k]) &&
      (copy.kind==='offer' || (base.copy.kind==='page' && copy.offerId===base.copy.offerId && copy.reviewFrom===base.copy.reviewFrom))) {
    return {id:base.id,path:draftPath(base.id),unchanged:true}
  }
  try {
    return await appendDraft(ctx,base?.id??null,{title,body:JSON.stringify(copy),notes:note},briefPrefix)
  } catch (error) {
    if (!base || !(error instanceof Invalid) || error.status!==409) throw error
    return {base,head:await latest(ctx,base),mine:words,note}
  }
}
