import type { Trust } from './modules/agent-door/index.ts'

export interface BusinessTrustBindings {
  AUTH_ORIGIN: string
  RER_OWNER_CLAIM_ISSUER?: string
  RER_OWNER_CLAIM_INSTALLATION_ID?: string
  RER_OWNER_CLAIM_APP_ORIGIN?: string
  RER_OWNER_CLAIM_PUBLIC_KEYS?: string
}

/** The Business this deployment trusts, or null where none is configured. Half a configuration is an error. */
export function businessTrust(env: BusinessTrustBindings): Trust | null {
  const { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: appOrigin, RER_OWNER_CLAIM_PUBLIC_KEYS: keys } = env
  if ([issuer, installationId, appOrigin, keys].every(value => value === undefined)) return null
  if (!issuer || !installationId || !keys || appOrigin !== undefined && appOrigin !== env.AUTH_ORIGIN) {
    throw new TypeError('Invalid owner-claim trust for the agent door')
  }
  const publicKeys: unknown = JSON.parse(keys)
  if (!publicKeys || typeof publicKeys !== 'object' || Array.isArray(publicKeys) || !Object.keys(publicKeys).length) {
    throw new TypeError('Invalid owner-claim public key ring')
  }
  return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: publicKeys as Trust['publicKeys'] }
}

/** The same trust for signing in. Half a configuration must not lock people out, so there it proves nobody. The agent door still refuses it. */
export function signInTrust(env: BusinessTrustBindings): Trust | null {
  try { return businessTrust(env) } catch { return null }
}
