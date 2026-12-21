import type { AnswerEntry } from '../../modules/agent-door/index.ts'

const reconcile = 'This refusal covers only this call. For an unresolved earlier call, keep its key and arguments. Check with an authorized read or the owner. Do not repeat the action or switch keys.'

/** Trowel's own refusal codes, added to the door's table. A throw site's message names the record. */
export const answers: Record<string, AnswerEntry> = {
  record_unavailable: {
    message: 'No record matches what this call named, or it is not visible to the person this agent acts for.',
    next: `Check the original id with a permitted read or list tool. ${reconcile}`,
  },
  authority_widening_forbidden: {
    message: "This call would widen another person's access, which an agent cannot do.",
    next: "Stay within existing access. Do not seek wider permissions to recover a result.",
  },
}

/** What an agent does about a native Trowel refusal, by its HTTP status. */
export const nativeNext = {
  invalid: `Correct what the message names to match the tool's inputSchema (tools/list shows it) for new work. ${reconcile}`,
  forbidden: `Respect the current scope and sponsor limits. ${reconcile}`,
  conflict: `The record changed or is in a state that does not allow this. Read its current state with an authorised read tool (for a draft, trowel.page.read_draft names the newer version in next). ${reconcile}`,
} as const
