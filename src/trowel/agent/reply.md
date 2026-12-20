# Answer one qualified inquiry

A team asked whether a trial is available. The case already identifies the original release and receipt, and the team wants a reply. Use only evidence the company authorises you to read. Check the actual offer and any conditions before writing. A submitted address is unverified. Never disclose account details, confidential terms or case notes.

## Check standing authority

Refresh `tools/list` at this installation's `/mcp`. Business must grant literal `trowel:lead:reply` under an active native owner sponsor. This lists `trowel.lead.reply_status` and `trowel.lead.reply`. Separate `trowel:lead:read` lets you find the reference in `trowel.lead.requests`. Neither aggregate quality, qualification, confirmation nor handoff authority grants replies. A reply grants none of them.

Use the [existing qualification workflow](README.md#qualify-a-request-or-correct-a-decision) only when independently delegated. A current **qualified** fit-v1 decision means someone verified both offer fit and wanted follow-up. Unknowns and negative decisions stop contact. Never infer consent from form entry, experiment participation, receiver sharing, a marketing choice or a count. Answer only this inquiry. No promotion, subscription, sensitive disclosures or promises.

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

Keep this exact call, acting identity and time privately before proceeding. The opaque precondition binds the selection, current route, qualification version and installation sender. Recheck any intervening changes. The example assumes the trial assertion is accurate and complete for this case.

```js
const result = await trowel.lead.reply(action)
```

The Worker resolves one original address internally. It uses a fixed subject and appends an automated assistant disclosure. Supply only plain text up to 2,000 characters with line feeds. Omit addresses, personal information and secrets. Reviewers and approvers can see the exact answer. It can remain in private decision history after contact erasure.

Company policy evaluates one sensitive record and one external recipient classified as new. Autonomous authority executes directly. Review executes and opens a review. For prior approval, wait for the exact decision in `/agents`. The owner can match the reference and version in **Requests → Inquiry reply**. Approval can send immediately. Collect an approved result with the unchanged arguments and original key only under current authority. Refusals describe this call alone. On Pause, Stop, revocation or sponsor loss stop all work under that grant.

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
| `uncertain` | Resend may have committed. Keep on hold. Have the owner check the private dispatch ID, time and provider records. |
| `rate_limited` or `rejected` | Report the refusal. Even a definite rejection consumes this receipt's single attempt. |
| `accepted` | The provider returned an ID. The receiving server may still reject mail. |
| `delivered` | Resend reported delivery to the receiving mail server. This proves neither inbox placement nor reading, signup or sale. |
| `bounced`, `complained`, `suppressed` | Stop. Ask the owner to apply address suppression in Requests and check the provider record privately. |
| `unconfirmed` | No verified delivery outcome on this read. A missing, mismatched, delayed or inaccessible record cannot prove nonreceipt. |

The optional lookup is a sensitive read and an external request to a known provider. It reports only a matching current event. It stores no event history. A local read always reports delivery as unconfirmed. The provider may retain records longer than Trowel.

`eligible` covers local prerequisites. The provider checks the sender at dispatch. `sender_unavailable` requires installation review. An erased, expired, suppressed, changed or missing address cannot be supplied or replaced. Respect page retirement and fresh qualification edits. A correction never resets the one-attempt limit. Do not change keys, widen grants, create another receipt or use handoff to work around any hold.

See [setup, limits and reversal](../../../OPERATIONS.md#updating-to-v0123).
