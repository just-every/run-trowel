import type { Context } from './model.ts'

// The primary statement retains its native compare-and-write conditions.
// Keep every dependent statement in the same transaction, including erasure.
export async function write(ctx: Context, effect: D1PreparedStatement, dependents: D1PreparedStatement[] = []) {
  if (ctx.agentWrite) return ctx.agentWrite(effect, dependents)
  return ctx.db.batch([effect, ...dependents])
}

export async function run(ctx: Context, effect: D1PreparedStatement) {
  return ctx.agentWrite ? (await ctx.agentWrite(effect))[0]! : effect.run()
}

export async function returning<T>(ctx: Context, effect: D1PreparedStatement) {
  return ctx.agentWrite ? (await ctx.agentWrite(effect))[0]!.results[0] as T | undefined : effect.first<T>()
}
