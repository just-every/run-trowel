// What a company needs beside Trowel, and what its pages do not have, before it starts.
const facts=[
 ['To try it','One line on your own computer, no account: macOS, Linux or Windows with WSL2, and Git. Only you can open the pages there.'],
 ['For customers to see it','Your own Cloudflare account, and a mail service with your own domain for the link you sign in with. Trowel is free, those two set their own prices. The address is one from Cloudflare until you attach your own. <a href="/docs/hosting">Put it online</a>'],
 ['Where searches come from','The report you download from Google Search Console. You type a search in, or your agent brings the whole file. Trowel has no connection to your Google account.'],
 ['How the pages look','One clear design in your color: your logo, a heading in your own words, your answer, up to three photos, and a form or a button. Trowel keeps the text readable on every color. No other layouts or fonts.'],
]
export const needs=`<section class="needs"><h2>Before you <span>start.</span></h2>
 <dl>${facts.map(([name,text])=>`<div class="paper"><dt>${name}</dt><dd>${text}</dd></div>`).join('')}
 </dl><p class="next"><b>Next</b> Checks of the whole website you already have, where today you check one page at a time, and a direct connection to Google Search Console. The <a href="/contract">roadmap</a> shows how far each one is.</p></section>`

export const needsStyles=`
.needs{padding:0 0 76px}
.needs h2{text-align:center;font-size:clamp(38px,4vw,56px)}
.needs dl{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;margin:36px 0 0}
.needs .paper{padding:24px 22px}
.needs dt{font-size:20px;font-weight:750;line-height:1.2;color:var(--ink)}
.needs dd{margin:10px 0 0;color:var(--gray);font-size:17px;line-height:1.45}
.next{max-width:46em;margin:30px auto 0;text-align:center;color:var(--gray);line-height:1.5}
.next b{margin-right:.4em;padding:.2em .8em;border-radius:24px;background:#ffede4;color:#89330b;font-size:.9em}
@media(max-width:1060px){.needs dl{grid-template-columns:1fr 1fr}}
@media(max-width:840px){.needs{padding-bottom:48px}.needs dl{gap:12px;margin-top:24px}.needs .paper{padding:18px 16px}}
@media(max-width:560px){.needs dl{grid-template-columns:1fr}}
`
