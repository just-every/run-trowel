import type { Context } from '../model.ts'

// A confirmed goal comes only from another server that signs it. Without one, nothing here
// can tell zero from unknown, so the count is null and the reader is told why.
export const goalReceivers = ['connected', 'none'] as const
export const goalNote = 'goals counts what a connected receiver confirmed with its signature. null means not reported: no receiver is connected and none confirmed anything in this count. It is not zero. A number beside goalReceiver "none" was confirmed before the receiver was taken away.'

/** Whether another server can confirm goals here. It needs the secret that recordSignedGoal checks. */
export function goalReceiver(env: { TROWEL_GOAL_SECRET?: string }): boolean {
  return new TextEncoder().encode(env.TROWEL_GOAL_SECRET ?? '').byteLength >= 32
}

export const receiverState = (ctx: Context): typeof goalReceivers[number] => ctx.goalReceiver ? 'connected' : 'none'

/** The same counts, with goals that nobody could have confirmed as null. What was confirmed once stays a number. */
export function reportedGoals<T extends { goals: number }>(ctx: Context, counts: T): Omit<T, 'goals'> & { goals: number | null } {
  return { ...counts, goals: counts.goals || (ctx.goalReceiver ? 0 : null) }
}
