import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks, requestFixture } from './hosted-worker.mjs'

export const hour = 3600000
export const iso = time => new Date(time).toISOString()

export function windowSettings(site) {
  const {change} = checks(site)
  const fields = async () => {
    const html = await site.view('/app/leads?release='+site.page.id)
    const form = html.match(/<form action="\/app\/leads\/window"[^>]*>([\s\S]*?)<\/form>/)?.[1]
    assert.ok(form)
    const data = Object.fromEntries([...form.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
    assert.equal(data.releaseId,site.page.id)
    assert.match(form,/name="hours"/)
    assert.deepEqual([...form.matchAll(/<option value="(\d+)"/g)].map(m=>m[1]),['1','4','24'])
    const hours = form.match(/<option value="(\d+)" selected/)[1]
    return {...data,hours}
  }
  const save = async hours => assert.equal(await change('window',{...await fields(),hours}),303)
  return {fields,save}
}

// Give the test host and its synthetic issuer the same millisecond clock.
// The entry module re-exports the unmodified build. Time advances only on
// Worker restart, with the same storage and fresh short-lived policy.
export async function timedSite(t, build='dist') {
  const dir = await mkdtemp('.check-window-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const config = dir+'/server/wrangler.json'
  const start = Date.now()
  t.mock.timers.enable({apis:['Date'],now:start})
  async function install(source) {
    await cp(source,dir,{recursive:true})
    const data = JSON.parse(await readFile(config,'utf8'))
    assert.equal(data.main,'index.js')
    await writeFile(config,JSON.stringify({...data,main:'clock.mjs'}))
  }
  async function tick(elapsed) {
    const time = start+elapsed
    t.mock.timers.setTime(time)
    await writeFile(dir+'/server/clock.mjs',`
      globalThis.Date = class extends Date {
        static now() { return ${time} }
        constructor(...args) { super(...(args.length ? args : [${time}])) }
      }
      export * from './index.js'
      export { default } from './index.js'
    `)
  }
  await install(build)
  await tick(0)
  const site = await requestFixture(t,config)
  let renewed = 0
  const at = async (elapsed,source) => {
    if (source) await install(source)
    await tick(elapsed)
    await site.rebind([])
    if (elapsed-renewed>=240000) {
      await site.adopt(autonomousPolicy())
      renewed = elapsed
    }
  }
  return {site,start,at}
}

export async function stored(site,args) {
  const db = await site.database()
  return db.prepare('SELECT * FROM lead_checks WHERE reference=?').bind(args.attemptRef).first()
}

export async function pending(site) {
  const item = await site.capture()
  assert.equal((await site.send(item)).status,'uncertain')
  const form = await site.form(item)
  const args = await checks(site).stage(item)
  return {item,form,args}
}
