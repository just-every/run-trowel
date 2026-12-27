import assert from 'node:assert/strict'
import { test } from 'node:test'
import { app } from '../src/trowel/app.ts'
import { briefPrefix, values } from '../src/trowel/drafts/copy.ts'
import { appendDraft, readDraft, saveDraft } from '../src/trowel/editorial.ts'
import { store } from './store.mjs'

const offer = { editorial:'offer', name:'Paper theatre', reference:'Kit card', claim:'Each box contains 12 scenes.',
  terms:'Collect at the studio.', cta:'See the kit' }
const page = { editorial:'page', audience:'Clubs', heading:'Stage a show', claim:offer.claim, terms:offer.terms, cta:offer.cta,
  sectionTitle:'Rehearsal', section:'Try the forest scene.', position:'after', mobilePosition:'before', mobileClaim:'12 scenes per kit.' }

const submitEditor=(ctx,data,origin=ctx.origin)=>app(ctx,new Request(ctx.origin+'/app/draft',{
  method:'POST',headers:{origin,accept:'text/html'},body:new URLSearchParams(data)
}),'Studio','editor')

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

// The .46 writer accepted structured predecessors. Reproduce its immutable
// plain row with the same append primitive, without relaxing today's API.
test('a plain audience edit stays visible until compared, including after a competing edit',async t=>{
  const {ctx,open,save,post,read,count}=desk(t)
  const source=await save(offer)
  const club=await save({...page,offerId:source.id})
  const solo=await save({...page,audience:'Solo',offerId:source.id})
  const peer=await read(solo)
  const draft={title:'Club <edit>',body:'<script>Club night</script>',notes:'Check <time>'}
  await assert.rejects(saveDraft(ctx,{previous:club.id,draft}),{status:409})
  const first=await appendDraft(ctx,club.id,draft)
  assert.match(await open(first.path),/Compare this edit with the saved fields/)
  const html=await open(club.path)
  assert.match(html,/&lt;script&gt;Club night&lt;\/script&gt;/)
  assert.match(html,/Check &lt;time&gt;/)
  assert.ok(html.includes(`name="recover" value="${first.id}"`))
  assert.match(await open(source.path),/Clubs .*Compare plain edit/)
  assert.doesNotMatch(await open(solo.path),/Club night/)
  const edit={...page,previous:club.id,heading:'Club night'}
  await assert.rejects(post(edit),{status:409})
  await assert.rejects(post({...page,previous:club.id}),{status:409})
  const second=await saveDraft(ctx,{previous:first.id,draft:{...draft,body:'{"kind":"offer","values":{}}'}})
  await assert.rejects(post({...edit,recover:first.id}),{status:409})
  await assert.rejects(post({...edit,previous:solo.id,recover:second.id}),{status:409})
  assert.equal(count(),5)
  ctx.actor='New desk'
  const correction={...edit,recover:second.id}
  const fixed=await save(correction)
  assert.deepEqual(await save(correction),fixed)
  assert.equal(count(),6)
  assert.equal((await read(fixed)).previous,second.id)
  assert.deepEqual((await read(first)).draft,draft)
  assert.match(await open(fixed.path),/Read intervening plain edit/)
  assert.match(await open(fixed.path),/Restore previous heading/)
  assert.match(await open(club.path),/Earlier version/)
  assert.match(await open(source.path),/Clubs .*Latest offer/)
  assert.deepEqual(await read(solo),peer)
  const later=await save({...edit,previous:fixed.id,heading:'Club weekend'})
  await assert.rejects(post({...correction,heading:'Too late'}),{status:409})
  assert.match((await read(later)).draft.body,/Club weekend/)
})

test('a plain offer edit holds every audience for separate review and keeps earlier comparisons',async t=>{
  const {ctx,open,save,post,read,count}=desk(t)
  const source=await save(offer)
  const club=await save({...page,offerId:source.id})
  const solo=await save({...page,audience:'Solo',offerId:source.id})
  const peer=await read(solo)
  const claim='Each box contains 8 scenes.'
  const draft={title:'New box',body:claim,notes:'Check both audiences'}
  let tip=await appendDraft(ctx,source.id,draft)
  for (let i=0;i<11;i++) tip=await saveDraft(ctx,{previous:tip.id,draft})
  for (const audience of [club,solo]) {
    const html=await open(audience.path)
    assert.match(html,/Shared offer has a plain edit/)
    assert.doesNotMatch(html,/name="review"|Latest offer|Create audience draft/)
  }
  await assert.rejects(post({...page,offerId:source.id}),{status:409})
  await assert.rejects(post({...page,previous:club.id,review:source.id}),{status:409})
  assert.equal(count(),15)
  const next=await save({...offer,previous:source.id,recover:tip.id,claim})
  assert.equal((await read(next)).previous,tip.id)
  assert.equal((await open(next.path)).match(/>Review offer</g).length,2)
  const changed={...page,previous:club.id,claim,mobileClaim:'8 scenes per kit.'}
  const partial=await save(changed)
  assert.match(await open(partial.path),/Offer changed/)
  const fixed=await save({...changed,previous:partial.id,review:next.id})
  assert.equal((await open(next.path)).match(/>Review offer</g).length,1)
  const undone=await save({...changed,previous:fixed.id,mobileClaim:page.mobileClaim})
  assert.match(await open(undone.path),/Earlier wording returned/)
  const plain=await appendDraft(ctx,undone.id,draft)
  const restored=await save({...changed,previous:undone.id,recover:plain.id})
  assert.match(await open(restored.path),/Earlier wording returned/)
  assert.equal((await open(next.path)).match(/>Review offer</g).length,2)
  assert.deepEqual(await read(solo),peer)
  assert.deepEqual((await read(tip)).draft,draft)
  assert.match(await open(fixed.path),/Reviewed version/)
})

test('two recoveries of the same plain offer let the second editor compare even an unchanged winner',async t=>{
  const {ctx,open,post,save,read,count}=desk(t)
  const first=await save(offer)
  const plain={title:'The <card>',body:'Button <script>new</script>',notes:'Keep & compare'}
  const tip=await appendDraft(ctx,first.id,plain)
  const correction={...offer,previous:first.id,recover:tip.id}
  const winner=await save(correction)
  const before=await read(winner)
  assert.equal(before.previous,tip.id)
  assert.equal(before.draft.body,(await read(first)).draft.body)
  ctx.actor='Second desk'
  const mine={...correction,cta:'Pick "my" kit & see <inside>',size:'mobile',revision:'from-pages',note:'Second <pass>'}
  const clash=await post(mine)
  assert.equal(clash.status,409)
  assert.match(clash.headers.get('content-type'),/text\/html/)
  assert.match(clash.headers.get('cache-control'),/no-store/)
  assert.match(clash.headers.get('x-robots-tag'),/noindex/)
  const html=await clash.text()
  assert.match(html,/Plain edit you compared/)
  assert.match(html,/Button &lt;script&gt;new&lt;\/script&gt;/)
  assert.match(html,/Keep &amp; compare/)
  assert.match(html,/Your edit · Pick &quot;my&quot; kit &amp; see &lt;inside&gt;/)
  assert.match(html,/Saved edit · See the kit/)
  assert.ok(html.includes(`name="previous" value="${winner.id}"`))
  assert.match(html,/name="note"[^>]*value="Second &lt;pass&gt;"/)
  assert.match(html,/Save combined version/)
  assert.doesNotMatch(html,/name="recover"|<script>|href="[^"]*Pick/)
  assert.equal(count(),3)
  assert.deepEqual(await read(winner),before)
  const keep=await save({...offer,previous:winner.id})
  assert.equal(keep.id,winner.id)
  assert.match(keep.path,/unchanged/)
  assert.equal(count(),3)
  const combined=await save({...mine,previous:winner.id,recover:''})
  assert.match(combined.path,/size=mobile&revision=from-pages/)
  assert.equal((await read(combined)).previous,winner.id)
  assert.equal((await read(combined)).actor,ctx.actor)
  assert.ok((await read(combined)).draft.body.includes(mine.cta))
  assert.deepEqual((await read(winner)).draft,before.draft)
  assert.deepEqual((await read(tip)).draft,plain)
  assert.match(await open(combined.path),/Read intervening plain edit/)
  assert.equal(count(),4)
})

test('a later plain edit must be compared afresh and cannot be acknowledged for another audience',async t=>{
  const {ctx,save,read,count}=desk(t)
  const source=await save(offer)
  const a=await save({...page,offerId:source.id})
  const b=await save({...page,audience:'Solo',offerId:source.id})
  const first=await appendDraft(ctx,a.id,{title:'Plain',body:'Original correction',notes:null})
  const last=await saveDraft(ctx,{previous:first.id,draft:{title:'Correction',body:'Changed correction'}})
  const submit=data=>app(ctx,new Request(ctx.origin+'/app/draft',{method:'POST',headers:{origin:ctx.origin,accept:'text/html'},
    body:new URLSearchParams(data)}),'Studio','editor')
  const mine={...page,previous:a.id,recover:first.id,mobileCta:'Show my choices'}
  const conflict=await submit(mine)
  assert.equal(conflict.status,409)
  const html=await conflict.text()
  assert.match(html,/Original correction[\s\S]*New plain edit to compare[\s\S]*Changed correction/)
  assert.ok(html.includes(`required type="checkbox" name="recover" value="${last.id}"`))
  assert.match(html,/name="mobileCta" value="Show my choices"/)
  assert.doesNotMatch(html,/name="review"|\/app\/requests/)
  assert.equal((await submit({...mine,recover:''})).status,409)
  await assert.rejects(submit({...mine,previous:b.id,recover:last.id}),{status:409})
  assert.equal(count(),5)
  const fixed=await save({...mine,recover:last.id})
  const later=await save({...mine,previous:fixed.id,recover:'',heading:'New show'})
  const again=await submit({...mine,mobileCta:'My other choice'})
  assert.equal(again.status,409)
  const another=await again.text()
  assert.ok(another.includes(`name="previous" value="${later.id}"`))
  assert.match(another,/Your edit · My other choice/)
  assert.match(another,/Saved edit · Show my choices/)
  assert.doesNotMatch(another,/name="recover"/)
  assert.equal((await read(later)).previous,fixed.id)
  assert.equal((await read(b)).next,null)
  assert.equal(count(),7)
})

test('a review identifies the exact layouts, survives a rename and reopens on a paraphrased merge or restore',async t=>{
  const {ctx,open,post,save,read,count}=desk(t)
  const prints={...offer,claim:'12 prints for $36',terms:'Delivery included.',cta:'Choose prints'}
  const source=await save(prints)
  const draft={...page,offerId:source.id,claim:prints.claim,terms:prints.terms,cta:prints.cta,mobileClaim:''}
  const a=await save(draft)
  const b=await save({...draft,audience:'Solo'})
  const latest={...prints,claim:'8 prints for £28',terms:'Saturday pickup only. No shipping.'}
  const next=await save({...latest,previous:source.id})
  const checked={...draft,claim:latest.claim,terms:latest.terms,review:next.id}
  const reviewed=await save({...checked,previous:a.id,note:'Desk and phone'})
  const peer=await save({...checked,previous:b.id,audience:'Solo'})
  const other=await read(peer), reference=await read(next)
  const stale='Choose a dozen for thirty-six dollars'
  ctx.actor='Next shift'
  const collision=await post({...draft,previous:a.id,mobileCta:stale,size:'mobile'})
  assert.equal(collision.status,409)
  const html=await collision.text()
  assert.ok(html.includes(stale) && html.includes(latest.claim) && html.includes(latest.terms))
  assert.ok(html.includes(`name="previous" value="${reviewed.id}"`))
  assert.doesNotMatch(html,/name="review"/)
  const combined={...checked,review:'',previous:reviewed.id,mobileCta:stale,size:'mobile'}
  const merged=await save(combined)
  assert.equal((await read(merged)).previous,reviewed.id)
  assert.deepEqual(await save(combined),merged)
  const screen=await open(merged.path)
  assert.match(screen,/Changed since that check<\/b> · Mobile button text/)
  assert.ok(screen.includes(`href="/app?brief=${reviewed.id}&amp;size=mobile">Desk and phone`))
  assert.ok(screen.includes(`name="review" value="${next.id}"`))
  assert.match(screen,/Studio desk/)
  assert.match(screen,/Clubs .*Review offer/)
  assert.match(screen,/Solo .*layouts checked/)
  assert.match(await open('/app/drafts'),/Clubs · Paper theatre .*Review offer/)
  assert.equal((await read(merged)).draft.body.split(stale).length,2)
  assert.doesNotMatch((await read(reviewed)).draft.body,/dozen/)
  // Neither a note nor a work-in-progress correction can sign off the layout.
  let tip=merged
  for (let i=0;i<11;i++) tip=await save({...combined,previous:tip.id,note:'Pass '+i})
  assert.match(await open(tip.path),/Changed since that check/)
  assert.ok((await open(tip.path)).includes(reviewed.id))
  const fixed=await save({...combined,previous:tip.id,mobileCta:'Pick a collection time'})
  assert.match(await open(fixed.path),/Clubs .*Review offer/)
  const decision={...combined,previous:fixed.id,review:next.id,mobileCta:'Pick a collection time'}
  const confirmed=await save(decision)
  assert.notEqual(confirmed.id,fixed.id)
  assert.match(await open(confirmed.path),/Both layouts checked against/)
  assert.doesNotMatch(await open(next.path),/>Review offer</)
  ctx.actor='Evening desk'
  const renamed=await save({...decision,previous:confirmed.id,review:'',note:'New version name'})
  const same=await open(renamed.path)
  assert.match(same,/Clubs .*layouts checked/)
  const reviewer=same.match(/Both layouts last checked.*?<small>(.*?)<\/small>/s)
  assert.match(reviewer[1],/Next shift/)
  assert.doesNotMatch(reviewer[1],/Evening desk/)
  assert.ok(same.includes(`href="/app?brief=${confirmed.id}&amp;size=mobile"`))
  const restored=await save({...combined,previous:renamed.id})
  const pending=await open(restored.path)
  assert.match(pending,/Clubs .*Review offer/)
  assert.ok(pending.includes(confirmed.id))
  assert.match(pending,/Changed since that check<\/b> · Mobile button text/)
  assert.deepEqual(await read(peer),other)
  assert.deepEqual(await read(next),reference)
  assert.equal(count(),22)
})

// .48 stored the offer link and warnings but no explicit record of the
// checked layouts. Reading a mixed history must leave every row alone.
test('an older merge with the same offer link cannot inherit a check from the preceding version',async t=>{
  const {ctx,open,save,read,count}=desk(t)
  const first=await save(offer)
  const next=await save({...offer,previous:first.id,claim:'A smaller set of scenes.'})
  const legacy=(previous,offerId,fields)=>appendDraft(ctx,previous,{
    title:fields.audience+' · '+offer.name,notes:null,
    body:JSON.stringify({kind:'page',root:first.id,offerId,values:values(fields,'page')}),
  },briefPrefix)
  const checked=async audience=>{
    const original=await legacy(null,first.id,{...page,audience})
    return legacy(original.id,next.id,{...page,audience,mobileClaim:'',claim:'New set'})
  }
  const one=await checked('Clubs'), two=await checked('Solo')
  const old={...page,mobileClaim:'',claim:'New set',mobileCta:'Take home the larger collection'}
  const merged=await legacy(one.id,next.id,old)
  const snapshot=()=>ctx.db.sql.prepare('SELECT * FROM tw_editorial_drafts ORDER BY rowid').all()
  const before=snapshot()
  for (const path of [merged.path,next.path,'/app/drafts']) {
    const html=await open(path)
    assert.match(html,/Clubs .*Review offer/)
    assert.match(html,/Solo .*layouts checked/)
  }
  const html=await open(merged.path)
  assert.ok(html.includes(`href="${one.path}">Clubs`))
  assert.match(html,/Changed since that check<\/b> · Mobile button text/)
  assert.deepEqual(snapshot(),before)
  const progress=await save({...old,previous:merged.id,heading:'After school'})
  assert.match(await open(progress.path),/Changed since that check<\/b> · Heading, Mobile button text/)
  const confirmed=await save({...old,previous:progress.id,heading:'After school',mobileCta:'See the new set',review:next.id})
  assert.doesNotMatch(await open(next.path),/>Review offer</)
  assert.equal((await read(two)).next,null)
  assert.equal((await read(confirmed)).previous,progress.id)
  assert.deepEqual(snapshot().slice(0,before.length),before)
  assert.equal(count(),before.length+2)
})

test('a plain offer arriving during review lets an editor retain the draft without recording a check',async t=>{
  const {ctx,save,open,read,count}=desk(t)
  const first=await save(offer)
  const a=await save({...page,offerId:first.id})
  const tip=await appendDraft(ctx,first.id,{title:'Later terms',body:'Collection after four',notes:null})
  const changes={...page,previous:a.id,heading:'An evening show'}
  const response=await app(ctx,new Request(ctx.origin+'/app/draft',{method:'POST',headers:{origin:ctx.origin,accept:'text/html'},
    body:new URLSearchParams({...changes,review:first.id})}),'Studio','editor')
  assert.equal(response.status,409)
  const html=await response.text()
  assert.match(html,/Compare the shared offer in a new tab/)
  assert.match(html,/name="heading" value="An evening show"/)
  assert.doesNotMatch(html,/name="review"|name="recover"/)
  assert.equal(count(),3)
  const progress=await save(changes)
  assert.match(await open(progress.path),/Shared offer has a plain edit/)
  const source=await save({...offer,previous:first.id,recover:tip.id,terms:'After four'})
  assert.match(await open(source.path),/Clubs .*Review offer/)
  assert.equal((await read(progress)).previous,a.id)
  assert.match((await read(progress)).draft.body,/An evening show/)
})

test('a check submitted after a second offer change covers only the version the editor saw',async t=>{
  const {open,post,save,read,count}=desk(t)
  const first=await save(offer)
  const base=await save({...page,offerId:first.id})
  const shown=await save({...offer,previous:first.id,terms:'Open all week.'})
  const later=await save({...offer,previous:shown.id,terms:'Saturdays only.'})
  const other=await save({...offer,name:'Different kit'})
  const correction={...page,previous:base.id,terms:'Open all week.'}
  await assert.rejects(post({...correction,review:other.id}),/own offer/)
  const partial=await save({...correction,review:shown.id})
  const before=await read(partial)
  const html=await open(partial.path)
  assert.ok(html.includes(`href="/app?brief=${shown.id}">this offer`))
  assert.ok(html.includes(`name="review" value="${later.id}"`))
  assert.match(html,/Clubs .*Review offer/)
  assert.match(await open('/app/drafts'),/Clubs .*Review offer/)
  const fixed=await save({...correction,previous:partial.id,terms:'Saturdays only.',review:later.id})
  assert.match(await open(fixed.path),/Clubs .*layouts checked/)
  assert.deepEqual((await read(partial)).draft,before.draft)
  assert.equal((await read(later)).next,null)
  assert.equal(count(),7)
})

test('linking to an offer is distinct from checking both layouts, including a human choice to keep a paraphrase',async t=>{
  const {open,save,read,count}=desk(t)
  const source=await save(offer)
  const a=await save({...page,offerId:source.id})
  const b=await save({...page,audience:'Solo',offerId:source.id})
  assert.match(await open(a.path),/No layout check recorded/)
  assert.equal((await open('/app/drafts')).match(/layouts unchecked/g).length,2)
  const checked=await save({...page,previous:a.id,review:source.id})
  assert.notEqual(checked.id,a.id)
  const update={...page,previous:checked.id,section:'Pick up your kit in person.',mobilePosition:'after'}
  const pending=await save(update)
  const html=await open(pending.path)
  assert.match(html,/Changed since that check<\/b> · Section text, Mobile section position/)
  assert.match(html,/Clubs .*Review offer/)
  assert.match(html,/Solo .*layouts unchecked/)
  const kept=await save({...update,previous:pending.id,review:source.id})
  assert.deepEqual((await read(kept)).draft,(await read(pending)).draft)
  assert.match(await open(kept.path),/Clubs .*layouts checked/)
  assert.match(await open(b.path),/Solo .*layouts unchecked/)
  assert.equal((await read(source)).next,null)
  assert.equal(count(),6)
})

test('a refused first save keeps the submitted audience separate from the pending offer and never retries it',async t=>{
  const {ctx,save,post,read,count,open}=desk(t)
  const first=await save(offer)
  const plain=await appendDraft(ctx,first.id,{title:'Card <update>',body:'Only <eight> scenes',notes:'A & B'})
  const mine={...page,offerId:first.id,revision:'from-pages',size:'mobile',note:'First "try" & <edit>',
    mobileHeading:'</textarea><script>untrusted()</script>',section:'Stage left\r\n& right'}
  const before=await read(plain)
  await assert.rejects(open(first.path+'&audience'),{status:409})
  await assert.rejects(post(mine),{status:409})
  await assert.rejects(submitEditor(ctx,mine,'https://elsewhere.invalid'),{status:403})
  await assert.rejects(submitEditor(ctx,{...mine,recover:plain.id}),{status:409})
  await assert.rejects(submitEditor(ctx,{...mine,position:'invalid'}),{status:400})
  const response=await submitEditor(ctx,{...mine,review:first.id})
  assert.equal(response.status,409)
  assert.match(response.headers.get('cache-control'),/no-store/)
  assert.match(response.headers.get('x-robots-tag'),/noindex/)
  const html=await response.text()
  const nonce=html.match(/<script nonce="([a-f0-9]+)">/)[1]
  assert.ok(response.headers.get('content-security-policy').includes("script-src 'nonce-"+nonce+"'"))
  assert.match(html,/Audience draft not saved/)
  assert.match(html,/Card &lt;update&gt;[\s\S]*Only &lt;eight&gt; scenes[\s\S]*A &amp; B/)
  assert.match(html,/&lt;\/textarea&gt;&lt;script&gt;untrusted\(\)&lt;\/script&gt;/)
  assert.match(html,/Stage left\n&amp; right/)
  assert.match(html,/name="note"[^>]*value="First &quot;try&quot; &amp; &lt;edit&gt;"/)
  assert.match(html,/name="size" value="mobile"/)
  assert.match(html,/name="previous" value=""/)
  assert.ok(html.includes('name="offerId" value="'+first.id+'"'))
  assert.ok(html.includes('href="/app?brief='+first.id+'&amp;size=mobile&amp;revision=from-pages" target="_blank" rel="noopener"'))
  assert.doesNotMatch(html,/name="(?:review|recover|finish)"|>Save draft<|\/app\/requests|<script>|href="[^"]*untrusted/)
  assert.deepEqual(await read(plain),before)
  const later=await saveDraft(ctx,{previous:plain.id,draft:{title:'Update again',body:'Eight scenes only.'}})
  const check={...mine,compareOffer:'1'}
  assert.match(await (await submitEditor(ctx,check)).text(),/Eight scenes only\./)
  assert.equal(count(),3)
  const changes={...offer,claim:'Each box contains 8 scenes.'}
  const corrected=await save({...changes,previous:first.id,recover:later.id})
  assert.equal((await read(corrected)).previous,later.id)
  for (const data of [mine,check,{...check,finish:corrected.id,review:corrected.id}]) {
    const response=await submitEditor(ctx,data)
    assert.equal(response.status,409)
    const comparison=await response.text()
    assert.match(comparison,/Offer changed · review both layouts/)
    assert.ok(comparison.includes('name="finish" value="'+corrected.id+'"'))
    assert.ok(comparison.includes('name="review" value="'+corrected.id+'"'))
    assert.doesNotMatch(comparison,/name="review"[^>]*checked|name="recover"/)
  }
  assert.equal(count(),4)
  const progress=await save({...mine,finish:corrected.id,review:corrected.id})
  assert.match(await open(progress.path),/Clubs .*Review offer/)
  assert.equal((await read(progress)).previous,null)
  await assert.rejects(submitEditor(ctx,{...check,previous:progress.id,heading:'Conflict'}),{status:409})
  await assert.rejects(submitEditor(ctx,{...changes,compareOffer:'1',previous:corrected.id,cta:'Replace'}),{status:409})
  assert.equal(count(),5)
})

test('another offer save invalidates the first comparison and only the final explicit check is recorded',async t=>{
  const {ctx,save,open,read,count}=desk(t)
  const first=await save(offer)
  const newer=await save({...offer,previous:first.id,terms:'Thursdays only.'})
  const mine={...page,offerId:first.id,terms:'Thursdays only.',note:'First layout'}
  assert.equal((await submitEditor(ctx,mine)).status,409)
  const current=await save({...offer,previous:newer.id,terms:'Fridays only.'})
  const other=await save({...offer,name:'Another kit'})
  for (const [finish,review] of [[newer.id,newer.id],[current.id,newer.id],[other.id,other.id]]) {
    const result=await submitEditor(ctx,{...mine,finish,review})
    assert.equal(result.status,409)
    const html=await result.text()
    assert.ok(html.includes('name="review" value="'+current.id+'"'))
    assert.match(html,/Thursdays only\./)
    assert.doesNotMatch(html,/name="review"[^>]*checked/)
  }
  assert.equal(count(),4)
  const finish={...mine,finish:current.id,review:current.id,terms:'Fridays only.'}
  const saved=await save(finish)
  assert.deepEqual(await save(finish),saved)
  assert.match(await open(saved.path),/Clubs .*layouts checked/)
  assert.equal((await read(saved)).previous,null)
  assert.equal(count(),5)
  const unchecked=await save({...mine,finish:current.id,audience:'Solo'})
  assert.match(await open(unchecked.path),/Solo .*Review offer/)
  assert.equal((await read(other)).next,null)
})

test('an offer edit between reading and inserting a new audience still refuses the insert',async t=>{
  const {ctx,save,count}=desk(t)
  const first=await save(offer)
  const writer={...ctx,actor:'Another desk'}
  ctx.agentWrite=async statement=>{
    await appendDraft(writer,first.id,{title:'Last moment',body:'Pickup only.',notes:null})
    return [await statement.run()]
  }
  const response=await submitEditor(ctx,{...page,offerId:first.id,finish:first.id})
  assert.equal(response.status,409)
  assert.match(await response.text(),/Pickup only\.[\s\S]*Stage a show/)
  assert.equal(count(),2)
})
