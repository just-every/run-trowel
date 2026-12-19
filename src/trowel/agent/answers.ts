import type { AnswerEntry } from '../../modules/agent-door/index.ts'

// The door frees a refused call's idempotency_key, so the corrected call reuses it.
const sameKey = 'with the same idempotency_key'

/** Trowel's own refusal codes, added to the door's table. A throw site's message names the record. */
export const answers: Record<string, AnswerEntry> = {
  record_unavailable: {
    message: 'No Trowel record matches what this call named, or it is not visible to the person this agent acts for.',
    next: `Find the current id with a Trowel read or list tool (tools/list names them), then resend the call with that id and the same idempotency_key.`,
  },
  authority_widening_forbidden: {
    message: "This call would widen another person's access, which a Trowel agent cannot do. Nothing ran.",
    next: "Send only access changes that remove or keep access; a Trowel owner grants access at this installation's /app.",
  },
}

/** What an agent does about a native Trowel refusal, by its HTTP status. */
export const nativeNext = {
  invalid: `Correct what the message names to match the tool's inputSchema (tools/list shows it) and send the corrected call ${sameKey}.`,
  forbidden: "If a Trowel tool does the step the message names, do that first; otherwise a person with that access does it at this installation's /app. Carry on with other work.",
  conflict: `The record changed or is in a state that does not allow this. Read its current state with a Trowel read tool (for a draft, trowel.page.read_draft names the newer version in next), then send a call that fits it ${sameKey}.`,
} as const
