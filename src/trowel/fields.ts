export const e = (value: unknown) => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
// A letter from another alphabet can pass for one of ours, and a mark can turn an address around.
// For reading only: such an address is shown as the browser will open it. Any other stays as written.
export function address(url: string) {
  if (!/^https?:\S+$/i.test(url) || /^[\x21-\x7e]*$/.test(url)) return url
  const actual = URL.parse(url)?.href, host = /^https?:\/\/([^/?#]*)/i.exec(url)?.[1] ?? ''
  return actual ? actual + (/[^\x21-\x7e]/.test(host) ? ' · written as ' + host : '') : url
}
export const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${e(value)}">`

export function input(name:string, title:string, value?:unknown, type='text', required=true, readonly=false) {
  const rules = name==='slug'?'maxlength="80" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" title="Use lowercase letters, numbers and single hyphens."':
    type==='url'?`maxlength="2048" pattern="${name==='url'?'[Hh][Tt][Tt][Pp][Ss]?':'[Hh][Tt][Tt][Pp][Ss]'}://.+"`:
    type==='number'?'min="0"':type==='text'?'maxlength="500"':''
  return `<div><label>${title}<input name="${name}" type="${type}" value="${e(value)}" ${rules}
    ${name==='query'?'autofocus':''} ${required?'required':''} ${readonly?'readonly':''}></label>
    ${type==='url'?'<small hidden></small>':''}</div>`
}

export const area = (name:string, title:string, value?:string, readonly=false) =>
  `<label>${title}<textarea required maxlength="2000" name="${name}" ${readonly?'readonly':''}>${e(value)}</textarea></label>`
