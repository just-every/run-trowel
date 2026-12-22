// The built Worker, unchanged, behind an entry that can move its clock forward. Nothing waits.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'

const clock = `const Real = Date
let ahead = 0
globalThis.Date = class extends Real {
  constructor(...args) { super(...(args.length ? args : [Real.now() + ahead])) }
  static now() { return Real.now() + ahead }
}
export const move = ms => { ahead = ms }
`

/** A disposable copy of a build whose Worker takes `/__clock?ahead=MILLISECONDS`. */
export async function movableBuild(t, build = 'dist') {
  const dir = await mkdtemp('.moved-clock-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp(build, dir, { recursive: true })
  const wrangler = dir + '/server/wrangler.json'
  const config = JSON.parse(await readFile(wrangler, 'utf8'))
  await writeFile(dir + '/server/__clock-patch.mjs', clock)
  await writeFile(dir + '/server/__clock.mjs', `import { move } from './__clock-patch.mjs'
import app from ${JSON.stringify('./' + config.main)}
export * from ${JSON.stringify('./' + config.main)}
export default { ...app, fetch(request, env, context) {
  const url = new URL(request.url)
  if (url.pathname !== '/__clock') return app.fetch(request, env, context)
  move(Number(url.searchParams.get('ahead')))
  return new Response(null, { status: 204 })
} }
`)
  await writeFile(wrangler, JSON.stringify({ ...config, main: '__clock.mjs' }))
  return wrangler
}
