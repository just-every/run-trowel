import { Invalid, field } from '../model.ts'
import type { Input } from '../model.ts'

export function object(value: unknown, name: string): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Invalid('Check ' + name)
  return value as Input
}

export function keys(input: Input, allowed: string[]) {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new Invalid('Unexpected field')
}

export function choice<T extends string>(value: unknown, options: readonly T[], name: string): T {
  const match = options.find(option => option === value)
  if (match === undefined) throw new Invalid('Check ' + name)
  return match
}

export function list(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Invalid('Check ' + name)
  return value
}

export function text(input: Input, key: string, max = 500): string | null {
  return input[key] == null ? null : field(input, key, max)
}

export function identifier(input: Input, key: string): string {
  const value = field(input, key, 160)
  if (!/^[A-Za-z0-9._:-]+$/.test(value)) throw new Invalid('Check ' + key)
  return value
}

export function day(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Invalid('Check ' + name)
  const date = new Date(value)
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) throw new Invalid('Check ' + name)
  return value
}

export function instant(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Invalid('Check capturedAt')
  }
  day(value.slice(0, 10), 'capturedAt')
  const date = new Date(value)
  if (!Number.isFinite(+date) || value.slice(11, 13) === '24') throw new Invalid('Check capturedAt')
  return date.toISOString()
}

export function window(input: Input) {
  const start = day(input.start, 'start')
  const end = day(input.end, 'end')
  if (start > end) throw new Invalid('Check date window')
  return { start, end }
}

/** The dates a call chose, or the last 28 days up to today. One date alone is a mistake, not a choice. */
export function recentWindow(input: Input, now: string) {
  const chosen = input.start !== undefined || input.end !== undefined
  if (chosen) {
    const missing = input.start === undefined ? 'start' : input.end === undefined ? 'end' : null
    if (missing) throw new Invalid(`Send ${missing} too, as YYYY-MM-DD, or leave out both dates for the last 28 days`)
    return { chosen, ...window(input) }
  }
  const end = now.slice(0, 10)
  return { chosen, start: new Date(Date.parse(end) - 27 * 86400000).toISOString().slice(0, 10), end }
}

export function number(value: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = true): number | null {
  if (value == null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Invalid('Check ' + name)
  }
  return value
}

const credentialKey = /token|password|passwd|secret|authorization|credential|signature|^sig$|api.?key|^key$|jwt|oauth|^code$|^x-amz-|^x-goog-/i

export function url(value: string, name: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Invalid('Check ' + name)
  }
  if (!/^https?:\/\//i.test(value) || !['http:', 'https:'].includes(parsed.protocol) ||
      /[\s\\]/.test(value) || parsed.username || parsed.password ||
      [...parsed.searchParams.keys()].some(key => credentialKey.test(key)) ||
      credentialKey.test(parsed.hash.split('=')[0]) && parsed.hash.includes('=')) {
    throw new Invalid('Check ' + name)
  }
  return value
}

export function maybeUrl(input: Input, key: string): string | null {
  const value = text(input, key, 2048)
  return value === null ? null : url(value, key)
}

export function source(input: Input, key: string): string {
  const value = field(input, key, 2048)
  return /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? url(value, key) : value
}
