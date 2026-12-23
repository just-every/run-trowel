// The company's mail relay as its contract describes it, at the network edge.
// Nothing is sent. https://app.runeditrun.com/agents/mail-relay.md
import assert from 'node:assert/strict'

const key = 'test-only-relay-key', base = 'https://relay.example.invalid/api/managed-mail/'
const refuse = (status,code,reason) => Response.json({code,...(reason && {reason})},{status})
const person = email => email.toLowerCase()

export function mailRelay() {
  const messages = [], asked = [], notices = [], calls = [], optedOut = new Map(), outcomes = new Map()
  const relay = {
    /** Answers to enquiries, and the sign-in mail a person asked for. */
    messages, links:asked, notices, calls, optedOut, outcomes, outside:'on', signed:true,
    /** People who confirmed the newsletter. A new stop ends that, as the contract says. */
    subscribed:new Set(),
    bindings:{MAIL_PROVIDER:'rer',MAIL_FROM:'owner@example.invalid',MAIL_API_KEY:key,MAIL_RELAY_URL:base+'send'},
    /** Set per door. Answers in place of the relay, before it did anything. */
    instead:{},
    /** Doors whose answer is lost after the relay did its work. */
    lose:new Set(),
    /** When the relay last heard each person say stop. Null: it has no time of its own. */
    heardAt:new Map(),
    /** A stop told to the relay by another tool or by its own link. */
    stop(email,at=new Date().toISOString()) {
      optedOut.set(person(email),(optedOut.get(person(email)) ?? 0)+1)
      relay.heardAt.set(person(email),at)
      relay.subscribed.delete(person(email))
    },
    asked:door=>calls.filter(call=>call.door===door).map(call=>call.body),
    async fetch(request) {
      assert.equal(request.method,'POST')
      assert.ok(request.url.startsWith(base),request.url)
      assert.equal(request.headers.get('authorization'),'Bearer '+key)
      const door = request.url.slice(base.length), body = await request.json()
      if (door==='send' && body.messageKey?.startsWith('notice:')) return doors.send(body)
      calls.push({door,body})
      const early = await relay.instead[door]?.(door==='outside/opt-outs' ? {...body,emails:body.opt_outs.map(stop=>stop.email)} : body)
      if (early) return early
      const answer = doors[door](body)
      return relay.lose.has(door) ? new Response(null,{status:504}) : answer
    },
  }
  const doors = {
    events:()=>Response.json({status:'recorded'},{status:201}),
    send(mail) {
      if (mail.kind==='auth') {
        // Mail the person asked for. An opt-out does not hold it, and a list field makes it invalid.
        if (mail.listUnsubscribe) return refuse(400,'managed_mail_message_invalid')
        asked.push(mail)
        return Response.json({accepted:true,queued:true,messageId:'<asked.'+asked.length+'@relay.example.invalid>'},{status:202})
      }
      if (mail.messageKey?.startsWith('notice:')) {
        // Told to the people who work here. It names the page and leaves out the visitor.
        assert.deepEqual([mail.to,mail.kind],['owner@example.invalid','transactional'])
        assert.equal(mail.text.match(/\S+@\S+/),null)
        notices.push(mail)
        return Response.json({accepted:true,queued:true,messageId:'<notice.'+notices.length+'@relay.example.invalid>'},{status:202})
      }
      assert.equal(mail.kind,undefined,'an answer to an enquiry is neither a code nor a confirmation')
      // Without this field the relay takes an app's mail for sign-in mail, which opt-outs do not hold.
      assert.ok(mail.listUnsubscribe,'an answer to an enquiry is outside mail')
      assert.match(mail.messageKey,/^[A-Za-z0-9._:-]{1,200}$/)
      if (optedOut.has(person(mail.to))) return refuse(403,'business_mail_recipient_opted_out')
      if (relay.outside!=='on') return refuse(403,'business_mail_recipient_forbidden','outside_mail_off')
      if (!relay.signed) return refuse(409,'business_mail_domain_unsigned')
      const messageId = '<'+mail.messageKey.replace(':','.')+'@relay.example.invalid>'
      messages.push(mail)
      outcomes.set(messageId,{messageId,outcome:'accepted'})
      return Response.json({accepted:true,queued:true,messageId},{status:202})
    },
    'outside/status':({emails=[],messageIds=[]})=>Response.json({outside:relay.outside,
      opted_out:emails.filter(email=>optedOut.has(person(email))),
      opt_outs:emails.filter(email=>optedOut.has(person(email))).map(email=>({email,at:relay.heardAt.get(person(email))})),invalid:[],
      sends:messageIds.flatMap(id=>outcomes.get(id) ?? [])}),
    // Each with the time it was said, so one that comes late is no new stop.
    'outside/opt-outs'({opt_outs}) {
      for (const {email,at} of opt_outs) {
        assert.ok(Date.parse(at)<=Date.now()+2000,at)
        relay.stop(email,at)
      }
      return Response.json({invalid:[]})
    },
  }
  return relay
}
