export const e = (value: unknown) => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
// A letter from another alphabet can pass for one of ours, and a mark can turn an address around.
// For reading only: such an address is shown as the browser will open it. Any other stays as written.
export function address(url: string) {
  const host = /^https?:\/\/([^/?#\s]*)\S*$/i.exec(url)?.[1]
  const foreign = host && /[^\x21-\x7e]/.test(host)
  // A path in the reader's own script says more as it is.
  if (!foreign && !(host && /[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}]/u.test(url))) return url
  const actual = URL.parse(url)?.href
  return actual ? actual + (foreign ? ' · written as ' + host : '') : url
}
export const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${e(value)}">`

// What the field is for, in the words beside it.
const described = (name:string, why:string) => why && `aria-describedby="${name}-why"`
const reason = (name:string, why:string) => why && `<p class="sub" id="${name}-why">${why}</p>`

export function input(name:string, title:string, value?:unknown, type='text', required=true, readonly=false, why='') {
  const rules = name==='slug'?'maxlength="250" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" title="Use lowercase letters, numbers and single hyphens."':
    type==='url'?`maxlength="2048" pattern="${name==='url'?'[Hh][Tt][Tt][Pp][Ss]?':'[Hh][Tt][Tt][Pp][Ss]'}://.+"`:
    type==='number'?'min="0"':type==='text'?'maxlength="500"':''
  return `<div><label>${title}<input name="${name}" type="${type}" value="${e(value)}" ${rules}
    ${name==='query'?'autofocus':''} ${required?'required':''} ${readonly?'readonly':''} ${described(name,why)}></label>
    ${type==='url'?'<small hidden></small>':''}${reason(name,why)}</div>`
}

export const area = (name:string, title:string, value?:string, readonly=false, why='') =>
  `<div><label>${title}<textarea required maxlength="2000" name="${name}" ${readonly?'readonly':''} ${described(name,why)}>${e(value)}</textarea></label>${reason(name,why)}</div>`
