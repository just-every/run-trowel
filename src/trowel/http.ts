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
import { pictureResponse } from './look/store.ts'
import { sender } from './leads/intake-limit.ts'
import { app } from './app.ts'
import { recordSignedGoal } from './outcomes/index.ts'
import { goalReceiver } from './outcomes/reported-goals.ts'
import { businessRelay, sendReports } from './outcomes/business-relay.ts'
import { pageChecks } from './sites/pages.ts'
import { optOutRelay } from './leads/stops/relay.ts'
import { shareStops } from './leads/stops/share.ts'
import { showPeople } from './leads/reply/person.ts'
import { ownerMail } from './leads/reply/owner-mail.ts'
import { decider } from './leads/reply/decider.ts'
import { sendNotices } from './leads/notices/index.ts'
import { noticeMail, noticeSetup } from './leads/notices/mail.ts'
import { Invalid } from './model.ts'

/** A visitor sent to this installation from an address the company used before, or to a page under another of its own names. */
export async function moved(request:Request,env:Bindings) {
  const url=new URL(request.url)
  if (!env.AUTH_ORIGIN || !['GET','HEAD'].includes(request.method) || url.origin===env.AUTH_ORIGIN) return null
  const former=url.host===new URL(env.AUTH_ORIGIN).host ? null :
    await movedAddress({db:env.DB,origin:env.AUTH_ORIGIN,now:new Date().toISOString(),actor:'visitor'},request)
  // A form is taken only from the installation's own address. Over http or on workers.dev it would be refused after it was filled in.
  const location=former ?? (env.AUTH_LOCAL!=='true' && /^\/p\/[a-z0-9-]+$/.test(url.pathname) ? env.AUTH_ORIGIN+url.pathname+url.search : null)
  // Temporary, so that undoing the import or retiring the page takes effect at once.
  return location && new Response(null,{status:302,headers:{Location:location,'Cache-Control':'no-store'}})
}

export async function trowel(request:Request,env:Bindings,waitUntil?:(work:Promise<unknown>)=>void) {
  const {pathname,search}=new URL(request.url)
  const business=()=>createBusinessSettings({db:env.DB,trust:env.RER_BUSINESS_TRUST,
    business:{settings:1,values:['display_name'],team:{roles:{admin:'member',member:'member'}}},
    team:operatorAuth(env).businessTeam})
  const relay=businessRelay(env)
  const optOuts=optOutRelay(env)
  // A stop is recorded and answered whatever the relay does. The schedule gives what is left.
  const share=() => { if (optOuts && request.method==='POST') waitUntil?.(shareStops(env.DB,optOuts)) }
  const base={db:env.DB,notices:noticeSetup(env),inquiryRelay:!!relay,goalReceiver:goalReceiver(env),pageChecks:pageChecks(env),sharedOptOuts:optOuts,requestReceiver:requestReceiver(env),origin:env.AUTH_ORIGIN,now:new Date().toISOString()}
  try {
    if (pathname==='/api/trowel/goal' && request.method==='POST') {
      if (!env.TROWEL_GOAL_SECRET) throw new Invalid('No goal is connected',404)
      const input: Record<string,unknown> = JSON.parse(await boundedText(request,4096,new Invalid('Receipt too large',413)) ?? '')
      await recordSignedGoal({...base,actor:'downstream'},input,{secret:env.TROWEL_GOAL_SECRET})
      return new Response(null,{status:204})
    }
    const picture=/^\/picture\/([a-f0-9]{64})$/.exec(pathname)?.[1]
    if (picture) return await pictureResponse(env.DB,request,picture)
    if (pathname==='/api/rer/business-settings') return business().handle(request)
    if (pathname==='/app'||pathname.startsWith('/app/')) {
      const session=await operatorAuth(env).getSession(request)
      // The mail about a request links to that request, so the sign-in goes back to it.
      const back=request.method==='GET' && /^\/app\/(leads|requests|answer)$/.test(pathname) ? '?returnTo='+encodeURIComponent(pathname+search) : ''
      if (!session) return new Response(null,{status:303,headers:{Location:'/signin'+back,'Cache-Control':'no-store'}})
      if (pathname==='/app/signout' && request.method==='POST') {
        if (request.headers.get('Origin')!==env.AUTH_ORIGIN) throw new Invalid('Invalid origin',403)
        const {cookie}=await operatorAuth(env).signOut(request)
        return new Response(null,{status:303,headers:{Location:'/signin','Set-Cookie':cookie,'Cache-Control':'no-store'}})
      }
      const role = workspaceRole({role:session.operator.role, active:session.operator.status==='active'})
      if (!role) throw new Invalid('Workspace access required',403)
      const {displayName}=await business().publicBrand()
      const response=await app({...base,answers:ownerMail(env),decides:decider(env,session.operator.id),actor:session.operator.id},request,displayName ?? branding.name, role)
      if (pathname==='/app/leads/suppress') share()
      return response
    }
    if (/^\/(p|go|lead)\//.test(pathname)) {
      const from=pathname.startsWith('/lead/') ? await sender(request,env.SESSION_SECRET,base.now) : undefined
      const response=await publicPage({...base,actor:'visitor',sender:from,companyName:async()=>(await business().publicBrand()).displayName},request,configuredHandoff(env))
      // The inquiry is stored and answered whatever the relay does.
      if (relay && pathname.startsWith('/lead/')) waitUntil?.(sendReports(env.DB,relay))
      const mail=pathname.startsWith('/lead/') && request.method==='POST' ? noticeMail(env) : undefined
      if (mail) waitUntil?.(sendNotices(env.DB,mail,env.AUTH_ORIGIN))
      return response
    }
    const response = await agentResponse(request,env,nativeCommands)
    if (response) share()
    const approval = /^\/agents\/approvals\/([^/]+)$/.exec(pathname)?.[1]
    if (approval && request.method==='GET' && response?.ok && response.headers.get('Content-Type')?.startsWith('text/html')) {
      const session = await operatorAuth(env).getSession(request)
      const owner = session && workspaceRole({role:session.operator.role,active:session.operator.status==='active'})==='owner'
      return owner ? await showPeople(env.DB,response,approval,base.now,ownerMail(env).forAgents) : response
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
