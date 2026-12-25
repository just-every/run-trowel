import type { Bindings } from '../../../auth.server.ts'
import { businessTrust } from '../../../business-trust.ts'
import { canReadApproval, type ApprovalMark, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { operatorAuthPeople } from '../../../modules/agent-door/index.ts'
import { matchingRefs } from '../../../modules/agent-door/people.ts'
import type { Runtime } from '../../../modules/agent-door/types.ts'

/** What an approval is to one person, as its own page sees it, and who still has to decide about it. */
export interface Decision { decides:boolean, reads:boolean, who:string }
export type Decider = (saved:SavedApproval, approvals:ApprovalMark[]) => Promise<Decision>

export const nobody:Decision = {decides:false,reads:false,who:'the person your company policy names'}

/** One answer from the database for each question, however many requests a screen lists. */
function once<T>(ask:(key:string) => Promise<T>) {
  const known = new Map<string,Promise<T>>()
  return (key:string) => known.get(key) ?? known.set(key,ask(key)).get(key)!
}

export function decider(env:Bindings, personId:string): Decider {
  let trust: ReturnType<typeof businessTrust>
  // Half a configuration closes the agent door. The workspace stays open, and nobody decides there.
  try { trust = businessTrust(env) } catch { return async () => nobody }
  const people = operatorAuthPeople({db:env.DB,session:async () => null})
  const person = once(people.person), stopped = once(() => people.businessStopped!()), member = once(async id => people.businessMember!((await person(id))!))
  const door = {options:{db:env.DB,trust,people:{...people,businessStopped:() => stopped(''),businessMember:({id}:{id:string}) => member(id)}}} as unknown as Runtime
  const named = once(async id => (trust ? await people.sponsor!({sub:id}) : await person(id))?.name)
  const name = (ref:string, saved:SavedApproval) => ref==='sponsor' ? saved.principal.person.name : ref==='role:owner' ? 'an owner of the company' :
    ref==='role:editor' ? 'an editor of the company' : named(ref.slice('person:'.length))
  return async (saved,approvals) => {
    // Each of them has to say yes, so who has done so is no longer waited for.
    const left = saved.approvers.filter(ref=>!approvals.some(mark=>mark.ref===ref))
    const who = [...new Set((await Promise.all(left.map(ref=>name(ref,saved)))).filter(Boolean))].join(' and ') || nobody.who
    const me = await person(personId)
    if (!me) return {...nobody,who}
    const reads = await canReadApproval(door,me,saved)
    return {who,reads,decides:reads && !!(await matchingRefs(door,me,saved.principal.person.id,left)).length}
  }
}
