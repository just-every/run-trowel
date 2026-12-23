// What `trowel.outside.list` says of a stop that the mail relay turns down after an agent has already read it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outsideList } from '../src/trowel/leads/outside.ts'
import { shareStops } from '../src/trowel/leads/stops/share.ts'
import { complained, learnStop } from '../src/trowel/leads/stops/store.ts'
import { store } from './store.mjs'

test('a stop the relay turns down later is an event of its own that waits',async t=>{
  const db=store()
  t.after(()=>db.close())
  const start=Date.parse('2026-10-03T12:00:00.000Z')
  t.mock.timers.enable({apis:['Date'],now:start})
  const stop=(digest,actor,source='trowel')=>{
    db.sql.prepare('INSERT INTO lead_reply_suppressions(digest,recorded_at,actor) VALUES(?,?,?)').run(digest,start,actor)
    db.sql.prepare("INSERT INTO lead_stops(digest,source,state,email) VALUES(?,?,'waiting',?)").run(digest,source,digest+'@example.invalid')
  }
  stop('heard','mail-relay')
  // An agent recorded one here and carried another over from the mailing list.
  stop('noted','Worker')
  stop('carried','Worker','mailing-list')
  // One was told to the owner in a call and taken here for every tool.
  stop('taken','Worker','A call with the owner')
  const read=async since=>(await outsideList.run({since:new Date(since).toISOString()},{db,now:()=>Date.now()})).result.events
  const [before,...others]=await read(start)
  assert.deepEqual([before.kind,before.waits,others.length],['asked_to_stop',false,0])

  t.mock.timers.setTime(start+3_600_000)
  const relay={standings:async emails=>emails.map(()=>({standing:'allowed',optedOutAt:null})),optOut:async()=>({status:400,delay:0})}
  await shareStops(db,relay)
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM lead_stops WHERE state='refused' AND email IS NULL").get().n,4)
  const later=await read(start+60_000)
  assert.deepEqual(later.map(event=>[event.kind,event.waits,event.at]),Array(3).fill(['asked_to_stop',true,'2026-10-03T13:00:00.000Z']))
  assert.equal(new Set([before,...later].map(event=>event.id)).size,4)
  // The read it names starts at the stop itself.
  assert.deepEqual(later[0].open,{tool:'trowel.lead.stops',args:{since:'2026-10-03T12:00:00.000Z'}})
  assert.deepEqual((await read(start)).map(event=>event.id),later.map(event=>event.id))
})

test('somebody who reports an answer as spam asked to stop',async t=>{
  const db=store(), start=Date.parse('2026-10-03T12:00:00.000Z')
  t.after(()=>db.close())
  await learnStop({db,sharedOptOuts:undefined},'ana@example.invalid',start,complained)
  const {events}=(await outsideList.run({since:new Date(start).toISOString()},{db,now:()=>Date.now()})).result
  assert.deepEqual(events.map(event=>[event.kind,event.waits,event.open.tool]),[['asked_to_stop',false,'trowel.lead.stops']])
})
