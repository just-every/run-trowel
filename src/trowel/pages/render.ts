import { notice } from '../leads/form.ts'
import branding from '../../branding.json' with { type: 'json' }
import type { Revision } from '../model.ts'
import { labelled, type Labels } from '../outcomes/labels.ts'
import { linkQuestions } from './questions.ts'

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

/** The opening tag of a page's link, with the labels its visitor arrived with. */
export function actionLink(id: string, labels: Labels = {}) {
  return `<a class="cta" href="${escape(labelled('/go/' + id, labels))}">`
}

function visitorAction(id:string,cta:string,form:boolean,receiver?:string) {
  const label = escape(cta) + ' <span aria-hidden="true">→</span>'
  return form ? `
    <div class="action">
      <form method="post" action="/lead/${id}">
        <label class="email">Email address
          <input type="email" name="email" autocomplete="email" required aria-describedby="lead-notice">
        </label>
        <p class="notice" id="lead-notice">${notice}</p>
        <label class="choice"><input type="checkbox" name="consent" value="on" required>
          <span>I agree to be contacted about this request.</span>
        </label>
        <label class="choice"><input type="checkbox" name="marketing" value="on">
          <span>Send me marketing emails.</span>
        </label>
        ${receiver ? `<label class="choice"><input type="checkbox" name="handoff" value="on">
          <span>Share my email and marketing choice with ${escape(receiver)} to handle this request. Sharing is optional.</span>
        </label>
        ` : ''}<button class="cta" type="submit">${label}</button>
      </form>
    </div>` : `
    <div class="action action--link">
      ${actionLink(id)}${label}</a>
    </div>`
}

// No user HTML or operative destination enters this scriptless frame.
// The editor only updates text nodes and which of the two actions is visible.
export function visitorPreview() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <style>${styles}body{min-height:0}[hidden]{display:none!important}</style></head>
  <body><main inert><div class="message"><h1></h1><p class="answer"></p></div>
  ${visitorAction('','Send request',true)}${visitorAction('','Learn more',false)}</main></body></html>`
}

export function renderPage(revision: Revision, origin: string): string {
  const { copy, brief } = revision
  const canonical = new URL('/p/' + encodeURIComponent(revision.slug), origin)
  const id = escape(encodeURIComponent(revision.id))
  const action = visitorAction(id,brief.cta,brief.href==='lead',revision.requestReceiver)
  const offer = revision.support ? `<p class="offer"><strong>${escape(brief.offer)}</strong></p>\n      ` : ''

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(copy.title)}</title>
  <meta name="description" content="${escape(copy.description)}">
  <meta name="robots" content="${copy.indexed ? 'index, follow' : 'noindex, follow'}">
  <link rel="canonical" href="${escape(canonical.href)}">
  <style>${styles}</style>
</head>
<body>
  <main${revision.omitGoalReference ? ' data-goal-reference="off"' : ''}>
    <div class="message">
      <h1>${escape(copy.heading)}</h1>
      ${offer}<p class="answer">${linkQuestions(escape(copy.answer), canonical.href)}</p>
    </div>${action}
  </main>
</body>
</html>`
}
