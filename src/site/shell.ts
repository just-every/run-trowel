import { escape } from '../base/run-site'
import { iconHead } from '../base/icon-head'
import { identity } from '../identity'
import run from './run.json'

const name=escape(run.name)
export const brand=`<a class="word" href="/"><img src="${escape(identity.mark)}" alt="" width="43" height="70">${name}</a>`
export const launch=`<a class="launch" href="/run">Run ${name} <span aria-hidden="true">→</span></a>`
const links=`<a href="/docs">Docs</a><a href="/contract">Contract</a><a href="${escape(run.repository)}">Source</a>`
export const header=(home=false)=>`<header class="mast">${brand}<nav aria-label="Primary">${links}${home?'':launch}</nav></header>`
export const foot=`<footer class="mast">${brand}<nav aria-label="Footer">${links}</nav></footer>`

export function documentPage(title:string,description:string,body:string,css:string,script='') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} · ${name}</title><meta name="description" content="${escape(description)}">${iconHead}
  <link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/brand/site.css"><style>:root{--rer-brand-accent:${identity.accentColor}}${css}</style>
  </head><body>${body}${script?`<script>${script}</script>`:''}</body></html>`
}
