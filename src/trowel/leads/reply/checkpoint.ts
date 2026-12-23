import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { write } from '../../write.ts'
import { Invalid, type Context } from '../../model.ts'

/** Stands after a write of one row that must happen. The whole transaction fails without it. */
export const claimed = (db:D1Database) => db.prepare('INSERT INTO rer_erasure_guard(value) VALUES(changes())')

// A restore with the latest trusted journal must never forget a suppression
// or reopen a spent reply. Roll back the checkpoint too on a lost race.
export async function commitOnce(ctx:Context, insert:D1PreparedStatement, conflict:string, dependents:D1PreparedStatement[] = []) {
  const { db } = ctx
  const checkpoint = await redactionStatements(db)
  try {
    await write(ctx, insert, [claimed(db),
      ...dependents, ...checkpoint, db.prepare('DELETE FROM rer_erasure_guard')])
  } catch (error) {
    if (error instanceof Error && /CHECK constraint failed: value=1/.test(error.message)) {
      throw new Invalid(conflict,409)
    }
    throw error
  }
}
