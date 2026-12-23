import { bubble, cursor, icon, question, quote, revision, site, tick, title } from './cards'
import { needs } from './needs'
import { launch } from '../shell'
import { escape, startLine } from '../../base/run-site'
import type { RunData } from '../../base/run-site'

const path='/p/bike-repair-time'
const page='go.fernside.example'+path
const chip=`<b class="chip">Revision ${revision}</b>`
const scene=(date:string,heading:string,end:string,copy:string,content:string)=>`
<section class="scene"><div class="point"><h2>${heading}<br><span>${end}</span></h2><p>${copy}</p></div>
<div class="proof"><div class="day">${date}</div>${content}</div></section>`

export function story(run:RunData){
 const command=escape(startLine(run))
 return `<div class="thread" id="example" aria-label="Fernside example">
 ${scene('Wed Dec 2','Every answer','has a source.','You or your agent answer with a passage from your own website. Trowel keeps it with its address and the time. Whether it is still right is for you to check.',`
 <div class="paper source"><div class="row"><span>${page}</span>${chip}</div>
 <strong>${title}</strong><mark>${quote}</mark><span class="press">Send request</span>
 <div class="paper citation">${icon('M9 15l6-6M10 6l2-2a6 6 0 0 1 8 8l-2 2M6 10l-2 2a6 6 0 0 0 8 8l2-2')}${site} · Captured Dec 2${cursor('Your agent')}</div></div>`)}
 ${scene('Thu Dec 3','Live means','read back.','After you publish, Trowel opens the page at its address and compares it with your version. If an old one still shows, it says Unverified.',`
 <div class="phone"><div>${page}</div><strong>${title}</strong><p>${quote}</p>
 <div class="ask"><b>Email address</b><i></i><b>What would you like to know? <small>(optional)</small></b><i class="tall"></i>
 <b>Telephone <small>(optional)</small></b><i></i>
 <span class="agree"><i></i>I agree to be contacted about this request.</span><span class="agree"><i></i>Send me marketing emails.</span><span class="send">Send request <span aria-hidden="true">→</span></span></div>
 <div class="paper verified">${tick}Verified live · live page read back${cursor('Trowel')}</div></div>`)}
 ${scene('Fri Dec 4','See who asked,','and what.','People leave an email address and, if you want, a question and a telephone number. With a mail service set up, you get a mail with a link as soon as a request arrives. It leaves out who asked and what they wrote. You write the answer in Trowel, read the whole mail and send it, once. Trowel keeps each contact for 30 days at most. When somebody asks you not to write, mark it there. Your agent can tell your other tools, and bring here whoever told one of those.',`
 <div class="paper request"><div class="row">${bubble}<b>Newest requests</b></div>
 <strong>robin@example.net</strong><small>${path} · Fri Dec 4</small>
 <blockquote>${question}</blockquote><p>Telephone <b>01632 960 118</b></p>
 <span class="chip">Open. No answer has gone out from here.${cursor('You')}</span></div>`)}
 ${scene('Mon Dec 14','Counted,','not claimed.','Views and requests for each page, counted from zero each time you publish. Crawlers are left out where they show it, and so are people who ask not to be measured. A count never tells you why.',`
 <div class="paper count"><div class="row">Current release <span>Revision ${revision}</span></div>
 <div>Page views<p><strong>1,206</strong></p></div>
 <div>Form receipts<p><strong>29</strong>${cursor('Trowel')}</p></div></div>`)}
 ${scene('Tue Dec 15','Let your agent','do the work.','Have Claude Code or Codex? Make a key for it, for 7, 30 or 90 days. It can bring in a whole search report, write and publish pages, and test two versions with visitors who agree. Under Agent access, set Running services to Ask first, and publishing waits for your yes.',`
 <div class="paper approval"><div class="row"><b>Publish a page</b><span class="chip waiting">Waiting for your decision</span></div>
 <small>Claude Code for Owner</small><p>Heading “${title}”<br>Button leads to the inquiry form on the page</p>
 <div class="row"><span class="press">Approve${cursor('You')}</span><span class="press quiet">Decline</span></div></div>`)}
 <section class="move"><img src="/brand/mark.svg" alt="" width="154" height="220">
 <div><div class="paper import"><b class="row">${icon('M12 3v12M6 9l6 6 6-6M3 15v6h18v-6')}Review import · Lead CSV</b>
 <div class="row"><span class="chip">2,318 rows</span><span class="chip">2,301 eligible</span><span class="chip">12 duplicates</span><span class="chip">5 rejected</span></div></div>
 <div class="terminal"><code>${command.split(' ').map(part=>'<span>'+part+'</span>').join(' ')}</code><button data-copy="${command}" type="button" aria-live="polite">Copy</button></div></div></section>
 </div>
 <section class="close"><h2>Bring your leads <span>home.</span></h2><p>Your agent brings old leads, page texts and results from Unbounce, Leadpages or Instapage. Lead files you can bring in yourself. The pages are built new here. If you leave, the contacts Trowel still holds go with you in one file.</p>
 <div class="go">${launch}<a href="/docs/move-in">How moving in works</a></div></section>
 ${needs}
 <p class="note">Fernside is an invented company.</p>`
}
