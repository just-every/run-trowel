import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { access, fixture } from './reply-fixture.mjs'

const recover = {scope:access.scope+' trowel:lead:recover'}

test('real Retry-After, restart, fresh status and one new request after the deadline',async t=>{
  const {qualified,call,edge,send,status,messages,rebind} = await fixture(t)
  const {args,selection} = await qualified()
  const read = () => call('lead.reply_status',selection,undefined,recover)
  edge.post=()=>new Response(null,{status:429,headers:{'Retry-After':'62'}})
  const start=Date.now()
  assert.equal((await send(args)).disposition,'rate_limited')
  const held = await read()
  assert.equal(held.eligibility,'backoff')
  const deadline = Date.parse(held.retryAfter)
  assert.ok(deadline>=start+62000 && deadline<=Date.now()+62000)
  const premature = {...args,precondition:held.precondition,idempotency_key:randomUUID()}
  await send(premature,'revision_conflict',recover)
  await rebind([])
  assert.deepEqual(await read(),held)
  assert.equal((await status(selection)).eligibility,'already_attempted')
  edge.post=undefined
  await wait(deadline-Date.now()+50)
  assert.equal(messages.length,1)
  await send({...premature,idempotency_key:randomUUID()},'revision_conflict',recover)
  const ready = await read()
  assert.equal(ready.eligibility,'eligible')
  assert.notEqual(held.precondition,ready.precondition)
  const next = {...args,precondition:ready.precondition,idempotency_key:randomUUID()}
  await send(next,'revision_conflict')
  const fresh = {...next,idempotency_key:randomUUID()}
  assert.equal((await send(fresh,undefined,recover)).disposition,'accepted')
  assert.equal((await read()).attempt,2)
  assert.equal((await send(args)).disposition,'rate_limited')
  assert.equal(messages.length,2)
})
