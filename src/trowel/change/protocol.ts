import { field, Invalid, type Input } from '../model.ts'

export type Direction = 'forward' | 'reverse'
export type Check =
  | { kind: 'html'; sha256: string }
  | { kind: 'fragment'; html: string }
  | { kind: 'redirect'; status: number; location: string }

export interface Target {
  kind: 'git' | 'wordpress' | 'pane' | 'external'
  providerUrl: string
  resource: string
  publicUrl: string
}

export interface Artifact {
  revision: string
  sha256: string
  check: Check
}

export interface Plan {
  target: Target
  expectedVersion: string
  before: Artifact
  after: Artifact
}

export type Route =
  | { kind: 'permitted'; via: string }
  | { kind: 'restricted'; reason: string; entitledActor: string; step: string; waitingFor: string }
  | { kind: 'prohibited'; reason: string }

export interface Receipt {
  status: 'draft' | 'pending' | 'uncertain' | 'published' | 'conflict' | 'failed'
  revision: string
  expectedVersion: string
  version: string | null
  reference: string
  reportedActor: string | null
  detail: string | null
}

export function object(value: unknown, key: string): Input {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Invalid('Check ' + key)
  }
  return value as Input
}

export function key(input: Input, name: string): string {
  const value = field(input, name, 128)
  if (!/^[a-zA-Z0-9_.-]+$/.test(value)) throw new Invalid('Check ' + name)
  return value
}

export function namedHost(host: string): boolean {
  return host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host) &&
    !/\.(?:localhost|local|internal|lan|home|onion|invalid|test|example|arpa|alt)$/.test(host)
}

function https(value: string, query: boolean): URL {
  if (!/^https:\/\//i.test(value) || /[\\\s#]/u.test(value) || (!query && value.includes('?'))) {
    throw new Invalid('Use an absolute HTTPS URL')
  }
  const url = URL.parse(value)
  if (!url || !namedHost(url.hostname) || url.username || url.password || url.port) {
    throw new Invalid('Use a public HTTPS hostname on port 443')
  }
  return url
}

export function target(value: unknown): Target {
  const input = object(value, 'target')
  const { kind } = input
  if (kind !== 'git' && kind !== 'wordpress' && kind !== 'pane' && kind !== 'external') {
    throw new Invalid('Check target kind')
  }
  return {
    kind,
    providerUrl: https(field(input, 'providerUrl', 2048), true).href,
    resource: field(input, 'resource'),
    publicUrl: https(field(input, 'publicUrl', 2048), false).href,
  }
}

export function readCheck(value: unknown, sha256: string, url: string): Check {
  if (value === undefined) return { kind: 'html', sha256 }
  const input = object(value, 'check')
  if (input.kind === 'fragment') {
    const html = input.html
    if (typeof html !== 'string' || html.length > 4096 || !/^<[A-Za-z][^>]*>/u.test(html) ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(html)) throw new Invalid('Check HTML fragment')
    return { kind: 'fragment', html }
  }
  if (input.kind === 'redirect' && redirect(input.status)) {
    const location = https(field(input, 'location', 2048), false)
    if (location.origin !== new URL(url).origin || location.href === url) {
      throw new Invalid('Use a different redirect destination on the public origin')
    }
    return { kind: 'redirect', status: input.status, location: location.href }
  }
  throw new Invalid('Check public comparison')
}

export function redirect(status: unknown): status is number {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

export function route(value: unknown): Route {
  const input = object(value, 'route')
  switch (input.kind) {
    case 'permitted':
      return { kind: input.kind, via: field(input, 'via') }
    case 'restricted':
      return {
        kind: input.kind,
        reason: field(input, 'reason'),
        entitledActor: field(input, 'entitledActor'),
        step: field(input, 'step'),
        waitingFor: field(input, 'waitingFor'),
      }
    case 'prohibited':
      return { kind: input.kind, reason: field(input, 'reason') }
    default:
      throw new Invalid('Check route kind')
  }
}

export function receipt(input: Input): Receipt {
  const { status } = input
  if (status !== 'draft' && status !== 'pending' && status !== 'uncertain' &&
      status !== 'published' && status !== 'conflict' && status !== 'failed') {
    throw new Invalid('Check receipt status')
  }
  return {
    status,
    revision: field(input, 'revision', 128),
    expectedVersion: field(input, 'expectedVersion'),
    version: status === 'published' || input.version !== undefined ? field(input, 'version') : null,
    reference: field(input, 'reference'),
    reportedActor: status === 'published' || input.reportedActor !== undefined
      ? field(input, 'reportedActor') : null,
    detail: input.detail === undefined ? null : field(input, 'detail', 1000),
  }
}
