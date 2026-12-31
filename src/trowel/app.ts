import { suppress } from './leads/reply/suppression.ts'
import { checkOwnHeading } from './look/heading.ts'
import { answerForm, answerPage } from './leads/reply/answer-view.ts'
import { changeWindow } from './leads/window.ts'
import { qualify } from './leads/qualification.ts'
import { recordElsewhere } from './leads/elsewhere.ts'
import { chooseNotices } from './leads/notices/index.ts'
import { contactsCsv } from './leads/download.ts'
import { inbox, latestInquiries, eraseFromInbox, reconcile } from './leads/inbox.ts'
import { draftPage } from './editorial.ts'
import { openBrief, saveBrief } from './drafts/versions.ts'
import { briefEditor } from './drafts/editor.ts'
import { reconcileDraft } from './drafts/conflict.ts'
import { briefScript, briefStyle, comparisonScript } from './drafts/script.ts'
import { editorStyle } from './editor-style.ts'
import { withRevision } from './links.ts'
import { addressForm, hasAuthoredCopy, readFormFields } from './editor.ts'
import { editorialView } from './editorial-view.ts'
import { leadView } from './lead-view.ts'
import { type Context, type Observation, Invalid, field } from './model.ts'
import { htmlHeaders } from './public.ts'
import { pageAddress } from './pages/address.ts'
import { questionTitle } from './pages/index.ts'
import { head, nav } from './shell.ts'
import { propose, revision } from './revisions.ts'
import { publish, verify } from './publishing.ts'
import { commands } from './observations/index.ts'
import { draftSource } from './observations/store.ts'
import { checks,moveIn,releases,results } from './utilities.ts'
import { changeSites,siteChecks } from './sites/screen.ts'
import { finish } from './experiments/native.ts'
import { view } from './view.ts'
import { lookForm, lookScreen } from './look/screen.ts'
import { pictureResponse, withPictures } from './look/store.ts'

const privateHeaders = { ...htmlHeaders, 'X-Robots-Tag': 'noindex,nofollow' }
function openRevision(id:string) {
  return new Response(null, { status:303, headers:{ ...privateHeaders, Location:'/app?revision='+encodeURIComponent(id) } })
}

const answered=(screen:Awaited<ReturnType<typeof answerPage>>)=>'location' in screen ?
  new Response(null,{status:303,headers:{...privateHeaders,Location:screen.location}}) :
  new Response(screen.html,{status:screen.status,headers:privateHeaders})

async function draft(ctx:Context, data:Record<string,string>, brand:string, owner:boolean, wantsHtml:boolean) {
  if (data.editorial) {
    const saved=await saveBrief(ctx,data)
    const comparison=(body:string,script:string)=>{
      const nonce=crypto.randomUUID().replaceAll('-','')
      return new Response(`${head('Review edits · '+brand,editorStyle+briefStyle)}
        ${nav(brand,owner,'Editorial drafts',data.revision)}${body}
        <script nonce="${nonce}">${script}</script></body></html>`,{status:409,headers:{...privateHeaders,
        'Content-Security-Policy':privateHeaders['Content-Security-Policy']+`; script-src 'nonce-${nonce}'`}})
    }
    if ('unsaved' in saved) {
      if (!wantsHtml) throw new Invalid('Compare the shared offer before saving this audience.',409)
      const params=new URLSearchParams({brief:data.offerId,audience:'',size:data.size,revision:data.revision || ''})
      const editor=await openBrief(ctx,params,saved.unsaved)
      return comparison(`<main id="main" tabindex="-1">${briefEditor(editor,params)}</main>`,briefScript)
    }
    if ('mine' in saved) {
      // Only an interactive comparison can ask about a newer plain edit.
      const changedTip=saved.compared && saved.head.previous!==saved.compared.id
      if (!wantsHtml && (saved.pendingOffer || saved.head.pending || changedTip)) {
        throw new Invalid('Reopen the draft and compare the latest edit before saving.',409)
      }
      return comparison(reconcileDraft(saved,data),comparisonScript)
    }
    const path=saved.path+(saved.unchanged?'&unchanged':'&saved')+(data.size==='mobile'?'&size=mobile':'')
    return new Response(null,{status:303,headers:{...privateHeaders,Location:withRevision(path,data.revision)}})
  }
  const originalPage=data.previous ? (await revision(ctx,data.previous)).body : null
  // An emptied field brings the sourced heading back. A form without the field changes nothing.
  const ownHeading=data.ownHeading===undefined ? undefined : data.ownHeading.trim() || null
  if (originalPage && hasAuthoredCopy(originalPage)) {
    const {id,observation,slug,copy,brief,support}=originalPage
    const {heading,answer,title,description,offer,cta,rationale}=data
    const result=await propose(ctx,{observationId:observation.id,previous:id,slug,rationale,ownHeading,
      requestReceiver:originalPage.requestReceiver,omitGoalReference:originalPage.omitGoalReference,
      form:brief.href==='lead'?readFormFields(data):undefined,
      copy:{...copy,heading,answer,title,description},brief:{...brief,offer,cta},
      support:support && {siteReadId:support.siteReadId,topic:support.topic,citations:support.citations}})
    return openRevision(result.revision.id)
  }
  if (!originalPage && data.slug) {
    const slug=pageAddress(data.slug)
    if (slug!==data.slug.trim()) return new Response(`${head('Page address · '+brand,'main{max-width:900px}')}${nav(brand,owner,'Answers')}
      <main id="main" tabindex="-1">${addressForm(data,slug)}</main></body></html>`,{status:400,headers:privateHeaders})
  }
  let observationId = data.observationId
  let query: string
  if (observationId) {
    const record=await draftSource(ctx,observationId)
    if (!record) throw new Invalid('Choose a recorded search')
    query=record.query
  } else query=field(data,'query')
  const heading=questionTitle(query,data.framing)
  if (!observationId) {
    // A heading that cannot stand leaves no recorded search behind.
    if (ownHeading) checkOwnHeading(ownHeading)
    const observation = await commands['search.snapshot_import'](ctx,{
      query, url:field(data,'url',2048), source:field(data,'source'),
      start:data.start, end:data.end, capturedAt:ctx.now, coverage:field(data,'coverage'),
      impressions:data.impressions ? Number(data.impressions) : null,
      clicks:data.clicks ? Number(data.clicks) : null
    }) as Observation
    observationId=observation.id
  }
  const {slug,previous,rationale,audience,channel,goal,href,assertion}=data
  const cta=href==='lead'?'Send request':'Learn more'
  const original=originalPage?.brief.fact
  const fact = original && original.source===data.factSource && original.assertion===data.assertion ? original :
    { source:data.factSource, assertion:data.assertion, capturedAt:ctx.now }
  const result=await propose(ctx,{observationId,slug,previous:previous||null,rationale,ownHeading,
    requestReceiver:href==='lead'?originalPage?.requestReceiver:undefined,
    form:href==='lead'?readFormFields(data):undefined,
    omitGoalReference:href!=='lead'?originalPage?.omitGoalReference:undefined,
    brief:{audience,channel,offer:assertion,goal,cta,href,fact},
    copy:{title:heading,heading,answer:assertion,description:assertion,indexed:data.indexed==='yes'}})
  return openRevision(result.revision.id)
}

export async function app(ctx:Context, request:Request, brand:string, role:'owner'|'editor' = 'owner') {
  const {pathname, searchParams}=new URL(request.url)
  const owner = role === 'owner'
  if (!owner && !(['/app','/app/draft','/app/drafts','/app/results'].includes(pathname) || pathname.startsWith('/app/preview/') || pathname.startsWith('/app/look/picture/'))) {
    throw new Invalid('Owner access required', 403)
  }
  const screen=(html:string)=>new Response(html,{headers:privateHeaders})
  const picture=/^\/app\/look\/picture\/([a-f0-9]{64})$/.exec(pathname)?.[1]
  if (picture) return pictureResponse(ctx.db,request,picture,true)
  if (pathname==='/app/look') {
    const nonce=crypto.randomUUID().replaceAll('-','')
    const scripted=(html:string,status=200)=>new Response(html,{status,headers:{...privateHeaders,
      'Content-Security-Policy':privateHeaders['Content-Security-Policy']+`; script-src 'nonce-${nonce}'`}})
    if (request.method==='GET') return scripted(await lookScreen(ctx,brand,nonce,{saved:searchParams.has('saved'),erased:searchParams.has('erased')}))
    if (request.method!=='POST') return new Response(null,{status:405})
    if (request.headers.get('Origin')!==ctx.origin) throw new Invalid('Invalid origin',403)
    const done=await lookForm(ctx,request,brand,nonce)
    return 'location' in done ? new Response(null,{status:303,headers:{...privateHeaders,Location:done.location}}) : scripted(done.screen,done.status)
  }
  if (request.method==='GET') {
    if(pathname==='/app/checks')return screen(await checks(ctx,brand,await siteChecks(ctx)))
    if(pathname==='/app/move')return screen(await moveIn(ctx,brand,searchParams.has('leads')))
    if(pathname==='/app/results')return screen(await results(ctx,brand,owner,searchParams.get('after')??''))
    if(pathname==='/app/requests'||pathname==='/app/releases')return screen(await releases(ctx,brand,pathname==='/app/requests',searchParams.has('restore'),searchParams))
    if (pathname==='/app/contacts.csv') return new Response(await contactsCsv(ctx),{headers:{...privateHeaders,
      'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="contacts-${ctx.now.slice(0,10)}.csv"`}})
    if (pathname==='/app/drafts') {
      return new Response(editorialView(await draftPage(ctx,searchParams),brand,searchParams.get('revision'),owner),{headers:privateHeaders})
    }
    if (pathname==='/app/leads') {
      const releaseId = searchParams.get('release') ?? ''
      const rawPage = searchParams.get('page') ?? '1'
      if (!/^\d{1,6}$/.test(rawPage) || Number(rawPage)<1) throw new Invalid('Invalid page')
      const page = Number(rawPage)
      const receipt = searchParams.get('receipt')
      const one = receipt===null ? undefined : { receipt, newest: await latestInquiries(ctx) }
      return screen(leadView(await inbox(ctx, releaseId, page, receipt), brand, page, one))
    }
    if (pathname==='/app/answer') return answered(await answerPage(ctx,brand,searchParams.get('release') ?? '',searchParams.get('receipt') ?? ''))
    if (pathname.startsWith('/app/preview/')) {
      const page=await revision(ctx,pathname.slice('/app/preview/'.length))
      return new Response(await withPictures(ctx,page.html,page.body),{ headers:{ ...privateHeaders,
        'Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'" } })
    }
    if (pathname==='/app') {
      const nonce=crypto.randomUUID().replaceAll('-','')
      return new Response(await view(ctx,searchParams,brand,owner,nonce),{headers:{
        ...privateHeaders,'Content-Security-Policy':privateHeaders['Content-Security-Policy']+`; script-src 'nonce-${nonce}'`
      }})
    }
  }
  if (request.method==='POST') {
    if (request.headers.get('Origin')!==ctx.origin) throw new Invalid('Invalid origin',403)
    // Only a moved page or lead file is large.
    const limit = pathname==='/app/move' ? 2_000_000 : 65536
    if (Number(request.headers.get('Content-Length'))>limit ||
        !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) throw new Invalid('Check form format')
    const text=await request.text()
    if (text.length>limit) throw new Invalid('Form too large',413)
    const form=new URLSearchParams(text)
    const args=Object.fromEntries(form)
    if(pathname==='/app/move')return screen(await moveIn(ctx,brand,searchParams.has('leads'),args))
    if(pathname==='/app/checks'){
      const notice=await changeSites(ctx,args)
      return notice ? new Response(await checks(ctx,brand,await siteChecks(ctx,notice)),{status:notice.status,headers:privateHeaders}) :
        new Response(null,{status:303,headers:{...privateHeaders,Location:'/app/checks'}})
    }
    if(pathname==='/app/finish'){
      const result=await finish(ctx,args)
      if (!result?.publishedReleaseId) throw new Invalid('Check the experiment decision',409)
      await verify(ctx,{releaseId:result.publishedReleaseId})
      return openRevision(result.revision)
    }
    if (pathname==='/app/draft') return draft(ctx,args,brand,owner,!!request.headers.get('Accept')?.includes('text/html'))
    if (pathname==='/app/answer') return answered(await answerForm({...ctx,now:new Date().toISOString()},brand,args))
    if (pathname==='/app/notices') {
      await chooseNotices(ctx,form)
      return new Response(null,{status:303,headers:{...privateHeaders,Location:'/app/requests#mail'}})
    }
    if (['/app/leads/elsewhere','/app/leads/suppress','/app/leads/window','/app/leads/qualify','/app/leads/erase','/app/leads/reconcile','/app/leads/delegate','/app/leads/withdraw'].includes(pathname)) {
      const targeted=pathname!=='/app/leads/erase' && pathname!=='/app/leads/window'
      const current={...ctx,now:new Date().toISOString()}
      const action=pathname.endsWith('/delegate')?'delegate':pathname.endsWith('/withdraw')?'withdraw':'record'
      const releaseId=pathname==='/app/leads/suppress' ? await suppress(current,form) :
        pathname==='/app/leads/elsewhere' ? await recordElsewhere(current,form) :
        pathname==='/app/leads/window' ? await changeWindow(current,form) :
        pathname==='/app/leads/qualify' ? await qualify(current,form) :
        targeted ? await reconcile(current,form,action) : await eraseFromInbox(current,args)
      // An erased request is opened again too, so that its page says that it is erased.
      const receipt=args.id ? '&receipt='+encodeURIComponent(args.id) : ''
      return new Response(null,{status:303,headers:{...privateHeaders, Location:'/app/leads?release='+encodeURIComponent(releaseId)+receipt}})
    }
    if (pathname==='/app/verify') return openRevision((await verify(ctx,args)).release.revision)
    const action=pathname.slice(5)
    if (action==='publish'||action==='rollback'||action==='unpublish') {
      const result=await publish(ctx,{...args,expected:args.expected||null},action)
      await verify(ctx,{releaseId:result.id})
      return openRevision(result.revision)
    }
  }
  return new Response(null,{status:404})
}
