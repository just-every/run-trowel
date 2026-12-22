import { field, Invalid, type Input } from '../model.ts'

export const encoder = new TextEncoder()

export function object(value: unknown, key: string): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Invalid('Check ' + key)
  return value as Input
}

export function list(value: unknown, key: string, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Invalid('Check ' + key)
  return value
}

/** Read each entry of a list, and name the one at fault. */
export function entries<T>(value: unknown, key: string, limit: number, read: (entry: unknown) => T): T[] {
  return list(value, key, limit).map((entry, index) => {
    try { return read(entry) }
    catch (error) { throw error instanceof Invalid ? new Invalid(`${key}, entry ${index + 1}: ${error.message}`, error.status) : error }
  })
}

export function string(value: unknown, key: string, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || /[\0\p{Surrogate}]/u.test(value)) {
    throw new Invalid('Check ' + key)
  }
  return value
}

export function https(input: Input, key: string): string {
  const value = field(input, key, 2048)
  if (!httpsUrl(value)) throw new Invalid('Check ' + key + ' (HTTPS URL required)')
  return value
}

export function httpsUrl(value: string, base?: string): URL | null {
  try {
    if (value.length > 2048 || /[\s\\]/u.test(value)) return null
    const url = new URL(value, base)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function date(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

export function json(value: unknown, bytes: number, label: string): string {
  const body = JSON.stringify(value)
  fits(body, bytes, label)
  return body
}

/** One answer names the size and the limit, so that the sender can split the file once. */
export function fits(text: string, bytes: number, label: string) {
  const size = encoder.encode(text).byteLength
  if (size > bytes) throw new Invalid(`${label} is ${size} bytes. At most ${bytes} fit in one plan`, 413)
}

export async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}
