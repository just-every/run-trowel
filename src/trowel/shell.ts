import { iconHead } from '../base/icon-head.ts'
import { e,hidden } from './fields.ts'
import { skip,withRevision } from './links.ts'
import { style } from './style.ts'

export function action(tool:string,label:string,args:Record<string,unknown>,secondary=false){
 return `<form action="/app/${tool}" method="post">${Object.entries(args).map(([k,v])=>hidden(k,v)).join('')}
 <button class="${secondary?'secondary':''}">${e(label)}</button></form>`
}
export function nav(brand:string,owner:boolean,active:string,revision?:string|null){
 const back=(url:string)=>e(withRevision(url,revision))
 const tabs=[['Answers',back('/app')],...(owner?[['Site checks','/app/checks'],['Requests','/app/requests']]:[]),
   ['Results','/app/results'],['Editorial drafts',back('/app/drafts')],['Agent access',back('/agents')]]
 return `${skip}<nav class="top"><a href="${back('/app')}" class="logo"><img src="/brand/trowel-mark-32.svg" width="32" height="32" alt="">
 <span>${e(brand)}<small>Search and landing pages</small></span></a>
 <div class="tabs">${tabs.map(([text,url])=>`<a href="${url}" ${text===active?'aria-current="page"':''}>${text}</a>`).join('')}</div>
 <div class="tools"><details class="more"><summary aria-label="More actions" data-tip="More actions">+</summary>
 <div>${owner?`<a href="/agents/keys">Let your own agent in</a><a href="/app/look">Colour, logo and photos</a><a href="/app/move">Move in from another tool</a><a href="/app/move?leads">Import exports</a>
 <a href="/app/releases?restore">Restore a release</a><a href="/app/releases">Retire a page</a>`:''}
 <form action="/app/signout" method="post"><button class="secondary">Sign out</button></form></div></details>
 <a class="button secondary" href="${back('/app?new')}">New page</a></div></nav>`
}
export const head=(title:string,css='')=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${e(title)}</title>${iconHead}<style>${style}${css}</style></head><body>`
export const date=(value:string)=>e(new Date(value).toISOString().slice(0,16).replace('T',' '))+' UTC'
export const rows=(pairs:Record<string,string>)=>`<dl class="rows">${Object.entries(pairs).map(([key,val])=>`<dt>${key}</dt><dd>${val}</dd>`).join('')}</dl>`
