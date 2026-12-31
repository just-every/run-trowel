import { notice } from '../leads/form.ts'
import { hidden } from '../fields.ts'
import { answerLimits, suggested, type RequestForm } from '../leads/asks.ts'
import branding from '../../branding.json' with { type: 'json' }
import type { Revision } from '../model.ts'
import { labelled, type Labels } from '../outcomes/labels.ts'
import { shownOffer } from './conditions.ts'
import { linkQuestions } from './questions.ts'
import type { Look } from '../look/store.ts'
import { hasLook, logoMark, lookStyles, photoRow } from '../look/render.ts'

// Where the signed-in owner's own screens load a picture from before anybody else can.
const privatePictures = '/app/look/picture/'

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

const styles = `
:root { --fir: ${branding.primaryColor}; --mint: #E0F1DB; --leaf: #99C94B; color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: clamp(1rem, 6vw, 5rem);
  color: var(--fir);
  background: radial-gradient(ellipse at 0 0, #f7fbf3, transparent 65%), var(--mint);
  font: 1rem / 1.5 system-ui, sans-serif;
}
main {
  width: min(100%, 72rem);
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(17rem, 2fr);
  align-items: center;
  gap: clamp(1.75rem, 7vw, 6rem);
}
h1, p, a, button { overflow-wrap: anywhere; }
h1 {
  margin: 0;
  font: 400 clamp(2.5rem, 6vw, 5.5rem) / 1.04 Georgia, serif;
  letter-spacing: -.055em;
}
.message::before {
  content: "";
  display: block;
  width: 3rem;
  height: .375rem;
  border-radius: 1rem;
  margin-bottom: clamp(1.25rem, 4vw, 3rem);
  background: var(--leaf);
}
.answer {
  max-width: 42ch;
  margin: 1.25rem 0 0;
  font-size: clamp(1.125rem, 2vw, 1.375rem);
  white-space: pre-line;
}
.answer a { color: inherit; }
.action {
  padding: clamp(1.25rem, 4vw, 2.25rem);
  border-radius: clamp(1rem, 3vw, 2rem);
  color: var(--mint);
  background: var(--fir);
  box-shadow: 0 1.25rem 3.5rem ${branding.primaryColor}25;
}
.action--link {
  display: grid;
  align-items: end;
  min-height: clamp(12rem, 30vw, 24rem);
  background:
    repeating-radial-gradient(circle at 100% 0, #99C94B66 0 1px, transparent 1px 18px),
    linear-gradient(145deg, #1e634b, var(--fir) 70%);
}
.cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .75rem;
  width: 100%;
  min-height: 3rem;
  padding: .75rem 1rem;
  border: 0;
  border-radius: .65rem;
  background: var(--leaf);
  color: var(--fir);
  font: inherit;
  font-weight: 750;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.cta:hover { background: var(--mint); }
:where(a, button, input):focus-visible { outline: .1875rem solid white; outline-offset: .25rem; }
form { display: grid; gap: .875rem; }
.email { display: grid; gap: .375rem; font-weight: 650; }
input[type="email"] {
  width: 100%;
  min-height: 3rem;
  padding: .625rem .75rem;
  border: 0;
  border-radius: .5rem;
  color: var(--fir);
  background: #f7fbf3;
  font: inherit;
}
.notice { margin: 0; font-size: .9375rem; }
.choice {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr);
  align-items: start;
  gap: .625rem;
  min-height: 1.5rem;
  cursor: pointer;
}
input[type="checkbox"] { width: 1.125rem; height: 1.125rem; margin: .1875rem 0 0; accent-color: var(--leaf); }
@media (max-width: 48rem) {
  main { grid-template-columns: minmax(0, 1fr); }
}
`

// Only on a page that asks more than the address, so that every other page keeps its exact bytes.
const askStyles = `textarea, input[type="tel"] {
  width: 100%;
  min-height: 3rem;
  padding: .625rem .75rem;
  border: 0;
  border-radius: .5rem;
  color: var(--fir);
  background: #f7fbf3;
  font: inherit;
}
textarea { min-height: 6.5rem; resize: vertical; }
textarea:focus-visible { outline: .1875rem solid white; outline-offset: .25rem; }
.asked { display: grid; gap: .375rem; }
`

function asked({question,telephone}:RequestForm) {
  return (question ? `<label class="email" data-ask="question"><span>${escape(question)} <small>(optional)</small></span>
          <textarea name="question" maxlength="${answerLimits.question}" rows="4"></textarea>
        </label>
        ` : '')+(telephone ? `<div class="asked" data-ask="telephone"><label class="email"><span>Telephone <small>(optional)</small></span>
          <input type="tel" name="telephone" autocomplete="tel" maxlength="${answerLimits.telephone}" aria-describedby="telephone-use">
        </label>
        <p class="notice" id="telephone-use">${escape(telephone)}</p></div>
        ` : '')
}

/** Only a served link knows its release. The saved artifact names the revision alone. */
export function actionLink(revisionId: string, labels: Labels = {}, releaseId?: string) {
  const path = labelled('/go/' + revisionId, labels)
  const served = releaseId ? (path.includes('?') ? '&' : '?') + 'release=' + encodeURIComponent(releaseId) : ''
  return `<a class="cta" href="${escape(path + served)}">`
}

function visitorAction(id:string,cta:string,form:boolean,receiver?:string,asks:RequestForm={},fields='') {
  const label = escape(cta) + ' <span aria-hidden="true">→</span>'
  return form ? `
    <div class="action">
      <form method="post" action="/lead/${id}">${fields}
        <label class="email">Email address
          <input type="email" name="email" autocomplete="email" required aria-describedby="lead-notice">
        </label>
        ${asked(asks)}<p class="notice" id="lead-notice">${notice}</p>
        <label class="choice"><input type="checkbox" name="consent" value="on" required>
          <span>I agree to be contacted about this request.</span>
        </label>
        <label class="choice"><input type="checkbox" name="marketing" value="on">
          <span>Send me marketing emails.</span>
        </label>
        ${receiver ? `<label class="choice"><input type="checkbox" name="handoff" value="on">
          <span>Share my email and marketing choice with ${escape(receiver)} to handle this request. Sharing is optional.</span>
        </label>
        ` : ''}${asks.next ? `<p class="notice" data-ask="next">${escape(asks.next)}</p>
        ` : ''}<button class="cta" type="submit">${label}</button>
      </form>
    </div>` : `
    <div class="action action--link">
      ${actionLink(id)}${label}</a>
    </div>`
}

// No user HTML or operative destination enters this scriptless frame.
// The editor only updates text nodes and which of the two actions is visible.
export function visitorPreview(look?: Look) {
  const seen = hasLook(look) ? look : null
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <style>${styles}${askStyles}${seen ? lookStyles(seen) : ''}body{min-height:0}[hidden]{display:none!important}</style></head>
  <body><main inert><div class="message">${seen ? logoMark(seen, privatePictures) : ''}<h1></h1><p class="answer"></p></div>
  ${visitorAction('','Send request',true,undefined,suggested)}${visitorAction('','Learn more',false)}${seen ? photoRow(seen, privatePictures) : ''}</main></body></html>`
}

// Both layouts travel with the private preview. CSS chooses the visible
// copy and each layout keeps its own reading order, even without a script.
export function draftPreview(desktop:Record<string,string>, phone:Record<string,string>) {
  const layout=(size:string,copy:Record<string,string>)=>{
    const text=(key:string)=>escape(copy[key] || '')
    const offer=`<div class="offer"><p class="answer" data-copy="claim">${text('claim')}</p>
      <p class="terms" data-copy="terms" ${copy.terms?'':'hidden'}>${text('terms')}</p></div>`
    const section=`<section ${copy.sectionTitle || copy.section?'':'hidden'}>
      <h2 data-copy="sectionTitle" ${copy.sectionTitle?'':'hidden'}>${text('sectionTitle')}</h2>
      <p data-copy="section" ${copy.section?'':'hidden'}>${text('section')}</p></section>`
    return `<div class="message ${size}"><h1 data-copy="heading">${text('heading')}</h1>
      ${copy.position==='before'?section+offer:offer+section}</div>
      <div class="action action--link ${size}"><button class="cta" type="button" disabled>
        <span data-copy="cta">${text('cta')}</span> <span aria-hidden="true">→</span></button></div>`
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>Draft preview</title><style>${styles}
  body{min-height:0} [hidden]{display:none!important}
  h2{margin:0;font-size:1.35rem;line-height:1.25;overflow-wrap:anywhere}
  section{margin-top:1.75rem} section p,.terms{margin:.5rem 0 0;white-space:pre-line;max-width:48ch}
  .cta{cursor:default;opacity:1} .cta span{min-width:0}
  @media (width > 48rem){.phone{display:none}}
  @media (width <= 48rem){.desktop{display:none}}
  </style></head><body><main>${layout('desktop',desktop)}${layout('phone',phone)}</main></body></html>`
}

/** How the company's look appears, on the screen where it is chosen. The words are examples. */
export function lookPreview(look?: Look) {
  const seen = hasLook(look) ? look : null
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <style>${styles}${seen ? lookStyles(seen) : ''}body{min-height:0}</style></head>
  <body><main inert><div class="message">${seen ? logoMark(seen, privatePictures) : ''}<h1>Your heading</h1><p class="answer">The answer from your own website stands here.</p></div>${
    visitorAction('','Send request',true)}${seen ? photoRow(seen, privatePictures) : ''}
  </main></body></html>`
}

/** A slip in the address can still be corrected while the form is open. The address itself is not repeated here. */
export const correctable = 'If you mistyped your address, go back, correct it and send the form again.'

interface Correction {
  revision: string; form: URLSearchParams; correctAfter: string; repeat: boolean
  asks?: RequestForm; receiver?: string
}

/** Back can open a fresh form. Keep this one available without echoing any answers or contact fields. */
function correctionForm({ revision, form, correctAfter, repeat, asks, receiver }: Correction) {
  const fields = ['release', 'request', 'start'].filter(name => form.has(name)).map(name => hidden(name, form.get(name))).join('')
  const action = visitorAction(revision, 'Replace my answers', true, receiver, asks, fields + hidden('correctAfter', correctAfter))
  return `<details${repeat ? ' open' : ''}>
      <summary>Change my answers</summary>
      <p>Use the same email and enter the complete answers you want us to use. A blank field clears that answer.
      We keep earlier wording with your request until it expires or is erased.</p>
      <p>Leaving a choice unticked takes it back where possible. Ticking it cannot bring back a choice you withdrew.</p>
      ${action}</details>`
}

/** What a visitor reads after sending a request, in the look of the page they came from. */
export function receivedPage(look: Look | undefined, next?: string, company = 'The company', edit?: Correction) {
  const title = edit?.repeat ? 'Check your correction' : 'Request received'
  const message = edit?.repeat
    ? '<p class="answer">We kept the answers already on file because this may be a repeat of an earlier submission.</p><p>If this was a repeat, you can close this page.</p>'
    : `<p class="answer">Thank you. ${escape(company)} received your request.</p>${next ? `
      <p class="answer">${escape(next)}</p>` : ''}
      <p>${correctable}</p>`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>${styles}${look ? lookStyles({ ...look, photos: [] }) : ''}${edit ? askStyles : ''}
    main { grid-template-columns: minmax(0, 1fr); max-width: 44rem; }
    summary { margin-top: 1.5rem; font-weight: 700; cursor: pointer; }</style>
</head>
<body>
  <main>
    <div class="message">
      ${look ? logoMark(look) : ''}<h1>${title}</h1>
      ${message}
      ${edit ? correctionForm(edit) : ''}
    </div>
  </main>
</body>
</html>`
}

export function renderPage(revision: Revision, origin: string): string {
  const { copy, brief } = revision
  const canonical = new URL('/p/' + encodeURIComponent(revision.slug), origin)
  const id = escape(encodeURIComponent(revision.id))
  const action = visitorAction(id,brief.cta,brief.href==='lead',revision.requestReceiver,revision.form)
  const offer = shownOffer(revision) ? `<p class="offer"><strong>${escape(brief.offer)}</strong></p>\n      ` : ''
  const look = hasLook(revision.look) ? revision.look : null

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(revision.tabTitle ?? copy.title)}</title>
  <meta name="description" content="${escape(copy.description)}">
  <meta name="robots" content="${copy.indexed ? 'index, follow' : 'noindex, follow'}">
  <link rel="canonical" href="${escape(canonical.href)}">
  <style>${styles}${revision.form?.question || revision.form?.telephone ? askStyles : ''}${look ? lookStyles(look) : ''}</style>
</head>
<body>
  <main${revision.omitGoalReference ? ' data-goal-reference="off"' : ''}>
    <div class="message">
      ${look ? logoMark(look) : ''}<h1>${escape(revision.ownHeading ?? copy.heading)}</h1>
      ${offer}<p class="answer">${linkQuestions(escape(copy.answer), canonical.href)}</p>
    </div>${action}${look ? photoRow(look) : ''}
  </main>
</body>
</html>`
}
