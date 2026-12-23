import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHmac } from 'node:crypto'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, origin, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { configuredHandoff, readGoalReference } from '../src/trowel/outcomes/handoff.ts'

const { trowel } = await import('../src/trowel/http.ts')

test('a delayed signed completion follows the clicked release across replacement and retry', async t => {
  const { adopt, tool, get, env } = await installation(t, () => nativeCommands)
  await adopt(autonomousPolicy())
  const href = 'https://signup.example.org/start?plan=team%20annual#trial'
  env.TROWEL_GOAL_SECRET = crypto.randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  const mac = tuple => createHmac('sha256', env.TROWEL_GOAL_SECRET).update(JSON.stringify(tuple)).digest('hex')
  const call = async (name, args) => done(await tool(name, args))
  const question = 'A team trial?', assertion = 'Try the team plan for 14 days.'
  const fact = { source:'https://studio.example.org/plans', capturedAt:'2026-01-01T00:00:00Z', assertion }
  const {id:observationId} = await call('change.observe_site', {companySite:fact.source, question, fact, idempotency_key:'source'})
  const brief = {audience:'Teams', channel:'Site', offer:assertion, goal:'Trial signup', cta:'Learn more', href, fact}
  async function visit(heading, prior) {
    const {revision} = await call('change.propose', {observationId, slug:'trial', previous:prior?.revision ?? null,
      brief, copy:{title:heading,heading,answer:assertion,description:assertion,indexed:false},
      rationale:'Test the question', idempotency_key:crypto.randomUUID()})
    const revisionId = revision.id
    const {expected, goalHandoff} = await call('release.prepare', {revisionId, idempotency_key:crypto.randomUUID()})
    assert.ok(goalHandoff)
    const release = await call('release.publish', {revisionId, expected, operation:revisionId, idempotency_key:revisionId})
    const page = await get('/p/trial')
    const go = (await page.text()).match(/href="(\/go\/[^"]+)"/)[1]
    assert.equal((await get(go, {DNT:'1'})).headers.get('location'), href)
    const location = new URL((await get(go)).headers.get('location'))
    return {...release, location}
  }
  const a = await visit(question)
  const b = await visit('Looking for a team trial?', a)
  const config = configuredHandoff(env)
  const releaseId = await readGoalReference(a.location, origin, config)
  assert.equal(releaseId, a.id)
  assert.equal(await readGoalReference(b.location, origin, config), b.id)
  assert.equal(await readGoalReference(new URL(a.location.href.replace(a.id,b.id)), origin, config), null)
  env.TROWEL_GOAL_DESTINATION = href.replace('/start','/elsewhere')
  assert.equal((await get('/go/'+b.revision)).headers.get('location'), href)
  const eventId = crypto.randomUUID(), timestamp = Math.floor(Date.now()/1000)
  const signature = mac(['trowel.goal.v1',origin,releaseId,eventId,timestamp])
  for (let i=0;i<2;i++) {
    const response = await trowel(new Request(origin+'/api/trowel/goal', {method:'POST',
      body:JSON.stringify({releaseId,eventId,timestamp,signature})}),env)
    assert.equal(response.status,204)
  }
  // Anyone can reach these two. Neither reads on past the longest honest message, whether or not its length was told.
  for (const [path,status] of [['/api/trowel/goal',413],['/go/'+b.revision,400]]) {
    let read = 0
    const body = new ReadableStream({pull(out) { read++ < 64 ? out.enqueue(new Uint8Array(65536).fill(97)) : out.close() }})
    const response = await trowel(new Request(origin+path,{method:'POST',body,duplex:'half',
      headers:{origin,'Content-Type':'application/x-www-form-urlencoded'}}),env)
    assert.equal(response.status,status)
    assert.ok(read<8,path+' read '+read)
  }
  const report = await call('search.compare',{releaseId:b.id,previousReleaseId:a.id})
  assert.deepEqual([report.previous.counts.goals,report.current.counts.goals],[1,0])
  assert.deepEqual(report.search.reports,[])
})
