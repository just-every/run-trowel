// One invented company runs through every picture. The labels are the ones Trowel's own screens use:
// tests/site-claims.test.mjs holds them against the tool, so a picture cannot show what the tool lacks.
export const site='fernside.example/services'
export const title='How long does a bike repair take?'
export const quote='Most repairs are done within two working days. A full service costs £65.'
export const question='Can I bring two bikes on Friday?'
export const revision='87442659'

/** Who does this step: the owner, an agent, or Trowel by itself. */
export const cursor=(who:'You'|'Your agent'|'Trowel')=>`<span class="cursor" aria-hidden="true"><svg width="27" height="31" viewBox="0 0 27 31"><path d="M2 2L24 15 14 17 9 28Z" fill="#0b0c10" stroke="white" stroke-width="2"/></svg>${who==='Trowel'?'<img src="/brand/mark.svg" width="21" height="31" alt="">':''}${who}</span>`
export const icon=(path:string)=>`<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
export const tick=icon('M3 12l6 6L21 5')
export const bubble=icon('M4 16C-3 3 18-4 22 9c2 8-6 13-13 11l-7 2z')
const muted=`<tr aria-hidden="true">${'<td><i></i></td>'.repeat(4)}</tr>`

export const cards=`<figure class="collage" aria-label="Fernside, an invented bike workshop, in Trowel">
 <div class="paper report">
  <div class="report-head"><b>Answers</b><small>Google Search Console</small>
   <span class="period">${icon('M4 5h16v15H4zM4 10h16M8 3v4M16 3v4')}Nov 1–30</span></div>
  <table><thead><tr><th>Search query</th><th>Impressions</th><th>Search clicks</th><th>State</th></tr></thead>
  <tbody>${muted}${muted}<tr class="picked"><td><mark>how long does a bike repair take</mark></td><td>3,180</td><td>41</td><td>Verified live${cursor('You')}</td></tr>${muted}</tbody></table>
 </div>
 <div class="paper quote"><blockquote>“${quote}”</blockquote><span>${site} · Captured Wed Dec 2</span></div>
 <div class="paper live"><div class="row"><span class="tile">${tick}</span><div><b>Verified live</b><br>live page read back</div></div></div>
 <div class="paper sample"><div class="row"><span class="tile">${bubble}</span> Newest requests · Fri Dec 4</div>
 <strong>${question}</strong><span>robin@example.net</span></div>
 <figcaption>Fernside · invented example</figcaption>
</figure>`
