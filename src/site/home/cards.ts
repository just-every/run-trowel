export const quote='Type 1 readiness in 6 weeks. 14-day free trial, no card.'
export const title='SOC 2 for a 10-person startup?'
export const cursor=`<span class="cursor" aria-hidden="true"><svg width="27" height="31" viewBox="0 0 27 31"><path d="M2 2L24 15 14 17 9 28Z" fill="#0b0c10" stroke="white" stroke-width="2"/></svg><img src="/brand/mark.svg" width="21" height="31" alt="">Trowel</span>`
export const icon=(path:string)=>`<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
export const merge=icon('M6 7v10M6 7c0 7 12 1 12 10M3 4a3 3 0 1 1 6 0 3 3 0 1 1-6 0M3 20a3 3 0 1 1 6 0 3 3 0 1 1-6 0M15 20a3 3 0 1 1 6 0 3 3 0 1 1-6 0')
const muted=`<tr aria-hidden="true">${'<td><i></i></td>'.repeat(4)}</tr>`
export const cards=`<figure class="collage" aria-label="Keelson example, using a supplied search report">
 <div class="paper report">
  <div class="report-head"><b class="google" aria-hidden="true">G</b>Google Search Console
   <span class="period">${icon('M4 5h16v15H4zM4 10h16M8 3v4M16 3v4')}Nov 1–30</span><span class="dots" aria-hidden="true">•••</span></div>
  <table><thead><tr><th>Query</th><th>Impressions</th><th>Clicks</th><th>Position</th></tr></thead>
  <tbody>${muted}${muted}<tr class="picked"><td><mark>soc 2 for a 10-person startup</mark></td><td>3,180</td><td>41</td><td>9.6${cursor}</td></tr>${muted}</tbody></table>
 </div>
 <div class="paper quote"><blockquote>“${quote}”</blockquote><span>keelsonhq.com/pricing · captured Wed Dec 2, 9:14 AM</span></div>
 <div class="paper pr"><div class="row"><span class="tile">${merge}</span><div><b>PR #212 merged</b><br>/pricing redirect loop</div></div><span class="chip">Resolved · re-crawled Tue Dec 8</span></div>
 <div class="paper sample"><div class="row"><span class="tile">${icon('M4 16C-3 3 18-4 22 9c2 8-6 13-13 11l-7 2z')}</span> AI answer sample · Mon Dec 14</div>
 <strong>How long does SOC 2 Type 1 take?</strong><span>keelsonhq.com cited in 2 of 2 samples</span></div>
 <figcaption>Keelson · example report</figcaption>
</figure>`
