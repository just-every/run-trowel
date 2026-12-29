import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, origin, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'

export const { trowel } = await import('../src/trowel/http.ts')
export const href = 'https://signup.example.org/start'
const assertion = 'Try the team plan for 14 days.'
const fact = { source: 'https://studio.example.org/plans', capturedAt: '2026-01-01T00:00:00Z', assertion }

export async function pages(t) {
  const { adopt, tool, get, env, sql, cookie } = await installation(t, () => nativeCommands)
  const renew = () => adopt(autonomousPolicy())
  await renew()
  // Only verification fetches cross the network boundary.
  t.mock.method(globalThis, 'fetch', (url, init) => trowel(new Request(url, init), env))
  const call = async (name, args, auth) => done(await tool(name, args, auth))
  const write = (name, args) => call(name, { ...args, idempotency_key: randomUUID() })
  const { id: observationId } = await write('change.observe_site', { companySite: fact.source, question: 'A team trial?', fact })
  async function publish(heading, prior, { slug = 'trial', goal = 'Trial signup', form = false } = {}) {
    const { revision } = await write('change.propose', { observationId, slug, previous: prior?.revision ?? null, rationale: 'Test the question',
      brief: { audience: 'Teams', channel: 'Site', offer: assertion, goal, cta: form ? 'Send request' : 'Learn more', href: form ? 'lead' : href, fact },
      copy: { title: heading, heading, answer: assertion, description: assertion, indexed: false } })
    const release = await write('release.publish', { revisionId: revision.id, expected: prior?.id ?? null, operation: revision.id })
    assert.equal((await write('release.verify', { releaseId: release.id })).outcome, 'verified')
    return release
  }
  async function confirm(releaseId, eventId = randomUUID()) {
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', env.TROWEL_GOAL_SECRET).update(JSON.stringify(['trowel.goal.v1', origin, releaseId, eventId, timestamp])).digest('hex')
    assert.equal((await trowel(new Request(origin + '/api/trowel/goal', { method: 'POST', body: JSON.stringify({ releaseId, eventId, timestamp, signature }) }), env)).status, 204)
  }
  const screen = async (path, status = 200) => {
    const response = await get(path, { cookie })
    assert.equal(response.status, status)
    return response.text()
  }
  return { env, sql, call, write, publish, confirm, screen, get, renew }
}
