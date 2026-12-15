import { cursor, icon, merge, quote, title } from './cards'
import { launch } from '../shell'
import { escape, startLine } from '../../base/run-site'
import type { RunData } from '../../base/run-site'

const page='keelsonhq.com/p/soc2-for-startups'
const trial='<span class="trial">Learn more</span>'
const scene=(date:string,heading:string,end:string,copy:string,content:string)=>`
<section class="scene"><div class="point"><h2>${heading}<br><span>${end}</span></h2><p>${copy}</p></div>
<div class="proof"><div class="day">${date}</div>${content}</div></section>`

export function story(run:RunData){
 const command=escape(startLine(run))
 return `<div class="thread" id="example" aria-label="Keelson example">
 ${scene('Wed Dec 2','Every claim','has a source.','Each claim quotes your own site, with when it was captured.',`
 <div class="paper source"><div class="row"><span>${page}</span><b class="chip">r4</b></div>
 <strong>${title}</strong><mark>${quote}</mark>${trial}
 <div class="paper citation">${icon('M9 15l6-6M10 6l2-2a6 6 0 0 1 8 8l-2 2M6 10l-2 2a6 6 0 0 0 8 8l2-2')}keelsonhq.com/pricing · captured 9:14 AM${cursor}</div></div>`)}
 ${scene('Thu Dec 3, 10:02 AM','Live means','read back.','Trowel opens the public page after publishing. Old revision still served? It stays unverified.',`
 <div class="phone"><div>${page}</div><strong>${title}</strong><p>${quote}</p>${trial}
 <div class="paper verified">${icon('M3 12l6 6L21 5')}Verified live · r4 · digest matches${cursor}</div></div>`)}
 ${scene('Tue Dec 8','Fix the site','you already have.','No move needed. Keelson’s team fixes the loop in a pull request, then checks the live response.',`
 <div class="paper fix"><div>/pricing → 301 → /pricing <span class="chip warning">Redirect loop</span></div>
 <div>/pricing → <b>200 OK${cursor}</b> <span class="chip">Resolved</span></div>
 <small class="row">${merge} PR #212 merged</small></div>`)}
 ${scene('Mon Dec 14','Counted,','not claimed.','Keelson recorded trial starts for two versions of one URL. The counts alone can’t tell you why they differ.',`
 <div class="paper count"><div class="row">Example campaign <span>Dec 3–14</span></div>
 <div><b class="chip">r3</b><p><strong>29</strong> trials</p>1,206 visits</div>
 <div><b class="chip">r4</b><p><strong>47</strong> trials${cursor}</p>1,198 visits</div></div>`)}
 <section class="move"><img src="/brand/mark.svg" alt="" width="154" height="220">
 <div><div class="paper import"><b class="row">${icon('M12 3v12M6 9l6 6 6-6M3 15v6h18v-6')}Keelson · Unbounce exports</b>
 <div class="row"><span class="chip">14 pages</span><span class="chip">3 variants</span><span class="chip">2,318 leads</span></div></div>
 <div class="terminal"><code>${command.split(' ').map(part=>'<span>'+part+'</span>').join(' ')}</code><button data-copy="${command}" type="button" aria-live="polite">Copy</button></div></div></section>
 </div>
 <section class="close"><h2>Bring your pages <span>home.</span></h2><p>100% free and open source. Run it yourself.</p>
 <div class="go">${launch}<a href="/docs">Read the docs</a></div></section>
 <p class="note">Keelson is an example company.</p>`
}
