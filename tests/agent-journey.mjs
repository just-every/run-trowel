import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { answered } from './agent-answer.mjs'

// The owner proves the company's website on the screen before an agent may check a page of it.
export async function beforeStep({step,args,request,origin,cookie,fixtures}) {
  if (step.tool!=='trowel.site.check_page') return
  const site=new URL(args.url).origin
  const post=async fields => {
    const response=await request(origin+'/app/checks',{method:'POST',redirect:'manual',headers:{origin,cookie},body:new URLSearchParams(fields)})
    assert.equal(response.status,303)
  }
  const screen=async () => (await request(origin+'/app/checks',{headers:{cookie}})).text()
  if (!(await screen()).includes(site)) await post({add:site+'/'})
  const waiting=await screen()
  const id=waiting.match(/name="prove" value="([^"]+)"/)?.[1]
  if (!id) return // Proven in an earlier phase, and the proof is still there.
  const text=waiting.match(/with this one line in it:<br><code class="copy">([^<]+)</)[1]
  fixtures.set(site,{pages:{
    [site+'/.well-known/trowel-verification/'+id+'.txt']:{type:'text/plain',body:text},
    [args.url]:{type:'text/html',body:'<!doctype html><title>Wholesale coffee</title><h1>Wholesale</h1>'},
  }})
  await post({prove:id})
  await delay(225) // Trowel leaves a website a pause between two visits.
}

// The isolated network has no route back into the hosted worker. Capture the
// real visitor response after publication and expose it only at that URL.
export async function afterStep({step,args,request,origin,result:answer,fixtures}) {
  const result=answered({structuredContent:answer})
  if (step.tool==='trowel.release.publish') {
    assert.equal(new URL(result.url).origin,origin)
    const response=await request(result.url)
    assert.equal(response.status,200)
    const release=response.headers.get('X-Trowel-Release')
    assert.equal(release,result.id)
    const html=await response.text()
    fixtures.set(origin,{url:result.url,html,release})
    if (step.id==='release.publish') {
      const key=html.match(/name="request" value="([^"]+)"/)[1]
      const receipt=await request(origin+'/lead/'+result.revision,{method:'POST',headers:{origin},
        body:new URLSearchParams({release,request:key,email:'visitor-'+crypto.randomUUID()+'@example.invalid',consent:'on'})})
      assert.equal(receipt.status,200)
    }
  }
  if (step.tool==='trowel.page.set_look') assert.equal(result.colour,args.colour)
  if (step.tool==='trowel.site.check_page') assert.deepEqual([result.outcome,result.title,result.issues],['html','Wholesale coffee',[]])
  if (step.tool==='trowel.site.list') assert.equal(result.checks[0].url,'https://www.coffee.example.com/wholesale')
  if (step.tool==='trowel.experiment.qualification') {
    assert.equal(result.status,'unsupported') // click split
    assert.equal(result.report,null)
  }
  if (step.tool==='trowel.lead.assessment') {
    assert.equal(result.decision,'unknown')
    assert.equal(result.version,0)
  }
  if (step.tool==='trowel.lead.record_elsewhere') assert.deepEqual(result,{status:'recorded',state:step.id==='lead.taken_back' ? '2-0' : '1-0'})
  if (step.id==='lead.months') assert.ok(result.items[0].asked>=1 && result.items[0].month===result.since.slice(0,7))
  if (step.tool==='trowel.lead.qualify') assert.deepEqual(result,{status:'recorded',version:1})
  if (step.tool==='trowel.lead.qualification') {
    const qualified = Number(step.id==='lead.verified')
    assert.equal(result.criterion,'fit-v1')
    assert.deepEqual(result.releases,[{id:args.releaseId,releaseId:args.releaseId,total:1,qualified,ruledOut:0,unknown:1-qualified}])
  }
  // This installation has no verified reply domain. Never use auth mail by default.
  if (step.tool==='trowel.lead.reply_status') {
    const undecided = step.id==='lead.undecided'
    assert.equal(result.eligibility,undecided ? 'not_qualified' : 'sender_unavailable')
    assert.equal(result.mayPropose,false)
    assert.equal(result.disposition,'none')
    assert.equal(result.delivery,'unconfirmed')
    assert.equal(result.decision,undecided ? 'unknown' : 'qualified')
  }
  if (step.tool==='trowel.lead.reply_history') assert.deepEqual(result,{record:null})
  if (step.tool==='trowel.lead.suppress') assert.deepEqual(result,{status:'suppressed'})
  if (step.tool==='trowel.lead.record_stop') {
    // The journey can run again on one store. A repeat records nobody twice.
    assert.equal(result.recorded+result.alreadyStopped,1)
    assert.deepEqual(result.invalid,[])
  }
  if (step.tool==='trowel.lead.stops') {
    // Each visitor stopped here, and one other person elsewhere whose address Trowel never held.
    assert.equal(result.items.filter(item=>item.source==='mailing-list' && item.email===null).length,1)
    const own = result.items.filter(item=>item.source==='trowel')
    assert.ok(own.length && own.every(item=>item.email?.startsWith('visitor-')))
    assert.equal(result.items.length,own.length+1)
  }
  if (step.tool==='trowel.stops.read') {
    // The company sends through no relay here, so the address of a carried stop is kept for its other tools.
    assert.deepEqual(result.stops.filter(stop=>stop.said_to==='mailing-list'),[{email:'left@example.invalid',at:'2026-08-01T00:00:00.000Z',said_to:'mailing-list'}])
    assert.ok(result.stops.some(stop=>stop.email.startsWith('visitor-') && stop.said_to==='Trowel, after their inquiry'))
  }
  if (step.tool==='trowel.stops.take') {
    assert.deepEqual([result.taken,result.already,result.newer_yes,result.unreadable,result.stops],[0,1,[],[],[]])
  }
  if (['trowel.lead.reply','trowel.lead.propose_reply'].includes(step.tool)) assert.deepEqual(result,{disposition:'sender_unavailable',delivery:'unconfirmed'})
  if (step.tool==='trowel.lead.handoff') assert.equal(result.status,'receiver_unavailable')
  if (step.tool==='trowel.lead.confirm') assert.equal(result.status,'held')
  if (step.tool==='trowel.release.verify') assert.equal(result.outcome,'verified')
  if (step.tool==='trowel.release.unpublish') assert.equal((await request(result.url)).status,404)
}

export default async function retired({request,origin}) {
  assert.equal((await request(origin+'/p/trial')).status,404)
}
