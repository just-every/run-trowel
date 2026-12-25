import type { Bindings } from '../../../auth.server.ts'
import { businessTrust } from '../../../business-trust.ts'
import { canReadApproval, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { operatorAuthPeople } from '../../../modules/agent-door/index.ts'
import { matchingRefs } from '../../../modules/agent-door/people.ts'
import type { Runtime } from '../../../modules/agent-door/types.ts'

/** What an approval is to one person: theirs to decide, theirs to read, or neither. The page of the approval asks the same. */
export type Decider = (saved:SavedApproval) => Promise<'decides'|'reads'|null>

export function decider(env:Bindings, personId:string): Decider {
  const people = operatorAuthPeople({db:env.DB,session:async () => null})
  const door = {options:{db:env.DB,trust:businessTrust(env),people}} as unknown as Runtime
  const person = people.person(personId)
  return async saved => {
    const who = await person
    if (!who || !await canReadApproval(door,who,saved)) return null
    return (await matchingRefs(door,who,saved.principal.person.id,saved.approvers)).length ? 'decides' : 'reads'
  }
}
