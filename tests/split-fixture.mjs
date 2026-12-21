import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { receiver, step } from './hosted-worker.mjs'

export const name = 'trowel.experiment.qualification'
export const both = {scope:'trowel:experiment:read trowel:lead:quality'}

export async function split({page,call,request,origin}, assignmentWindowSeconds=step('experiment.prepare').assignmentWindowSeconds) {
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const proposal = step('change.propose')
  const offer = 'Trials are available for new teams only'
  const {revision} = await call('change.propose',{...proposal,observationId,requestReceiver:receiver,
    brief:{...proposal.brief,offer,fact:{...proposal.brief.fact,assertion:offer}},
    previous:page.revision,copy:{...proposal.copy,answer:offer,description:offer,indexed:false}})
  const other = await call('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  assert.equal((await call('release.verify',{releaseId:other.id})).outcome,'verified')
  const {id,expected} = await call('experiment.prepare',{...step('experiment.prepare'),id:'quality',assignmentWindowSeconds,url:page.url,
    goal:proposal.brief.goal,metric:'leads',controlReleaseId:page.id,treatmentReleaseId:other.id})
  const read = () => call('experiment.qualification',{id},undefined,both)
  const finish = () => call('experiment.finish',{id,expected,releaseId:page.id})
  const post = (url,data,headers={}) => request(url,{method:'POST',headers:{origin,...headers},body:new URLSearchParams(data)})
  async function start(plan={id,expected}) {
    const {id:key} = await call('experiment.start',{id:plan.id,expected:plan.expected})
    async function capture(releaseId=page.id, headers={}, {repeatAssignment,link=true}={}) {
      const intake = async () => (await call('lead.requests',{releaseId})).items.map(row=>row.id)
      const before = await intake()
      const notice = await (await request(page.url)).text()
      const qualityConsent = notice.match(/name="qualityConsent" value="([^"]+)"/)?.[1]
      for (let i=0;i<64;i++) {
        const consent = {...(link && qualityConsent && {qualityConsent}),start:key,consent:'granted',assignmentId:repeatAssignment ?? randomUUID(),visitId:randomUUID()}
        const response = await post(page.url,consent)
        assert.equal(response.status,200)
        const [,path,body] = (await response.text()).match(/<form method="post" action="(\/lead\/[^"]+)">([\s\S]*?)<\/form>/)
        const args = Object.fromEntries([...body.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
        if (args.release!==releaseId) continue
        const retry = async h => assert.equal((await post(origin+path,{...args,consent:'on',email:'buyer@example.invalid'},h)).status,200)
        await Promise.all([retry(headers),retry(headers)])
        await retry()
        const fresh = (await intake()).filter(value=>!before.includes(value))
        assert.equal(fresh.length,1)
        const withdraw = async () => assert.equal((await post(page.url,{...consent,consent:'denied'})).status,303)
        const repeat = () => capture(releaseId,{},{repeatAssignment:consent.assignmentId,link})
        return {id:fresh[0],releaseId,withdraw,retry,repeat}
      }
      assert.fail('No matching presentation')
    }
    return capture
  }
  return {id,start,read,finish,other}
}
