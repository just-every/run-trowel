import { appendDraft, briefAncestor, draftPath, layoutReviewSql, readDraft, type LayoutReview } from '../editorial.ts'
import { field, Invalid, type Context } from '../model.ts'
import { briefPrefix, mobile, sections, values, type Brief, type Words } from './copy.ts'

type Row = { id:string, previous:string|null, actor:string, createdAt:string, notes:string|null, body:string, review:LayoutReview|null }
export type Version = Omit<Row,'body'|'review'> & { copy:Brief }
type Related = { id:string, pending:number, audience:string, offerId:string, review:LayoutReview }
function unpack({body,review,...row}:Row):Version {
  const copy:Brief=JSON.parse(body)
  if (copy.kind==='page') {
    if (review==='open') copy.reviewFrom??=copy.offerId
    if (review==='checked') copy.checked??=true
  }
  return {...row,copy}
}
const columns = `d.id,d.previous,d.actor,d.created_at AS createdAt,d.notes,d.body,${layoutReviewSql} AS review`

async function version(ctx:Context, id:string) {
  const row=id?.startsWith(briefPrefix) && await ctx.db.prepare(`SELECT ${columns} FROM tw_editorial_drafts d WHERE id=?`)
    .bind(id).first<Row>()
  if (!row) throw new Invalid('Draft unavailable',404)
  return unpack(row)
}

// Walk the unique successor chain. Neither insert order nor clocks determine
// the current offer, including after an archive has been restored.
async function latest(ctx:Context, start:Version) {
  const row=await ctx.db.prepare(`WITH RECURSIVE newer(id,brief) AS (
    SELECT ?1,?1 UNION ALL SELECT d.id,CASE WHEN d.id GLOB ?2 THEN d.id ELSE n.brief END
    FROM tw_editorial_drafts d JOIN newer n ON d.previous=n.id
  ) SELECT ${columns},n.id AS tip FROM newer n JOIN tw_editorial_drafts d ON d.id=n.brief
    WHERE NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=n.id)`)
    .bind(start.id,briefPrefix+'*').first<Row & {tip:string}>()
  if (!row) throw new Invalid('Draft unavailable',404)
  const {tip,...saved}=row
  return { ...unpack(saved), pending:tip===saved.id?null:await readDraft(ctx,{draftId:tip}) }
}

// Count structured changes only. A run of plain edits must not push the
// prior claim out of the ten comparisons used by restore and review.
async function history(ctx:Context, start:Version) {
  const {results}=await ctx.db.prepare(`WITH RECURSIVE older(id,depth) AS (
    SELECT ?1,0 UNION ALL SELECT d.previous,o.depth+(d.previous GLOB ?2) FROM tw_editorial_drafts d
      JOIN older o ON d.id=o.id WHERE d.previous IS NOT NULL AND o.depth<10
  ) SELECT ${columns} FROM tw_editorial_drafts d JOIN older o ON d.id=o.id WHERE d.id GLOB ?2 ORDER BY o.depth`)
    .bind(start.id,briefPrefix+'*').all<Row>()
  return results.map(unpack)
}

// A pre-upgrade edit may have no pointer. Use only a check that can be
// identified in the existing history window, never the nearest saved edit.
async function checkedId(ctx:Context, base:Version|null, earlier?:Version[]) {
  if (base?.copy.kind!=='page') return null
  const {checked,reviewFrom}=base.copy
  if (checked===true) return base.id
  if (checked!==undefined) return checked
  if (!reviewFrom) return null
  const changes=earlier??await history(ctx,base)
  return changes.find(v=>v.copy.kind==='page' && v.copy.checked===true)?.id??null
}

const group = (item:Version) => item.copy.root ?? item.id

async function related(ctx:Context, root:string) {
  const {results}=await ctx.db.prepare(`WITH RECURSIVE pages(id,tip) AS (
    SELECT id,id FROM tw_editorial_drafts WHERE CASE WHEN id GLOB ?1 THEN
      json_extract(body,'$.root')=?2 AND json_extract(body,'$.kind')='page' END
    UNION ALL SELECT p.id,d.id FROM pages p JOIN tw_editorial_drafts d ON d.previous=p.tip
      WHERE d.id NOT GLOB ?1
  ) SELECT d.id,p.tip<>d.id AS pending,json_extract(body,'$.values.audience') AS audience,
    json_extract(body,'$.offerId') AS offerId,${layoutReviewSql} AS review
    FROM pages p JOIN tw_editorial_drafts d ON d.id=p.id
    WHERE NOT EXISTS (SELECT 1 FROM tw_editorial_drafts WHERE previous=p.tip)
    ORDER BY created_at DESC,d.rowid DESC LIMIT 21`).bind(briefPrefix+'*',root).all<Related>()
  return results
}

type UnsavedAudience = { words:Words, note:string|null }

export async function openBrief(ctx:Context, params:URLSearchParams, unsaved?:UnsavedAudience) {
  const id=params.get('brief')
  const selected=id?await version(ctx,id):null
  const create=params.has('audience')
  if (create && selected?.copy.kind!=='offer') throw new Invalid('Choose an offer to start a draft')
  const base=create?null:selected
  const page=selected?.copy.kind==='page'?selected.copy:null
  const source=page?await version(ctx,page.offerId):selected
  const [current,activePage,earlier,siblings]=await Promise.all([
    source?latest(ctx,source):null,
    base?.copy.kind==='page'?latest(ctx,base):null,
    base?.previous?history(ctx,base):[],
    source && !unsaved?related(ctx,group(source)):[],
  ])
  if (create && current?.pending && !unsaved) throw new Invalid('Resolve the plain offer edit first',409)
  const head=activePage??current
  const comparison=page?.reviewFrom && page.reviewFrom!==source?.id && source?.id===current?.id?
    await version(ctx,page.reviewFrom):source
  const lastCheck=await checkedId(ctx,base,earlier)
  const checked=!lastCheck?null:lastCheck===base?.id?base:
    earlier.find(v=>v.id===lastCheck)??await version(ctx,lastCheck)
  const review=!!(page?.reviewFrom || current?.pending || source?.id!==current?.id)
  const kind=create?'page':base?.copy.kind??'offer'
  const words:Words=unsaved?.words??base?.copy.values??(create?{...source!.copy.values,heading:source!.copy.values.name,position:'after'}:{})
  return {kind,base,head,source,current,comparison,earlier,siblings,words,review,checked,unsaved}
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

export type Clash = {
  base:Version, head:Awaited<ReturnType<typeof latest>>, mine:Words, note:string|null
  compared:Awaited<ReturnType<typeof readDraft>>|null, pendingOffer?:string
}

type Saved = { id:string, path:string, unchanged?:boolean }
export async function saveBrief(ctx:Context, data:Words):Promise<Saved|Clash|{unsaved:UnsavedAudience}> {
  const kind=data.editorial
  if (kind!=='offer' && kind!=='page') throw new Invalid('Choose an offer or audience draft')
  const base=data.previous?await version(ctx,data.previous):null
  if (base && base.copy.kind!==kind) throw new Invalid('Choose a version of this draft')
  // The checkbox names the exact plain edit displayed. The unique previous
  // constraint still arbitrates a later save or a replay of this recovery.
  const recover=data.recover
  if (recover && (!base || recover.startsWith(briefPrefix) || await briefAncestor(ctx,recover)!==base.id)) {
    throw new Invalid('Reopen the draft to compare the latest edit',409)
  }
  const words=values(data,kind)
  const note=data.note?.trim()?field(data,'note',160):null
  // Checking again always goes back to the editor, even if another
  // tab has resolved the offer or the browser resubmits this form.
  if (data.compareOffer!==undefined) {
    if (kind!=='page' || base) throw new Invalid('Choose a new audience to compare',409)
    return {unsaved:{words,note}}
  }
  const sameFields=base && Object.keys(words).every(k=>words[k]===base.copy.values[k])
  // The submitted comparison identifies what the editor saw. It cannot
  // authorize a write after a different plain edit or replace a winner.
  const clash=async (base:Version,pendingOffer?:string):Promise<Clash>=>({
    base,head:await latest(ctx,base),mine:words,note,pendingOffer,
    compared:recover?await readDraft(ctx,{draftId:recover}):null,
  })
  let copy:Brief, title:string, expectedOffer:string|undefined
  if (kind==='offer') {
    title='Offer · '+words.name
    copy={kind,root:base?group(base):null,values:words}
  } else {
    const page=base?.copy.kind==='page'?base.copy:null
    const used=await version(ctx,page?.offerId??data.offerId)
    if (used.copy.kind!=='offer') throw new Invalid('Choose an offer')
    if (!base || data.review) {
      const current=await latest(ctx,used)
      if (!base) {
        // A new audience has no saved predecessor. Keep the original
        // reference for comparison. Only a deliberate save against the
        // offer shown can finish it, even on resubmission of the POST.
        if (current.pending || (data.finish ?? used.id)!==current.id ||
            (data.review && data.review!==current.id)) return {unsaved:{words,note}}
        expectedOffer=current.id
      } else if (current.pending) {
        return clash(base,current.id)
      }
    }
    // Bind only the version actually shown for review. A later source
    // arriving while the editor is typing stays outstanding.
    const target=data.review?await version(ctx,data.review):used
    if (target.copy.kind!=='offer' || group(target)!==group(used)) throw new Invalid('Review this draft’s own offer')
    const reviewed=!!data.review && !oldWording(used.copy.values,target.copy.values,words).length
    const source=reviewed?target:used
    // A check belongs to this audience, offer and both sets of fields.
    // Keep its exact version for comparison even beyond the restore window.
    // Neither a merge nor a restore needs a client-supplied provenance flag.
    const lastCheck=await checkedId(ctx,base)
    let reviewFrom=reviewed?undefined:page?.reviewFrom
    if (!reviewed && lastCheck && !sameFields) reviewFrom??=source.id
    if (source.previous) {
      const superseded=(await history(ctx,source)).slice(1)
      const match=superseded.find(v=>oldWording(v.copy.values,source.copy.values,words).length)
      if (match) reviewFrom=match.id
    }
    title=words.audience+' · '+source.copy.values.name
    const checked=reviewed && !reviewFrom?true:lastCheck
    copy={kind,root:group(source),offerId:source.id,checked,...(reviewFrom && {reviewFrom}),values:words}
  }
  // Reopening and saving untouched copy must not create a new source
  // version and make every audience review it again.
  const sameReview=copy.kind==='offer' || (base?.copy.kind==='page' &&
    copy.offerId===base.copy.offerId && copy.reviewFrom===base.copy.reviewFrom &&
    (copy.checked!==true || !!base.copy.checked))
  if (!recover && base && sameFields && sameReview && (!note || note===base.notes)) {
    const head=await latest(ctx,base)
    if (head.pending) return {base,head,mine:words,note,compared:null}
    return {id:base.id,path:draftPath(base.id),unchanged:true}
  }
  try {
    return await appendDraft(ctx,recover || base?.id || null,{title,body:JSON.stringify(copy),notes:note},briefPrefix,expectedOffer)
  } catch (error) {
    if (!(error instanceof Invalid) || error.status!==409) throw error
    if (expectedOffer) return {unsaved:{words,note}}
    if (base) return clash(base)
    throw error
  }
}
