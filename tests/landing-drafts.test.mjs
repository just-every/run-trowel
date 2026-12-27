import assert from 'node:assert/strict'
import { test } from 'node:test'
import { app } from '../src/trowel/app.ts'
import { readDraft, saveDraft } from '../src/trowel/editorial.ts'
import { store } from './store.mjs'

const offer = { editorial:'offer', name:'Paper theatre', reference:'Kit card', claim:'Each box contains 12 scenes.',
  terms:'Collect at the studio.', cta:'See the kit' }
const page = { editorial:'page', audience:'Clubs', heading:'Stage a show', claim:offer.claim, terms:offer.terms, cta:offer.cta,
  sectionTitle:'Rehearsal', section:'Try the forest scene.', position:'after', mobilePosition:'before', mobileClaim:'12 scenes per kit.' }

function desk(t) {
  const db=store(), origin='http://127.0.0.1'
  t.after(()=>db.close())
  const ctx={db,origin,actor:'Studio desk',now:'2026-04-01T10:00:00Z'}
  const open=async path=>{
    const response=await app(ctx,new Request(origin+path),'Paper theatre')
    assert.equal(response.status,200)
    return response.text()
  }
  const post=data=>app(ctx,new Request(origin+'/app/draft',{
    method:'POST',headers:{origin},body:new URLSearchParams(data)
  }),'Paper theatre')
  const save=async data=>{
    const response=await post(data)
    assert.equal(response.status,303)
    const path=response.headers.get('location')
    const id=new URL(path,origin).searchParams.get('brief')
    return {id,path}
  }
  const read=({id})=>readDraft(ctx,{draftId:id})
  const count=()=>db.sql.prepare('SELECT count(*) n FROM tw_editorial_drafts').get().n
  return {ctx,open,post,save,read,count}
}

test('one inline offer flags both drafts, including a shortened mobile claim, without rewriting saved copy', async t=>{
  const {ctx,open,save,read,count}=desk(t)
  const plain={title:'Earlier idea',body:'{"kind":"offer"}',notes:'Check the card.'}
  const original=await saveDraft(ctx,{previous:null,draft:plain})
  assert.match(await open('/app?new'),/Draft from a brief/)
  assert.match(await open('/app/drafts'),/Draft from a brief/)
  const first=await save(offer)
  const club=await save({...page,offerId:first.id})
  const single={...page,offerId:first.id,audience:'Solo makers',heading:'One small stage',mobileClaim:''}
  const solo=await save(single)
  const earlier=await read(club)
  assert.equal((await save({...offer,previous:first.id})).id,first.id)
  assert.equal(count(),4)
  const claim='Each box contains 8 scenes.'
  const next=await save({...offer,claim,previous:first.id,note:'Smaller box'})
  assert.equal((await open(next.path)).match(/>Review offer</g).length,2)
  assert.deepEqual(await read(club),earlier)
  assert.match(await open(club.path),/Earlier wording at last save · Offer claim, Mobile offer claim/)

  ctx.actor='Fold desk'
  const edit={...page,previous:club.id,claim,review:next.id,size:'mobile'}
  const partial=await save(edit)
  assert.match(await open(partial.path),/Earlier wording at last save · Mobile offer claim/)
  const correction={...edit,previous:partial.id,mobileClaim:'8 scenes per kit.',note:'Phone correction'}
  const fixed=await save(correction)
  assert.match(fixed.path,/size=mobile/)
  assert.equal((await open(next.path)).match(/>Review offer</g).length,1)
  const list=await open('/app/drafts')
  assert.ok(list.includes(fixed.id) && list.includes(solo.id) && !list.includes(club.id))
  const {draft,actor,previous}=await read(fixed)
  assert.equal(actor,ctx.actor)
  assert.equal(previous,partial.id)
  assert.ok(draft.body.includes([claim,offer.terms,page.sectionTitle,page.section].join('\n\n')))
  assert.ok(draft.body.includes([page.sectionTitle,page.section,correction.mobileClaim,offer.terms].join('\n\n')))
  assert.doesNotMatch(draft.body,/12 scenes/)
  assert.match((await read(solo)).draft.body,/12 scenes/)
  const reopened=await open(fixed.path)
  assert.match(reopened,/Restore previous mobile offer claim/)
  // Isolate the preview because the editor also shows the earlier wording in history.
  const preview=reopened.match(/srcdoc="([^"]+)"/)?.[1]
  assert.ok(preview)
  assert.doesNotMatch(preview,/12 scenes/)
  const [,desktop,phone]=preview.split(page.heading)
  assert.match(desktop,/Each box contains 8 scenes[\s\S]*Rehearsal[\s\S]*See the kit/)
  assert.match(phone,/Rehearsal[\s\S]*8 scenes per kit[\s\S]*See the kit/)
  const second=await save({...single,previous:solo.id,claim,review:next.id})
  assert.doesNotMatch((await read(second)).draft.body,/12 scenes/)
  assert.doesNotMatch(await open(next.path),/>Review offer</)

  const undone=await save({...edit,previous:fixed.id,review:''})
  assert.match(await open(undone.path),/Earlier wording returned/)
  assert.deepEqual((await read(fixed)).draft,draft)
  assert.deepEqual((await read(original)).draft,plain)
  assert.match(await open(club.path),/Earlier version/)
  await save({...offer,claim:'Each box contains 6 scenes.',previous:next.id})
  const total=count()
  assert.deepEqual(await save(correction),fixed)
  assert.equal(count(),total)
})

test('a competing save keeps independent edits and offers a choice for each collision',async t=>{
  const {ctx,open,save,post,read,count}=desk(t)
  const source=await save(offer)
  const base=await save({...page,offerId:source.id})
  const left=await save({...page,previous:base.id,mobileHeading:'Stage crew',mobileCta:'Open kit'})
  ctx.actor='Fold desk'
  const mine={...page,previous:base.id,mobileHeading:'Club night',section:'Choose the harbour scene.',size:'mobile'}
  const conflict=await post(mine)
  assert.equal(conflict.status,409)
  const html=await conflict.text()
  assert.match(html,/Your edit · Club night/)
  assert.match(html,/Saved edit · Stage crew/)
  assert.ok(html.includes(`name="previous" value="${left.id}"`))
  assert.ok(html.includes('name="section" value="Choose the harbour scene."'))
  assert.ok(html.includes('name="mobileCta" value="Open kit"'))
  assert.equal(count(),3)
  const combined=await save({...mine,previous:left.id,mobileCta:'Open kit'})
  const saved=await open(combined.path)
  assert.match(saved,/Restore previous mobile heading/)
  const restored=await save({...mine,previous:combined.id,mobileCta:'Open kit',mobileHeading:'Stage crew'})
  const {draft,previous}=await read(restored)
  assert.equal(previous,combined.id)
  assert.match(draft.body,/Stage crew[\s\S]*Choose the harbour scene\.[\s\S]*Open kit/)
  assert.match((await read(combined)).draft.body,/Club night/)
  assert.equal(count(),5)
})
