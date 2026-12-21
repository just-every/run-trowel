// Keep only an ordinary refusal code and its earliest reconsideration time.
// A malformed or unrepresentable delay leaves the claim closed.
export function reconsider(status:number, header:string|null, now:number) {
  const minimum = now + (status===429 ? 60_000 : 0)
  if (header===null) return minimum
  if (/^[0-9]+$/.test(header)) {
    const at = now + Number(header)*1000
    return at<=253402300799999 ? Math.max(minimum,at) : null
  }
  const at = Date.parse(header)
  return Number.isFinite(at) && new Date(at).toUTCString()===header ? Math.max(minimum,at) : null
}

export interface Evidence {
  disposition:string|null, providerId:string|null, refusedStatus:number|null, retryAt:number|null,
  answerHash:string|null, deliveryId:string|null, attempt:number|null
}

export function refused(row:Evidence) {
  const code = row.refusedStatus
  return row.providerId===null && !!row.answerHash && !!row.deliveryId &&
    row.retryAt!==null && row.retryAt>0 && row.retryAt<=253402300799999 &&
    code!==null && (row.disposition==='rate_limited' ? code===429 :
      row.disposition==='rejected' && code>=400 && code<500 && ![408,409,429].includes(code))
}
