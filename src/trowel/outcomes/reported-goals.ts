import type { Context } from '../model.ts'

// A confirmed goal comes only from another server that signs it. Without one, nothing here
// can tell zero from unknown, so the count is null and the reader is told why.
export const goalReceivers = ['connected', 'none'] as const
export const goalNote = 'Only signed confirmations count as goals, by original release and UTC day first received. The goal name comes from that revision’s brief. ' +
  'Clicks, requests and qualifications are separate. These counts do not establish payment. ' +
  'For goals, 0 means no confirmations recorded. With no receiver and no recorded confirmations, null means not reported. It is not zero. A number beside goalReceiver "none" was confirmed before the receiver was taken away.'

/** Whether another server can confirm goals here. It needs the secret that recordSignedGoal checks. */
export function goalReceiver(env: { TROWEL_GOAL_SECRET?: string }): boolean {
  return new TextEncoder().encode(env.TROWEL_GOAL_SECRET ?? '').byteLength >= 32
}

export const receiverState = (ctx: Context): typeof goalReceivers[number] => ctx.goalReceiver ? 'connected' : 'none'

/** The same counts, with goals that nobody could have confirmed as null. What was confirmed once stays a number. */
export function reportedGoals<T extends { goals: number }>(ctx: Context, counts: T): Omit<T, 'goals'> & { goals: number | null } {
  return { ...counts, goals: counts.goals || (ctx.goalReceiver ? 0 : null) }
}
