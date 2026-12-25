import type { SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { Invalid } from '../../model.ts'
import type { ReplyMail } from './mail.ts'
import { recoveryScope } from './asked.ts'
import { prepared } from './status.ts'

/** Each one costs a few reads and a small plan allows few in one go. The page of the approval itself always looks. */
const most = 5

/** Which of these answers that wait for a yes would not go out any more, because what they rest on has changed.
 * `mail` is what an agent's answer leaves by. */
export async function stale(db: D1Database, waiting: { id: string; saved: string }[], mail?: ReplyMail) {
  const found = await Promise.all(waiting.slice(0, most).map(async ({ id, saved }) => {
    const { args, principal, tool }: SavedApproval = JSON.parse(saved)
    if (!args) return id
    try {
      await prepared(db, args, principal.person.id, mail, principal.scopes.includes(recoveryScope), tool === 'trowel.lead.propose_reply')
      return null
    } catch (error) {
      if (error instanceof Invalid) return id
      throw error
    }
  }))
  return new Set(found.filter(id => id !== null))
}
