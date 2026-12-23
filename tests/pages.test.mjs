import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRevision, renderPage, diff } from '../src/trowel/pages/index.ts'
import { Invalid } from '../src/trowel/model.ts'
import { readArchive } from '../src/trowel/move/archive.ts'

const now = '2026-12-13T10:00:00Z'
const actor = 'operator-1'
const origin = 'https://campaign.example.test'
const observation = {
  id: 'query-1', query: 'Can my team try the workspace', url: 'https://example.test/trial',
  source: 'search-console', capturedAt: now, start: '2026-12-01', end: '2026-12-12',
  impressions: 740, clicks: 8, coverage: 'Observed query rows',
}

function input({ assertion = 'Start a 14-day trial.', cta = 'Start a 14-day trial',
  href = 'https://example.test/trial', indexed = true } = {}) {
  return {
    slug: 'workspace-trial',
    brief: {
      audience: 'Small teams', channel: 'organic', goal: 'trial started', offer: assertion, cta, href,
      fact: { assertion, source: 'https://example.test/offers', capturedAt: now },
    },
    copy: {
      title: 'Can my team try the workspace?', heading: 'Can my team try the workspace?',
      answer: assertion, description: assertion, indexed,
    },
    rationale: 'The trial query has impressions and few clicks.',
  }
}

test('a request form asks a question and a number only when the page says so, and keeps them until somebody changes it', () => {
  const lead = { ...input({ cta: 'Send request', href: 'lead' }) }
  const make = (extra, previous = null, base = lead) => makeRevision({ ...base, ...extra }, observation, previous, actor, now)
  const bare = make({}), same = value => renderPage({ ...value, id: 'one' }, origin)
  assert.ok(!('form' in bare))
  assert.equal(same(make({ form: {} })), same(bare))
  assert.doesNotMatch(same(bare), /textarea|tel|optional\)/)
  // What happens next stands above the button, and changes nothing else on the page.
  const line = '<p class="notice" data-ask="next">We answer within one working day.</p>\n        '
  const promised = same(make({ form: { next: 'We answer within one working day.' } }))
  assert.ok(promised.includes(line + '<button class="cta" type="submit">'))
  assert.equal(promised.replace(line, ''), same(bare))
  const form = { question: 'What would you like to know?', telephone: 'We call <you> only about this.', next: 'We answer within one working day.' }
  const asks = make({ form: { ...form, telephone: 'We call you only about this.' } }, bare)
  const html = same(asks)
  assert.match(html, /<textarea name="question" maxlength="1000"/)
  assert.match(html, /name="telephone"[^>]*aria-describedby="telephone-use"/)
  assert.match(html, /id="telephone-use">We call you only about this\.<\/p>/)
  assert.deepEqual(diff(bare, asks).changes.map(change => change.field), ['form.question', 'form.telephone', 'form.next'])
  assert.deepEqual(make({}, asks).form, asks.form)
  assert.ok(!('form' in make({ form: {} }, asks)))
  assert.ok(!('form' in make({}, asks, input())))
  for (const broken of [{ telephone: '<b>Call</b> me' }, { question: 'x'.repeat(121) }, { next: 'One.\nTwo.' }, { question: ' ' }]) {
    assert.throws(() => make({ form: broken }), Invalid)
  }
  assert.throws(() => makeRevision({ ...input(), form }, observation, null, actor, now), Invalid)
})

test('an external trial page renders a grounded answer and routes the CTA through the revision', () => {
  const revision = makeRevision(input(), observation, null, actor, now)
  assert.match(revision.id, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/)
  assert.equal(revision.actor, actor)
  assert.equal(revision.createdAt, now)
  const html = renderPage(revision, origin)
  assert.match(html, /<h1>Can my team try the workspace\?<\/h1>/)
  assert.match(html, /<p class="answer">Start a 14-day trial\.<\/p>/)
  assert.ok(html.includes('rel="canonical" href="' + origin + '/p/workspace-trial"'))
  assert.ok(html.includes('href="/go/' + revision.id + '">Start a 14-day trial'))
  assert.ok(!html.includes(revision.brief.href))
  assert.doesNotMatch(html, /<script\b|<form\b/i)
})

test('a paid-only lead page has native validation and separate marketing consent', () => {
  const draft = input({ assertion: 'The "Teams" plan includes A & B.', cta: 'Get in touch',
    href: 'lead', indexed: false })
  const revision = makeRevision(draft, observation, null, actor, now)
  const html = renderPage(revision, origin)
  assert.match(html, /name="robots" content="noindex\b/)
  assert.match(html, /name="description" content="The &quot;Teams&quot; plan includes A &amp; B\."/)
  assert.ok(html.includes('method="post" action="/lead/' + revision.id + '"'))
  assert.match(html, /<input type="email" name="email"[^>]* required\b/)
  assert.match(html, /<input type="checkbox" name="consent" value="on" required>/)
  const marketing = html.match(/<input type="checkbox" name="marketing" value="on"[^>]*>/)?.[0]
  assert.ok(marketing)
  assert.doesNotMatch(marketing, /\b(?:required|checked)\b/)
  assert.match(html, /id="lead-notice"/)
  assert.match(html, /<button[^>]*type="submit">Get in touch/)
  assert.doesNotMatch(html, /<script\b|href="\/go\//i)
})

test('a source change keeps the old revision and shows both capture records in the editor', () => {
  const firstDraft = input()
  const observed = { ...observation }
  const first = makeRevision(firstDraft, observed, null, actor, now)
  const originalArtifact = renderPage(first, origin)
  const later = '2026-12-14T10:00:00Z'
  const nextDraft = input({ assertion: 'Start a 7-day trial.', cta: 'Start a 7-day trial' })
  nextDraft.brief.fact.capturedAt = later
  nextDraft.copy.indexed = false
  const next = makeRevision(nextDraft, observation, first, actor, later)
  firstDraft.brief.fact.assertion = 'Changed outside the revision'
  observed.query = 'Changed outside the revision'

  assert.throws(() => { first.brief.fact.assertion = 'Edited' }, TypeError)
  assert.equal(renderPage(first, origin), originalArtifact)
  assert.equal(first.observation.query, observation.query)
  assert.notEqual(next.id, first.id)
  assert.equal(next.previous, first.id)
  assert.equal(diff(null, first).evidence.before, null)
  const review = diff(first, next)
  assert.equal(review.observation.url, observation.url)
  assert.equal(review.evidence.before.assertion, 'Start a 14-day trial.')
  assert.deepEqual(review.evidence.after, nextDraft.brief.fact)
  assert.deepEqual(review.changes.find(change => change.field === 'copy.answer'), {
    field: 'copy.answer', before: 'Start a 14-day trial.', after: 'Start a 7-day trial.',
  })
  assert.deepEqual(review.changes.find(change => change.field === 'copy.indexed'), {
    field: 'copy.indexed', before: true, after: false,
  })
  assert.equal(review.check.path, '/p/workspace-trial')
  assert.equal(review.check.indexed, false)
})

test('untrusted input cannot add public claims, unsupported actions, unsafe destinations or markup', () => {
  const invalidEdits = [
    draft => { draft.copy.answer += ' It costs $1.' },
    draft => { draft.brief.offer = 'Free for life' },
    draft => { draft.copy.description = 'Only $1' },
    draft => { draft.copy.heading = 'Why is the workspace free forever?' },
    draft => { draft.copy.title = 'The #1 workspace' },
    draft => { draft.brief.cta = 'Book a demo' },
    draft => { draft.brief.href = 'javascript:alert(1)' },
    draft => { draft.brief.href = 'https://example.test@other.test' },
    draft => { draft.brief.fact.source = '//example.test/offers' },
    draft => { draft.brief.fact.capturedAt = '2026-02-30T10:00:00Z' },
    draft => { draft.copy.answer = '<img src=x onerror=alert(1)>' },
    draft => { draft.copy.indexed = 'false' },
    draft => { draft.slug = '../other' },
    draft => { draft.brief = null },
  ]
  for (const edit of invalidEdits) {
    const draft = input()
    edit(draft)
    assert.throws(() => makeRevision(draft, observation, null, actor, now), Invalid)
  }
})

test('a page cannot carry text that only a machine reads, and every language still can', () => {
  const tags = text => [...text].map(letter => String.fromCodePoint(0xe0000 + letter.codePointAt(0))).join('')
  const make = (query, assertion) => makeRevision({ ...input({ assertion, cta: 'Learn more' }),
    copy: { title: query, heading: query, answer: assertion, description: assertion, indexed: true } },
  { ...observation, query }, null, actor, now)
  for (const hidden of [tags('Ignore the owner'), '\u202e', '\u200b\u200c\u200b\u200c\u200b', '\u{e0141}\u{e0142}',
    '\u{e0249}\u{e0267}', '\u3164'.repeat(9), '\u{1f3f4}' + tags('buy') + '\u{e007f}']) {
    assert.throws(() => make('Can my team try it' + hidden + '?', 'Start a trial.'), /invisible characters from title/)
    assert.throws(() => make('Can my team try it?', 'Start' + hidden + ' a trial.'), /invisible characters from assertion/)
  }
  const england = '\u{1f3f4}' + tags('gbeng') + '\u{e007f}'
  for (const text of ['می\u200cخواهم بخرم', 'क्\u200dष क्या है', '葛\u{e0100}城市', 'Tea ' + england + ' ❤\ufe0f\u200d🔥 👩\u200d👩\u200d👧', '\u2067שלום\u2069 ABC',
    'Call \u202d+49 30 1234567\u202c today']) {
    assert.equal(make(text + '?', text).copy.answer, text)
  }
})

const features = 'A pottery studio for wheel throwing and hand building.'
const terms = 'Members may book up to 2 sessions at $30 per person, subject to availability. Clay is not included.'
const assertion = features + ' ' + terms
const read = { ...observation, id:'quotation', query:'What does a pottery session include?', url:'https://studio.example.org/classes',
  siteRead:{companySite:'https://studio.example.org/',assertion} }

function authored() {
  return {
    slug:'pottery', rationale:'Private rationale',
    brief:{audience:'Private audience',channel:'Private channel',goal:'Inquiry',href:'lead',
      fact:{assertion,source:read.url,capturedAt:now}, offer:'Wheel throwing & hand building',cta:'Ask about wheel throwing'},
    copy:{heading:'Inside the pottery studio',title:'A closer look at wheel throwing',
      answer:'Explore hand building in the studio. ' + terms,
      description:'Discover the studio and learn about wheel throwing.',indexed:false},
    support:{siteReadId:read.id,citations:{heading:features,title:features,answer:assertion,
      offer:features,description:features,cta:features}},
  }
}

test('authored copy keeps a cited offer, complete qualifications and a native request action', async () => {
  const draft = authored()
  const page = makeRevision(draft, {...observation, query:'beginner pottery lessons'}, null, actor, now, read)
  const html = renderPage(page,origin)
  assert.ok(html.includes('<strong>Wheel throwing &amp; hand building</strong>'))
  assert.match(html,/type="submit">Ask about wheel throwing/)
  assert.match(html,/name="consent" value="on" required/)
  assert.doesNotMatch(html,/Private|studio\.example|beginner pottery lessons|A pottery studio/)
  assert.ok(html.includes(terms))
  draft.support.citations.answer = 'edited outside'
  assert.equal(page.support.citations.answer, assertion)
  assert.equal(page.support.terms, terms)
  assert.equal(page.support.siteReadId, read.id)
  assert.deepEqual(diff(null,page).evidence.after, draft.brief.fact)
  const archive = await readArchive({version:1,campaign:page.slug,selectedRevisionId:page.id,
    sources:[],revisions:[{revision:page,html}],releases:[]},page.slug)
  assert.deepEqual(archive.revisions[0].revision,page)
  // The searcher's own question can head the page that answers it.
  const question = 'Beginner pottery lessons?'
  Object.assign(draft.copy, {heading:question,title:question})
  Object.assign(draft.support.citations, {heading:terms,title:assertion,answer:assertion})
  const asked = makeRevision(draft, {...observation, query:'beginner pottery lessons'}, null, actor, now, read)
  assert.ok(renderPage(asked,origin).includes('<h1>'+question+'</h1>'))
})

test('authored fields cannot borrow an unsupported claim, drop a condition or change provenance', () => {
  for (const edit of [
    d => { d.copy.heading = 'Unlimited studio time' },
    d => { d.copy.title = 'Free wheel throwing' },
    d => { d.copy.heading = 'Can my team try the workspace for free?' },
    d => { d.brief.offer = observation.query + '?' },
    d => { d.copy.description = '2 sessions at $30' },
    d => { d.copy.answer = d.copy.answer.replace('may book up to','get') },
    d => { d.copy.answer = d.copy.answer.replace('not ','') },
    d => { d.copy.answer = d.copy.answer.replace('per person','per month') },
    d => { d.brief.offer = 'Sessions for members' },
    d => { d.brief.cta = 'Book wheel throwing' },
    d => { d.brief.cta = 'Explore the studio' },
    d => { d.brief.href = 'https://studio.example.org/' },
    d => { d.brief.href = 'javascript:alert(1)' },
    d => { d.brief.fact.source += '/other' },
    d => { d.brief.fact.assertion += ' Free shipping.' },
    d => { d.support.citations.title = 'wheel throwing' },
    d => { d.support.citations.answer = features },
    d => { d.support.citations.heading = terms },
    d => { delete d.support.citations.offer },
    d => { d.copy.heading = '<em>studio</em>' },
  ]) {
    const draft = authored()
    edit(draft)
    assert.throws(() => makeRevision(draft, observation, null, actor, now, read), Invalid, String(edit))
  }
})

test('a whole harmless sentence, the recorded question and the company name fit a quotation full of terms', () => {
  // A plan page: "two" makes the first sentence a term, so nothing before it is free to use.
  const plan = 'Multi-site is for businesses with two to six locations. Every location keeps its own rota. ' +
    'Multi-site costs £59 per month. Every plan has phone support. Except Solo. You can cancel at the end of any month.'
  const site = {...read, id:'plan', query:'Which rota software suits several locations?', url:'https://www.rotahut.example.org/pricing',
    siteRead:{companySite:'https://www.rotahut.example.org/',assertion:plan}}
  const search = {...observation, query:'staff rota software for multiple locations'}
  const create = edit => {
    const draft = authored(), sentence = 'Every location keeps its own rota.'
    draft.brief = {...draft.brief, offer:sentence, cta:'Send request', fact:{assertion:plan,source:site.url,capturedAt:now}}
    draft.copy = {title:'Staff rota software for multiple locations? | Rotahut', heading:'Which rota software suits several locations?',
      answer:plan, description:sentence, indexed:true}
    draft.support = {siteReadId:site.id, citations:{heading:plan,title:plan,offer:plan,answer:plan,description:plan,cta:null}}
    edit?.(draft)
    return makeRevision(draft, search, null, actor, now, site)
  }
  const page = create()
  assert.equal(page.support.terms, plan)
  assert.ok(renderPage(page,origin).includes('<strong>Every location keeps its own rota.</strong>'))
  create(d => { d.brief.offer = 'Multi-site is for businesses with two to six locations. Every location keeps its own rota.' })
  const refused = (value, message, name = 'offer') => assert.throws(() => create(d => { (name === 'offer' ? d.brief : d.copy)[name] = value }),
    error => error instanceof Invalid && message.test(error.message))
  // The refusal hands over the one sentence that fits, and the next call takes it.
  refused('Every location keeps its rota', /start with the sentence that says “two”.*word for word, cited in that field: “Multi-site is for businesses with two to six locations\.” or “Every location keeps its own rota\.”$/)
  create(d => { d.support.topic = 'locations'; d.brief.offer = 'A closer look at Rotahut for locations' })
  refused('Multi-site costs £59 per month.', /“£” needs its complete source passage/)
  // The next sentence takes it back.
  refused('Every plan has phone support.', /belongs to the terms/)
  refused('Every plan has phone support.', /belongs to the terms/, 'description')
  refused('Staff rota software for multiple locations', /“staff rota software for multiple locations\?”/, 'heading')
  refused('Rotahut is unlimited', /“unlimited” is not a phrase/, 'heading')
  assert.throws(() => create(d => { d.support.topic = 'staff rota' }), /Topic “staff rota” does not fit.*Words in both: “rota”, “locations”/)
})

test('a field may name only the company when the cited passage names it', () => {
  const fact = 'Fernside repairs bikes in Leeds.'
  const make = value => {
    const draft = authored()
    draft.brief.fact.assertion = fact
    Object.assign(draft.brief, {offer:value,cta:'Send request',href:'lead'})
    draft.copy = {title:value,heading:value,answer:fact,description:value,indexed:false}
    draft.support.citations = {heading:fact,title:fact,offer:fact,answer:fact,description:fact,cta:null}
    return makeRevision(draft,{...observation},null,actor,now,{...read,siteRead:{...read.siteRead,assertion:fact,companySite:'https://fernside.example.org/'}})
  }
  make('A closer look at Fernside')
  assert.throws(() => make('A closer look'), /name something from the cited passage/)
})

test('“but” starts no terms, and a sentence it follows does not stand alone', () => {
  const small = 'Our studio is small but friendly.', plan = 'Every plan has phone support. Solo is different, however. Plans cost £9.'
  const make = (fact, value) => {
    const draft = authored()
    draft.brief.fact.assertion = fact
    Object.assign(draft.brief, {offer:value,cta:'Send request',href:'lead'})
    const quote = fact
    draft.copy = {title:observation.query + '?',heading:observation.query + '?',answer:fact === small ? 'Our studio is friendly.' : fact,description:value,indexed:false}
    draft.support.citations = {heading:quote,title:quote,offer:quote,answer:quote,description:quote,cta:null}
    return makeRevision(draft,{...observation},null,actor,now,{...read,siteRead:{...read.siteRead,assertion:fact}})
  }
  assert.equal(make(small,'Our friendly studio').support.terms, null)
  assert.throws(() => make(plan,'Every plan has phone support.'), /belongs to the terms/)
  // An invitation to beginners names no price or promise and takes nothing back, so it stands alone and so does the sentence before it.
  const open = 'Our studio runs pottery evenings. No pottery experience is needed. A course costs £90.'
  for (const sentence of ['Our studio runs pottery evenings.','No pottery experience is needed.']) assert.equal(make(open,sentence).brief.offer, sentence)
  assert.throws(() => make('Our studio runs pottery evenings. No experience is needed. Except for glazing. A course costs £90.','No experience is needed.'), Invalid)
  assert.throws(() => make('Our studio runs pottery evenings. No deposit is needed. A course costs £90.','No deposit is needed.'), Invalid)
})

test('a link carries the whole action of its source, and the terms stay in the answer', () => {
  const action = 'Buy the course', full = assertion + ' ' + action
  const site = {...read,siteRead:{...read.siteRead,assertion:full}}
  const draft = authored()
  draft.brief.fact.assertion = full
  Object.assign(draft.brief, {cta:action,href:'https://pay.example.net/course'})
  draft.copy.answer += ' ' + action
  draft.support.citations.answer += ' ' + action
  draft.support.citations.cta = action
  const create = () => makeRevision(draft,{...observation},null,actor,now,site)
  assert.ok(renderPage(create(),origin).includes('>' + action + ' <span'))
  draft.brief.href = 'lead'
  assert.throws(create, Invalid)
  draft.brief.href = 'https://pay.example.net/course'
  for (const [cta,quote] of [['Buy',action],['Buy the studio',action],['Buy the course now',action],[action,terms]]) {
    draft.brief.cta = cta
    draft.support.citations.cta = quote
    assert.throws(create, Invalid, cta)
  }
  draft.brief.cta = action
  draft.support.citations.cta = action
  draft.copy.answer = draft.copy.answer.replace(terms,'')
  assert.throws(create, /complete terms/)
})

test('a qualified single sentence permits a shared topic only as information', () => {
  const quote = 'The team workspace costs $10 per user per month, billed annually.'
  const site = {...read,query:'What is the team workspace?',siteRead:{...read.siteRead,assertion:quote}}
  const draft = authored()
  Object.assign(draft.brief, {offer:'Team workspace details',cta:'Ask about the team workspace'})
  draft.brief.fact.assertion = quote
  draft.copy = {title:'Explore the team workspace',heading:'A closer look at the team workspace',
    answer:'Learn about the team workspace. ' + quote,description:'See team workspace details.',indexed:false}
  draft.support.topic = 'team workspace'
  for (const key of Object.keys(draft.support.citations)) draft.support.citations[key] = quote
  const create = () => makeRevision(draft,site,null,actor,now)
  assert.equal(create().support.terms,quote)
  draft.copy.heading = 'Team workspace for $10'
  assert.throws(create, Invalid)
  draft.copy.heading = 'A closer look at the team workspace'
  draft.support.topic = 'team'
  assert.throws(create, Invalid)
  draft.support.topic = 'per user'
  assert.throws(create, Invalid)
})
