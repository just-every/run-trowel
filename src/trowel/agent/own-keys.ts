import type { OwnKeyOptions } from '../../modules/agent-door/index.ts'

/** What an agent on the owner's own computer may do with a key the owner made at /agents/keys.
 *
 * Left out on purpose, because no key can hold them safely:
 * - trowel:lead:reply, trowel:lead:recover and trowel:lead:suppress act under a consent only a Business records.
 * - trowel:lead:confirm records a processor check that the owner made in person.
 * - trowel:lead:manage hands a contact to another company's processor, which nothing takes back. */
export const ownKeys: OwnKeyOptions = {
  look: [
    'trowel:workspace:read', 'trowel:search:read', 'trowel:page:read', 'trowel:campaign:read',
    'trowel:experiment:read', 'trowel:lead:read', 'trowel:lead:quality', 'trowel:site:read', 'events:read',
    // Who said stop, with their addresses, so that whatever else this agent may write with leaves them alone.
    'stops:read',
  ],
  work: [
    'trowel:change:write', 'trowel:search:write', 'trowel:page:write', 'trowel:page:manage',
    'trowel:release:write', 'trowel:release:manage', 'trowel:experiment:write', 'trowel:experiment:manage',
    'trowel:site:write',
    // Assess requests, and add stops from anywhere else. Nothing takes a stop back.
    'trowel:lead:qualify', 'trowel:lead:stops', 'stops:write',
  ],
}
