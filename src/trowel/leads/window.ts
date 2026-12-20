import { Invalid, type Context } from '../model.ts'
import { requestKey } from './form.ts'

export const windowHours = [1,4,24]
export interface CheckWindow { version:number, hours:number }

export const activeOwner = "EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')"
export const currentWindow = `SELECT
  COALESCE((SELECT MAX(version) FROM lead_check_windows),0) AS version,
  COALESCE((SELECT hours FROM lead_check_windows ORDER BY version DESC LIMIT 1),1) AS hours`
export const generation = `COALESCE((SELECT generation FROM lead_check_generations WHERE lead_id=r.id),0)`
export const validVersion = (value:string) => /^(0|[1-9]\d{0,14})$/.test(value)

export async function changeWindow(ctx: Context, form: URLSearchParams) {
  const { releaseId, version, hours } = Object.fromEntries(form)
  if (form.size!==3 || !requestKey.test(releaseId) || !validVersion(version) ||
      !windowHours.some(value => String(value)===hours)) throw new Invalid('Check recording window')

  const saved = await ctx.db.prepare(`INSERT INTO lead_check_windows (version,hours,actor,changed_at)
    SELECT version+1,?,?,? FROM (${currentWindow})
    WHERE version=? AND hours<>? AND ${activeOwner}
      AND EXISTS (SELECT 1 FROM tw_releases WHERE id=?)
    RETURNING version`).bind(Number(hours),ctx.actor,ctx.now,Number(version),Number(hours),ctx.actor,releaseId).first()
  if (!saved) throw new Invalid('Window unchanged or out of date. Reopen Requests to check the current setting.',409)
  return releaseId
}
