import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { store } from './store.mjs'
import { businessRelay, queueReport, relayReport, sendReports } from '../src/trowel/outcomes/business-relay.ts'

const env = {MAIL_PROVIDER:'rer',MAIL_RELAY_URL:'https://relay.example.invalid/api/managed-mail/send',MAIL_API_KEY:'test-only'}
const release = {id:'release',publishedAt:'2026-01-01T00:00:00.000Z'}

function setup(t) {
  const db = store()
  t.after(()=>db.close())
  const ctx = {db,origin:'https://studio.example.invalid',actor:'visitor',now:'2026-01-02T00:00:00.000Z',inquiryRelay:true}
  async function capture(queued=true) {
    const id = randomUUID()
    const receipt = db.prepare("INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at) VALUES(?,'lead',?,?)")
      .bind(release.id,id,Date.parse(ctx.now))
    await db.batch(queued ? [receipt,queueReport(ctx,release.id,id)] : [receipt])
    return id
  }
  const calls = []
  let answer = () => new Response('{}',{status:201})
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push([String(url),init])
    return answer(calls.length)
  })
  return {db,ctx,capture,calls,answer:next=>{answer=next},
    due:()=>db.sql.exec("UPDATE tw_inquiry_reports SET next_at=0 WHERE state='waiting'"),
    send:()=>sendReports(db,businessRelay(env)),report:days=>relayReport(ctx,release,days)}
}

test('only a complete production relay configuration can report',()=>{
  assert.equal(businessRelay(env).url.href,'https://relay.example.invalid/api/managed-mail/events')
  for (const change of [{MAIL_PROVIDER:'resend'},{MAIL_PROVIDER:'none'},{MAIL_API_KEY:''},{MAIL_RELAY_URL:''},{RER_DEMO:'1'},
    {AUTH_LOCAL:'true'},{MAIL_RELAY_URL:'http://relay.example.invalid/send'},{MAIL_RELAY_URL:'relay'},
    {MAIL_RELAY_URL:'https://user:secret@relay.example.invalid/send'},{MAIL_RELAY_URL:'https://relay.example.invalid/send?to=other'}]) {
    assert.equal(businessRelay({...env,...change}),undefined)
  }
})

test('one report carries only its type and key, refuses redirects and is never repeated once recorded',async t=>{
  const {capture,calls,send,report} = setup(t)
  const id = await capture()
  await Promise.all([send(),send()])
  await send()
  assert.equal(calls.length,1)
  const [[url,init]] = calls
  assert.equal(url,'https://relay.example.invalid/api/managed-mail/events')
  assert.equal(init.redirect,'manual')
  assert.deepEqual(init.headers,{Authorization:'Bearer test-only','Content-Type':'application/json'})
  assert.equal(init.body,JSON.stringify({type:'product.lead_received',idempotency_key:id}))
  assert.deepEqual(await report(),{state:'reporting',reason:null,reported:1,waiting:0,refused:0,localOnly:0})
})

test('a transport failure waits, blocks nothing else and repeats the exact request',async t=>{
  const {capture,calls,answer,due,send,report} = setup(t)
  const first = await capture()
  answer(()=>{throw new TypeError('network')})
  await send()
  await send()
  assert.equal(calls.length,1)
  assert.equal((await report()).reason,'relay-unavailable')
  const second = await capture()
  due()
  answer(()=>new Response('{}',{status:200}))
  await send()
  assert.deepEqual(new Set(calls.slice(1).map(([,init])=>JSON.parse(init.body).idempotency_key)),new Set([first,second]))
  assert.equal(calls.length,3)
  assert.equal(calls.filter(([,init])=>init.body===calls[0][1].body).length,2)
  assert.equal((await report()).reported,2)
})

test('a claim lost with its Worker expires, and a long backlog is sent in bounded runs',async t=>{
  const {db,capture,calls,send,report} = setup(t)
  for (let i=0;i<12;i++) await capture()
  db.sql.prepare('UPDATE tw_inquiry_reports SET next_at=? WHERE rowid=1').run(Date.now()+20_000)
  await send()
  assert.equal(calls.length,0)
  db.sql.prepare('UPDATE tw_inquiry_reports SET next_at=? WHERE rowid=1').run(Date.now()-1)
  await send()
  assert.equal(calls.length,10)
  await send()
  assert.equal(calls.length,12)
  assert.equal((await report(7)).reported,12)
  assert.equal((await report(1)).reported,0)
})

test('the migration leaves every earlier receipt local',async t=>{
  const sql = new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  const folder = new URL('../migrations/core/',import.meta.url)
  for (const file of readdirSync(folder).filter(name=>name.endsWith('.sql')).sort()) {
    if (file.startsWith('0043')) {
      sql.prepare("INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at) VALUES('release','lead',?,1)").run(randomUUID())
    }
    sql.exec(readFileSync(new URL(file,folder),'utf8'))
  }
  assert.equal(sql.prepare('SELECT count(*) AS n FROM tw_outcome_receipts').get().n,1)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM tw_inquiry_reports').get().n,0)
  const {capture,calls,send,report} = setup(t)
  await capture(false)
  await send()
  assert.equal(calls.length,0)
  assert.equal((await report()).localOnly,1)
})
