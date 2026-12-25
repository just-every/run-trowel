# Answer one inquiry

A new request needs two decisions of the owner: does it fit, and may these words go. [One yes covers both](#ask-the-owner-once). When the request is already marked as qualified, start at [Check standing authority](#check-standing-authority).

## Ask the owner once

```js
const {items} = await trowel.lead.requests({releaseId})       // every page of it, see next
const {replyRef, visitorWrote, sameSenderAs} = items.find(row => row.id === receiptId)
const target = {releaseId, replyRef}
const now = await trowel.lead.reply_status(target)
if (!now.mayPropose) throw Error('Read eligibility, approval and sender.missing')
await trowel.lead.propose_reply({
  ...target, version: now.version, precondition: now.precondition,
  text: 'Yes, trials are available. They last 14 days and need no card.',
  idempotency_key: crypto.randomUUID()
})
```

This needs `trowel:lead:reply`, and `trowel:lead:read` to find the request. Write an answer the company's own page or the owner supports. The call waits and names an approval link. Give the owner that link the same day. The owner sees there who asked, what they wrote and the whole mail. **Approve** records in the owner's name that the request fits and that the person wants an answer, and sends the mail. **Decline** sends nothing and records nothing about the request. Give no opinion on fit as a fact: say what the request lacks, and let the owner decide.

Send one call for each request that should get an answer. They wait side by side.

- **The same person wrote twice.** `sameSenderAs` names their first request. Write one answer that covers everything they asked and propose it for that first request. The owner's page shows what else came from the same address and says when an answer already went there.
- **The owner can answer without you.** Under **Requests** they write an answer themselves, or start from the one you proposed, and send it. `reply_status` then shows `already_attempted` with its `disposition`, and your own question sends nothing any more. Read the status before you ask again.
- **The owner has telephoned or written themselves.** Propose nothing. Record it with `trowel.lead.record_elsewhere`, as [the manager guide](README.md) shows. An item with `dealtElsewhere` takes no answer from here.
- **Only the owner knows the answer.** One request gets one answer from here, so do not spend it on “we will get back to you”. Ask the owner first, then propose the real answer.
- **Before you invite a reply** to the mail, ask the owner once whether anybody reads the mailbox it comes from. When nobody reads it, write in the answer that replies to the mail are not read, and where to ask instead: the form, or the telephone number on the company's page.
- **No question.** An item with neither `visitorWrote` nor `hasQuestion` left the address only.
- **Advertising, tricks and mistakes** get no proposal. Tell the owner about them. The owner marks one as ruled out in **Requests**, and `decision: ruled_out` in `reply_status` then says so on your next look.
- **“Do not write to me”**, also written in the form, is an opt-out. Propose nothing, and follow [Handle a complaint or opt-out](#handle-a-complaint-or-opt-out).

`reply_status` says what became of it: `approval.state` `waiting`, `declined` with the owner's reason, or `approved`, and then `disposition: accepted` once the mail left. Until then nothing went out. When the approved call ends in `not_sent` or a refusal of the relay, read `decision`: if it says `qualified`, the first decision stands, and a new `trowel.lead.reply` asks only about the words.

There is no lasting yes for this question. A company rule that names `external` and lets it run unasked would skip the owner, so the call is refused there. Record the owner's decision with `trowel.lead.qualify` and use `trowel.lead.reply`, which then goes out under that rule. Everything below about words, senders, waiting, stops and results holds for both tools.

A team asked whether a trial is available. The case already identifies the original release and receipt, and the team wants a reply. Use only evidence the company authorises you to read. Check the actual offer and any conditions before writing. A submitted address is unverified. Never disclose account details, confidential terms or case notes.

## Check standing authority

Refresh `tools/list` at this installation's `/mcp`. Business must grant literal `trowel:lead:reply` under an active native owner sponsor. This lists `trowel.lead.reply_status`, `trowel.lead.propose_reply` and `trowel.lead.reply`. Separate `trowel:lead:read` lets you find the reference in `trowel.lead.requests`. Neither aggregate quality, qualification, confirmation nor handoff authority grants replies. A reply grants none of them.

Use the [existing qualification workflow](README.md#qualify-a-request-or-correct-a-decision) only when independently delegated. A current **qualified** fit-v1 decision means someone verified both offer fit and wanted follow-up. A negative decision stops contact. An unknown one stops `trowel.lead.reply` until the owner decides, also with one yes as above. Never infer consent from form entry, experiment participation, receiver sharing, a marketing choice or a count. Answer only this inquiry. No promotion, subscription, sensitive disclosures or promises.

## Find and answer the exact request

The following examples use the tool names as methods. Supply `releaseId` and `receiptId` from the private case. Never select the first row, match by address or substitute the latest release. Read the original cited offer with existing page access or use the authorised case record.

```js
let after, item
do {
  const page = await trowel.lead.requests({releaseId, limit: 10, ...(after && {after})})
  item = page.items.find(row => row.id === receiptId)
  after = page.next
} while (!item && after)
if (!item?.replyRef) throw Error('No authorised match')
const target = {releaseId, replyRef: item.replyRef}
const before = await trowel.lead.reply_status(target)
if (before.eligibility !== 'eligible' || before.decision !== 'qualified' ||
    before.disposition !== 'none') throw Error('Stop and check the inquiry')
const action = {
  ...target, version: before.version, precondition: before.precondition,
  text: 'Thanks for asking. Trials are available. What start date would work for your team?',
  idempotency_key: crypto.randomUUID()
}
```

Keep this exact call, acting identity and time privately before proceeding. The opaque precondition binds the selection, qualification version and installation sender, what the visitor sent last, and that the page is still live. Recheck any intervening changes. The example assumes the trial assertion is accurate and complete for this case.

When the owner wants to read the answer first, show them `before.mail.subject`, your text and `before.mail.closing`. That is the whole mail. The company relay adds its own unsubscribe link below. Nothing has to be sent for this, and `trowel.lead.reply` has no draft mode.

```js
const result = await trowel.lead.reply(action)
```

The Worker resolves one original address internally. It uses a fixed subject and appends an automated assistant disclosure. Supply only plain text up to 2,000 characters with line feeds. Omit addresses, personal information and secrets. The `@` sign is refused, also in the company's own mail address: point to where the page shows it. Where somebody's own answer goes depends on `sender.via` in `reply_status`. Through the company's mail relay it reaches the company's support address or the owner. With Resend the mail names no other address, so whoever presses Reply writes to the installation's own sender. Ask the owner whether anybody reads that mailbox before you invite a reply. State a price or a date only as the owner gave it to you for this answer. Reviewers and approvers can see the exact answer. A held reply keeps the text only until it has run, was refused or timed out. Erasing the contact finds saved calls by the inquiry's ID and the address, not by a name in the text.

Company policy evaluates one sensitive record and one external recipient classified as new. A policy that names external work decides alone: autonomous authority executes directly, review executes and opens a review. For prior approval, wait for the exact decision in `/agents`. The owner can match the reference and version in **Requests → Inquiry reply**. Approval can send immediately. Collect an approved result with the unchanged arguments and original key only under current authority. Refusals describe this call alone. On Pause, Stop, revocation or sponsor loss stop all work under that grant.

## Wait for the owner's first yes

Where no policy rule names external work, for example under a single rule for everything, the first answer waits for the owner once a sender is installed. The owner says yes to that answer only, or gives a lasting yes to answers of this kind. Read `_meta["com.runeditrun/standing"]` on the tool `trowel.lead.reply` in `tools/list` before you call: for `trowel.inquiry-reply`, `needed` means the next one waits, `standing` means the owner gave a lasting yes and `not_needed` means policy names it.

A held answer carries `business_request`. Pass its `arguments` unchanged to the Business tool it names, once, so that the request shows on the owner's Today. It holds no words and no address. The Business reads the exact answer from this installation. The owner still decides at the approval link here. Give the owner that link yourself when you have no access to the Business.

`approval` in `reply_status` says what became of the question. It is null when nobody was asked. `waiting` means the owner has not decided: do not ask again under another key. While it waits, `text` holds the words that would go out, so you can tell the owner what they are asked. With `outdated: true` a yes would send nothing any more, so ask the owner to decline it and then ask again. `declined` means the owner said no. The `reason` they wrote is there for the agent that asked, and nothing goes out unless they ask for other words. `yours: false` means another agent asked, so leave the inquiry to it. `eligibility` and `disposition` describe the inquiry and the mail, and still say `eligible` and `none` while an answer waits. Keep the key of the held call to collect its result. The approval keeps no address, because it can be read outside this installation. The signed-in owner sees the address, the question and the number on the approval page here, read from **Requests** at that moment. An answer to another person is a call of its own and can wait beside it: send all you have, and the owner decides each. “Do not start another action” in the held answer means the same inquiry under another key. One inquiry gets one answer, but one person can have sent several. When `lead.requests` shows `sameSenderAs`, answer only the first of them, also under a lasting yes: nothing else holds back a second mail to the same person. `lead.requests` never shows that an answer went out. `captured` and `delivered` there are about handing the request to an outside processor.

A new version of the page ends an answer that waits through `propose_reply`, because the owner decides about the page as it stands: ask again with a fresh status and a new key. It leaves an answer to a qualified inquiry as it is. Read that one again when it changes a price, a date or an offer that they repeat. Do not take the page down while answers wait: that ends each of them, the owner's yes is refused and nothing is sent. Once the page is live again, ask again with a fresh status and a new key.

A visitor can send the same form again with another question, number or address. The last question and number then stand for the whole request, and another address appears in `lead.requests` as a request of its own. Each answer that waits for the earlier send ends. Read `lead.requests` again before you ask again.

A held answer cannot be edited. When the owner wants other words, or a price or a date in it is no longer true, they decline it. Nothing is sent, and you make a new call with the new text and a new key. The contact can expire before the approval does. A yes after that sends nothing.

A lasting yes replaces only that question, and only for calls made after it. An answer that already waits still needs its own yes. Each later answer still needs its own qualified inquiry, fresh status and new key. Stops, opt-outs, erasure, retirement, policy limits, Pause and Stop hold as before, and one inquiry gets one answer. The owner takes the yes back on `/agents`, also while an answer is being prepared. `standing_approval_withdrawn` means that happened first: read `reply_status`. If nothing was sent and the answer is still wanted, make the same call with the same key. Company policy or a newer lasting yes can decide it. Otherwise it waits for the owner. Never repeat an answer whose outcome is `uncertain`. An answer the owner approved before the take-back can still go out once. The receipt's `yes` says `once` or `standing`. It says `once` too when the lasting yes was taken back before that answer started, because then nothing stands.

## Read the disposition

Use a fresh read even after a lost response. This example uses Web Crypto to compare the recorded call with the saved random key. The local read contacts no provider.

```js
const state = await trowel.lead.reply_status(target)
const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(action.idempotency_key))
const expected = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
const matched = state.callHash === expected && state.attemptedVersion === action.version
if (matched && state.disposition === 'accepted') {
  // Only with authority for this external lookup.
  const evidence = await trowel.lead.reply_status({...target, checkDelivery: true})
  // Report evidence.disposition and evidence.delivery separately.
}
```

| Evidence | What to report or do |
| --- | --- |
| Missing or different hash, `none`, `unavailable` | No attributable attempt established. Check for a hold or erasure. Never repeat a write to find out. |
| `sending` | Wait. The claim becomes uncertain after 60 seconds if unfinished. |
| `uncertain` | The provider may have committed. Keep on hold. Have the owner check the private dispatch ID, time and provider records. |
| `rate_limited` or `rejected` | Keep the original result. Follow the recovery procedure below only under separate standing authority. |
| `accepted` | The provider returned an ID. The receiving server may still reject mail. |
| `delivered` | Resend reported delivery to the receiving mail server. This proves neither inbox placement nor reading, signup or sale. |
| `bounced`, `complained`, `suppressed` | Stop. Use the complaint procedure below. Have the owner verify the provider record privately. |
| `unconfirmed` | With `disposition: none` and `attempt: null` nothing was sent. Otherwise no verified delivery outcome on this read. A missing, mismatched, delayed or inaccessible record cannot prove nonreceipt. |

The optional lookup is a sensitive read and an external request to a known provider. It reports only a matching current event. It stores no event history. A local read always reports delivery as unconfirmed. The provider may retain records longer than Trowel.

`eligible` covers local prerequisites. `not_qualified` also stands where nobody has assessed the inquiry yet. The provider checks the sender at dispatch. `sender_unavailable` means no sender is set up. `sender.missing` names each setting that is still open, for example `TROWEL_REPLY_DOMAIN_ID`, and it does so before the inquiry is qualified too. Read it as soon as the first inquiry is there, so that the owner hears about it before they expect an answer to go out. Until then nothing tells you whether answers can be sent: say so. Their operator follows [Enable one reply per inquiry](../../../OPERATIONS.md#enable-one-reply-per-inquiry) for Resend or [the company's mail relay](../../../OPERATIONS.md#through-the-run-edit-run-mail-relay). An erased, expired, suppressed, changed or missing address cannot be supplied or replaced. Respect page retirement and fresh qualification edits. A qualification edit never clears an earlier attempt. Do not change keys, widen grants, create another receipt or use handoff to work around any hold.

## Handle a complaint or opt-out

Stop contact immediately. Match the authorised complaint to the exact original receipt and release as above. With separate `trowel:lead:read` and `trowel:lead:suppress` you can select `item.replyRef` without send authority. Stop the example above at `target`. You need no positive assessment, active sender or provider check. The native request must retain its unchanged address. If the complaint cannot be matched privately, refer it to the owner. Never search by address.

Under owner-sponsored suppression authority and company policy for sensitive and destructive work, save this action privately and call once before erasure.

```js
const stop = {...target, idempotency_key: crypto.randomUUID()}
const block = await trowel.lead.suppress(stop)
if (block.status !== 'suppressed') throw Error('Keep contact on hold')
```

This permanently blocks the case-insensitive mailbox across all releases and future submissions. It cannot recall a claimed message. There is no undo. The native owner can still use **Requests → Permanently suppress replies**. Keep related work on hold while a decision is pending. After a lost result check the original decision or, with reply scope, read `reply_status` for `suppressed`. Keep the same key and arguments for authorised collection. A conflict alone proves nothing. Handle aliases separately. If the company sends through its Run Edit Run mail relay, Trowel passes the stop on by itself and `stop.relay` in `reply_status` says how far it got. Otherwise [carry it to the other tools](README.md#carry-stops-between-tools).

## When the relay holds a reply

Through the relay, Trowel asks about the person right before a reply leaves, also after an approval. A refusal names the reason and nothing was sent.

| Code or `reason` | What to do |
| --- | --- |
| `recipient_opted_out`, `opted_out` | They told another of the company's tools to stop. Final. Never write to them from any tool. |
| `relay_unanswered` | Nobody said whether you may write. Read `reply_status` later and make a new call with a new key. |
| `relay_limited` | The relay takes no more questions for now. Wait the seconds it names, then make a new call with a new key. |
| `outside_mail_off`, `domain_unsigned`, `relay_refused_sender` | The owner has something to settle at the relay. The inquiry keeps its answer. Tell the owner once, then make a new call. |
| `reply_address_forbidden` | The same. The relay does not accept the company's address for replies. The owner saves a support address in Run Edit Run. |
| `recipient_invalid` | Refer the inquiry to the owner. |

`rate_limited` comes with `limit` and `retryAfter`. `person` concerns this recipient alone, so go on with the others. With `tool`, `company`, `owner` or `platform` hold every reply until then. This inquiry needs a [new attempt](#recover-a-refused-attempt).

`checkDelivery: true` asks the relay, so the company’s rule for what leaves the company applies. Where that rule asks first, each check waits for the owner’s yes, so leave it out unless the owner wants to know. It reports `handed_on` when the relay passed the mail on, `suppressed` when the person opted out while it was queued, and `refused` for another refusal there. None of them is proof that it arrived. `unconfirmed` means they may have it: never send the answer again, by any key or tool. If `stop.wroteAgain` is true, the person came back after stopping. Tell the owner, who decides.

## Recover a refused attempt

The first trial answer received a definitive refusal. You have verified a corrected answer privately. Refresh discovery. In addition to reply authority you need literal `trowel:lead:recover` for a new attempt. This scope alone lists the sensitive local read `trowel.lead.reply_history`. Each recovery still spends a new external action under current policy. Never reuse an approval or retry automatically.

Read `reply_status` again under both scopes. Check the latest attempt number and saved key hash as above. If another manager has acted, use `reply_history({...target, attempt: 1})` for the original record. A null record proves nothing. Never act on a superseded refusal. A `backoff` means wait until at least `retryAfter` UTC and read again. No timer sends a message. Keep `already_attempted`, uncertainty, acceptance and missing evidence closed.

Recheck qualification, the original offer and wanted follow-up. Stop for any complaint, opt-out or unresolved contact issue. For example, given the original `action` and its `expected` hash above, this is a separate decision after a fresh read.

```js
const latest = await trowel.lead.reply_status(target)
if (latest.attempt !== 1 || latest.callHash !== expected ||
    latest.attemptedVersion !== action.version || latest.decision !== 'qualified')
  throw Error('Reconcile before proceeding')
const correction = latest.disposition === 'rejected' && latest.eligibility === 'correction_required'
const waited = latest.disposition === 'rate_limited' && latest.eligibility === 'eligible'
if (!correction && !waited) throw Error('Keep this attempt closed')
const next = {
  ...target, version: latest.version, precondition: latest.precondition,
  text: correction ? 'Trials are available by request. Which dates would suit your team?' : action.text,
  idempotency_key: crypto.randomUUID()
}
// Save next privately. Proceed only for an independently verified, authorised answer.
const outcome = await trowel.lead.reply(next)
const current = await trowel.lead.reply_status(target)
const original = await trowel.lead.reply_history({...target, attempt: 1})
```

Compare attempt 2 with the hash of the new key. Report each disposition separately. An unchanged answer with only whitespace edits cannot correct a rejection from the same sender. A changed answer or installation sender is only a technical check. Verify the underlying problem was fixed. On a conflict or lost result stop and read again. The previous key can only identify previous work.

See [recovery and reversal](../../../OPERATIONS.md#inquiry-recovery-and-complaints) and [sender setup](../../../OPERATIONS.md#updating-to-v0123).
