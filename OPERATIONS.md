# Trowel operations

Start a fresh copy with `npx -y --cache .rer-home/npm @runeditrun/rer@0.2.247 dev just-every/run-trowel`.
It clones Trowel, installs dependencies, sets up a local owner and starts the app.
For later runs, enter `run-trowel` and run `rer dev`. Run first-party operations
from the checkout root. `rer VERB` below means
`npx -y --cache .rer-home/npm @runeditrun/rer@0.2.247 VERB`, matching Trowel's pin
in `package.json`. See [local commands](RUN-LOCALLY.md) and the
[command contract](SEED-COMMAND-CONTRACT.md) for flags and effects.

To install for a real owner instead, run the verbs yourself inside the checkout:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Supply the designated mailbox from company records through a private answers file or `--owner-email`. Open the printed `RER_OPEN` link to sign in as the owner. Development
and demo mail is silently suppressed. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

In dev and demo, invite a person and choose **Sign in as <name>** in operator
access or at `/signin`. The same one-click entry opens `/app` with their assigned
role. Each local browser profile first opens `RER_OPEN` for the checkout key
cookie. Mail is silently suppressed; there is no email-reading step.

## Updating tool discovery for sponsors

From `69073ee6`, keep the Base #967 agent door at `3964f76b29405d0099b0c2f28637044201cf0b04` together with its `base-copies.json` record, Trowel registry and source lock. The changed door files are `index.ts`, `tool-list.ts`, `transport.ts` and `subscriptions.ts`. This retains #964 queue navigation and #965 scope checks. No migration, capability, grant or dependency change is required.

The native filter uses the same workspace role and minimum command roles as calls. It only removes candidates after the door checks effective scopes and answered policy classes. It does no database work. Normal door admission still records the agent and counts requests. See [Discover available tools](src/trowel/agent/README.md#discover-available-tools) for the scope overlaps and limits.

**Local check, 2026-12-20T10:40:19Z.** Save the starting build's `dist` outside the checkout. After building the update, set `TROWEL_DISCOVERY_BEFORE_DIST` to that directory and run `node --test tests/discovery-worker.mjs`. The initial Worker listed all 24 tools under full scopes for both delegated roles even when calls refused. On the same disposable D1, the updated lists matched the owner, editor and member counts of 24, 18 and 0. After the editor lost access and the Worker restarted, the exact held preparation returned `refused` with `execution_failed` and created no second plan. The Worker test compares direct calls with discovery under signed Business credentials, narrower credentials, withdrawal, Pause and Stop. It also checks the editor’s inbox and decision restrictions directly at the native app handler. The subscription and mutable `currentScopes` checks in `tests/discovery.test.mjs` use an isolated local door with those features enabled. Production Trowel uses neither. All handoff responses were simulated locally.

Run `node --test tests/queue-worker.mjs` on the updated build. Leave `TROWEL_BEFORE_DIST` unset for this check. Both the API and dashboard crossed two empty windows per queue to reach two approvals and one review. The older comparison below starts before #964. Checkout verification against Base reported the same 264 unrecorded paths before and after #967, with zero recorded drift. Offline verification passed.

**Undo only this update.** Let active work settle. Restore the complete `69073ee6` build with its matching copy record and lock. Keep the current database, migration ledger, policy, revocations, decisions, opt-ins, erasures and delivery history. Refresh tool lists and expect delegated callers to see extra names again. Both queue cursors still work. The local rollback and re-upgrade retained the refusal, 80/20 split decision, consent withdrawal, receipt erasure and owner confirmation after a lost acknowledgement, with one simulated delivery attempt throughout. Reverting code cannot undo a send or authorize a retry.

## Finding older approvals and reviews

See [Find older decisions](src/trowel/agent/README.md#find-older-decisions) for the dashboard, API continuations and visibility rules. Preserve the query string on `/agents` and both list endpoints. Forward the `Link` header even for an empty array. Treat the signed-in responses as private.

**Update range.** The last release is v0.1.14 (`2a32690f`). The unreleased reconciliation change at `b0d81032` comes first. This change adds only queue navigation and scoped discovery on top of it. The recorded agent door moves from Base `95f0b7ac` through #964 (`24e5e9d8`) to #965 (`270c0a32603162ce6a0ac1c945230a0d3fe2e419`). Keep `queue.ts`, `approvals.ts`, `reviews.ts` and `pages.ts` together with `principal.ts`, `pipeline.ts`, `transport.ts` and the copy record. The existing operator session, Business membership, Stop checks and native role checks still apply. No dependency, CLI pin, grant, policy or schema change is needed. Refresh private tool lists when scopes change. A caller without lead scopes no longer sees the two lead tools.

**Local check, 2026-12-20T10:16:05Z.** Save the built `dist` from `b0d81032` outside the checkout. Build the updated Worker. Set `TROWEL_BEFORE_DIST` to the saved directory and run `node --test tests/queue-worker.mjs`. On one disposable D1 installation, MCP created 400 newer items for another person in each queue. The previous dashboard reported nothing waiting. Only the reviews API linked past the two empty windows. After upgrade both queues advanced independently to exactly two pending approvals and one open review. Stop blocked the saved cursors and decisions across restart. After resumption one exact approval saved one draft, an inactive sponsor prevented the other write and the reviewer marked the review. This checks local Worker behavior only. Checkout copy verification reports the same 264 unrecorded files as the starting commit, with zero recorded drift. Offline verification passes.

**Undo this change only.** Pause decisions and let active work settle. Restore the complete `b0d81032` build on the same installation, retaining D1, the migration ledger, policies, grants, decisions, drafts, opt-ins, erasures and owner reconciliation history. Clear the dashboard cursors and refresh discovery. The previous dashboard and approval list show only the newest 200 stored positions, and tool discovery can again list unavailable tools. Keep exact pending approval URLs private. Re-upgrade to browse older work. The local rollback and re-upgrade preserved the draft and all three decisions. Reverting code cannot reverse a decision or authorize a retry. Never restore an older database over current records.

## Returning to v0.1.12 after using cited copy

No schema change is required. To undo one publication, keep the current software. Check the historical offer against the current source, use `trowel.release.rollback` with the verified release ID and expected live ID, then verify the new release. Rollback can restore superseded terms. Unpublish an invalid offer if no accurate version is available.

For a software downgrade, use the same installation and origin.

1. Pause publishing and scheduled changes. Review active experiments and their sources. Finish each with a current arm and verify its `publishedReleaseId`. If both reads are stale, supersede the split with an accurate replacement or unpublish. Verify the new release or removal and check the experiment ended.
2. Retain a full backup and the original archives. Preserve stores, bindings, grants, retirements, migration records, source reads, drafts, releases, assignments and outcome history. Keep processing withdrawal and respect receiver consent. Never restore an older snapshot over newer history.
3. Return to v0.1.12 and check each public URL against its saved HTML and release ID. The prior reader serves saved pages and reads private drafts, but its editor and review screens lack field citations and its publisher lacks the stale-read check. Leave cited revisions and splits unchanged. Do not re-export, import or apply campaign archives through that reader. It can discard citation and site-read details.
4. Upgrade again before editing or publishing cited pages, starting splits or transferring archives. Reopen Evidence, check the latest source and terms, verify live routes and make fresh import plans from the original archives. An archive alone cannot recreate a site observation.

## Deployment checks

Before a deploy, run the tests for files you touched and `rer build`.
`rer verify` runs the whole suite in CI. With locked dependencies installed,
use the pinned CLI to generate Trowel's offline plan:

```sh
rer deploy --dry-run --json
```

Version 0.2.247 builds locally and uses Base's `local-plan` for Trowel's
`deploy.json`. Expect `"dryRun": true`, `"deployed": false` and
`"providerChecked": false`. The plan makes zero provider requests. Hosted
readiness still requires an owner-authorized deployment and evidence of upload
acceptance, hosted health and any required production mail delivery. Follow the
public [set-up guide](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md).

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Local dev
sign-in uses the checkout’s private key; keep `RER_OPEN` private. Private
settings are kept in `.dev.vars` with mode 0600 and are not copied into build output.

To back up and restore a local installation, stop dev and preview before
exporting. Check that the export succeeded, keep the archive private and run
the import in an empty destination. See the [local recovery steps](RUN-LOCALLY.md#back-up-and-restore-this-installation).

```sh
rer export --output exports/installation.rer
# In the empty destination, restore the latest archive.
rer import --input /private/path/installation.rer --yes
```

When restoring an earlier archive, supply the latest trusted archive from the same installation
with `--journal /private/path/latest.rer`. Erasure and expiry advance the portability epoch.
If the journal refuses the earlier snapshot, restore the newest clean archive. Never bypass the
refusal by dropping the journal. Archive files can hold contact information and mode 0600 does
not provide encryption. Protect backups and the latest journal in encrypted independent storage.
Scheduling, off-host storage and disaster recovery remain duties of the installation operator.

The first signed version starts with an empty installation. Keep applied migration bytes.
Some unpublished trial checkouts carried earlier SQL under the same migration names. The pinned
migration ledger refuses a mismatched history and `/health` returns 503 on an incompatible schema.
Keep the trial database and its source separately if it contains work that matters. Use a fresh
destination to evaluate this release.

Keep a private source reference and configuration backup. Stop writes before taking a database snapshot. Preserve all applied migration names and bytes. Restore to an empty target, validate owner access and revocations, then compare page digests, live routes and aggregate results. Keep sending and traffic off until the comparison succeeds.

## Public routes and measurement

Only published revisions are served at `/p/{slug}`. A request to `/go/{revision}` counts a link activation and redirects to the revision’s HTTPS destination. `/lead/{revision}` accepts same-origin form submissions. Processing consent and optional marketing consent are separate. Reusing the same submitted form
records one request. Replaced and retired forms cannot accept new submissions. Owners open
**Requests** in release history to view and erase contact details. The form sends no email.
Contact details expire after 30 days or sooner under the captured destination policy. Expired
contacts are hidden immediately and redacted on the next scheduled sweep or inbox read. The
hosted schedule must be verified on a real installation. Erasure retains a receipt key and
anonymous aggregates, so the same form cannot restore a deleted contact. Historical delivery
routing is preserved by rollback, including revocation.

### Optional request receiver

The company can set the non-secret Worker variable `TROWEL_REQUEST_RECEIVER` to one canonical public HTTPS endpoint it has authorised to process requests. Use a dedicated URL with no credentials, query, fragment or nonstandard port. The exact URL appears on the form. The agent cannot set this variable. Leave it unset for local intake. This authority is independent of the signed goal receiver.

Require the processor to deduplicate POSTs by the opaque `Idempotency-Key`, accept JSON fields `email`, `marketing` and `synthetic`, and return a 2xx acknowledgement. It must handle the request only, honor the visitor's choice and support erasure and the disclosed retention limit. Trowel follows no redirects. No message or subscription is created here. Local erasure blocks further sends. Coordinate erasure of any delivered copies with the processor.

Use a new revision with the exact `requestReceiver` to offer optional sharing. Only an affirmative choice on that form can bind a receipt. Removing or changing the variable stops new handoffs to the previous endpoint. To withdraw an individual request, erase it in **Requests**. Restoring the same endpoint can resume still-consented, retained receipts. Changing endpoints cannot retarget them. Before reverting to older software, finish weighted splits, restore or retire pages that rely on suppressed references or optional sharing, verify the public result and remove the receiver binding. Keep the records. No migration is required.

### Reconcile an uncertain delivery

A gateway timeout can follow a successful POST. A send in progress holds a one-minute lease. An expired lease, network failure, HTTP 408 or 5xx leaves delivery uncertain. Trowel holds fresh calls too. A later rejection on an older installation cannot settle a preceding unknown result.

1. As the signed-in owner, open **Requests** and select the release, including a historical release, or use the private link supplied by the agent. Match the request, attempt number, UTC time and original processor. Check the **Delivery ID** against that processor’s durable idempotency record across **all** attempts. Use the company’s approved private channel. Keep any notes there.
2. If the processor confirms the request was accepted, select **Received**. Choose **Never received** only if the processor confirms no copy was accepted and no operation is pending. A missing log entry, late reply or expired deduplication window alone proves neither outcome. Leave unresolved cases open. A disabled or changed receiver stays on hold. Never retarget a stored request.
3. **Record confirmation** saves the owner, time and decision without sending anything. Reopen Requests after a conflict. Check the current attempt again before acting. Received closes delivery. Nonreceipt enters the rejected count and permits a separately authorised retry with a fresh call key and the original processor ID. Delivery gives no evidence of a sale.
4. Keep withdrawals and expiry in force. Erasure removes the delivery ID and unlinks attempts and confirmations. Coordinate any remote erasure before losing the identifier where possible, without delaying local erasure. A local decision cannot recall a POST.

The existing `lead_attempts` history retains the original outcome and failure. A lease-free `confirm:<attempt number>` event records the decision with the existing delivered or rejected status. Exclude these events when counting outbound attempts. No migration, processor key copy, free text or new agent grant is involved.

### Returning to v0.1.14

1. Stop handoffs and new sharing, settle active sends and clear held calls before switching Workers. Check **all releases**, including superseded and retired pages. Use the new reader to identify uncertainty. v0.1.14 only displays the latest result and can dispatch again with a fresh key. Leave unconfirmed cases unresolved.
2. Remove `TROWEL_REQUEST_RECEIVER` and record which saved request destinations were enabled while writes are held. Run `UPDATE lead_destinations SET enabled=0 WHERE id='request-v1'` on the installation database. Verify zero matching enabled rows and a null `requestReceiver` from `lead.requests({})`. Keep **both** protections throughout reversal, even for historical releases. Check for outstanding older deployments before resuming intake.
3. Return to v0.1.14 at the same origin with the same stores, history, grants, revocations, retention and erasure journal. Keep handoffs suspended. Preserve all attempts and confirmation events. Avoid restoring an older snapshot. Check request counts and continue erasure.
4. Upgrade again before resuming. Recheck withdrawals, consent, destination authority and processor records. With dispatch still held, restore only expressly authorised destinations and their exact binding. Review uncertainties again in Requests. Leave revoked destinations disabled. Never infer consent from a past handoff or backfill sharing.

Local reversal check (2026-12-20T09:34:13Z). Save the unmodified v0.1.14 `dist` from `2a32690f` outside the checkout. Build the new Worker and set `TROWEL_V014_DIST` to that saved directory. Run `node --test tests/reconcile-worker.mjs tests/reconcile-reversal.mjs`. The disposable receiver saw two POSTs for one commit on v0.1.14 and one POST for one commit with reconciliation. A separate unresolved receipt had zero extra POSTs across reversal.

### Returning to v0.1.13

1. Hold new campaigns and handoffs. Resolve or deny pending approvals and close any outstanding reviews. Inspect each release with `lead.requests`. Let active sends settle. Reconcile uncertain attempts with the processor using the saved delivery ID before deciding whether to retry. A timeout can follow a successful delivery. Erase withdrawn contacts and coordinate any remote erasure. Neither Stop nor a local erase recalls a POST already sent.
2. Use `experiment.list` and `experiment.results` to find weighted tests. Finish each with the expected live ID and a current, verified arm. Verify the new `publishedReleaseId`. If the evidence is stale, retire the page to supersede the test and confirm the termination. The old reader assumes equal allocation. Use the new reader to interpret weighted results.
3. For every route with optional sharing or suppressed references, restore a verified, still accurate revision without those features or unpublish against the current ID. Run `release.verify` and inspect the served form and click destination or confirm a 404. Leave these revisions and experiments inactive on the old reader. It cannot honor reference suppression.
4. Remove `TROWEL_REQUEST_RECEIVER`. Also disable saved request destinations in the installation database. The older internal delivery command does not check the new binding. With writes paused, record which disclosed destinations were enabled, then run the following and confirm no matching enabled rows remain.

```sql
UPDATE lead_destinations SET enabled = 0
WHERE id = 'request-v1' AND EXISTS (
  SELECT 1 FROM tw_releases l JOIN tw_revisions p ON p.id = json_extract(l.body, '$.revision')
  WHERE l.id = lead_destinations.release_id
    AND json_extract(p.body, '$.requestReceiver') = lead_destinations.endpoint
);
```

5. Return to v0.1.13 at the same origin with all stores, other bindings, grants, revocations, receipts, histories, withdrawals, erasure records and migration records intact. No reverse migration or snapshot overwrite is needed. Keep handoffs and campaign archive transfers suspended. Recheck the routes and request counts. After upgrading again, check processor authority and any intervening withdrawals before restoring a binding. Keep disabled destinations off unless expressly reauthorised. Publish a new disclosure for a new processor. Never backfill sharing.

### Signed downstream goals

To accept downstream goals, bind one dedicated high-entropy secret (32 bytes or more) as `TROWEL_GOAL_SECRET` outside Git. It signs goals for any release on this installation, so a new release counts goals without a redeploy. Send JSON to `POST /api/trowel/goal` with the releaseId returned by `release.publish`, an eventId, timestamp and signature. An unknown release answers 404. The signature is lower-case hex HMAC-SHA256 over UTF-8 `JSON.stringify(["trowel.goal.v1", origin, releaseId, eventId, timestamp])`. Use the exact origin without a trailing slash and Unix seconds within five minutes. Re-sign retries with the original opaque event ID. Never use an email or contact identifier for event IDs.

### Carry the clicked release to a signup server

For an owned, trusted receiver that signs goals, set the optional Worker variable `TROWEL_GOAL_DESTINATION` to its exact HTTPS CTA URL. Use the same URL for `brief.href`, including the path, query and fragment. Reserve `trowel_ref` for Trowel. Use a public URL free of credentials, personal data and visitor identifiers. Keep the installation secret on the two trusted servers. Anyone with this secret can sign goals across the installation.

On a measured click to that destination, Trowel adds one `trowel_ref` query parameter before the fragment. Outside a running experiment every measured click on that release gets the same value. For experiments see the receiver changes below. Other destinations, an unset or invalid connection, DNT, GPC, prefetch and verification requests get the original link. Unset the destination to turn off the handoff without affecting outstanding receipts.

On the signup server, verify the incoming URL before rewriting it. Use the [server helper](src/trowel/outcomes/handoff.ts) with trusted configuration on that server.

```ts
const config = configuredHandoff(env)
const releaseId = config && await readGoalReference(new URL(request.url), trowelOrigin, config)
```

For other stacks handling ordinary releases, accept exactly one parameter of the form `releaseId.tag` on the configured endpoint. Verify the tag in constant time as lower-case hex HMAC-SHA256 with the goal secret over UTF-8 `JSON.stringify(["trowel.cta.v1", trowelOrigin, new URL(destination).href, releaseId])`. Use the configured destination before adding the parameter, including any fragment. Browsers omit the fragment from requests.

Keep the verified release ID with the pending signup under the applicable consent and retention policy. Remove the parameter from onward navigation. Leave missing or invalid references unattributed. A reference can be shared and supplies no evidence of a completed action. Only after the actual completion, send the signed goal above with the stored release ID and one stable opaque event ID. Keep both IDs on retry, even after another release takes over the URL.


### Compare native forms

Apply the numbered migrations through `0033_experiment_leads.sql` before updating
the Worker. This adds an intake counter and an indexed form digest. Existing forms
and trial reports need no backfill. Follow the [agent procedure](src/trowel/agent/README.md#compare-accepted-inquiries)
to start a split. During the split, the two verified releases retain their original
forms, inboxes and destinations. A valid unmeasured request increases only the
experiment intake total and enters its release inbox. Leaving stops future attribution
and preserves prior counts. Forms open across a publication change return 409.

Before reverting to a Worker without lead experiments, finish each active lead split
and verify the new publication. To reverse the selection, restore the other verified
release against the current publication ID and verify again. Keep the additive
migration and records. Use the updated Worker to read lead experiment reports.

### Confirm an experiment trial

Apply migration `0032_experiment_clicks.sql` after the earlier migrations. Upgrade the trusted receiver before starting a signed experiment. Use `readHandoff` from the [server helper](src/trowel/outcomes/handoff.ts) in place of `readGoalReference`. It returns null or a verified `{releaseId, clickId}`. A missing click ID on a verified reference identifies the ordinary release protocol above.

For a signed experiment, use a visitor-facing goal such as `First paid start` on both verified releases. The participation notice shows this exact label. Keep private instructions and personal information out of it. Confirm the named event only when it happens. A signup alone does not establish a paid start.

Participation covers measurement for this test only. The receiver must obtain any separate consent it needs before retaining a reference or reporting an outcome. Without permission, discard the reference. If the old notice named the wrong goal, finish that experiment and start a new one with a fresh choice. Never backfill earlier visits or clicks after a later opt-in or a corrected notice. Leaving the test stops further attribution for that assignment and preserves existing counts. Handle withdrawal at the receiver separately.

To reverse the change for a running test, finish it on a verified arm and verify the resulting `publishedReleaseId` before restoring an older Worker. Keep non-signup signed tests off while the old notice is in use. Preserve receipts and assignment history.

For experiment traffic the reference has the form `releaseId.clickId.tag`. Verify the same destination and the HMAC over UTF-8 `JSON.stringify(["trowel.cta.v2", trowelOrigin, new URL(destination).href, releaseId, clickId])`. Strip the reference from onward navigation. Keep the two verified IDs with the pending action under the applicable consent and retention policy. Never log the reference or use it as proof of completion.

Once the configured goal occurs, send `releaseId`, `clickId`, `goal`, `occurredAt`, `eventId`, `timestamp` and `signature` to `POST /api/trowel/goal`. Use the exact configured goal, a UTC completion time from `toISOString()` and a stable opaque event ID. Sign the following UTF-8 JSON with the same HMAC and hex encoding as ordinary goals.

```js
JSON.stringify(["trowel.goal.v2", trowelOrigin, releaseId, clickId, goal, occurredAt, eventId, timestamp])
```

Keep the original click and completion fields on retries. Refresh only the signature and Unix timestamp. A signed release-only receipt still counts for that release alone. The experiment requires an exposed visit and a matching click at or before completion. Delivery after finish counts until the assignment expires. Later delivery counts on the original release only. Withdrawing an assignment stops further attribution. A 204 acknowledges processing and can include a duplicate or withdrawn receipt.
