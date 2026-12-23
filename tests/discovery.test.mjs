import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installation, installEditor, origin } from './agent-installation.mjs'
import { CORE_CAPABILITIES, createAgentDoor, operatorAuthPeople } from '../src/modules/agent-door/index.ts'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { agentRegistry } from '../src/trowel/agent/tools.ts'

// Only this isolated door offers events and subscriptions. The Worker declares neither.
test('list changes use the same native roles and narrowed grants as discovery', {timeout:15000}, async t => {
  const {sql,env:{DB:db}} = await installation(t,()=>nativeCommands)
  installEditor(sql)
  const people = operatorAuthPeople({db,session:async()=>null})
  const scopes = ['events:read','trowel:lead:read','trowel:lead:manage']
  let current = scopes
  const door = createAgentDoor({
    seed:'trowel', name:'Trial', specialist:'acquisition', origin, db, people,
    capabilities:[...CORE_CAPABILITIES,'events','subscriptions'],
    ...agentRegistry(nativeCommands,people.person),
    localCredentials:async()=>({sponsor:{id:'editor'},agent:{id:'reader',name:'Reader'},scopes}),
    currentScopes:async()=>current,
  })
  const rpc = (method,params={}) => door.handle(new Request(origin+'/mcp',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:1,jsonrpc:'2.0',method,params}),
  }))
  const list = async () => (await (await rpc('tools/list')).json()).result.tools.map(tool=>tool.name)
  const call = () => rpc('tools/call',{name:'trowel.lead.requests',arguments:{}})
  const visible = ['trowel.events.list','trowel.lead.requests','trowel.outside.list']
  assert.deepEqual(await list(),visible)
  assert.equal((await (await call()).json()).result.isError,false)
  const response = await rpc('subscriptions/listen',{notifications:{toolsListChanged:true}})
  assert.equal(response.headers.get('content-type'),'text/event-stream')
  const stream = response.body.getReader()
  t.after(()=>stream.cancel())
  const next = async () => {
    const {value,done} = await stream.read()
    assert.equal(done,false)
    return JSON.parse(new TextDecoder().decode(value).slice('data: '.length))
  }
  assert.equal((await next()).method,'notifications/subscriptions/acknowledged')
  async function changed(expected) {
    const notification = await next()
    assert.equal(notification.method,'notifications/tools/list_changed')
    assert.deepEqual(notification.params,{_meta:{'io.modelcontextprotocol/subscriptionId':1}})
    assert.deepEqual(await list(),expected)
  }

  sql.exec("UPDATE oa_operators SET role='member' WHERE id='editor'")
  await changed(['trowel.events.list'])
  assert.equal((await (await call()).json()).result._meta['com.runeditrun/error'].code,'forbidden')
  sql.exec("UPDATE oa_operators SET role='admin' WHERE id='editor'")
  await changed(visible)
  current = ['events:read','trowel:experiment:read']
  await changed(['trowel.events.list','trowel.outside.list'])
  const denied = await call()
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).error.data.code,'insufficient_scope')
  sql.exec("UPDATE oa_operators SET status='inactive' WHERE id='editor'")
  assert.equal((await next()).result.resultType,'complete')
  assert.equal((await stream.read()).done,true)
  assert.equal((await rpc('tools/list')).status,401)
})
