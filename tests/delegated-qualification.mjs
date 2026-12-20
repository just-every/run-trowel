import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export const grant = {scope:'trowel:lead:qualify'}
export const intake = {scope:'trowel:lead:read '+grant.scope}
export const yes = {decision:'qualified',evidence:{fit:'yes',followUp:'yes',basis:'company_record'}}
export const no = {decision:'ruled_out',evidence:{fit:'unknown',followUp:'no',basis:'requester_reply'}}
export const clear = {decision:'unknown',evidence:{fit:'unknown',followUp:'unknown',basis:'unverified'}}

export function manager({call,post,request,origin,cookie}) {
  // The private case points to a specific receipt, even for repeated contacts.
  const select = async ({releaseId,id}) => {
    let after
    do {
      const page = await call('lead.requests',{releaseId,after,limit:1},undefined,intake)
      const item = page.items.find(item=>item.id===id)
      if (item) {
        assert.match(item.assessmentRef,/^fit-[a-f0-9]{32}$/)
        assert.doesNotMatch(JSON.stringify(item),/decision|criterion|followUp|basis/)
        return {releaseId,assessmentRef:item.assessmentRef}
      }
      after = page.next
    } while (after)
    return null
  }
  const read = (target,code) => call('lead.assessment',target,code,grant)
  const prepare = async (item,assessment) => {
    const target = await select(item)
    const {version,criterion,releaseId} = await read(target)
    assert.equal(releaseId,item.releaseId)
    assert.equal(criterion,'fit-v1')
    return {...target,version,criterion,...assessment,idempotency_key:randomUUID()}
  }
  const submit = (args,code) => call('lead.qualify',args,code,grant)
  const hold = async (args,sponsor=grant) => {
    const id = await call('lead.qualify',args,'approval_required',sponsor)
    const path = '/agents/api/approvals/'+id
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    const {revision,summary_sha256,summary} = approval
    assert.equal(approval.state,'pending')
    assert.equal(summary.target.id,args.assessmentRef)
    assert.ok(summary.items.includes('Original release '+args.releaseId))
    assert.ok(summary.items.includes('fit-v1 version '+args.version+' → '+args.decision))
    const decide = async (action='approve') => {
      const response = await post(path+'/'+action,{revision,summary_sha256},{cookie})
      assert.equal(response.status,200)
      return (await response.json()).approval
    }
    return {approval,decide,path}
  }
  return {select,read,prepare,submit,hold}
}
