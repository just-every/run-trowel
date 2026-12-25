import type { Bindings } from '../../../auth.server.ts'
import { businessTrust } from '../../../business-trust.ts'
import { canReadApproval, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { operatorAuthPeople } from '../../../modules/agent-door/index.ts'
import { matchingRefs } from '../../../modules/agent-door/people.ts'
import type { Runtime } from '../../../modules/agent-door/types.ts'

/** What an approval is to one person, as its own page sees it, and who decides about it. */
export interface Decision { decides:boolean, reads:boolean, who:string }
export type Decider = (saved:SavedApproval) => Promise<Decision>

export const somebody = 'the person your company policy names'

export function decider(env:Bindings, personId:string): Decider {
  const people = operatorAuthPeople({db:env.DB,session:async () => null}), trust = businessTrust(env)
  const door = {options:{db:env.DB,trust,people}} as unknown as Runtime
  const person = people.person(personId)
  const name = async (ref:string, saved:SavedApproval) => {
    if (ref==='sponsor') return saved.principal.person.name
    if (ref==='role:owner') return 'an owner of the company'
    if (ref==='role:editor') return 'an editor of the company'
    const id = ref.slice('person:'.length)
    return (trust ? await people.sponsor({sub:id}) : await people.person(id))?.name
  }
  return async saved => {
    const who = (await Promise.all(saved.approvers.map(ref=>name(ref,saved)))).filter(Boolean).join(' or ') || somebody
    const me = await person
    if (!me) return {decides:false,reads:false,who}
    const reads = await canReadApproval(door,me,saved)
    return {who,reads,decides:reads && !!(await matchingRefs(door,me,saved.principal.person.id,saved.approvers)).length}
  }
}
