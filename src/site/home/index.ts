import type { RunData } from '../../base/run-site'
import { documentPage, header, foot, launch } from '../shell'
import { cards } from './cards'
import { story } from './story'
import { styles } from './styles'

const line='Start from a real search and a quote from your own site. Publish the page, check what’s live and count requests.'
const clipboard=`
const copy=document.querySelector('[data-copy]')
copy.onclick=async()=>{
 try{await navigator.clipboard.writeText(copy.dataset.copy);copy.textContent='Copied'}
 catch{copy.textContent='Select text';const range=document.createRange();range.selectNodeContents(copy.previousElementSibling);const selection=getSelection();selection.removeAllRanges();selection.addRange(range)}
 setTimeout(()=>copy.textContent='Copy',2400)
}`
export function homeHtml(run:RunData){
 return documentPage('Give the search a better answer.',line,`${header(true)}
 <main><section class="hero"><div class="pitch">
 <h1>Give the search<br class="wide"> a better <span>answer.</span></h1>
 <p>${line}</p>
 <div class="alt">100% free, open source alternative to <b>Unbounce</b>, <b>Semrush</b> and <b>Ahrefs</b></div>
 <div class="go">${launch}<a href="#example">See the example</a><a href="/docs">Read the docs</a></div>
 </div>${cards}</section>${story(run)}</main>${foot}`,styles,clipboard)
}
