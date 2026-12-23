// The public product page may tidy a screen, but it may not show what the tool does not have.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import surface from '../agent-surface.json' with { type: 'json' }
import { ownKeys } from '../src/trowel/agent/own-keys.ts'
import { commands as move } from '../src/trowel/move/index.ts'
import { renderPage } from '../src/trowel/pages/render.ts'
import { suggested } from '../src/trowel/leads/asks.ts'

const text = path => readFile(new URL('../' + path, import.meta.url), 'utf8')
const home = (await Promise.all(['index', 'cards', 'story', 'needs'].map(name => text('src/site/home/' + name + '.ts')))).join('\n')
const claims = label => assert.ok(home.includes(label), 'The page no longer shows: ' + label)

test('each label in a picture stands on the screen it comes from', async () => {
  for (const [path, labels] of Object.entries({
    'src/trowel/view.ts': ['Answers', 'Search query', 'Impressions', 'Search clicks', 'State', 'Verified live'],
    'src/trowel/review.ts': ['Captured'],
    'src/trowel/release-view.ts': ['Verified live', 'live page read back', 'Current release', 'Page views', 'Form receipts', 'Unverified'],
    'src/trowel/utilities.ts': ['Newest requests', 'Review import', 'Lead CSV', 'rows', 'eligible', 'duplicates', 'rejected'],
    'src/trowel/lead-view.ts': ['Telephone <b>'],
    'src/trowel/leads/reply/standing.ts': ['Open. No answer has gone out from here.'],
    'src/modules/agent-door/page-words.ts': ['Ask first', 'Running services', 'Waiting for your decision'],
    'src/trowel/shell.ts': ['Agent access'],
  })) {
    const screen = await text(path)
    for (const label of labels) {
      claims(label)
      assert.ok(screen.includes(label), path + ' does not show: ' + label)
    }
  }
})

test('the page in the phone has the fields and the button of a published page', () => {
  const html = renderPage({ id: 'example', slug: 'bike-repair-time', form: { ...suggested }, brief: { cta: 'Send request', href: 'lead' },
    copy: { title: 'T', heading: 'H', answer: 'A', description: 'D', indexed: true } }, 'https://go.example.com')
  for (const label of ['Email address', suggested.question, 'Telephone', '(optional)', 'I agree to be contacted about this request.',
    'Send me marketing emails.', 'Send request']) {
    claims(label)
    assert.ok(html.includes(label), label)
  }
  assert.doesNotMatch(html, /<img/)
})

test('what the page says of an agent is in the key an owner can make', () => {
  const tools = surface.tools.filter(tool => [...ownKeys.look, ...ownKeys.work].includes(tool.scope)).map(tool => tool.name)
  for (const name of ['search.report_import', 'change.propose', 'release.publish', 'experiment.start', 'page.import_apply']) assert.ok(tools.includes('trowel.' + name), name)
  assert.ok(move['page.import_plan'])
})

test('what no agent and no screen can do is not promised', () => {
  // When one of these is mounted, the page may say so again.
  // One page of a proven website can be checked. Nothing crawls a website.
  for (const prefix of ['site.register', 'site.verify', 'site.crawl', 'answer.', 'provider.', 'change.handoff']) {
    assert.ok(!surface.tools.some(tool => tool.name.startsWith('trowel.' + prefix)), prefix)
  }
  assert.doesNotMatch(home, /\bPR #|pull request|AI answer|re-crawled|redirect loop|Semrush|Ahrefs|trial/i)
})
