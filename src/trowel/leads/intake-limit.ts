// The public form takes new inquiries from one network up to a limit, so one
// machine cannot bury the real ones. An office, a trade stand or a mobile
// network behind one address stays far below it.
const perNetwork = 60
// The sign-in limits' own table and window. One schedule clears both.
const windowMs = 900_000

export interface Sender { key: string, window: number }

// One IPv6 customer holds a whole /64, so the last four groups name nobody.
function network(address: string) {
  if (!address.includes(':')) return address
  const [head, tail = ''] = address.toLowerCase().split('::').map(part => part ? part.split(':') : [])
  const zeros = Array(Math.max(0, 8 - head.length - tail.length)).fill('0')
  return [...head, ...zeros, ...tail].slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':')
}

/** Who sends, as a keyed digest. The address itself is never stored. Cloudflare sets the header, a visitor cannot. */
export async function sender(request: Request, secret: string | undefined, now: string): Promise<Sender | undefined> {
  const address = request.headers.get('CF-Connecting-IP')
  if (!address || !secret) return
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('trowel.inquiry-sender.v1\n' + network(address))))
  return { key: 'inquiry:' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''), window: Math.floor(Date.parse(now) / windowMs) }
}

export const full = `EXISTS (SELECT 1 FROM oa_limits WHERE key=? AND window=? AND count>=${perNetwork})`

/** Count an inquiry in the transaction that stored it. A repeat of one already stored is not counted. */
export const countInquiry = (stored: string) => `INSERT INTO oa_limits(key,window,count) SELECT ?,?,1 WHERE ${stored}
  ON CONFLICT(key) DO UPDATE SET window=excluded.window,
    count=CASE WHEN oa_limits.window=excluded.window THEN oa_limits.count+1 ELSE 1 END`
