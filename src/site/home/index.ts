import { iconHead } from '../../base/icon-head'
import { checkIdentity, type EditionIdentity } from '../../base/identity'
import { checkRunData, escape, type RunData } from '../../base/run-site'
import { story } from './story'
import { styles } from './styles'

const headline = 'Turn a search into a landing page'
const description = 'Build a landing page from a search report and a quote from your site. Preview it privately, check the live page and review recorded clicks or requests.'

const preview = `
  <section id="preview">
    <h1>Turn a search into <span class="ending">a landing page</span></h1>
    <p class="intro">
      <span class="wide">Use the words visitors searched for. Answer with an exact quote from your site.</span>
      <span class="narrow">Answer a visitor’s question with a quote from your site.</span>
    </p>
    <figure class="preview" aria-label="Example of a private workshop page in Trowel">
      <span class="badge">Private preview</span>
      <div class="question">beginner pottery wheel lessons?</div>
      <p><span class="line">The Saturday wheel</span> <span class="line">workshop includes a</span> demonstration and <mark>two hours</mark> <span class="ending">of guided practice.</span></p>
      <span class="learn">Learn more</span>
    </figure>
  </section>`

export function homeHtml(identity: EditionIdentity, run: RunData, hasContract: boolean): string {
  const { mark, fonts } = checkIdentity(identity)
  const repository = escape(checkRunData(run).repository)
  const name = escape(run.name)
  const brand = `<img width="32" height="32" src="${escape(mark)}" alt="">${name}`
  const source = `<a href="${repository}">GitHub</a>`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name} · ${headline}</title>
  <meta name="description" content="${description}">
  ${iconHead}
  ${fonts ? `<link rel="stylesheet" href="${escape(fonts)}">` : ''}
  <style>${styles}</style>
</head>
<body>
  <header>
    <a href="/" class="brand">${brand}</a>
    <nav aria-label="Primary">
      <a href="${repository}/blob/v0.1.3/README.md">Docs</a>
      ${source}
      <a class="run" href="/run">Run ${name}</a>
    </nav>
  </header>
  <main>${preview}${story}</main>
  <footer>
    <span class="brand">${brand}</span>
    <nav aria-label="Footer">
      ${hasContract ? '<a href="/contract">Roadmap</a>' : ''}
      ${source}
    </nav>
  </footer>
</body>
</html>`
}
