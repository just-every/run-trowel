import { withRevision } from './links.ts'
import { workspaceRole } from './access.ts'
import { type Bindings, operatorAuth } from '../auth.server'
import { createBusinessSettings } from '../modules/business-settings/index.ts'
import branding from '../branding.json'
import { nativeCommands } from './agent/native.ts'
import { agentResponse } from './agent/index.ts'
import { configuredHandoff } from './outcomes/handoff.ts'
import { requestReceiver } from './leads/delivery.ts'
import { movedAddress } from './move/records.ts'
import { boundedText } from './body.ts'
import { publicPage } from './public.ts'
import { sender } from './leads/intake-limit.ts'
import { app } from './app.ts'
import { recordSignedGoal } from './outcomes/index.ts'
import { businessRelay, sendReports } from './outcomes/business-relay.ts'
import { optOutRelay } from './leads/stops/relay.ts'
import { shareStops } from './leads/stops/share.ts'
import { showPeople } from './leads/reply/person.ts'
import { Invalid } from './model.ts'

/** A visitor sent to this installation from an address the company used before. */
export async function moved(request:Request,env:Bindings) {
  if (!env.AUTH_ORIGIN || !['GET','HEAD'].includes(request.method) || new URL(request.url).host===new URL(env.AUTH_ORIGIN).host) return null
  const location=await movedAddress({db:env.DB,origin:env.AUTH_ORIGIN,now:new Date().toISOString(),actor:'visitor'},request)
  // Temporary, so that undoing the import or retiring the page takes effect at once.
  return location && new Response(null,{status:302,headers:{Location:location,'Cache-Control':'no-store'}})
}

export async function trowel(request:Request,env:Bindings,waitUntil?:(work:Promise<unknown>)=>void) {
  const {pathname}=new URL(request.url)
  const business=()=>createBusinessSettings({db:env.DB,trust:env.RER_BUSINESS_TRUST,
    business:{settings:1,values:['display_name'],team:{roles:{admin:'member',member:'member'}}},
    team:operatorAuth(env).businessTeam})
  const relay=businessRelay(env)
  const optOuts=optOutRelay(env)
  // A stop is recorded and answered whatever the relay does. The schedule gives what is left.
  const share=() => { if (optOuts && request.method==='POST') waitUntil?.(shareStops(env.DB,optOuts)) }
  const base={db:env.DB,inquiryRelay:!!relay,sharedOptOuts:!!optOuts,requestReceiver:requestReceiver(env),origin:env.AUTH_ORIGIN,now:new Date().toISOString()}
  try {
    if (pathname==='/api/trowel/goal' && request.method==='POST') {
      if (!env.TROWEL_GOAL_SECRET) throw new Invalid('No goal is connected',404)
      const input: Record<string,unknown> = JSON.parse(await boundedText(request,4096,new Invalid('Receipt too large',413)) ?? '')
      await recordSignedGoal({...base,actor:'downstream'},input,{secret:env.TROWEL_GOAL_SECRET})
      return new Response(null,{status:204})
    }
    if (pathname==='/api/rer/business-settings') return business().handle(request)
    if (pathname==='/app'||pathname.startsWith('/app/')) {
      const session=await operatorAuth(env).getSession(request)
      if (!session) return new Response(null,{status:303,headers:{Location:'/signin','Cache-Control':'no-store'}})
      const role = workspaceRole({role:session.operator.role, active:session.operator.status==='active'})
      if (!role) throw new Invalid('Workspace access required',403)
      const {displayName}=await business().publicBrand()
      const response=await app({...base,actor:session.operator.id},request,displayName ?? branding.name, role)
      if (pathname==='/app/leads/suppress') share()
      return response
    }
    if (/^\/(p|go|lead)\//.test(pathname)) {
      const from=pathname.startsWith('/lead/') ? await sender(request,env.SESSION_SECRET,base.now) : undefined
      const response=await publicPage({...base,actor:'visitor',sender:from},request,configuredHandoff(env))
      // The inquiry is stored and answered whatever the relay does.
      if (relay && pathname.startsWith('/lead/')) waitUntil?.(sendReports(env.DB,relay))
      return response
    }
    const response = await agentResponse(request,env,nativeCommands)
    if (response) share()
    const approval = /^\/agents\/approvals\/([^/]+)$/.exec(pathname)?.[1]
    if (approval && request.method==='GET' && response?.ok && response.headers.get('Content-Type')?.startsWith('text/html')) {
      const session = await operatorAuth(env).getSession(request)
      const owner = session && workspaceRole({role:session.operator.role,active:session.operator.status==='active'})==='owner'
      return owner ? await showPeople(env.DB,response,approval,base.now) : response
    }
    const id = new URL(request.url).searchParams.get('revision')
    if (pathname==='/agents' && id && response?.headers.get('Content-Type')?.startsWith('text/html')) {
      return new HTMLRewriter().on('header a[href="/app"],header a[href="/agents"],nav a[href^="/agents?"],nav a[href^="/agents#"]', {
        element(link) { link.setAttribute('href',withRevision(link.getAttribute('href')!,id)) }
      }).transform(response)
    }
    return response
  } catch(error) {
    const known=error instanceof Invalid
    return new Response(known?error.message:'The request could not be completed.',{
      status:known?error.status:500,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
    })
  }
}
