/// <reference types="vite/client" />
import { escape } from '../base/run-site'
import index from '../../docs/site.json'
import { documentPage, header } from './shell'

const pages=index.sections.flatMap(s=>s.pages)
const markdown=import.meta.glob('../../docs/*.md',{query:'?raw',import:'default',eager:true}) as Record<string,string>
const href=(slug:string)=>'/docs/'+slug
const inline=(text:string)=>escape(text).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>')
 .replace(/\[([^\]]+)\]\((\/[a-z0-9/-]+)\)/g,'<a href="$2">$1</a>')
const item=/^(?:-|\d+\.) /
function article(file:string){
 const text=markdown['../../docs/'+file]
 if(!text)throw Error('Missing guide '+file)
 return text.trim().split(/\n\s*\n/).map(block=>{
   if(block.startsWith('## ')){
     const title=block.slice(3),id=title.toLowerCase().replace(/[^a-z0-9]+/g,'-')
     return `<h2 id="${id}"><a href="#${id}">${escape(title)}</a></h2>`
   }
   const lines=block.split('\n')
   if(lines.every(line=>item.test(line))){
     const list=block.startsWith('- ')?'ul':'ol'
     return `<${list}>${lines.map(line=>`<li>${inline(line.replace(item,''))}</li>`).join('')}</${list}>`
   }
   return '<p>'+inline(block)+'</p>'
 }).join('')
}
const css=`
main{display:grid;grid-template-columns:260px minmax(0,1fr);gap:44px;width:min(1120px,92%);margin:48px auto 100px;color:#1c312f}
aside{padding-top:15px}aside a{display:block;padding:9px 14px;text-decoration:none;border-radius:9px}
aside b{display:block;margin:24px 14px 6px;color:#405b50;font-size:14px}
aside>a{font-weight:750;font-size:21px}
[aria-current],aside a:hover{background:linear-gradient(100deg,#cef4df,#e8fac8)}
article{padding:clamp(22px,4vw,64px);background:white;border:1px solid var(--line);box-shadow:var(--shadow);border-radius:22px;overflow-wrap:anywhere}
article h1{font-size:clamp(40px,5vw,66px);line-height:1.03;letter-spacing:-.012em;color:#0a241c;font-weight:790}
h2{margin:35px 0 10px;letter-spacing:-.025em;line-height:1.15;scroll-margin:22px}
h2 a{text-decoration:none}h2 a:hover{text-decoration:underline}
p,li{color:#354843;margin-top:14px;font-size:18px;line-height:1.65}
article ul,article ol{margin:0;padding-left:1.35em}article ul{list-style:disc}article ol{list-style:decimal}li{margin-top:9px}
article nav{display:flex;justify-content:space-between;flex-wrap:wrap;margin-top:44px;gap:14px}
.guide{display:block;text-decoration:none;margin-top:14px;padding:16px 20px;border:1px solid var(--line);border-radius:14px}
.guide:hover{background:#f1faf5}.guide b{display:block;color:var(--ink);font-size:20px}
label{display:grid;gap:6px;margin-top:24px}input{padding:12px;font:inherit;border-radius:10px;border:1px solid #698679}
[hidden]{display:none}
@media(max-width:790px){main{display:flex;flex-direction:column-reverse;gap:18px;margin:16px auto 44px}aside{padding:0}article{padding:23px 19px}p,li{font-size:17px}}
`
const filter=`const guides=[...document.querySelectorAll('.guide')]
document.querySelector('input').oninput=e=>{
 const words=e.target.value.toLowerCase().trim().split(/\\s+/)
 guides.forEach(link=>link.hidden=!words.every(word=>link.dataset.text.includes(word)))
 document.querySelector('output').textContent=guides.every(link=>link.hidden)?'No matching guide.':''
}`
export function docs(){
 const guides=pages.map(p=>({...p,html:article(p.file)}))
 const list=guides.map(p=>`<a class="guide" href="${href(p.slug)}" data-text="${escape((p.title+' '+p.summary+' '+p.html.replace(/<[^>]+>/g,' ')).toLowerCase())}"><b>${escape(p.title)}</b>${escape(p.summary)}</a>`).join('')
 return ['',...pages.map(p=>p.slug)].map((slug,i)=>{
   const entry=guides[i-1],next=guides[i],prev=guides[i-2]
   const title=entry?.title??'Trowel docs',summary=entry?.summary??'Take a search from a report to a live, checked page.'
   const nav=index.sections.map(s=>`<b>${escape(s.title)}</b>${s.pages.map(p=>`<a href="${href(p.slug)}" ${slug===p.slug?'aria-current="page"':''}>${escape(p.title)}</a>`).join('')}`).join('')
   return {path:slug?href(slug):'/docs',html:documentPage(title,summary,`${header()}<main>
    <aside><a href="/docs">All guides</a><nav aria-label="Guides">${nav}</nav></aside>
    <article><h1>${escape(title)}</h1>${entry?entry.html:`<p>${summary}</p><label>Search the guides<input type="search" placeholder="Try “quotation” or “requests”"></label><output></output>${list}`}
    ${entry?`<nav aria-label="Continue"><a href="${prev?href(prev.slug):'/docs'}">← ${escape(prev?.title??'All guides')}</a><a href="${next?href(next.slug):'/run'}">${escape(next?.title??'Run Trowel')} →</a></nav>`:''}</article></main>`,css,entry?'':filter)}
 })
}
