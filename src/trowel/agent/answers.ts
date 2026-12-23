import { doorAnswers, type AnswerEntry } from '../../modules/agent-door/index.ts'
import type { SchemaProblem } from '../../modules/agent-door/types.ts'
import { members } from './input.ts'

const reconcile = 'This refusal covers only this call. For an unresolved earlier call, keep its key and arguments. Check with an authorized read or the owner. Do not repeat the action or switch keys.'

/** Trowel's own refusal codes, added to the door's table. A throw site's message names the record. */
export const answers: Record<string, AnswerEntry> = {
  record_unavailable: {
    message: 'No record matches what this call named, or it is not visible to the person this agent acts for.',
    next: `Check the original id with a permitted read or list tool. ${reconcile}`,
  },
  invalid_arguments: fields => {
    const answer = doorAnswers.invalid_arguments(fields)
    const problems = (Array.isArray(fields.problems) ? fields.problems : []) as SchemaProblem[]
    // The door lists an object's members unless the call sent another type.
    const words = problems.filter(({ expected }) => expected.startsWith('an object, not ')).map(({ field }) => members(field))
    // qualification-wire.ts empties a private call that holds an undeclared name, so what it did send looks missing.
    if (problems.every(({ reason }) => reason === 'missing') && (problems.some(({ field }) => field === 'assessmentRef' || field === 'replyRef') || problems.length === 1 && problems[0]!.field === 'id')) {
      words.push('If you did send these, the call also held an argument this tool does not take, so all of it was dropped unread. Send only what the inputSchema lists.')
    }
    return { ...answer, message: [answer.message, ...words].filter(Boolean).join(' ') }
  },
  // Erasing one person closes a waiting call that names others too. Their stops must not get lost with it.
  subject_erased: {
    message: doorAnswers.subject_erased.message,
    next: `${doorAnswers.subject_erased.next} Only trowel.stops.take and trowel.lead.record_stop still need them: send all of the stops again as new work. A stop keeps no contact record.`,
  },
  authority_widening_forbidden: {
    message: "This call would widen another person's access, which an agent cannot do.",
    next: "Stay within existing access. Do not seek wider permissions to recover a result.",
  },
}

/** Without a Business pairing no server issues agent credentials, so asking for one cannot succeed. */
export const unpairedAnswers: Record<string, AnswerEntry> = {
  ...answers,
  unauthenticated: {
    message: 'This installation is not connected to a Business, so no agent can sign in to /mcp yet.',
    next: 'Ask the owner to connect this installation to their Business, then use the access it issues. Until then the signed-in owner can do the same work in the app. Do not use the private owner link as a credential.',
  },
}

/** What an agent does about a native Trowel refusal, by its HTTP status. */
export const nativeNext = {
  invalid: `Correct what the message names to match the tool's inputSchema (tools/list shows it) for new work. ${reconcile}`,
  large: 'Send it in parts that fit, each as its own plan with its own idempotency_key. Keep a page variant with its goals and results in one part. Repeat the heading line of a file in every part.',
  forbidden: `Respect the current scope and sponsor limits. ${reconcile}`,
  conflict: `The record changed or is in a state that does not allow this. Read its current state with an authorised read tool (for a draft, trowel.page.read_draft names the newer version in next). ${reconcile}`,
} as const
