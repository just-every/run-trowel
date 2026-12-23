import { attrs, scanMarkup } from './sites/markup.ts'
import { digest } from './revisions.ts'

// Inspect the stored document, without resolving its link against the preview
// location or consulting the proposed page address.
export async function inspectProof(saved:{html:string,digest:string}) {
  const {html}=saved
  if (!html || await digest(html)!==saved.digest) return
  let head=false, closed=false, complete=false
  const targets:string[]=[]
  const parsed=scanMarkup(html,true,tag=>{
    if (tag.name==='head') {
      if (tag.closing && head) closed=true
      head=!tag.closing
    }
    if (tag.name==='html' && tag.closing) complete=true
    if (head && tag.name==='link' && !tag.closing) {
      const values=attrs(tag.attributes)
      if (values.get('rel')?.toLowerCase().split(/\s+/).includes('canonical')) {
        targets.push(values.get('href') ?? '')
      }
    }
  })
  if (!parsed || !closed || !complete || targets.length>1) return
  if (!targets.length) return null
  const target=targets[0]!
  if (target.trim()) return target
}

// The preview is opaque by design. Measure only inert layout from the saved
// document in a temporary scriptless viewport. Never grant access to the proof.
export const fitProof = `
const frame=document.querySelector('iframe')
const source=document.createElement('template')
source.innerHTML=document.querySelector('#layout').textContent
const main=source.content.querySelector('main')
const style=source.content.querySelector('style')
if (main && style) {
  const ruler=document.createElement('iframe')
  ruler.setAttribute('sandbox','allow-same-origin')
  ruler.inert=true
  ruler.style.cssText='position:fixed;visibility:hidden;border:0;top:0;left:0;height:1px'
  let width
  const size=()=>{
    if (width===frame.clientWidth) return
    width=frame.clientWidth
    ruler.style.width=width+'px'
    document.body.append(ruler)
    const doc=ruler.contentDocument
    doc.head.append(style.cloneNode(true))
    doc.body.append(main.cloneNode(true))
    frame.style.height=Math.ceil(doc.body.getBoundingClientRect().height)+'px'
    ruler.remove()
  }
  for (const node of [main,...main.querySelectorAll('*')]) {
    if (!['MAIN','DIV','H1','P','A','SPAN','FORM','LABEL','INPUT','TEXTAREA','SMALL','STRONG','BUTTON'].includes(node.tagName)) node.remove()
    for (const attr of [...node.attributes]) if (!['class','type','rows'].includes(attr.name)) node.removeAttribute(attr.name)
  }
  new ResizeObserver(size).observe(frame)
  size()
}
`
