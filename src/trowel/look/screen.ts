import { e, hidden } from '../fields.ts'
import { Invalid, type Context, type Input } from '../model.ts'
import { shownHeading } from '../pages/index.ts'
import { lookPreview } from '../pages/render.ts'
import { head, nav } from '../shell.ts'
import { applies, chosenPhotos, newVersion, pageLimit, pagesByLook, type PageRow } from './index.ts'
import { colourNotes, contrasts, palette } from './colour.ts'
import { headingLimit } from './heading.ts'
import { pictureLimit, pictureRules } from './picture.ts'
import { altLimit, companyLook, erasePicture, libraryLimit, olderPictures, pageLook, photosOnPage, saveLook, type CompanyLook, type Picture } from './store.ts'

const css = `main{max-width:940px}
.card p{max-width:72ch}
main>.stack{gap:22px}
fieldset{border-top:1px solid var(--line);padding-top:18px}
fieldset:first-of-type{border:0;padding-top:0}
legend{font-size:19px;font-weight:700;padding:0;float:left;width:100%;margin-bottom:6px}
legend+*{clear:both}
.tick{display:flex;align-items:center;gap:8px;min-height:44px;font-weight:500}
.tick input{width:20px;height:20px;min-height:0;flex:none;accent-color:var(--fir)}
.picture{display:grid;grid-template-columns:150px minmax(0,1fr);gap:16px;align-items:start;padding:14px 0;border-top:1px solid var(--line)}
.picture img{display:block;max-width:150px;max-height:120px;border:1px solid var(--line);border-radius:8px;background:#f2f9f6}
.colour{display:flex;gap:10px;align-items:end;flex-wrap:wrap}
.colour label{flex:0 1 190px}
.colour input[type=color]{padding:4px;cursor:pointer}
.sample{width:100%;border:1px solid var(--line);border-radius:12px;display:block;min-height:420px}
.notes{margin:0;padding-left:20px;display:grid;gap:6px}
.told{background:#e4f5e5;border-radius:10px;padding:14px}
.told.wrong{background:#fdeceb;color:#7d1c12}
.table{overflow-x:auto}
td,th{text-align:left;padding:7px 14px 7px 0;font-size:14px}
input[type=file]{padding:9px 6px}
@media(max-width:560px){.picture{grid-template-columns:100%}}`

// Everything works without this. It makes a large photo small enough before it is sent, which also turns it upright.
const script = `
const form=document.querySelector('#look')
const code=form.elements.colour, picker=document.querySelector('#picker')
picker.closest('label').hidden=false
picker.oninput=()=>{code.value=picker.value.toUpperCase();code.setCustomValidity('')}
code.oninput=()=>{if(/^#[0-9a-f]{6}$/i.test(code.value))picker.value=code.value}
for(const box of form.querySelectorAll('[data-decorative]')){
  const alt=form.elements[box.dataset.decorative]
  const set=()=>{alt.disabled=box.checked}
  box.addEventListener('change',set);set()
}
const encoded=(canvas,type,quality)=>new Promise(done=>canvas.toBlob(done,type,quality))
async function smaller(file,longest,limit){
  const usual=['image/png','image/jpeg','image/webp'].includes(file.type)
  const picture=await createImageBitmap(file,{imageOrientation:'from-image'})
  if(usual&&file.size<=limit&&Math.max(picture.width,picture.height)<=longest)return file
  const seeThrough=file.type!=='image/jpeg'
  for(let side=longest;side>=400;side=Math.round(side*.8)){
    const share=Math.min(1,side/Math.max(picture.width,picture.height))
    const canvas=document.createElement('canvas')
    canvas.width=Math.round(picture.width*share);canvas.height=Math.round(picture.height*share)
    canvas.getContext('2d').drawImage(picture,0,0,canvas.width,canvas.height)
    for(const [type,quality] of seeThrough?[['image/png'],['image/webp',.88]]:[['image/jpeg',.84],['image/jpeg',.7]]){
      const blob=await encoded(canvas,type,quality)
      if(blob&&blob.size<=limit)return new File([blob],'picture',{type:blob.type})
    }
  }
  return file
}
let ready=false
form.addEventListener('submit',async event=>{
  if(ready)return
  const button=event.submitter
  const chosen=[...form.querySelectorAll('input[type=file]')].filter(input=>input.files.length)
  if(!chosen.length)return
  event.preventDefault()
  button.disabled=true
  button.textContent='Preparing the picture…'
  for(const input of chosen){
    try{
      const [longest,limit]=input.name==='logo'?[800,150000]:[1600,550000]
      const file=await smaller(input.files[0],longest,limit)
      const transfer=new DataTransfer()
      transfer.items.add(file)
      input.files=transfer.files
    }catch{}
  }
  ready=true
  button.disabled=false
  button.textContent='Save the look'
  form.requestSubmit(button)
})
const sample=document.querySelector('.sample')
const fit=()=>{const doc=sample.contentDocument;if(doc?.querySelector('main'))sample.style.height=Math.ceil(doc.body.getBoundingClientRect().height)+2+'px'}
sample.addEventListener('load',fit)
new ResizeObserver(fit).observe(sample)
fit()
`

const thumb = ({ id, alt }: Picture, behind?: string) => `<img src="/app/look/picture/${id}" alt="${e(alt)}"${behind ? ` style="background:${behind}"` : ''}>`
const size = ({ width, height, bytes, type }: Picture) => `${type.slice(6).toUpperCase()} · ${width} × ${height} pixels · ${Math.max(1, Math.round(bytes / 1000))} KB`
const tick = (name: string, label: string, checked = false, extra = '') =>
  `<label class="tick"><input type="checkbox" name="${e(name)}" value="on" ${checked ? 'checked' : ''} ${extra}>${label}</label>`
const altField = (name: string, label: string, value = '') => `<label>${label}<input name="${e(name)}" maxlength="${altLimit}" value="${e(value)}"></label>`

function colourFields(company: CompanyLook, typed: Record<string, string>) {
  const colour = typed.colour ?? company.colour ?? ''
  return `<fieldset class="stack"><legend>Colour</legend>
    <p>It fills the box with the button or the form. Trowel derives a readable text colour and a light page from it.</p>
    <div class="colour"><label>Colour code<input name="colour" value="${e(colour)}" placeholder="#1F4E79" pattern="\\s*#[0-9A-Fa-f]{6}\\s*" title="# and six letters or digits, such as #1F4E79" autocomplete="off" spellcheck="false"></label>
    <label hidden>Or pick it<input type="color" id="picker" value="${e(/^#[0-9a-f]{6}$/i.test(colour) ? colour : '#0B3A2B')}"></label></div>
    <small>Leave the code empty for Trowel’s own green.</small></fieldset>`
}

function logoFields({ logo, colour }: CompanyLook, typed: Record<string, string>) {
  return `<fieldset class="stack"><legend>Logo</legend>
    ${logo ? `<div class="picture">${thumb(logo, logo.on === 'colour' ? colour ?? 'var(--fir)' : undefined)}<div class="stack"><small>${size(logo)}</small>${tick('logoRemove', 'Take the logo off')}</div></div>` : ''}
    <label>${logo ? 'Another logo' : 'Logo file'}<input type="file" name="logo" accept="image/png,image/jpeg,image/webp" aria-describedby="picture-rules"></label>
    ${altField('logoAlt', 'Name on the logo · read aloud to people who do not see it', typed.logoAlt ?? logo?.alt)}
    <label>Background<select name="logoOn"><option value="light">On the light page</option>
      <option value="colour" ${logo?.on === 'colour' ? 'selected' : ''}>On your colour · for a white logo</option></select></label>
    <small>Trowel cannot check the colours inside a logo. See in the example above whether it stands out.</small></fieldset>`
}

function photoFields({ photos }: CompanyLook, typed: Record<string, string>) {
  return `<fieldset class="stack"><legend>Photos</legend>
    <p>Up to ${photosOnPage} photos on a page and ${libraryLimit} to choose from. They stand beside or under the text, and on a phone after the form. Several photos on one page are cut to the same shape, so keep what matters in the middle.</p>
    ${photos.map((photo, i) => `<div class="picture">${thumb(photo)}<div class="stack"><b>Photo ${i + 1}</b><small>${size(photo)}</small>
      ${altField(`photo:${photo.id}:alt`, 'What it shows', photo.alt)}
      ${tick(`photo:${photo.id}:decorative`, 'It only decorates', !photo.alt, `data-decorative="photo:${photo.id}:alt"`)}
      ${tick(`photo:${photo.id}:standard`, 'On every new page', photo.standard)}
      ${tick(`photo:${photo.id}:remove`, 'Take it out of the look')}</div></div>`).join('')}
    ${photos.length < libraryLimit ? `<label>Add a photo<input type="file" name="photo" accept="image/png,image/jpeg,image/webp" aria-describedby="picture-rules"></label>
    ${altField('photoAlt', 'What it shows · read aloud to people who do not see it', typed.photoAlt)}
    ${tick('photoDecorative', 'It only decorates', typed.photoDecorative === 'on', 'data-decorative="photoAlt"')}
    ${tick('photoStandard', 'On every new page', typed.photoStandard ? typed.photoStandard === 'on' : photos.filter(photo => photo.standard).length < photosOnPage)}` : '<p>Take a photo out to add another one.</p>'}
    <p id="picture-rules">${pictureRules}. This browser makes a larger photo smaller before it is sent. Trowel stores the picture without the place, the device and the time a camera writes into it.</p></fieldset>`
}

function pageForm(company: CompanyLook, { page, slug, revisionId, live, newer, current }: PageRow) {
  // A page keeps photos chosen for it. Any other gets those of every new page.
  const shown = pageLook(company, undefined, page)?.photos.map(photo => photo.id) ?? []
  return `<details class="item"><summary>/p/${e(slug)} · ${live ? 'live' : 'private'} · ${current ? page.look ? 'has this look' : 'plain, no look chosen yet' : page.look ? 'has an earlier look' : 'has no look yet'}</summary>
    <form class="stack" method="post" action="/app/look" enctype="multipart/form-data">${hidden('do', 'page')}${hidden('revision', revisionId)}
      ${newer ? `<p>This page also has a <a href="/app?revision=${e(newer)}">newer private version</a>. The one below starts from what visitors see now.</p>` : ''}
      <label>Heading in your own words<input name="ownHeading" maxlength="${headingLimit}" value="${e(page.ownHeading)}" placeholder="${e(page.copy.heading)}" aria-describedby="own-heading"></label>
      ${company.photos.length ? `<fieldset class="stack"><legend>Photos on this page</legend>${company.photos.map((photo, i) =>
        tick('photo', `Photo ${i + 1} · ${e(photo.alt || 'decoration')}`, shown.includes(photo.id)).replace('value="on"', `value="${photo.id}"`)).join('')}</fieldset>` : ''}
      <div><button>Make a private version</button></div>
    </form></details>`
}

function contrastTable(colour: string) {
  return `<details><summary>Contrast that was checked</summary><div class="table" tabindex="0" role="region" aria-label="Contrast"><table><thead><tr><th>Where</th><th>Reaches</th><th>Needs</th></tr></thead><tbody>${
    contrasts(palette(colour)).map(pair => `<tr><td>${e(pair.where)}</td><td>${pair.ratio.toFixed(2)}:1</td><td>${pair.needs}:1</td></tr>`).join('')}</tbody></table></div></details>`
}

export async function lookScreen(ctx: Context, brand: string, nonce: string, said: { saved?: boolean, erased?: boolean, wrong?: string, typed?: Record<string, string> } = {}) {
  const company = await companyLook(ctx.db), { rows, more } = await pagesByLook(ctx, company)
  const { colour } = company, typed = said.typed ?? {}
  const pictures = [...(company.logo ? [{ ...company.logo, name: 'Logo' }] : []), ...company.photos.map((photo, i) => ({ ...photo, name: 'Photo ' + (i + 1) })),
    ...(await olderPictures(ctx.db)).map((picture, i) => ({ ...picture, name: 'Earlier picture ' + (i + 1) }))]
  const told = said.wrong ? `<p class="told wrong" role="alert">${e(said.wrong)} Nothing was saved.</p>` :
    said.saved ? '<p class="told" role="status">Saved. ' + (rows.length ? 'No published page has changed. Choose a page below to show it in this look.' : 'The first page you make takes this look.') + '</p>' :
    said.erased ? '<p class="told" role="status">The picture is deleted. A copy can remain in a visitor’s browser and in your older backups.</p>' : ''
  return `${head('The company’s look · ' + brand, css)}${nav(brand, true, 'Look')}
  <main id="main"><header><h1>The company’s look</h1></header><div class="stack">${told}
    <section class="card stack"><h2>How pages look</h2>
      <iframe class="sample" sandbox="allow-same-origin" tabindex="-1" title="Example of a page in this look" srcdoc="${e(lookPreview(pageLook(company, undefined, null)))}"></iframe>
      ${colour ? `<ul class="notes">${colourNotes(colour).map(note => `<li>${e(note)}</li>`).join('')}</ul>${contrastTable(colour)}` : '<p>No colour is chosen, so pages use Trowel’s own green.</p>'}
      <p>${applies}</p></section>
    <form id="look" class="card stack" method="post" action="/app/look" enctype="multipart/form-data">${hidden('do', 'save')}${hidden('version', company.version)}
      ${colourFields(company, typed)}${logoFields(company, typed)}${photoFields(company, typed)}
      <div><button>Save the look</button></div></form>
    <section class="card stack" id="pages"><h2>Show a page in this look</h2>
      <p>This makes a private version of the page with the same text. You see it first and publish it yourself.</p>
      <p id="own-heading">A heading in your own words can greet, name and invite. It is the browser tab title too, unless the page has a title of its own. A number, price, time, offer or promise stays in the answer, beside its source. Leave it empty for the question the page answers.</p>
      ${rows.map(row => pageForm(company, row)).join('') || '<p>There is no page yet. <a href="/app?new">Make the first page</a>. It takes this look by itself.</p>'}
      ${more ? `<p>These are the first ${pageLimit} pages. Any other page takes the look with its next version.</p>` : ''}</section>
    ${pictures.length ? `<section class="card stack"><h2>Delete a picture for good</h2>
      <p>Taking a picture out of the look keeps it on pages that show it. Deleting removes it everywhere, for example when a person in it asks for that. Page versions that showed it can then no longer be restored.</p>
      ${pictures.map(picture => `<form class="spread item" method="post" action="/app/look" enctype="multipart/form-data">${hidden('do', 'erase')}${hidden('id', picture.id)}
        <span><a href="/app/look/picture/${picture.id}">${picture.name}</a> · ${e(picture.alt || 'decoration')}</span><button class="secondary">Delete ${picture.name.toLowerCase()} for good</button></form>`).join('')}</section>` : ''}
  </div></main><script nonce="${nonce}">${script}</script></body></html>`
}

// Two pictures and the words beside them.
const formLimit = 2 * pictureLimit + 200_000
const tooLarge = () => new Invalid('The pictures are too large to send. Choose files of up to 750 KB, or turn on JavaScript and this browser makes them smaller.', 413)

async function readForm(request: Request): Promise<FormData> {
  if (!request.headers.get('Content-Type')?.startsWith('multipart/form-data')) throw new Invalid('Check form format')
  if (Number(request.headers.get('Content-Length')) > formLimit) throw tooLarge()
  const reader = request.body?.getReader()
  if (!reader) throw new Invalid('Check form format')
  const parts: Uint8Array[] = []
  let sent = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      sent += value.byteLength
      if (sent > formLimit) throw tooLarge()
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return new Response(new Blob(parts as Uint8Array<ArrayBuffer>[]), { headers: { 'Content-Type': request.headers.get('Content-Type')! } }).formData()
    .catch(() => { throw new Invalid('Check form format') })
}

const words = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : undefined
}
async function chosenFile(form: FormData, name: string) {
  const file = form.get(name)
  return file && typeof file !== 'string' && file.size ? new Uint8Array(await file.arrayBuffer()) : null
}
const seen = (form: FormData, alt: string, decorative: string): Input => words(form, decorative) === 'on' ? { decorative: true } : { alt: words(form, alt) ?? '' }

async function save(ctx: Context, form: FormData) {
  const company = await companyLook(ctx.db)
  const colour = words(form, 'colour')?.trim()
  const newLogo = await chosenFile(form, 'logo'), newPhoto = await chosenFile(form, 'photo')
  const logo = { alt: words(form, 'logoAlt') ?? '', on: words(form, 'logoOn') }
  const photos: Input[] = company.photos.filter(({ id }) => words(form, `photo:${id}:remove`) !== 'on').map(({ id }) => ({ id,
    ...seen(form, `photo:${id}:alt`, `photo:${id}:decorative`), standard: words(form, `photo:${id}:standard`) === 'on' }))
  if (newPhoto) photos.push({ data: newPhoto, ...seen(form, 'photoAlt', 'photoDecorative'), standard: words(form, 'photoStandard') === 'on' })
  await saveLook(ctx, {
    version: Number(words(form, 'version')), colour: colour ? colour : null, photos,
    ...(newLogo ? { logo: { data: newLogo, ...logo } } : words(form, 'logoRemove') === 'on' ? { logo: null } :
      company.logo ? { logo: { id: company.logo.id, ...logo } } : {}),
  })
}

/** Where to go after a form on this screen, or the screen again with what has to be corrected. */
export async function lookForm(ctx: Context, request: Request, brand: string, nonce: string): Promise<{ location: string } | { screen: string, status: number }> {
  let form: FormData | undefined
  try {
    form = await readForm(request)
    const act = words(form, 'do')
    if (act === 'save') { await save(ctx, form); return { location: '/app/look?saved' } }
    if (act === 'erase') { await erasePicture(ctx, words(form, 'id') ?? ''); return { location: '/app/look?erased' } }
    if (act === 'page') {
      const company = await companyLook(ctx.db)
      const page = await newVersion(ctx, words(form, 'revision') ?? '', { ownHeading: words(form, 'ownHeading')?.trim() || null,
        photos: chosenPhotos(company, form.getAll('photo').filter(id => typeof id === 'string')) })
      return { location: '/app?revision=' + encodeURIComponent(page.id) + '&tab=changes' }
    }
    throw new Invalid('Check form format')
  } catch (error) {
    if (!(error instanceof Invalid)) throw error
    const typed: Record<string, string> = {}
    if (form && words(form, 'do') === 'save') {
      for (const name of ['colour', 'logoAlt', 'photoAlt', 'photoDecorative']) typed[name] = words(form, name) ?? ''
      typed.photoStandard = words(form, 'photoStandard') ?? 'off'
    }
    return { screen: await lookScreen(ctx, brand, nonce, { wrong: error.message.replace(/([^.!?])$/, '$1.'), typed }), status: error.status }
  }
}
