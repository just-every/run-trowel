import assert from 'node:assert/strict'
import { answered } from './agent-answer.mjs'

/** What the owner's browser and the agent on the owner's computer each send to the built Worker. */
export function ownAgents({request,origin,post,cookie}) {
  const view = async path => {
    const response = await request(origin+path,{headers:{cookie}})
    return {status:response.status,html:await response.text()}
  }
  const make = async (name,access) => {
    const response = await post('/agents/api/keys',{name,access,days:30},{cookie})
    assert.equal(response.status,201)
    return response.json()
  }
  // The agent has the key and the address from that page and nothing else.
  const connect = token => {
    const rpc = (method,params={}) => post('/mcp',{jsonrpc:'2.0',id:1,method,params},{authorization:'Bearer '+token})
    const call = async (name,args={}) => {
      const response = await rpc('tools/call',{name:'trowel.'+name,arguments:args})
      const {result,error} = await response.json()
      const problem = result?._meta?.['com.runeditrun/error'] ?? error?.data
      return {status:response.status,code:problem?.code,problem,result:problem ? undefined : result && answered(result)}
    }
    return {rpc,call}
  }
  const stop = async agent => assert.equal((await post(`/agents/api/agents/${encodeURIComponent(agent)}/revoke`,{},{cookie})).status,200)
  return {view,make,connect,stop}
}
