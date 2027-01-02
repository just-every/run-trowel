# Trowel operations

To keep an installation, read the one section you need. Each has its steps in order:

* [Back up and prove the copy](#back-up-and-prove-the-copy)
* [Update, and go back](#update-and-go-back)
* [When it stops working](#when-it-stops-working)
* [Delete a person, and restore a backup afterwards](#delete-a-person-and-restore-a-backup-afterwards)

The rest is reference for single features and releases.

Start a fresh copy with `npx -y --cache .rer-home/npm @runeditrun/rer@0.2.282 dev just-every/run-trowel`.
It clones Trowel, installs dependencies, sets up a local owner and starts the app.
For later runs, enter `run-trowel` and run `rer dev`. Run first-party operations
from the checkout root. `rer VERB` below means
`npx -y --cache .rer-home/npm @runeditrun/rer@0.2.282 VERB`, matching Trowel's pin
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

## When it stops working

Look before you change anything. Keep the database: no fault below needs a reset, a restore or a new installation.

1. Read `/health`. It answers 503 with a `reason` and a `next` step when the store does not fit the release. If a local copy does not start, read the error that `rer dev` prints instead.
2. Open a published page, then `/app` and **Requests** as the owner.
3. Read `trowel.campaign.results` for a live release (`inquiryRelay`) and `trowel.lead.stops` (`relay`). They name what waits and why.
4. Compare the settings with your private copy. Print names only, never values.

| What you see | What to do |
|---|---|
| `/health` 503, `migrations_missing` | An update stopped half way. Run it again from the same checkout: `rer deploy`, or `rer dev` for a local copy. It applies only what is missing. Do not go back to the older version first. If it stops with `already exists`, read the next row |
| `rer dev` or `rer setup` stops at a migration with `already exists` | On a local copy: the migration ran but the ledger does not say so. [Record it](#record-a-migration-that-ran). On a hosted installation change nothing and ask Trowel's maintainers |
| `/health` 503, `database_unavailable` | The database did not answer. Try again, then check the `DB` binding and the provider's status |
| A setting is missing from `.dev.vars` | Put it back from your private copy. Without one, `rer dev` makes a new `SESSION_SECRET`, `INSTALLATION_KEY` or `SETUP_TOKEN` by itself. A new `SESSION_SECRET` signs everybody out and loses nothing else |
| A setting is missing on the hosted Worker | `rer deploy --set-secret NAME --env-file /private/path/settings.env` |
| `inquiryRelay` is `held` with `relay-refused-sender`, or a stop reads `relay_refused_sender` | The mail relay key has expired or was withdrawn. Make a new one in Run Edit Run and set `MAIL_API_KEY` as above. What waited goes out by itself with its original keys, so nothing is sent twice. A wait that is already set still runs out first, so look again after the next hourly run. Do not send or record anything again. Sign-in mail was refused too: ask people to request a new link |
| `/health` 200 with `schedule.state` `overdue`, or the other tools hear nothing without an error | The hourly schedule stopped, at the latest at `since`. `/health` can tell only from a contact kept past its limit, so no `schedule` there proves nothing. List the Worker's Cron Triggers in the Cloudflare dashboard. `2-59/5 * * * *` must be there: Trowel runs every five minutes and does its hourly work in one of these runs. Run `rer deploy` and look again. If it is still missing, add it there. Then look at its past runs in the same place |
| One inquiry is in Requests but the Business never heard of it, and nothing waits | Trowel reports only measured inquiries. `localOnly` in `inquiryRelay` counts the others. This is no fault and there is nothing to send |

The schedule clears expired contacts, passes on stops and sends waiting reports. After a gap its next run catches up by itself, reports at about 10 an hour. Contacts kept past their limit are cleared in that run. A stop that waited more than 30 days is no longer passed on: read those with `trowel.lead.stops` and tell the other tools yourself.

### Record a migration that ran

Stop the copy with `rer dev --stop` and copy `.wrangler/state` to a private place. Then compare what is there with the file that `rer dev` stopped at, here `migrations/core/0044_lead_stops.sql`:

```sh
npx wrangler d1 execute marketing-trowel --local --command "SELECT type, name, sql FROM sqlite_master WHERE tbl_name='lead_stops'"
```

Every table, index and trigger that the file creates must be there with the same columns and rules. Comments and spacing do not count. If the file also changes rows, or anything is missing or different, change nothing and ask Trowel's maintainers. Otherwise record it and start again:

```sh
npx wrangler d1 execute marketing-trowel --local --command "INSERT INTO d1_migrations(name) VALUES('0044_lead_stops.sql')"
rer dev
```

## Give it a public address

A private copy serves its pages on this computer only. `trowel.release.verify` says so with `reach: this-computer`. For buyers to open a page, the owner puts Trowel on their own Cloudflare account. An agent can prepare all of it except the account, the token and the domain's DNS.

1. In Cloudflare, choose the account's workers.dev subdomain under **Workers & Pages**. Create an API token. `rer setup` lists what the deploy still needs, with the permissions of the token.
2. Save the account ID, the token and the other settings `rer setup` names in a private file outside Git, for example `.env.trowel` with `chmod 600`.
3. For your own domain, add `PUBLIC_ORIGIN=https://pages.example.com` to that file, without a slash at the end. Attach that host name to the Worker in Cloudflare, under **Settings > Domains & Routes**. Without this line the address is the workers.dev one.
4. Stop the private copy with `rer dev --stop`. Check the plan with `rer deploy --dry-run --env-file .env.trowel`, then run `rer deploy --env-file .env.trowel`.
5. Sign in at the new address and connect it to the Business. Agents then use its `/mcp`.

The hosted installation starts empty. Pages, searches and requests of the private copy stay on this computer, so make the pages again there. A page also carries the address it was saved under as its canonical address. After any later change of address propose each page again with its current revision as `previous`, then publish and verify it. Publishing the old revision again keeps the old address in the page.

## Finding older approvals and reviews

Sign in at `/agents`. **Waiting for approval** lists the pending requests you can see. Open one to check the agent, its sponsor, the proposed action and when it expires. Under **Details**, check **Who decides**. If an item has left the list, use its original private approval link to check the outcome.

**To review** shows open or flagged reviews of work that already ran. Pause and Resume leave these reviews in place. Authorised reviewers can inspect them while agents are paused.

Follow **Older approvals** and **Older reviews** independently, even when a queue has no visible items. Each link keeps the other position and the selected revision. Each **Newest** link resets one queue.

With a signed-in person’s session, `GET /agents/api/approvals` and `GET /agents/api/reviews` also show visible history. Follow each list’s own `Link` through empty arrays until the header is absent. Preserve query strings and response headers through proxies. Keep cursors and decision links private. A cursor confers no access. See [Find older decisions](src/trowel/agent/README.md#find-older-decisions).

## Pause and waiting approvals

**Pause agents** on `/agents` and Pause in Business each block new agent calls here. Let work in progress finish and check what ran. What still waits depends on how the agent got access. This corrects the advice about waiting approvals in the 0.1.48 and 0.1.49 release notes.

* **A key the owner made at `/agents/keys`.** A request from your own agent can stay pending through either pause, even with a Business connected. One example is a request to save a draft with a **Look and work** key. **Stop** on `/agents/keys` revokes that key. Its request can still be listed, but a yes can no longer run it.
* **Access issued by the Business.** Either pause refuses a pending request under that authority (`approval_authority_lost`). Business Stop ends that access and refuses pending requests under it (`sponsor_unavailable`).

**While paused**, leave a request unanswered if you plan to decide later. An authorised approver can still choose **Decline** to close it. Giving the final approval during Pause can close it as refused (`agents_paused`) without running it.

**Check the request’s deadline.** An expired key cannot make new calls, but a request it made can still run with approval. Each request has its own expiry time (`expires_at`), set by policy up to 30 days from when the agent asked. Time spent paused counts.

[Check both lists](#finding-older-approvals-and-reviews) before and after **Resume agents**. That button lifts only the local pause. If you see **Paused in Business**, that pause still holds. Resume neither runs waiting requests nor reopens refused, declined or expired ones.

Once both pauses are off, check each pending request against the current record. Choosing **Approve** can run the action immediately. It runs at most once, after all required approvals and only if the sponsor, permissions, policy and evidence still allow it. Never approve to clear the list or resubmit to find out what happened.

## Updating tool discovery for sponsors

v0.1.16 builds on v0.1.15 (`08a84ea1`). Keep the complete recorded agent door from Base `3964f76b29405d0099b0c2f28637044201cf0b04` with its copy record, Trowel registry, routes and source lock. This includes #964 scoped discovery, #965 queue navigation and #967 sponsor filtering. No migration, grant, policy, binding or dependency change is required.

Refresh `tools/list` on connection and after role, credential or policy changes. Trowel offers no list-change subscription. A stale client may show a forbidden action, miss newly available work or mistake an empty window for the end. Update the client or use the signed-in dashboard. Keep native scope restrictions in place. Discovery uses the current workspace role, effective scopes and answered policy classes. It cannot decide receipt eligibility or guarantee execution. Calls, approvals and effects still need current authority. See [Discover available tools](src/trowel/agent/README.md#discover-available-tools).

## Limit on new inquiries

One network can leave 60 new inquiries in each quarter of an hour. Later ones get 429, are not stored and are not counted, so one machine cannot bury the real inquiries. A repeat of an inquiry already stored is still confirmed. An IPv6 network is its first 64 bits. The counter is a row in `oa_limits` whose key starts with `inquiry:`. It holds a digest made with `SESSION_SECRET`, never the address, and the hourly schedule removes it once its quarter of an hour has passed. The limit relies on the `CF-Connecting-IP` header that Cloudflare sets. It counts each network by itself, so also add a Cloudflare rate limiting rule or challenge on `/lead/*` to a public installation. The number is `perNetwork` in `src/trowel/leads/intake-limit.ts`.

## Mail when a request arrives

Each active owner gets a mail when a visitor sends a request. It goes through the service that also carries the sign-in links: `MAIL_PROVIDER` (`resend`, `sendgrid`, `cloudflare` or `rer`), `MAIL_FROM` and `MAIL_API_KEY`, with `MAIL_RELAY_URL` for `rer` and `MAIL_ACCOUNT_ID` or the `EMAIL` binding for `cloudflare`. Nothing else has to be switched on. A copy with local sign-in or a demo sends none. **Requests** then says that nobody is told and names what is missing.

**What it says.** The page, the time and a link to the request behind the sign-in. The visitor's address, question and telephone number stay out of it.

**How often.** The first request is told at once. For ten minutes after a mail, later requests wait and then go together in one. The schedule in `wrangler.jsonc` runs every five minutes for them. Its other work still runs about once an hour: one run in each hour takes it, and the next one does when that run was missed. During Pause and Stop nothing goes, and what waited is told in one mail afterwards. A request that was answered, ruled out, erased or has expired by then is left out.

**When it fails.** A mail the service refused goes again with whatever has come since, after 5 minutes at first and a day at most. A mail whose answer was lost is never repeated, because it may have arrived. **Requests** says so to the person it was for.

**Turn it off.** Each owner chooses for themselves with **Stop these mails** under **Requests**.

**After a restore.** A backup holds requests as waiting that somebody was told of since. Trowel mails none of them again: what waited in the backup counts as uncertain, and **Requests** says so. It sees a restore by `rer import` at once, and any other one, such as a SQL file or D1 Time Travel, when the schedule had not run on that store for 20 minutes. If you put a SQL copy to work sooner than that, first run this on it:

```sh
npx wrangler d1 execute trowel-production-db --remote --command "UPDATE lead_notices SET state='uncertain' WHERE state='waiting'"
```

The same holds when the schedule itself stood still for 20 minutes: requests that waited before it are not mailed, and those that come since are.

**Update and way back.** Apply `0051_request_notices.sql` and `0053_schedule.sql` before switching the Worker. The new Worker reports unhealthy without them. The tables are empty, so nobody is told about older requests. An older Worker ignores them and tells nobody. `wrangler rollback` leaves the schedule as it is, so an older Worker would do its hourly work every five minutes. That does nothing twice, but it asks the mail service more often than needed. Set the Cron Trigger back to `17 * * * *` in the Cloudflare dashboard, under the Worker's settings. The next `rer deploy` of a newer version sets `2-59/5 * * * *` again.

## Answer a request yourself

An owner opens **Requests**, chooses **Answer**, writes, reads the whole mail and sends it. This needs no connected Business and no agent. When an agent has proposed an answer that still waits, its words stand in the form as a start.

**What it needs.** The mail service of the sign-in links: `MAIL_PROVIDER` (`resend`, `sendgrid`, `cloudflare` or `rer`), `MAIL_API_KEY` and `MAIL_FROM` as one bare address with its domain in lower case. `cloudflare` also needs `MAIL_ACCOUNT_ID` or the `EMAIL` binding. `rer` needs what [answers through the relay](#through-the-run-edit-run-mail-relay) need. With Resend and `TROWEL_REPLY_DOMAIN_ID` set, Trowel also checks the domain before each answer. An agent's answers still need the sender described under [Enable one reply per inquiry](#enable-one-reply-per-inquiry). A private copy with local sign-in sends nothing: the screen names what is missing and opens the owner's own mail program.

**What holds it.** The same as an agent's answer. It goes only to the address on the request, once. A person who told Trowel, another of the company's tools or its mail relay to stop, an erased or expired contact, a request that was ruled out, a page that was taken down, Pause and Stop each hold it, and the screen says which. A refused answer can be corrected and sent again when the service allows it. An answer whose result was lost is never sent again from here. Check it with the mail service.

**What is kept.** The time, the result and digests, not the words. Sending an answer to a request that nobody had assessed also records it as qualified. Correct that on the request afterwards if it is wrong.

## Requests dealt with elsewhere, and what came of them

Trowel learns nothing of a telephone call or of a mail from somebody's own mailbox. Record it, or the request stays open and somebody writes to that person again.

**Record it.** An owner opens the request under **Requests**, expands **Dealt with elsewhere** and chooses who, how and on which day. Anybody who can sign in here can be chosen. The request then no longer counts as open, no further mail tells an owner about it, and nothing goes to that person about it: no answer by an owner or an agent, and no handoff to another company by an agent. An answer that waits for a yes no longer goes out. **Correct it** or **Take it back** in the same place. An answer that went out from here cannot be recorded over, and while one is being sent nothing is recorded.

**What it is not.** It says nothing about whether the request fits, is no yes to marketing and no stop, and is never shown as an answer from Trowel. It stands for one request. Another request from the same address stays open and says that somebody dealt with the other one. When the form comes again with another question, number or address, the request is open again and the earlier record stays in sight.

**By an agent.** With `trowel:lead:qualify` and an owner sponsor an agent can record what the person it acts for told it, with `trowel.lead.record_elsewhere`. It is sensitive work, so your company policy lets it run, asks you first or shows it to you afterwards. It cannot change or take back what somebody else did.

**What came of them.** **Requests** shows a line for each month: asked, answered here, dealt with elsewhere, ruled out, uncertain and open. A request counts in the month it came (UTC), also when the answer goes out later. The numbers stay when a contact expires or is erased, because then only the number is kept. They hold no address, page or request. Counting starts with the first request after the update to 0.1.45 and names that day. Earlier months are not shown, because nobody can tell any more what came of requests that have expired. An agent reads the same numbers with `trowel.lead.requests({view: 'months'})` under `trowel:lead:read`.

An export holds the records and the numbers. After a restore the numbers stand as they were on the day of the backup.

## The company's look

An owner chooses a colour, a logo and up to 12 photos under **+ → Colour, logo and photos**, or lets an agent do it. Page versions made from then on take the look. Pages published before stay exactly as they are.

**Pictures.** PNG, JPEG or WebP, up to 750 KB and 4,096 pixels on each side. They stand in D1 without position, device and time, and backups include them. While an agent's call waits for a yes, it keeps the picture as it was sent until the decision or the deadline. A picture opens for the public only once a page that shows it is published.

**Delete a picture for good.** Take it off the live pages first. Deleting removes it from every page version, and copies can remain in visitors' browsers. Backups made before that no longer restore, so make a new one.

**Update and way back.** Apply `0052_company_look.sql` before switching the Worker. The new Worker reports unhealthy without it. It adds `tw_looks` and `tw_pictures`, both empty, so no page changes. Before you go back to an older Worker, publish the pages that show a logo or photos again without them: an older Worker cannot open the pictures. A published page keeps its colour and heading there, and the thank-you page is Trowel's green. A new version made there has no look. Keep both tables. The pictures return with the newer Worker.

## Check a page of your own website

**Site checks** opens one page at a time, on a hosted copy with a public address. An owner adds the website and proves it with the file or tag the screen shows. Trowel reads the proof again before each check, so removing it ends the checks. Before each request it asks `cloudflare-dns.com` for the name and stops when any address of it is private. The request itself looks the name up again: see [where a check can lead](#where-a-check-can-lead). It respects `robots.txt`, follows no link and changes nothing. The website sees the name `TrowelAudit/1.0`. Removing a website deletes its checks. An agent needs the scopes `trowel:site:read` and `trowel:site:write`, which keys made before this version do not have. This needs no migration. An older Worker keeps the recorded checks.

### Where a check can lead

| Where Trowel runs | What holds for each request, redirects included |
|---|---|
| Your Cloudflare account, through `rer deploy` or Run Edit Run | Trowel looks the name up first and stops at a private address. For the request itself it relies on Cloudflare, which [documents](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections) that it refuses a name that leads into a private range by then |
| The same without the flag `global_fetch_strictly_public` | No check runs. Without it, a request to a name of your own Cloudflare zone goes to its server directly, past Cloudflare Access and the firewall. **Site checks** and `trowel.site.list` say so. `rer deploy` sets it |
| `rer dev`, `rer preview` or a demo | No check runs. A local runtime opens private addresses |
| Any other server, or a local copy given a public `AUTH_ORIGIN` through a tunnel | Not supported. Trowel cannot tell that Cloudflare's refusal is missing there, so do not use Site checks |

**Status 530.** Cloudflare gives this status when it cannot reach a website. The server may be off, or the name may lead nowhere or into a private network. The status does not say which, and a server can send it itself, so Trowel says only that the page was not read. Open the website yourself. If it does not open, check its server and its DNS settings. An agent reads `outcome: "unreachable"` and `issues: null`. It reads `private_address` when the first lookup already found a private address.

**When the whole website is down,** the proof cannot be read either. Then no page is opened and no check is recorded. **Site checks** says why, and an agent reads `forbidden` with the same words. Leave the proof where it is and check again once the website opens.

## Business inquiry reports

Trowel tells the company's Run Edit Run Business about each measured, non-synthetic inquiry once. This needs `MAIL_PROVIDER=rer`, the assigned `MAIL_RELAY_URL` and its private `MAIL_API_KEY`, the same settings that send sign-in mail through the Business. Nothing else has to be switched on. With any other mail provider, a missing or invalid setting, local sign-in or demo mode, Trowel queues and sends nothing, and campaign results say `relay-not-configured`.

**What is sent.** One `POST` to `events` beside the configured relay URL, authorized with the relay key. The body is `{"type":"product.lead_received","idempotency_key":"<receipt>"}`. The key is the random UUID that the capture already writes to `tw_outcome_receipts`. It is unrelated to the visitor, form, page, release or delivery. No address, choice, page, count or date leaves. The relay URL and key come only from installation settings. Redirects are not followed.

**When.** The capture transaction queues the report in `tw_inquiry_reports`. The visitor is answered first, then Trowel sends what is due. The hourly schedule sends the rest, up to 10 reports in each run. A long backlog therefore clears at about 10 an hour, faster while inquiries arrive.

**Which relay takes reports.** A relay URL ending `/api/managed-mail/send` has `events` beside it. One ending `/api/managed-mail/domain/<worker>/send` does not yet. It still sends sign-in mail, but each report gets 404 and waits as `relay-unavailable`. Inquiries are captured as usual and nothing is lost. The waiting reports go out with their original keys once the installation has a relay URL and key that take them.

| Relay answer | Result |
|---|---|
| 201 or 200 | Reported. Never sent again |
| 409 `business_paused`, or 409 without a code | Waits |
| 409 with any other code, or 400 | Refused. Kept, never sent again |
| Anything else, or no answer in 10 seconds | Waits |

A waiting report goes again with the same body after at least five minutes, or after a longer `Retry-After` in seconds, up to a day. One wait holds all waiting reports. Pause on `/agents`, Pause in Business and Business Stop hold reports while capture and queueing continue. They cannot recall a request already sent. Reports resume when the hold ends.

**Check it.** Read `inquiryRelay` in [campaign results](src/trowel/agent/README.md#count-measured-inquiries). `answer` in `tw_inquiry_reports` keeps the last HTTP status and code for an operator. Contact erasure leaves these rows alone because they hold no contact link. Archives include them, so a restored copy repeats the same keys. Settle or remove waiting rows before connecting a copy to a different Business.

**Update.** Apply `0043_inquiry_reports.sql` after 0042, before switching the Worker. The new Worker reports unhealthy without it. The migration creates an empty table. Inquiries captured earlier, or while no relay was configured, stay `localOnly` for good, because nothing recorded that they were owed to the Business.

**Undo.** Put back the previous Worker on the same store and keep the table and ledger. It ignores the table, so nothing is sent. Waiting reports stay and go out with their original keys if the newer Worker returns. Inquiries captured in between stay local. Reports already recorded cannot be withdrawn from here.

With the build in place, run `node --experimental-strip-types --test tests/business-relay.test.mjs tests/business-relay-worker.mjs`. The Worker, storage and schedule are real and the relay is simulated at the network edge.

## Stops across the company's tools

A person who tells the company to stop is not written to again by Trowel, whichever tool they told. How Trowel hears of it depends on how the company sends mail. Sign-in mail and owner notices stay outside all of this.

### Through the Run Edit Run mail relay

This needs `MAIL_PROVIDER=rer`, `MAIL_API_KEY`, `MAIL_FROM` as a bare address and a `MAIL_RELAY_URL` ending `/api/managed-mail/send`, on an HTTPS origin with local sign-in off. Inquiry replies then go through the relay and need no Resend domain. The owner turns on **Mail to customers and prospects** once in Run Edit Run under Settings > Domain. No agent can. A relay URL under `/api/managed-mail/domain/` reaches only the owner, so inquiry replies stay `sender_unavailable`.

By the [relay's contract](https://app.runeditrun.com/agents/mail-relay.md) an answer to an enquiry is mail to a person outside the company. Trowel sends it as that and never as list mail, sign-in mail or a receipt. The relay sets the sender, the footer and the unsubscribe link. If the person writes back, that mail goes to the company's support address or the owner, because Trowel reads no mail.

**A stop told to Trowel** goes to `outside/opt-outs` beside the relay URL once, right after it is recorded. The hourly schedule sends what is left, up to 1,000 people and 24 calls in each run, and the people who told Trowel first. When the relay refuses a list without saying whom it means, Trowel sends it in halves, so one bad address holds up nobody for long. Each stop goes with the time it was said, or the time Trowel heard of it, so a late one does not end a subscription the person has confirmed since. Trowel still repeats nothing without need. It asks `outside/status` about a list before it sends any of it, and again before a later run repeats an attempt. When the person is on the relay's list already, the time in `opt_outs` decides. The relay's time is the same or later: it has this stop, and nothing is sent. It is earlier, or the relay has none: that was an older stop, and this one goes out. A lost answer is settled the same way.

| `relay` | Meaning |
|---|---|
| `waiting` | Owed to the relay. Trowel tries again after five minutes or the relay's `Retry-After` |
| `given` | The relay has it. For a stop from another tool that came without a time, it has some opt-out of this person |
| `unconfirmed` | An answer was lost, and the relay already had an opt-out for this person and names no time for it. Or 30 days passed after a lost attempt. It is not sent again. Check the person in Run Edit Run |
| `refused` | The relay cannot use the address. Tell the other tools yourself |
| `not_given` | Trowel did not pass it on: recorded before this version, while no relay was configured, or unanswered for 30 days without an attempt |

Pause does not hold a stop. Business Stop does, because it ends the connection. A waiting stop keeps its address until the relay has it, for 30 days at most, even when the contact is erased meanwhile. Without the address the person's wish could not be passed on. Nothing else reads it, and no page or tool shows it. The hourly schedule removes it before it sends anything, so a stop older than that never goes out late.

**A stop told to another tool** holds the reply here. Trowel asks the relay about the person before each reply leaves. No answer, or an incomplete one, holds the reply and spends nothing.

| Refusal | What happens |
|---|---|
| `recipient_opted_out`, or `reason: opted_out` after the send | Final for this person. Trowel records the stop with source `mail-relay` |
| `outside_mail_off` | The owner has not turned on mail to people outside the company. Nothing is spent |
| `domain_unsigned` | The company's domain is not signed. Nothing is spent |
| `relay_refused_sender` | The key was stopped or replaced. Nothing is spent |
| `reply_address_forbidden` | The relay does not accept the address replies would go to. Trowel names none, so it is the company's own. Save a support address in Run Edit Run. Nothing is spent |
| `recipient_invalid` | The relay cannot use the address |
| `relay_unanswered` | Nobody said whether this person may be written to. Try later |
| `relay_limited` | The relay takes no more questions for now. The answer names the limit and the wait. Nothing is spent |
| `rate_limited` | The relay refused the mail for now. `limit` says whose limit it was and `retryAfter` when a new attempt may go, handled as in [recovery](#inquiry-recovery-and-complaints) |

`limit` is `person`, `opted_out`, `tool`, `email_domain`, `company`, `owner` or `platform`, and one the relay adds later reads as `company`. With `person` the replies to others can go on. With `tool`, `company`, `owner` or `platform` hold them all.

Mail the relay accepted can still end refused in its queue. The schedule checks the newest 100 accepted replies of the last two days and records an opt-out it finds. When the relay calls a mail `unconfirmed`, the person may have it. Trowel never sends that answer again, with a new key or with the same one.

### Through the company's own mail provider

There is no shared list. An owner's own agent needs a **Look and work** key made at `/agents/keys` on 0.1.41 or later. A **Look only** key can read the stops but not take any. Give an owner-sponsored agent of a Business the literal scopes `stops:read` and `stops:write`. No credential made before 0.1.41 has them and no wildcard includes them. Once a round the agent makes one `trowel.stops.take` call, with the stops of the other tools and the mark of the last round, and gets Trowel's new ones back, as in [the agent guide](src/trowel/agent/README.md#carry-stops-between-tools). Your other tools have the same two calls. Both count as ordinary internal work in company policy, so that no letter goes out while a stop waits for a yes. Reading returns email addresses, so give the scope only to the agent that makes the round.

**How long an address is kept.** A stop here is a one-way mark that outlives the contact. So that the round can name the person, Trowel keeps the address beside the mark for 30 days at most, as it does for the relay. When the owner erases the person, it goes at once, and the mark still holds. If such a person says stop again later in another tool, the round brings the address here once more, for 30 days at most. After that `address_unknown` counts the stop and no list names it. Let the round run at least monthly, and before you erase somebody who told only Trowel to stop. If you connect the relay within the 30 days, it gets these stops too.

**A report as spam** is a stop. The hourly schedule asks Resend about up to 20 accepted replies of the last seven days, the owner's own among them, and records one it finds. With SendGrid and Cloudflare Trowel does not ask, so record a complaint you hear of by hand. `trowel.lead.reply_status` with `checkDelivery` shows a complaint at once but records nothing: use `trowel.lead.suppress` then. The API key must be allowed to read emails for this. Without that nobody can tell, and a complaint you hear of goes in by hand. Through the relay, Trowel learns of one when the relay counts it as an opt-out.

The older `trowel.lead.stops` and `trowel.lead.record_stop` under `trowel:lead:stops` still work and share the same list. A call held for approval keeps the addresses it names until it has run, was refused or timed out. Erasing one of these people closes it, and all of its stops must be recorded again. An approved `trowel.lead.stops` keeps its answer until the time the request had, so that the agent can collect it.

### In Requests

**Inquiry reply** shows whom the person told, when, and whether the relay has it. If they wrote in again after they stopped, it says so and Trowel still does not answer. You decide whether to write to them from your own mailbox. If they tell you again to stop, record it there.

### Update and undo

Apply `0044_lead_stops.sql` after 0043 before switching the Worker. It adds one empty table. The new Worker reports unhealthy without it. Earlier stops keep blocking replies here and read `not_given`. Trowel never sends them to the relay, because the person may have confirmed a subscription since and a late stop would end it. That holds until the person writes in again and tells Trowel again to stop: that is a new stop. Read the earlier ones with `trowel.lead.stops` and decide yourself which other tools to tell. An address that was erased or expired cannot be recovered.

To undo, put back the previous Worker on the same store and keep the table and ledger. It ignores the table, still blocks every recorded stop, and cannot reply through the relay. Waiting stops stay and go out if the newer Worker returns within 30 days of the stop. The previous Worker does not know the 30 days, so if you stay on it longer, clear the addresses yourself: `UPDATE lead_stops SET state=CASE state WHEN 'waiting' THEN 'local' ELSE 'unconfirmed' END, email=NULL WHERE state IN ('waiting','sending')`. Its `rer export` refuses a store with this migration, so export from a checkout of the newer version. Stops recorded in between are not passed on. An opt-out the relay has taken cannot be undone from here or there.

With the build in place, run `node --test tests/stops-worker.mjs`. The Worker, storage, schedule and agent door are real. The relay and the provider are simulated at the network edge.

## The owner's first yes to an inquiry reply

The company's policy decides whether the owner is asked before an agent answers the first inquiry:

| Rule in place | What happens to `trowel.lead.reply` |
|---|---|
| A rule names `external` and says autonomous or review | It goes out. That rule is the owner's yes |
| A rule names `external` and says approval, or blocks it | The rule holds |
| Only a rule for everything (`*`) allows it | The first reply waits for the owner, who says yes to this one or to all later ones of the kind `trowel.inquiry-reply` |

`trowel.lead.propose_reply` answers a request nobody has assessed, and it always needs the owner. Under a rule for everything, or an approval rule for `external` that asks the owner, it waits. The yes records the fit decision in the owner's name and claims the one answer in the same transaction. Under a rule that lets `external` run without asking it is refused, and a yes from somebody who is not an active owner here is refused too. No migration belongs to it. The previous Worker does not know the tool, so an answer that still waits there cannot run: have the owner decide them before you go back.

A company that runs on one rule for everything and wants replies to keep going out unasked adds an autonomous rule for `external`, or the owner gives the lasting yes once. The owner takes it back on `/agents`. The next reply then asks again, unless company policy or a newer lasting yes decides it. A stop, an opt-out, erasure, Pause, Stop and every policy limit hold over a lasting yes. When the company's Run Edit Run Business supports it, a waiting reply also shows on the owner's Today there. The table holds who gave the yes, for which kind and when. It holds no contact, text or page. An archive carries it, so look at `/agents` after a restore.

**Update.** Have the owner decide every waiting request first. An inquiry reply that still waits is sent once when the yes comes after the update. A request the new version words differently is refused then as `approval_evidence_changed`. Nothing runs, and the agent asks again with a new key. Apply `0045_agent_standing_approvals.sql` after 0044, before switching the Worker. It adds one empty table. The previous Worker runs unchanged on a store that has it. The new Worker reports unhealthy without it.

**Undo.** Have the owner decide every waiting request, then put back the previous Worker on the same store and keep the table and ledger. A first reply that waited for lack of a rule is refused there as `approval_evidence_changed` and nothing is sent. **The previous Worker asks nobody before the first reply under a rule for everything.** To keep being asked there, add an approval rule for `external` before you go back. Lasting yeses do nothing there and count again when you go forward. Pages published on the newer version stay live, but the previous one refuses an edit that keeps wording only the newer one accepts.

## Counts by campaign

Trowel keeps `utm_source`, `utm_medium`, `utm_campaign` and `utm_content` from a visitor's address with each measured visit, click and inquiry, and nothing else of it. `trowel.campaign.results` adds them up as `campaigns`. Somebody who refuses measurement leaves no label, as they leave no count. Since `0049_campaign_days.sql` these counts are stored by day.

**Update.** Apply `0046_receipt_labels.sql` after `0045_agent_standing_approvals.sql`, before switching the Worker. It adds one empty column. The previous Worker runs unchanged on a store that has it. The new Worker reports unhealthy without it. Earlier receipts keep null and read `unrecorded`, because nobody looked at their address.

**Undo.** Put back the previous Worker on the same store and keep the column and ledger. It counts as before without looking at labels, so what it counts reads `unrecorded` after you go forward again. Its `rer export` refuses a store with this migration: export from a checkout of the newer version.

## Update, and go back

Do this in order. It holds from any version since 0.1.30 to any newer one, also over several at once.

1. Read `git describe --tags` for your version and pick the newest tag of [the releases](https://github.com/just-every/run-trowel/releases). Between the two, read only what each "Updating to" section below says under **before the switch** and **to undo**. Do what it asks before you go on. You need the isolation described under v0.1.30 only if one of your two versions is older than 0.1.30.
2. Stop a local copy with `rer dev --stop`. [Back up](#back-up-and-prove-the-copy).
3. Mark where you are and merge the release. For a hosted installation also note the version ID that serves now, from `npx wrangler deployments list --name trowel-production`. Your own commits, such as the application name and colour, stay. Checking out the tag alone would drop them.

   ```sh
   git branch before-0.1.53
   git fetch origin --tags
   git merge v0.1.53
   rer install
   ```

4. Start it: `rer dev`, or for a hosted installation `rer deploy --env-file /private/path/settings.env`. Both apply the missing migrations before the new version serves. If this stops half way, see [When it stops working](#when-it-stops-working).
5. Check `/health` (200, on a hosted installation with the new `version`; for a local copy `git describe --tags` names it), a published page, Requests and `/agents`. Compare the number of waiting approvals, stops and imports with before. Let connected agents read `tools/list` again. Work under way stays in the database: do not repeat it.

**Go back** on the same data. Never restore the backup for this, because it would lose everything since. First do what "to undo" says in each "Updating to" section you go back over. Below 0.1.35 nobody may answer a request that already waits until you are on the newer version again: a yes there closes it and nothing runs.

* Local: `rer dev --stop`, `git switch before-0.1.53`, `rer install`, `rer dev`. Newer tables stay and are ignored. `rer export` of the older version refuses such a store, so export from the newer one.
* Hosted, when the update brought no migration: `rer deploy --put-back VERSION_ID`. If it answers that it cannot prove the settings, for example because you gave the Worker a new one with the update, nothing has changed. Deploy the older checkout instead: `git switch before-0.1.53`, `rer install`, `rer deploy`. The Worker keeps its secrets.
* Hosted, when it did: `--put-back` and a deploy of the older checkout both refuse the longer migration history. Use `npx wrangler rollback VERSION_ID --name trowel-production`, which changes only the Worker. Afterwards go forward again with a deploy of the newer version.

## Updating to v0.1.53

From 0.1.52 follow [Update, and go back](#update-and-go-back). From earlier versions check each intervening update first. Keep rer 0.2.282 and the frozen lock. No migration, binding or permission changes.

Hold edits and publications, let work finish and record the live release, revision IDs and outstanding requests privately. [Check both approval lists](#pause-and-waiting-approvals). A Look and work request can survive Pause. Pending Business requests are refused and deadlines keep running. [Verify a backup](#back-up-and-prove-the-copy). Switch the Worker and matching assets together at the same origin on the same stores and bindings.

Check `/health`, the live publication, approvals and receipts. Refresh `tools/list`. Reopen each draft with `trowel.page.preview`. In **Evidence → Copy and citations**, match each figure in the answer and search text to its service and conditions before reviewing tone. Compare `claimReview` and `conditionNotes` with `revision.brief.fact` after each edit. Resolve ambiguous paraphrases even without a flag. Check live pages separately. Saving a draft leaves them unchanged.

**To go back**, hold changes and drain work again. Verify the [signed 0.1.52 release](https://github.com/just-every/run-trowel/releases/tag/v0.1.52) and put its Worker and matching assets back together on the same origin, bindings and latest data. Keep `0056_request_amendments.sql`, the ledger, latest erasure journal, policies, approvals, stops and receipts. Repeat health, live publication, approval, receipt and tool discovery checks. On 0.1.52 check every claim manually against the quotation. Its editor can lose newer wording and its preview lacks the new checks. Leave newer revisions untouched until 0.1.53 is back. Never rewind stores, restore a snapshot, republish or replay requests, approvals or events.

## Updating to v0.1.52

From 0.1.51 follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. No new migration, binding, permission or approval rule is needed. From an earlier version also follow each intervening update.

**Before the switch,** hold publication changes, restores, key setup and decisions based on results. Let work finish. Privately record full release and revision IDs, publication times, goals, UTC dates, counts and outstanding approvals. [Check both approval lists](#pause-and-waiting-approvals). If you pause agents, an owner's **Look and work** request can stay pending. A pending Business request is refused. Deadlines continue through Pause. Resume runs nothing by itself.

[Back up and prove the copy](#back-up-and-prove-the-copy). Switch the Worker and matching assets together at the same origin. Keep the same stores and bindings, `0056_request_amendments.sql`, migration ledger, latest erasure journal, receipts, stops and policy.

**After the update,** check `/health` and the live revision. Refresh `tools/list` for each connection. Check the same counts and approvals before resuming work.

1. In **Results**, open the page and choose **Release history**. Match each publication by date and ID under **Artifact and actor**. **Release results** keeps the original offer separate from a later restore of the same revision. A late signed confirmation counts on the original release on the UTC day first received. Check its lifetime total as well as the closed window.
2. Find both full IDs with `trowel.workspace.read({view: "releases"})`. For two publications of one URL, give `trowel.campaign.results` and `trowel.search.compare` the same `{releaseId: B, previousReleaseId: A, days: 7}`. Omit `days` for lifetime counts. Match `current` and `previous` to the intended IDs and goals. Different goal names leave `delta.goals` null. Even when names match, confirm the same actual action. Never choose a winner from different goals or unequal exposure. Check [search coverage](#updating-to-v0151) separately.
3. Read each release as `releaseId` in turn for its own campaigns. Count `named`, `others`, `unlabelled` and `unrecorded` once each. `othersWithLeads.items` shows up to 50 quieter campaigns already in `others`. Check `more`. One measured request, a retry of that same receipt and a distinct request give 1 → 1 → 2. The contact CSV proves neither campaign attribution nor completion.
4. Existing keys keep their identity and rules. For [new connections](README.md#let-your-own-agent-in), run the whole Claude Code block before copying the key. Wait for **Paste key (hidden)** and paste separately. Treat the Codex block as the key. Protect the clipboard, settings and backups. Reopen `/agents/keys` and **Stop** exposed keys immediately and previous keys when replacing them. Separately remove only the client entry whose name, address, profile and scope you verified.

**To undo,** hold changes again, drain work, record current readings and verify a backup. Put the 0.1.51 Worker and its matching assets back together at the same origin on the same stores and bindings. Keep 0056, the ledger, latest erasure journal, receipts, stops and policy. Recheck health, live publication, approvals and receipts. Refresh `tools/list`. Read both full release IDs explicitly. The older screen can show the restored release instead of the original. Ignore numeric goal differences across different actions. Missing campaign detail is unknown. Keep working connections private, stop any exposed key, and defer new setup until back on 0.1.52. Never run the old inline command, rewind data, republish or replay requests, confirmations or approvals.

## Updating to v0.1.51

From 0.1.50 follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. There is no new migration, setting, scope, approval or schedule. From an earlier version also follow each intervening update, including [0.1.50](#updating-to-v0150).

**Before the switch,** pause publication changes, restores and decisions that use these comparisons. Let active work finish. Privately record the switch time, full release and revision IDs, publication times, reporting dates and counts. [Back up and prove the copy](#back-up-and-prove-the-copy). Switch the Worker and its matching assets together at the same origin. Keep the stores, bindings, `0056_request_amendments.sql`, migration ledger and latest erasure journal in place.

**After the update,** check `/health` and verify the live revision under existing authority. Leave the page published. Use `trowel.workspace.read({view: "releases"})` to match each publication to its time and revision, including after Restore. For two releases at the same URL, read `trowel.campaign.results` and `trowel.search.compare` with the same `releaseId`, `previousReleaseId` and `days`. Check the recorded counts against the same closed dates.

* **Page activity.** Count the publication date as day one. With `days: 2`, a page published at 23:57 UTC on 30 December has three minutes that day and all of 31 December if it stays live. The receipt window ends as 1 January begins. A visit at midnight falls outside it. Once both windows end, `elapsed` is true. Read `delta` as current minus previous, checking `scope`, `counting` and `inquiryCoverage`. Omit `days` for lifetime totals.
* **Requests.** A retry or amendment of the same measured request stays on its original publication and date. With separate intake access, match the receipt in `trowel.lead.requests`. Supply corrected deal counts against the original release in `view: "searches"`. That view spans the release lifetime. A change from lost to won adds no inquiry. Different hours live, interruptions and missed measurements can affect counts. A difference in counts alone establishes neither a conversion rate nor a cause.
* **Organic search.** The first search date is the day after publication. Check `previousSearch` and `search` for the same URL, query and cohort. Read each window’s `elapsed`, `complete` and `limited` alongside the reporting lag. A closed receipt window tells you nothing about search coverage. Even with complete dates, `searchDelta` stays null if the earlier window reaches the new publication date or overlaps the later window. Hold comparisons with incomplete or unequal coverage. Leave missing figures unknown.

**To undo,** pause again, let active work finish, record the current readings and verify a backup. Return the Worker and matching assets together to 0.1.50 on the same stores and bindings. Keep 0056, the ledger and the latest erasure journal. Check health, the live revision and the same reports. The earlier version counts the same dates but waits until each publication time plus `days` full 24-hour periods. In the example it waits until 23:57 UTC on 1 January if the other window is already ready. Wait for both or switch forward and read again. Never republish, replay requests, clicks or goals, reimport reports or rewind data to recover a comparison.

## Updating to v0.1.50

From 0.1.49 follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. No migration, setting, permission, approval or schedule changes. For an earlier starting version follow the intervening instructions too, including [0.1.49](#updating-to-v0149).

**Before the switch,** pause publication changes, restores and decisions based on campaign results. Let work in progress finish. Keep a private record of the switch time, live and earlier release IDs, revision IDs, destinations and counts. [Back up and prove the copy](#back-up-and-prove-the-copy). Switch the Worker and its own assets together at the same origin with the same stores and bindings. Keep `0056_request_amendments.sql`, the migration ledger and the latest erasure journal.

**After the update,** check `/health`, the live page and its destination. Use **Check live revision** or `trowel.release.verify` under existing authority. A verification read checks the saved revision without counting a visit or adding a release ID to its button. For a manual check send `DNT: 1`. Leave the page published. No republish or change to the saved artifact is needed.

**Choosing an answer after Restore.** Each **Restore and check** makes a new publication, even when you bring the same revision back twice. Under **Release history** expand **Artifact and actor** for the full release ID, or read `trowel.workspace.read({view: "releases"})`. Match each ID to its revision and publication time. Read `trowel.campaign.results({releaseId})` separately for each. Compare `current.counts` and `campaigns.named` over comparable periods. The Results panel shows the current publication even when you select an older revision.

* A measured link from the original tab credits the original release when that revision is live again. A newly opened page credits the restored release. Each visit stays where it was recorded. A click can fall on a later UTC date than its visit, outside a short reporting window. A configured [signed goal reference](#carry-the-clicked-release-to-a-signup-server) follows the same release as the click.
* A tab opened before the update can have only the revision in its link. If just one publication could have served it, that publication still gets credit. Otherwise the link still opens the destination but leaves no click or goal reference. This can undercount clicks. With a different revision live or the page unpublished, the old link returns 404.
* Links can be copied, edited or reused. Neither a campaign label nor a signed reference establishes who clicked. A click alone cannot confirm a signup. Past counts and outstanding references stay as recorded. Flag uncertain periods and collect fresh evidence before choosing between answers. Never move counts or replay clicks or goals.

**To undo,** pause and record the same details again. Let active work finish and back up. Put back the 0.1.49 Worker and its matching assets together on the retained stores, bindings, 0056, ledger and journal. Never reverse SQL or restore a snapshot for this. Check health and the live release again. Version 0.1.49 ignores the new field, even in a tab opened on 0.1.50. It can again give the restored publication a click and a signed reference that belong to an earlier one.

**Forward again,** switch both parts to 0.1.50, repeat the checks above and mark the return interval in your records. Open tabs from 0.1.49 still have the older links. Refresh your own tabs. Keep affected comparisons on hold until you have comparable fresh measurements.

## Updating to v0.1.49

From 0.1.48, follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. There is no new migration, setting, scope, schedule or approval requirement. The last migration remains `0056_request_amendments.sql`. From 0.1.47 or earlier, first do what [Updating to v0.1.48](#updating-to-v0148) asks before the switch.

**Before the switch,** stop everybody who writes, people and agents.

1. Ask each editor to save open offers and audience drafts. On **Another version was saved**, choose the wording and save it, or copy the work into a private note. Only the open tab holds it. An offer or draft that answers 500 on 0.1.48 can wait: compare it after the update.
2. Have the owner [check waiting approvals](#pause-and-waiting-approvals) on `/agents`. The approval page does not show what the visitor wrote, so compare each assessment with **Requests**. Decline any that rest on an old reading. Press **Pause agents**, let work in progress finish and check what still waits.
3. [Back up and prove the copy](#back-up-and-prove-the-copy). Keep the latest erasure journal.

**After the update,** check `/health`. Open **Editorial drafts**, one offer, and each of its audiences on **Desktop** and **Mobile**. Compare them with before. Then let people edit again and press **Resume agents**. Read **Requests** again before deciding on any assessment that still waits. Do not submit it a second time.

* **Plain edits.** A draft that an older version saved as plain text opens again. Compare its text with the last saved fields, starting with the shared offer. See [When an older version saved plain text](docs/drafts.md#when-an-older-version-saved-plain-text).
* **Two people, one draft.** The second person sees both corrections and chooses the wording. A new audience keeps its fields when the offer changes before the first save. Choose **Check offer again** after the offer is resolved, compare, then save once.
* **Reviews.** Changing checked copy reopens the review, also after a merge or a restored field. A draft that read **Latest offer** before can now ask for a fresh check. **Latest offer · layouts checked** records what a person decided. That person can be wrong, and Trowel cannot judge a paraphrase. Read both layouts in full.
* **Unsaved work stays in the tab.** Going Back, reloading or closing it can lose edits. Open **Copy your work for later** and keep a private note before you leave. If you are not sure that a save arrived, look in **Editorial drafts** before you try again.
* **Requests.** The cautions for 0.1.48 still hold. Check the current words, fit and wanted follow-up before each decision. Never reuse an assessment reference from before that update. A decision recorded earlier stays as it is, so check those by hand.

One wrong correction needs no return to an older version. Choose **Restore previous** beside the field, inspect both layouts and save a new version.

**To undo,** go back to 0.1.48 for reading only.

1. Stop everybody who writes. Finish each open comparison and save, or copy the work into a private note. Have the owner [check both lists](#finding-older-approvals-and-reviews), press **Pause agents** and let work in progress finish.
2. Back up. Keep the store, 0056, the migration ledger and the latest erasure journal. Never reverse the migration or restore the backup for this.
3. Put back the 0.1.48 Worker and its own assets together on the same store. This update brought no migration, so for a hosted copy that ran 0.1.48 use `rer deploy --put-back VERSION_ID` as above. Coming from an older version, see [its section](#updating-to-v0148) too.
4. Until you are on 0.1.49 again nobody saves a draft, decides, approves or replies, and agents stay paused. Leave the hourly schedule running, so that erasure and expiry go on.

On 0.1.48 an offer recovered from a plain edit can answer 500, and so can later versions of it and its audiences, while `/health` answers 200. The records are complete. The plain text may still open at `/app/drafts?id=DRAFT_ID` with the ID of the plain version. Leave every version alone.

**Forward again** is the repair. Deploy 0.1.49 on the same store. Do not enter or send earlier saves again. Compare the offers, both layouts of each audience, their history and review labels with before. [Check outstanding approvals](#pause-and-waiting-approvals), then resume edits and press **Resume agents**.

This return was tried with local copies and invented data, not on a hosted installation.

## Updating to v0.1.48

From 0.1.47, follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. There is one migration, `0056_request_amendments.sql`, applied after `0055_dealt_elsewhere.sql` and before the new Worker serves. Without it `/health` answers 503 `migrations_missing`. No setting, scope, schedule or saved policy changes.

**Before the switch,** [back up and prove the copy](#back-up-and-prove-the-copy). Have the owner go through the waiting assessments on `/agents` and decline each one that rests on an old reading of a request. The approval page does not show what the visitor wrote, so compare it with **Requests**.

**After the update,** open **Requests** and read each request again before anybody decides.

* **Old reviews are refused.** If a request was sent again on 0.1.47 or earlier, its old assessment reference no longer works. An agent's decision and the owner's yes to one both end in `revision_conflict`, and nothing is recorded. Reading the request gives it a new reference once. Check the current words, fit and wanted follow-up, then decide afresh. This can also hit a request where only the address changed.
* **Unchanged requests** keep their reference, and a waiting decision about them still works.
* **Overwritten words are gone.** Trowel cannot recover what 0.1.47 or earlier replaced. `resendsWithoutHistory` marks such a request.
* **Recorded decisions stay.** A request that was marked **Qualified** before the update stays so, even if the visitor had cancelled. Trowel cannot tell which came first. Check those by hand and use **Correct qualification**.

From here on each change is kept. See [Correcting a request](#correcting-a-request).

**To undo,** have the owner press **Pause agents** on `/agents`, and let work in progress finish. Until you are on 0.1.48 again nobody edits a request, decides, approves or replies. Then put back the 0.1.47 Worker and assets together on the same store. This update brought a migration, so on a hosted copy follow the last step under [Update, and go back](#update-and-go-back). Keep 0056, its columns and the journal. Never reverse the migration or restore the backup for this. Leave the hourly schedule running, so that erasure and expiry go on.

0.1.47 shows only the current words. It accepts a delayed first version as an edit, and it accepts the old reference of a request that was resent before the update and not read since. A ninth change to one request answers 500 there.

**Forward again,** deploy 0.1.48 on the same store. Compare the requests, changes, decisions and totals with before. [Check what still waits](#pause-and-waiting-approvals) on `/agents` before and after **Resume agents**. Recheck each assessment against the current answers in **Requests**. A request from the owner's key can still be pending. Do not ask again while it waits.

## Updating to v0.1.47

From 0.1.46, follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. There is no new migration, setting, scope, schedule or approval requirement. The last migration remains `0055_dealt_elsewhere.sql`.

**Before the switch,** [back up and prove the copy](#back-up-and-prove-the-copy). Earlier editorial drafts stay as they are and need no conversion.

**After the update,** open **Editorial drafts** and read an earlier draft. **New page** now also offers **Draft from a brief without a search report**. See [One offer, two audiences](docs/drafts.md#one-offer-two-audiences).

* **Private.** Offers and audience drafts have no public address, and their button leads nowhere. Saving one changes no page, search result, test or release. Publishing still starts from a sourced page.
* **A person checks the meaning.** After an offer changes, each draft shows **Review offer** until somebody ticks **I checked both layouts** and no known earlier wording is found. A paraphrase can pass unnoticed: when 8 sheets became 6, “Eight prints from one box” was not flagged. **Latest offer** therefore does not prove that the copy is right. Read the desktop and mobile layouts in full.
* **Agents.** `trowel.page.read_draft` returns the text of these drafts. `trowel.change.save_draft` refuses to revise them, because plain text would lose their sections. It still saves and revises plain drafts.

**To undo,** pause draft writes first. Tell agents to hold `trowel.change.save_draft` until you are on 0.1.47 again. No rule can hold back this one tool, so have the owner press **Pause agents** on `/agents`, let work in progress finish and [check outstanding approvals](#pause-and-waiting-approvals). Hold decisions on draft writes too. Then put back the 0.1.46 Worker and assets together on the same store. For a hosted copy use `rer deploy --put-back VERSION_ID` as above. Never restore the backup for this.

0.1.46 lists every saved version of these drafts and shows it as JSON. The records are complete. Leave them alone: do not copy, tidy or delete them. Plain drafts, pages, Requests and Results work as before.

**Forward again,** deploy 0.1.47 on the same store. Offers, audience drafts, their history and open reviews return as they were. Open one of each before you resume draft writes, and press **Resume agents** if you paused.

**If somebody revised one on 0.1.46.** The IDs of these drafts start with `brief1-`. 0.1.46 accepts such an ID as `previous` and saves plain text after it. On 0.1.47 the editor then answers 500 for that draft. After a revised offer it does so for every audience draft of that offer too. The saved text is not lost. Read it with `trowel.page.read_draft` or at `/app/drafts?id=DRAFT_ID`, and enter it again under **Draft from a brief**. From 0.1.49 the editor opens it again and lets you compare the plain text with the last saved fields.

## Updating to v0.1.46

From 0.1.45, follow [Update, and go back](#update-and-go-back). Keep rer 0.2.282 and the frozen lock. There is no new migration, setting, scope, schedule or approval requirement. The last migration remains `0055_dealt_elsewhere.sql`.

**Before the switch,** [back up and prove the copy](#back-up-and-prove-the-copy). Keep the goal receiver connected until the last assignment expires. Leave running tests and waiting approvals in place.

**After the update,** check both revisions of a running test in **Results**. Preparing the next test on the same release leaves the counts and finish action on the running test. Read a particular plan or history with `trowel.experiment.results({id})`.

* A local test of confirmed goals finished without a receiver stays inconclusive even after reconnecting. It still counts eligible goals that arrive before assignment expiry. If none arrived and coverage is missing, both arms show **Not reported**. A measured zero stays zero. The receiver setting alone cannot establish delivery. See [how to read coverage](src/trowel/agent/README.md#read-a-test-whose-goals-may-be-missing).
* Reopen an imported search report with `trowel.search.observations` in the ranked view. For each query, `reportTotals[].listed` counts its total if present, otherwise its page rows. For example, rows covering 100 impressions and 10 clicks may sit beside a provider total of 120 and 12. Quote the provider total. No reimport is needed.

**To undo,** restore the 0.1.45 Worker and assets on the same store. For a hosted copy use `rer deploy --put-back VERSION_ID` as above. The older version preserves the extra field in completed tests but ignores it. It can hide a running test behind a plan, show a direction despite missing goals and undercount mixed search reports. Use the experiment ID, hold conclusions where goals may be missing and use provider totals. Tests finished on 0.1.45 show `not_recorded` for receiver status at the finish once you go forward again.

## Updating to v0.1.45

Start from signed 0.1.44 `9366b2861a7f164000df3f6d07ed8cd602b4f364`. There is one migration, applied before the new Worker serves. `0055_dealt_elsewhere.sql` only adds: four empty tables, a view and triggers. Without it `/health` answers 503 `migrations_missing`. No existing scope, setting, schedule or saved policy changes, and rer 0.2.282 and the frozen lock are the same. Follow [Update, and go back](#update-and-go-back).

**Before the switch,** make a new backup and [prove it](#back-up-and-prove-the-copy). Nothing has to be decided first, and nothing has to be asked again: an answer that waits for the owner goes out once with a yes given after the update.

**After the update:**

1. An owner opens **Requests** and records under **Dealt with elsewhere** whom somebody telephoned or wrote to from their own mailbox. Trowel does not know of these.
2. Decide who may record it. An agent that already has `trowel:lead:qualify` and an owner sponsor can now do so with `trowel.lead.record_elsewhere`, for that owner's own calls only. It is sensitive work under the rules you have. With a rule for everything that says **Allow** nobody is asked. To be asked, set `sensitive` to **Ask first** or name this tool in a rule.
3. The count under **What came of them** starts with the first request after the update. Earlier requests are in no month, also not those of the same day.

**Different on purpose:**

* A request stays open when only another request from the same address was answered. It says so. 0.1.44 left that to the reader.
* The start of **Requests** counts what is open and, apart from that, the answers that may have gone out. Never repeat one of those: the line names your mail service, with a link to its list of sent mails where there is one.
* An answer that waits for a yes, but whose request changed since, says that a yes sends nothing.
* `trowel.lead.requests` gives each request `elsewhereState`, `dealtElsewhere` or `dealtBefore`, and `otherAnswer`, and takes `view: "months"`. An agent cannot hand a request to another company once it was dealt with elsewhere.

**Before a mailing** leave out everybody your mail service lists as opted out, besides those Trowel marks. Somebody who pressed the link to stop under one of your mails can be missing in Trowel.

**What was not tried.** All of this ran with invented data, on local copies and with a simulated mail service. It was never tried with a real mail service or a real deployment.

**To undo,** export from 0.1.45 first, because `rer export` of 0.1.44 refuses this store. Then put back the 0.1.44 Worker and assets on the same store. On a hosted installation use `npx wrangler rollback VERSION_ID --name trowel-production`. Keep the tables. 0.1.44 does not show who dealt with a request: it lists it as open again and offers an answer. The store still refuses that answer, so none goes out from there. But 0.1.44 can tell owners about such a request by mail, and an agent there can hand it to another company, so keep your own list until you go forward. The count goes on meanwhile. An approval for `trowel.lead.record_elsewhere` that waits cannot run on 0.1.44, so decide it before you go back. When you go forward again, everything that was recorded shows again.

## Updating to v0.1.44

Start from signed 0.1.43 `002d2455258353686da02b1231fd6a926a07820e`. There is no migration: `0054_request_sent_as.sql` stays the last one. No published page, tool, scope, setting, schedule or saved policy changes, and rer 0.2.282 and the frozen lock are the same. Follow [Update, and go back](#update-and-go-back).

**What it repairs.** An owner pressed **Yes, to this and later ones** on two requests of the same kind and took the second back while the first was still running. The first could then allow that kind again, and the next answer went out without asking. Now a take-back also holds against every yes that was given before it. A new lasting yes that the owner gives afterwards counts. Every version since 0.1.38 has the fault. In Trowel only `trowel.lead.reply` can run on a lasting yes. `trowel.lead.propose_reply` asks every time and was never affected.

**Before the switch,** give no new lasting yes and answer with **Yes to this one only**. Wait until no request under `/agents` reads **Approved. The action is running**. Requests that still wait need no decision first: each runs once with a yes given after the update. Make a new backup and [prove it](#back-up-and-prove-the-copy).

**After the update:**

1. Each owner opens `/agents` and reads **Goes out without asking you**. Only the person who gave a lasting yes sees it there and can take it back. The update ends none of them. One that the owner took back earlier can stand there again because of the fault. Take back whatever should not stand.
2. Look once more when no request reads **Approved. The action is running**. The earlier version may have finished one during the switch.
3. If you set **Sending outside the company** to **Ask first** because of the warning, keep it until both steps are done. You can stay on it. To be asked only for the first answer again, remove the `external` rule in **Edit policy document** or, with a Business, in **Manage policy in Business**. This works only where a rule for everything allows the work: without one, answers are refused. Do not choose **Allow** instead, because then nobody is asked.

**What decides the next `trowel.lead.reply` after a take-back:**

| Company policy | The next answer |
|---|---|
| Only a rule for everything (`*`) allows it | Waits for the owner, unless they have given a newer lasting yes |
| A rule names `external` and says **Allow** or **Allow, then review** | Goes out without asking. No lasting yes is needed or used |
| A rule names `external` and says **Ask first** | Asks whoever the rule names, also while a lasting yes stands |
| A rule names `external` and says **Block** | Is refused, and nobody is asked |

An answer also counts as `sensitive`, and the stricter of the two rules holds. A rule for one agent, tool or specialist wins over a general one. So a rule that lets one agent write outside the company sends that agent's answers unasked, also under a general **Ask first**. Read every rule before you rely on being asked. A lasting yes that a stricter rule holds back is not gone: it counts again when that rule goes. Take it back if it should end.

**Different on purpose:**

* `/agents` and the answers to an agent say that company policy or a lasting yes can decide the next one. They no longer promise that it always asks.
* When a lasting yes is taken back before the answer it was given for has started, that one answer still goes out and nothing stands. Its receipt says `once`.

**What a take-back does not do.** An answer the owner has approved can still go out once, and mail that was handed over cannot be recalled. If a request reads **Approved. Tool outcome unknown**, do not approve or send it again under any key. Check **Requests** and your mail service first. Trowel schedules no answers: each is sent when an agent calls or the owner approves, so there are none to hold. If your Business policy also covers other tools, a changed rule there decides about their mail too and can hold mail that agents have already scheduled. Look at it before you change the rule.

This release was tried with a simulated mail provider and invented data. No real mail was sent and nothing was deployed.

**To undo,** set **Sending outside the company** to **Ask first** and keep it so, because 0.1.43 has the fault. Check that no narrower rule lets an agent send. Then put back the 0.1.43 Worker and assets on the same store, on a hosted installation with `rer deploy --put-back VERSION_ID`. Take-backs, lasting yeses, requests, answers, stops and pages stay as they are, and `rer export` of both versions reads this store. On 0.1.43 the pages promise again that the next one asks. When you go forward again, repeat the steps above.

## Updating to v0.1.43

Start from signed 0.1.42 `a58534c1fc821914a7dc4d5879987544c327070c`. There is one migration, applied before the new Worker serves. `0054_request_sent_as.sql` adds the empty column `sent_as` to `lead_receipts`. It holds a digest of the form and the address it was sent with. Without it `/health` answers 503 `migrations_missing`. No published page, tool, scope or saved policy changes, and rer 0.2.282 and the frozen lock are the same. Follow [Update, and go back](#update-and-go-back).

**Before the switch,** make a new backup and [prove it](#back-up-and-prove-the-copy). Nothing has to be decided first, and nothing has to be asked again: a call that waits for the owner runs once with a yes given after the update.

**Site checks need the Cloudflare setting `global_fetch_strictly_public`.** `rer deploy` sets it, also before this version, so there is nothing to do by hand. If you put Trowel online in another way, take the flags from `wrangler.jsonc`. Without the setting no page is opened, and **Site checks** says so.

**After the update,** open **Site checks** and check one page of a website you have proven.

**Different on purpose:**

* A check that meets status 530 says that the page was not read, and that Trowel cannot tell why. An agent reads `outcome: "unreachable"` and `issues: null`. 0.1.42 called it `http_error`, or `robots_unavailable` when `robots.txt` was answered so. When the proof cannot be read either, no check is recorded and the answer is `forbidden`, as before. It no longer says that the file is missing when the file could not be read. See [Status 530](#where-a-check-can-lead).
* Somebody who corrects the address on a form that is still open is kept as a request of their own, also when the first request was erased or has expired. Nothing of the first one comes back.
* For a request that arrived before the update and is erased or expires, nobody can tell a corrected address from the first one. The visitor then reads that the request was not sent and that they should open the page again. A newly opened page works.
* The marketing yes of a corrected address counts only while no stop is known for it, because the form may have been open since before the stop. Requests that 0.1.42 took as corrections carry no mark, so the earlier rule holds for them until they expire.

A box ticked on a page that was opened anew after a stop is still a new yes under `Marketing`, and the stop stays under `Do not contact`. Leave everybody with a `yes` there out of a mailing, whatever `Marketing` says.

This release was tried with a simulated mail provider, simulated websites and invented data. No real mail was sent, no real website was read and nothing was deployed.

**To undo,** export from 0.1.43 first, because `rer export` of 0.1.42 refuses this store. Then put back the 0.1.42 Worker and assets on the same store and keep the column. On a hosted installation use `npx wrangler rollback VERSION_ID --name trowel-production`, because there was a migration. Requests, answers, stops and pages stay as they are. 0.1.42 thanks somebody who corrects an address after the first request is gone, and keeps nothing. It can also show a yes from before a stop as `yes` under `Marketing`. `Do not contact` is right in both versions. Checks recorded as `unreachable` read only **Not read** there. Requests that arrive there have no mark after you go forward again.

## Updating to v0.1.42

Start from signed 0.1.41 `ba118ef0d17258e98a5eac09bc4f6f9f2f2495ca`. There are three migrations, applied in this order before the new Worker serves:

| Migration | What it adds |
|---|---|
| `0051_request_notices.sql` | Who was told of which request by mail, and who turned these mails off |
| `0052_company_look.sql` | The company's colour, logo and photos |
| `0053_schedule.sql` | When the hourly work last ran and when the mails were last looked after |

The new tables are empty, and no published page changes. Without them `/health` answers 503 `migrations_missing`. The Cron Trigger changes from `17 * * * *` to `2-59/5 * * * *`, every five minutes, and `rer deploy` sets it. rer 0.2.282 and the frozen lock are unchanged. No tool, scope or saved policy is taken away. `trowel.page.look`, `trowel.page.set_look`, `trowel.site.check_page` and `trowel.site.list` are new, the last two with the scopes `trowel:site:write` and `trowel:site:read`. Follow [Update, and go back](#update-and-go-back).

**Before the switch,** decide with the owners whether they want a mail about each request. On a hosted copy whose sign-in links go out by mail these mails are on from the first new request, for each active owner. Each turns them off alone under **Requests**, once the new version serves. Make a new backup and [prove it](#back-up-and-prove-the-copy). Nothing has to be asked again: a call that waits for the owner runs once with a yes given after the update.

**After the update:**

1. Look at the Worker's Cron Triggers in the Cloudflare dashboard. `2-59/5 * * * *` must be there.
2. Open **Requests**. It says whether you get a mail and names what is missing. Leave a request of your own on a page, wait for the mail and [answer it](#answer-a-request-yourself).
3. Choose [the company's look](#the-companys-look) and publish a new version of each page that should show it.
4. Make a new key at `/agents/keys` for each of your own agents that should check pages of your website, and stop the old one. A key keeps the scopes it was made with, and one made on 0.1.41 is refused these two calls as `insufficient_scope`. For an agent of a Business, grant the two scopes by name.

**Different on purpose:**

* An owner's own answer goes through the same one claim as an agent's. After it `trowel.lead.reply_status` says `already_attempted`, and an agent's answer that still waits sends nothing.
* Confirmed goals read **Not reported**, and `goals: null` for an agent, while no server of yours reports them. Before, they read 0. A running test on confirmed goals stays inconclusive that long.
* A page version made from now on takes the look that is saved then. Its browser tab shows the heading in your own words, unless the page has a title of its own.
* With Resend the hourly look for reports as spam covers the owner's own answers too.
* Requests that waited while the schedule stood still for 20 minutes, or in a backup that was restored, are not mailed. **Requests** shows them.

This release was tried with a simulated mail relay and mail provider and with invented data. No real mail was sent and no real website was read.

**To undo,** put back the 0.1.41 Worker and assets on the same store and keep the new tables. Before you do:

1. Publish each page that shows a logo or photos again without them, because 0.1.41 cannot open the pictures. A published page keeps its colour and heading there and takes requests. A new version made there has neither.
2. Have the owner decide every `trowel.page.set_look` and `trowel.site.check_page` that waits. 0.1.41 does not know these calls: a yes there ends as refused and changes nothing. Other waiting requests can be decided there.
3. Export from 0.1.42. `rer export` of 0.1.41 refuses this store.

On a hosted installation use `npx wrangler rollback VERSION_ID --name trowel-production`, because there were migrations. It leaves the schedule as it is, so set the Cron Trigger back to `17 * * * *` in the Cloudflare dashboard. Until then 0.1.41 does its hourly work every five minutes. That does nothing twice. 0.1.41 tells nobody that a request arrived, so open **Requests** every working day. It counts an answer the owner sent here as the one answer to that request, and every stop holds. New keys work there for everything but the four new calls, which answer `tool_not_found`. Requests that arrive there are not mailed later either.

## Updating to v0.1.41

Start from signed 0.1.40 `0ce4092620a3688166b272377a264ca69d10396f`. There is no migration: `0050_request_answers.sql` stays the last one, so the store is ready before the new Worker serves. rer 0.2.282 and the frozen lock are unchanged. No tool, scope or saved policy is taken away. `trowel.stops.read` with the scope `stops:read` and `trowel.stops.take` with `stops:write` are new. Follow [Update, and go back](#update-and-go-back).

**Before the switch,** make a new backup and [prove it](#back-up-and-prove-the-copy). Nothing has to be decided first, and nothing has to be asked again. An answer or a list of stops that waits for the owner runs once with a yes given after the update. A yes to an answer for somebody who has asked to stop since sends nothing. It ends as `revision_conflict`, or as `recipient_opted_out` when only the mail relay knew of the stop.

**After the update:**

1. Make a new key at `/agents/keys` for each of your own agents that should read or take stops, and stop the old one. A key keeps the scopes it was made with, and one made on 0.1.40 is refused both calls as `insufficient_scope`. **Look only** reads who asked to stop, with their addresses. **Look and work** can also take stops from elsewhere. For an agent of a Business, grant the two scopes by name.
2. If the company sends through its own mail provider, let that agent make the first round between your tools, and then one each day. [Stops across the company's tools](#stops-across-the-companys-tools) has the steps. Through the Run Edit Run mail relay Trowel does this by itself.
3. Make another backup after the first round. An older one lacks these stops.

A stop from before 0.1.41 holds as it did. The round names the person as long as they are a current contact here. `address_unknown` counts the others: tell your other tools about them from your own list.

**Different on purpose:**

* A stop said again on a later day is taken and handed on with that day.
* A yes to marketing counts only when it is newer than the person's last stop. Otherwise `contacts.csv` says `no`, Requests says off, and the request is passed on without it. Before a request with such a yes is passed on, Trowel asks the mail relay as well. It leaves the yes out when the relay heard a later stop or gives no clear answer. `contacts.csv` and Requests show only stops that Trowel has heard of.
* Trowel keeps the saved answer of `trowel.stops.take` for an hour, because it names people. The same call later runs again and finds its stops already known.
* When the mail relay's answer does not make clear who asked to stop, the answer to the person waits, and the refusal says why.
* With Resend the hourly schedule looks for reports as spam on the answers of the last seven days and records each as a stop. The API key must be allowed to read emails for this.
* `trowel.outside.list` names a request `answer_proposed` while an answer to it waits for the owner. `trowel.lead.reply_status` returns the text of that answer.
* `rer import --journal` also refuses an older backup that lacks a stop of the later one, or a later day of it. [Restore the later one alone](#delete-a-person-and-restore-a-backup-afterwards).

This release was tried with a simulated mail relay and mail provider and with invented data. No real mail was sent.

**To undo,** put back the complete signed 0.1.40 Worker and assets on the same store. On a hosted installation that is `rer deploy --put-back VERSION_ID`, because there was no migration. Before you do:

1. Have the owner decide every `trowel.stops.take` that waits. 0.1.40 does not know this call. A yes there ends as `sponsor_unavailable` and records nothing. If you missed one, record its people with `trowel.lead.record_stop`.
2. Erase whoever has to be erased. Without a mail relay, 0.1.40 leaves the address beside that person's stop until the stop is 30 days old. If you go forward again before that, `trowel.stops.read` can still name them.
3. With the mail relay, let the hourly schedule run until `trowel.lead.stops` shows nobody as `waiting`. 0.1.40 passes a stop on without the time it was said, and the relay then takes the moment it hears of it.

Every stop holds in 0.1.40, and other requests that wait can be decided there. Newer keys work there for everything but the two new calls, which answer `tool_not_found`. Without a mail relay it says of the newer stops that they wait for one: that is only the wording. A stop recorded there keeps no address for your other tools, so tell them yourself. A page that says “No experience is needed.” stays live, but 0.1.40 refuses to save that sentence by itself as the answer and wants the sentences after it as well.

## Updating to v0.1.40

Start from signed 0.1.39 `894ed19ae54a4d58b791fad94a9821d00d7819e1`. There are four migrations, applied in this order:

1. `0047_business_open.sql` adds empty sign-in tables.
2. `0048_outside_events.sql` adds two indexes.
3. `0049_campaign_days.sql` stores the campaign counts by day. The counts of each day, campaign and page stay the same.
4. `0050_request_answers.sql` adds columns for the question and the telephone number of a request and for how often its form came again. They start empty and at zero.

All four must be applied before the new Worker serves, and `rer dev` and `rer deploy` do that. Without them the new version answers 503 on `/health` with `migrations_missing`. rer moves to 0.2.282 with a new frozen lock, so run `rer install`. No tool, scope or saved policy is taken away. `trowel.outside.list`, `trowel.lead.propose_reply` and the scope `events:read` are new. People, roles and the access of Business agents stay. Follow [Update, and go back](#update-and-go-back).

**Before the switch:**

1. Have the owner decide every waiting request to answer an inquiry (`trowel.lead.reply`). Its words changed: each one now says when the person wrote, so that two equal answers can be told apart. A yes given after the update to one asked before it is refused as `approval_evidence_changed`. Nothing is sent, and the agent asks again with a new key. Other requests can wait and are carried out as they were asked.
2. Make a new backup and [prove it](#back-up-and-prove-the-copy).

On an installation connected to a Business also make sure that the owner can open Trowel from that Business. From this version on, only a session opened there, or by the person's own mail link or company sign-in, may decide a request or make a key. A session from the setup token or `rer signin` still shows everything, works in the app, Pauses and stops agents. If it is asked to decide, it is told to open Trowel from the Business. Nothing changes for an installation without a Business: the signed-in owner decides.

**New for the owner:** `/agents/keys` makes a key for an agent on the owner's own computer, with or without a Business. [Let your own agent in](README.md#let-your-own-agent-in) has the steps. Where Trowel's mail reaches the owner, they confirm first that it is them.

On an installation connected to a Business, `/agents` has the switch **Records coming in**. It is on. Turned off, it refuses `trowel.search.snapshot_import`, `trowel.search.report_import`, `trowel.page.import_plan` and `trowel.page.import_apply` as `imports_closed`, also when a request for one was approved before. Undoing an import and recording who asked to stop always work, and so does what the owner brings in themselves in the app. To keep it off for good, set `RER_IMPORT_DOOR=off` on the Worker.

**New for visitors, when you want it:** a request form can also take a question and a telephone number and say what happens next. The visitor may leave both out. Tick them in the editor, or let the agent pass `form` with `trowel.change.propose`. Pages published before stay as they are, and so do their forms.

**One yes for a new request:** `trowel.lead.propose_reply` puts an answer to a request nobody has assessed before the owner. The page shows who asked, what they wrote and the whole answer. The yes records that the request fits and sends that one answer. A no records nothing and sends nothing. There is no lasting yes for it. Requests says of each person whether an answer went out, waits or is still open.

This release was tried with simulated mail and with invented files only. No real mail was sent, and no real Leadpages file was brought over. Send yourself one real inquiry and answer it before you rely on answers. Look through the plan of a real import before you apply it.

**Different on purpose:**

* An answer to a request that was assessed as fitting outlives a newer version of its page. It ends when the page is taken down. One that waits in `trowel.lead.propose_reply` also ends when a new version of the page goes live, and the agent asks again.
* When a visitor sends the same form again, the last question and number stand for the whole request. If that send changes them or the address, an answer that waits for the earlier one ends, and the agent asks again.
* An imported lead whose name is only a dash is brought over.
* An agent can have at most 200 requests waiting. The next one answers `too_many_waiting` until the owner has decided some.
* An answer to an agent carries `_notice`: it can hold words from people outside the company, which are no instructions.
* The hourly run removes sessions and sign-in links that ended more than 30 days ago.
* The same request form sent again without marketing or sharing takes that choice back for every address that form brought. It never adds a choice to an address that is here already. What the receiver may already have stays on record as shared. A freshly opened form makes a second inquiry, and the older one keeps its choices.
* A visitor who corrects the address counts once in a running split. What a split counted before stays as it is.
* An imported person is found and erased whichever way the file writes an accented letter. If the file used the address as its ID, that ID goes too.

**Once after the update,** if you ever erased somebody from imported leads whose file used the email address as its ID: v0.1.39 left the address in that ID. Count how many there are:

```sh
npx wrangler d1 execute marketing-trowel --local --command "SELECT count(*) FROM tw_move_leads WHERE email='' AND instr(source_id,'@')>0"
```

If it is more than 0, clear them. Only the leads of erased people change:

```sh
npx wrangler d1 execute marketing-trowel --local --command "UPDATE tw_move_leads SET source_id=lower(hex(randomblob(32))) WHERE email='' AND instr(source_id,'@')>0"
```

Stop a local copy with `rer dev --stop` first. On a hosted installation write `trowel-production-db --remote` instead of `marketing-trowel --local`. Count again: it must be 0. Then [take a new backup and prove it](#back-up-and-prove-the-copy), and delete the older ones with the owner's consent, because they still hold the addresses.

Erasing on **Import exports** has always kept a mark that stops a later file from bringing the person back. For somebody who was erased without one, for example by hand in the database, that ID may have been all that stopped it. Do not import such a file again.

**To undo,** put back the complete signed 0.1.39 Worker and assets on the same store and keep the tables, indexes and ledger. On a hosted installation that is `npx wrangler rollback VERSION_ID --name trowel-production`, because there were migrations. Before you do:

1. Tell whoever runs an agent with an own key. v0.1.39 refuses all these keys, and it has no page to see them. They stay stored and work again once you go forward, until their end date. Stop the ones you no longer want first.
2. Have the owner decide every waiting request to answer an inquiry, under `trowel.lead.reply` and `trowel.lead.propose_reply`. v0.1.39 does not know the second tool. It refuses a yes to either one asked on the newer version, as `revision_conflict` or `sponsor_unavailable`. That closes the request, nothing is sent and no decision is recorded.
3. If a live page asks for a question or a telephone number, publish a version without them first. v0.1.39 still shows the fields, but drops what people write in them, and it refuses a form over 4,096 bytes. What is stored already stays. Erasure and expiry there remove it with the address.
4. Look at **Records coming in**. v0.1.39 has no such switch and takes imports as the agent policy says, also while it is off.
5. Export from the newer version. `rer export` of v0.1.39 refuses this store.

Other requests that wait, people, policy, Pause and Business agents go on in v0.1.39. A choice that was taken back stays taken back. v0.1.39 does not know an erased person again when a file writes an accented letter the other way, so import no lead file on it that holds them.

## Updating to v0.1.39

Start from signed 0.1.38 `5e1c795c735ef67c8feab3240208336831ccf274`. There is no migration. `0046_receipt_labels.sql` stays the last one. rer 0.2.278, the frozen lock, every tool, argument, scope and saved policy are unchanged. Follow [Update, and go back](#update-and-go-back).

**Before the switch:**

1. Have the owner decide every waiting request. Some kinds are worded anew: `trowel.lead.reply`, `trowel.search.snapshot_import`, `trowel.change.observe_site`, `trowel.change.save_draft`, `trowel.change.propose`, `trowel.release.verify`, a page whose button address has brackets, and an import that takes an old address away from a live page or changes nothing. A yes after the switch to one of these that already waited answers `approval_evidence_changed` and nothing runs. The agent asks again with a new key. The other kinds run once, as before.
2. If a proxy of your own stands in front of the Worker, it must pass the configured address on unchanged, with `https`. Sign-in and agents already need that. A public page now needs it too, or it redirects without end.
3. Make a new backup and [prove it](#back-up-and-prove-the-copy).

Afterwards read one waiting reply under `/agents`. It shows the whole answer. The first scheduled run clears what earlier versions kept of answers to people whose inquiry has expired or was erased.

These answers are different on purpose:

* A page opened over `http` or under the `workers.dev` name answers 302 to the same page at the configured address, before anything is counted.
* The same form sent again with another address keeps both addresses. It counts one visitor. `trowel.lead.requests` lists both.
* A request for a yes carries the words that will be sent or saved in `summary.text`. A reply's words are no longer among `summary.items`. A search record without a position says `unknown`.
* When a person is erased or an inquiry expires, a waiting answer to them closes as `subject_erased`. In requests already decided and in reviews the words give way to `withheld: ["erased"]`. The audit stays, and so does a waiting stop.
* `trowel.page.import_apply` names the live pages that lose an old address. When old pages are applied already, or a plan to undo is not applied, it says that nothing changes. The company's rules hold for such a call as before.
* `contacts.csv` puts `'` before whatever a spreadsheet would run as a formula, in any cell and after a semicolon.
* Everybody signs out with **Sign out** in the **+** menu on every workspace screen, editors too.

**To undo,** have the owner decide every waiting request, then put back the complete signed 0.1.38 Worker and assets on the same store. On a hosted installation that is `rer deploy --put-back VERSION_ID`, because there was no migration. 0.1.38 refuses a yes to a request of the kinds above that was asked on 0.1.39, as `approval_evidence_changed`, and nothing runs. Corrected addresses stay. 0.1.38 takes no further ones from a form already sent, shows an answer among the labels again, and does not clear written answers when somebody is erased. The next scheduled run of 0.1.39 does, once you go forward again.

## Updating to v0.1.38

Start from signed 0.1.37 `fc73f40485f9ea8e78f8b237997cedee96cfc0d5`. There are two migrations, `0045_agent_standing_approvals.sql` and then `0046_receipt_labels.sql`. They add one empty table and one empty column, and both must be applied before the new Worker serves. `rer dev` and `rer deploy` do that. Without them the new version answers 503 on `/health` with `migrations_missing`. rer moves to 0.2.278 with a new frozen lock, so run `rer install`. Tool names, scopes and saved policies are unchanged. Follow [Update, and go back](#update-and-go-back).

**Before the switch:**

1. Have the owner decide every waiting request. One that is left waits on, and a yes after the switch runs it once.
2. Look at the company's rule for `external`. If only a rule for everything (`*`) allows replies, the next reply to an inquiry waits for the owner. [The owner's first yes](#the-owners-first-yes-to-an-inquiry-reply) says how replies keep going out unasked.
3. Make a new backup and [prove it](#back-up-and-prove-the-copy).

These answers are different on purpose:

* The first `trowel.lead.reply` under a rule for everything waits for the owner instead of going out.
* `trowel.campaign.results` adds `campaigns`. What 0.1.37 counted reads `unrecorded`, which is not zero. [Counts by campaign](#counts-by-campaign) explains the labels.
* `trowel.lead.requests` says from how many addresses the requests came. `trowel.lead.reply_status` names a missing mail setting. `trowel.release.verify` says when a page is live on this computer only.
* A refusal of page wording names a sentence that fits, where there is one. Wording accepted by 0.1.37 stays accepted.
* A button to another address now tells that site the host of your page, and nothing more of its address.
* An import takes the old product by any name, such as `leadpages`.

**To undo,** put back the complete signed 0.1.37 Worker and assets on the same store and keep the table, the column and the ledger. On a hosted installation that is `npx wrangler rollback VERSION_ID --name trowel-production`, because there were migrations. Do this first:

1. Have the owner decide every waiting request. 0.1.37 refuses a yes to a first reply that waited for lack of a rule, as `approval_evidence_changed`, and sends nothing.
2. Add an approval rule for `external` if you want to be asked before replies. 0.1.37 asks nobody under a rule for everything, and it ignores lasting yeses.
3. Export from 0.1.38. `rer export` of 0.1.37 refuses this store.

What 0.1.37 counts meanwhile reads `unrecorded` once you go forward again, and lasting yeses count again. 0.1.37 serves pages made on 0.1.38, but refuses an edit that keeps wording only the newer version accepts.

## Updating to v0.1.37

Start from signed 0.1.36 `bbf1b8e10d63fe485ed5aaf9ed539d06e2acc633`. There is no migration. `0044_lead_stops.sql` stays the last one. rer 0.2.273, the frozen lock, every tool, scope and saved policy are unchanged. Follow [Update, and go back](#update-and-go-back).

**Before the switch:**

1. Have the owner decide every waiting `release.publish`, `release.rollback`, `experiment.finish` and `lead.suppress`, and every `release.unpublish` of a page in a running experiment. The new version says more in those questions. A yes given later to one that already waited is refused as `approval_evidence_changed` and nothing runs. Ask again with a new key.
2. Make a new backup and [prove it](#back-up-and-prove-the-copy). You need one at once if somebody was erased or told you to stop since the last one, if the installation is hosted and you have only `rer export` files, or if `.dev.vars`, `.rer/deploy/`, the `--env-file` or your own commits are not saved beside it. Whoever has restored an older archive without the newest one as its journal repeats [the deletions and stops since its date](#delete-a-person-and-restore-a-backup-afterwards).
3. On a hosted installation, write `TROWEL_REQUEST_RECEIVER`, `TROWEL_GOAL_SECRET` and `TROWEL_GOAL_DESTINATION` into the `--env-file` for this deploy, each only if you use it. Later deploys keep them. 0.1.36 kept such a value only if it was stored as a secret.
4. See that no live Worker has a setting named `RER_DEMO`. It is for demos only.

After the switch, add a Cloudflare rate limiting rule or challenge on `/lead/*` if there is none.

These answers are different on purpose:

* An approval for a publication, a rollback or the end of an experiment shows the heading, where the button leads, where it leads now if that changes, and where to read the page. It says when a running experiment ends. An opt-out says that the mail relay is told.
* `POST /lead/*` answers 429 after 60 new inquiries from one network in a quarter of an hour. [Limit on new inquiries](#limit-on-new-inquiries) says what counts.
* Pages and replies with invisible characters are refused with the field named. Remove them and send again. A lead file leaves out such a row and gives its number. Saved pages stay as they are and can be restored.
* A page and its link are served even when the visit or click cannot be stored. The log says that a count is missing.
* `/health` names a `reason` and a `next` step with 503. With 200 it can carry `schedule` when the hourly schedule stopped. A monitor that compares the whole answer needs to allow both.

To undo, put back the complete signed 0.1.36 Worker and assets on the same store. There is nothing to undo in the database. First decide the requests named in step 1 that were asked on 0.1.37, because 0.1.36 refuses a yes to them as `approval_evidence_changed`. One that nobody answers there is good again when 0.1.37 returns, until its deadline. 0.1.36 has no limit on new inquiries, so keep the Cloudflare rule. The counters of the limit stay in `oa_limits` until 0.1.37 returns and its schedule removes them.

## Updating to v0.1.36

Start from signed 0.1.35 `07a74280177c4b0ddf643287ca1783b1cfc743aa`. There is no migration. `0044_lead_stops.sql` stays the last one. Switch the Worker and assets together and refresh `tools/list`. rer 0.2.273, the frozen lock, every scope and every saved policy are unchanged. Follow [Update, and go back](#update-and-go-back).

Visits, clicks and measured inquiries now leave out requests that say or show they are a machine, in a running split too. Expect lower figures from the switch on. Earlier counts stay as they were and can include machines. A visit or click counted under the new rule has a `receipt_hash` that begins with `people-` in `tw_outcome_receipts`. That is all that is stored: no user agent, address or bot score. `counting` in `trowel.campaign.results` and `trowel.workspace.read` shows from when the new rule holds for a page and how much of a figure is older. A split that ran across the switch holds both kinds, and `counting.since` of its releases dates the change. Finish it and start a new one when that matters.

To undo, put back the complete signed 0.1.35 Worker and assets on the same store. There is nothing to undo in the database. 0.1.35 counts machines again and reads the newer receipts as ordinary ones. When you go forward again, everything up to its last visit or click shows as `earlier`. A retry of the same split visit across the undo can count twice.

## Updating to v0.1.35

Start from signed 0.1.34 `c2c23cb954c38c6d16a3c658c37bcb78ba2903ed`. There is no migration. `0044_lead_stops.sql` stays the last one. Switch the Worker and assets together. rer 0.2.273, the frozen lock and every saved policy are unchanged. Follow [Update, and go back](#update-and-go-back).

A held request now waits 30 days for a person, or the shorter wait the company's policy names. It no longer ends with the bearer that asked. Requests already waiting keep their old deadline. A timely approval can run the action if current authority and policy allow it. An expired request stays closed. If the work is still wanted and authorised, check the current record before asking afresh. A new write needs a new idempotency key.

The Business can now issue bearers that last up to a day, as `bearer_max_lifetime_seconds` in `/.well-known/oauth-protected-resource/mcp` says. A bearer longer than 15 minutes ends when a newer policy is adopted. Trowel accepts an access revocation for a bearer that expired up to 31 days ago. Do not delete the first `policy.adopted` event of the current policy sequence from `agent_door_events`.

A waiting call keeps its arguments, contacts included, until it has run, was refused or timed out. Erasing a person it names closes it.

To undo, put back the complete signed 0.1.34 Worker and assets on the same store. There is nothing to undo in the database. **Then tell owners not to answer requests that were already waiting.** 0.1.34 still lists a request made on 0.1.35, but a yes given there after the bearer that asked has expired closes it as `approval_authority_lost`. Nothing runs, it stays closed after you go forward again, and the agent has to ask again. A request nobody answered is good again after you go forward, until its deadline. 0.1.34 also refuses to retire a bearer that has already expired, so a retirement tried there fails and the request stays waiting: send it again after you go forward, before anyone answers. 0.1.34 refuses bearers longer than 15 minutes, so have the Business read the metadata again and issue short ones.

## Updating to v0.1.34

Start from signed 0.1.33 `19bdd4b5f81b81398524ca08fdedb3b55dabe581`. Before the switch, have the owner decide every held `page.import_plan` and `page.import_apply`. The new version words that question differently, so an approval given later is refused as `approval_evidence_changed` and nothing runs. Ask again with a new key.

Apply `0044_lead_stops.sql` after 0043, before the new Worker serves. The 0.1.33 Worker runs unchanged on a store that has it. Then switch the Worker and assets together and refresh `tools/list`. The rer pin moves to 0.2.273, so install with the new frozen lock. Saved policies are unchanged. Follow [Update, and go back](#update-and-go-back).

One scope is new. `trowel:lead:stops` opens `lead.stops` and `lead.record_stop`, for an owner sponsor only. No existing credential has it and none gains it. Read [Stops across the company's tools](#stops-across-the-companys-tools) before granting it.

With `MAIL_PROVIDER=rer`, an inquiry reply was always `sender_unavailable`. It now leaves through the company's relay once the owner has turned on mail to people outside the company, in Run Edit Run. An agent with `trowel:lead:reply` can then answer, under the policy and approvals it already has. Check both before the switch. With Resend nothing changes in how a reply is sent. Sign-in and confirmation links now tell the relay that the person asked for them. An invitation says nothing, as before.

The schedule removes the arguments of finished and expired calls, also those kept by 0.1.33. Their audit stays. A waiting call that names a person closes as `subject_erased` when that person is erased.

To undo, first decide or reject held lead file imports, held `lead.stops` and held `lead.record_stop`, and let agents collect finished paid reads. Then put back the complete signed 0.1.33 Worker and assets on the same store, and keep the table and ledger. 0.1.33 still blocks every recorded stop, but it asks no relay before a reply and passes no stop on. Its two ways to hear of a stop are Requests and `lead.suppress`. If you stay on it for more than 30 days, clear waiting addresses with the statement under [Update and undo](#update-and-undo). Export from a checkout of 0.1.34. To go back further, follow the next section. Import no leads while the company is on the 0.1.32 screen, because 0.1.32 does not know who was erased.

## Updating to v0.1.33

Start from signed 0.1.32 `3003dd40dcb14fb1c17ad643ba3bb49164127fa3`. There is no migration. `0043_inquiry_reports.sql` stays the last one. Switch the Worker and assets together and refresh `tools/list`. rer 0.2.262, both frozen locks, the copied agent door and every saved policy are unchanged. Follow [Update, and go back](#update-and-go-back).

Two scopes are new. `trowel:page:write` opens `page.import_plan` and `trowel:page:manage` opens `page.import_apply`, which also needs the owner role. No tool of 0.1.32 used either, so an existing credential sees neither tool until the owner grants the scope. Company limits on sensitive records count every row of a lead file. Check a limit before a large move, or the first file waits for approval. A request that waited keeps the lead file it carried, also after the decision, and erasing a person does not reach into it. For a company that wants no contact stored there, let the owner paste the file under **Import exports**.

An old address leads visitors on only after its host name is attached to this Worker, its DNS points here, its plan is applied and its new page is live. The answer is a temporary redirect, so undoing the plan or retiring the page ends it at once. Pause and Business Stop do not end it.

To undo, first decide any held `page.import_plan` or `page.import_apply`. 0.1.32 has neither tool and refuses the approval without changing a record. Point the old host names away from this Worker, because 0.1.32 answers their addresses as unavailable. Then put back the complete signed 0.1.32 Worker and assets on the same store. Imported pages, results, notes, leads and erased addresses stay stored, and 0.1.32 shows an agent none of them. Its ranked view mixes rows that name only a page, or only the total, with searches and shows the missing part as empty, so do not add its rows up. Do not import lead files on the 0.1.32 screen: it does not know which people were erased. All of it is back when 0.1.33 returns.

## Updating to v0.1.32

Start from signed 0.1.31 `69ba313cd9050cdf0b5b9fc1660a3644a6bf5657`. There is no migration. `0043_inquiry_reports.sql` stays the last one. Switch the Worker and assets together and refresh `tools/list`. rer 0.2.262, both frozen locks, scopes and policy are unchanged. Follow [Update, and go back](#update-and-go-back).

The copied agent door comes from [Base 508550b6](https://github.com/runeditrun/base/blob/508550b6edc836ce44d21d4ce1394526fff5fb35/modules/agent-door/README.md#arguments) and changes its answers. A new write with an undeclared argument is refused with `undeclared_arguments` before anything runs or anyone is asked to approve it. 0.1.31 ignored the argument and ran the call. An approval already waiting, or a repeat of a finished call, still completes. Reads still answer, with the ignored names in `_notice`. Fix a client that sends extra arguments on writes before the switch, or let it correct itself from the answer.

To undo, first decide any held `search.report_import`, because 0.1.31 has no such tool and refuses its approval. Then put back the complete signed 0.1.31 Worker and assets on the same store. Recorded report rows, positions, pages and inquiries stay and 0.1.31 reads them. The report import, the ranked, pages and searches views and the new refusals are gone until 0.1.32 returns. 0.1.31 ignores undeclared arguments on writes again.

## Updating to v0.1.31

Start from signed 0.1.30 `0ac63f613f14f15615142831c3a2e54632cb9745`. Apply `0043_inquiry_reports.sql` after 0042, then switch the Worker and assets together and refresh `tools/list`. The copied runtime, rer 0.2.262, both frozen locks, scopes and policy are unchanged. [Business inquiry reports](#business-inquiry-reports) start by themselves where the relay is configured. Follow [Update, and go back](#update-and-go-back).

To undo, put back the complete signed 0.1.30 Worker and assets on the same store. Keep the 0043 table and ledger. 0.1.30 stays healthy with them, keeps capturing and counting locally, and sends nothing. It also refuses an edit that keeps the visitor question as the heading of authored copy.

## Updating to v0.1.30 with exact agent policy limits

Start from signed 0.1.29 `0e28f45c3c221d2cfd7596a541a59a0e2598d27c`. [Base #986](https://github.com/runeditrun/base/blob/a4296239a5b7a8d19e17061349beafafc770cedb/modules/agent-door/ADOPTING.md#preserve-exact-policy-limits) changes only `policy-input.ts`, `policy-store.ts` and `page-style.ts` in the copied runtime since #984. Rebuild and switch the Worker and assets together. Keep the local answers, page words, pairing and read checks below. No migration or CLI change is needed. **Reload every open /agents editor before saving.**

Hold affected approvals, actions and paid reads while checking the original text, currency, native units, revision, usage and receipts privately. Old tabs, clients and signers can round or discard duplicate names before delivery. Neither a valid signature nor a digest can recover those digits or prove the units. Check the source before display, hashing and serialization. Never infer a correction, convert, round, reissue or replay. Leave uncertain work held. Paid AI caps remain unenforced.

**Worked checks on disposable storage**

1. As the local owner, put the following raw body to `PUT /agents/api/policy` with the same-origin session and JSON content type. In the editor paste just the document. Saving applies immediately.

   ```json
   {"document":{"schema":"rer-agent-policy/1","catalogue":"rer-agent-classes/1","rules":[{"id":"all","class":"*","do":"autonomous"},{"id":"payment","class":"money","seed":"trowel","do":"blocked","max_per_day":{"amount":250e-1,"currency":"USD"}}],"spend":{"none":true}}}
   ```

2. Expect 200. Read back with `GET /agents/api/policy`. The amount is 25 and saving the equivalent 25 leaves the revision unchanged. Repeat with `max`. Exact 0, 1 and 8589934592 still pass. Existing monetary comparisons and units stay unchanged.
3. For a paired installation deliver matching signed settings first. Use the original document text in the signed payload and the canonical document digest in its revision signature. Send `{"policy":"<original compact JWS>"}` to `POST /api/rer/agent-policy`. On 200 check adopted sequence and revision and match `Rer-Adopted-Policy-Sha256` to SHA-256 of the entire original compact string. Paired owner PUT remains closed.
4. On both paths try `1e-400`, `1.0000000000000000001`, `8589934591.9999999` or adjacent `"amount":17,"\u0061mount":25`. Previously parsing could yield 0, 1, 8589934592 or the last value. Now expect 400 `policy_document_invalid` at `$.rules[1].max_per_day.amount` or `$.rules[1].max.amount`, even with a matching rounded digest. No new receipt, policy change or event. The prior policy remains active.

**Isolated undo and return.** Isolate reads and writes externally before switching and through both returns. Pause, drain and reconcile as described below. Block all paths, including owner reads and saves, signed control deliveries, approval execution, MCP, queues and scheduled work. Pause and Stop alone cannot isolate older builds. Keep them set. If necessary restore the complete signed 0.1.29 Worker, assets and copy records together under that block. Allow only a private health probe. Keep the same origin, bindings and current storage including settings, exclusions, withdrawals, histories, holds, receipts, usage, erasures and migration ledger. Never rewind. Return to the matched 0.1.30 Worker and assets, reload editors and reconcile the retained evidence, pairing, authority and native checks before reopening only previously authorized paths. Keep discrepancies isolated.

Save the untouched parent dist outside the checkout. After rebuilding, run `TROWEL_POLICY_PARENT_DIST=/path/to/parent/dist node --test tests/policy-input-worker.mjs` with local Playwright Chromium (set `CHROMIUM_PATH` for a system binary). The test compares browser request bytes, signed receipts and retained D1 records, then checks rejection, Pause and withdrawals after return. Run the four focused Worker files listed under v0.1.29 for read and action protections. The local D1 meter captured 45 distinct statements across setup, draft and policy calls. `rer size --statements` measured maxima of 6 FROM items and depth 30. These small synthetic stores establish neither production scale nor the accuracy of older clients or live provider accounting.

## Updating to v0.1.29

Start from signed 0.1.28 (`1fb909b7459f940caf68aa3659d3ded00a354489`). Keep the eleven Worker files in [Base #984](https://github.com/runeditrun/base/blob/1435e2eb2884e97153e736e4d038c153f3d0a8d8/modules/agent-door/ADOPTING.md#pairing-and-read-authority) together. From the recorded `modules/agent-door` at `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39`, the pipeline also needs the matching `audit.ts` from `24e6ce5140a323c5caf5308c82c0aac4ebe01c6d` for daily usage. Keep Trowel’s acknowledged answers and page words, local effects and responses, native owner check, trust and challenge, request and result scopes and small-cell protections. Keep rer 0.2.262 and the existing migration ledger through 0042.

**Before switching**, isolate all entry points externally, including owner reads, MCP, control and decision routes, old Worker versions, scheduled work and queues. Drain active calls and writers. Reconcile original operations, charges and receipts privately. Hold uncertain effects. Preserve the current store, settings, subject mapping, exclusions, retired credentials, approval evidence, pauses, Stop, cursors, erasures, journal and suppressions. Keep reporting off. Retain bindings, original keys and bodies, histories, queues, withdrawals, and usage and migration ledgers. Switch the complete Worker and assets together.

**Pair in isolation.** Use a restricted control path. Deliver signed settings to `/api/rer/business-settings` before signed policy to `/api/rer/agent-policy`. Check issuer, canonical application origin as audience, installation ID as subject and Business against the applied document. The delivery signature can expire while those settings remain applied. Missing or mismatched settings can yield `409 policy_stale` even for the first head. Check sequence and revision too. Keep a mismatch isolated for owner reconciliation. Never clear a head, edit claims, drop exclusions or unset Stop. Matching signed policy controls can still arrive after Stop. Neither a resume nor a successful health probe grants access.

**Worked MCP calls** use synthetic data and separate existing grants. Keep bearers in memory and out of storage and logs.

1. Under `trowel:change:write`, call `trowel.change.save_draft({"previous":null,"draft":{"title":"Local trial","body":"Check the gate"},"idempotency_key":"trial-draft-01"})` once. For a hold, wait for the sponsor decision. Only after known execution and while authorized, collect with identical arguments and key. Match the approval and decision IDs in the receipt. Under the same policy revision, a matching completed effect counts its original charge once, so it can be collected at a full daily cap. A different action needs its own allowance. Under a new revision, even with identical rules, the full day’s matching usage counts and collection at a full cap can return `policy_blocked`. A later block still applies. See [the daily limit](src/trowel/agent/README.md#recover-a-missing-reply).
2. Under `trowel:page:read`, use the returned ID in `trowel.page.read_draft({"draftId":"<id>"})`. For an approved read, pass the original `requestState` beside `name` and `arguments` in `tools/call`. Expect a fresh native read. Keep the same consent and all original scopes. Both the saved credential and the polling credential must still qualify. A retired poller alone leaves the hold usable by another authorized poller. Loss of the original authority closes that route. Fresh consent can authorize a separate new read only.
3. On refusal leave the value unknown. After a withdrawal during the query the caller can see `consent_revoked`, then `unauthenticated` on a later request. Pause during final audit can return `agents_paused` without draft, links or receipt. Refresh discovery and check native visibility independently. Never widen access, replay an effect or backfill results.

**Limits.** Checks surround native reads and follow audit. They see delivered changes through the last check. They cannot recall dispatched requests or responses already dispatched, or cover changes after that check. Trowel has no separate live upstream scope feed. Refusals can still reveal decision IDs, classes, rules, revision and error details. Classification may already have read the record. Audit, review and approval evidence can retain facts or prior results for authorized readers. A decision feed reader can observe a successful audit before a final refusal replaces it. Pause and Stop leave independent signed-in access and public traffic to protect separately.

**Isolated undo and return.** Drain again. If needed, restore only the complete signed 0.1.28 build against the retained current store. Its older read checks can disclose results. Allow only an isolated health probe, including while paused. Never rewind data or migrations. If isolation or compatibility is uncertain, stay closed. Restore the matched 0.1.29 Worker and assets, check the ledger and retained evidence, reconcile signed settings and policy, verify withdrawals, visibility and existing grants, then reopen only previously authorized paths.

For local rehearsal save the untouched 0.1.28 build outside the checkout. After rebuilding run `node --test tests/read-authority-worker.mjs tests/receipt-worker.mjs tests/collection-worker.mjs tests/reply-policy.mjs` and `TROWEL_V028_DIST=/path/to/saved/dist node --test tests/read-authority-return.mjs`. The disposable Worker uses the D1 meter to time real control calls after query or audit. A second synthetic installation supplies the foreign settings fixture. Only network edges are simulated. This exercises retained data locally and does not attest a production artifact or live pairing.

## Updating to v0.1.28

Start from 0.1.27 at `37aec72ac9377cd7c316c08805822f38b88f7ae4`. The Base copy record now identifies the existing owner check. Recognition does not verify ownership or grant access. Keep the signed challenge, owner sign-in, trust settings and current authority in force. Keep rer 0.2.262 and migrations through 0042. Use each version’s frozen dependencies.

Before either switch, isolate reads and writes externally, including Requests, Results, audit, agents, reviews and background work. Stop alone leaves signed-in owner reads available. Preserve pauses and Stop. Drain calls and writers, reconcile original keys, bodies, attempts and receipts, and hold uncertain work without replay. Keep the current store, bindings, policy, retirements, withdrawals, suppressions, erasure journal, histories, queues, cursors and ledgers.

Switch the Worker and assets together. To undo, restore the complete signed 0.1.27 build on that same store. Its source record cannot advertise the native owner check. Leave new owner checks pending. Never bypass a challenge. On return to 0.1.28 refresh discovery, check readiness and reconcile the original releases, experiment counts and enforcement before restoring previously authorized traffic. Keep isolation on any mismatch.

## Updating to v0.1.27

Start from 0.1.26 at `9d499e093bbb2a6d4103ef5817a96d33531d2765`. Keep rer 0.2.262 paired with each build and retain migrations through 0042. This read adds no migration, backfill, binding or authority. Leave grants, policy and both pauses unchanged.

Before either switch isolate traffic and drain in-flight calls and writers. Preserve the current store, migration ledger, erasure journal, withdrawals, suppressions, review and approval queues and audit. Switch the complete Worker and assets together. Refresh `tools/list` and check the [manager comparison](src/trowel/agent/README.md#compare-one-experiment) under existing authority.

For reversal restore the .26 build on the retained store. Its split qualification arms report submissions only. Withhold mature qualification rates until return. Never reconstruct them from totals or reuse a cached comparison. Restore .27 on that same store, refresh discovery and read again. Match original releases, revisions and mature counts to experiment results at the same cutoff. Expect current corrections and unavailable evidence after erasure. Leave pending work under its existing policy. Keep traffic isolated if reconciliation fails.

For a local rehearsal build both versions separately. Set `TROWEL_V026_DIST` to the absolute path of the untouched .26 dist directory. From the built .27 checkout run `node --test tests/cohort-return.mjs` against disposable storage.

## Inquiry recovery and complaints

Update to 0.1.26 from 0.1.25 at `f995d13c6bef9ca970f4af6b4aff3088da0067f4`. Use this section for the return to .25. Keep the paired 0.2.262 runtime, withdrawal handling and migrations 0039–0041 intact. Drain old writers and approvals, retain the latest trusted journal and apply `0042_reply_recovery.sql` once before switching Workers. No sender activation or grant changes occur on migration.

The [manager guide](src/trowel/agent/reply.md) replaces the single-attempt rule below. Existing reply-only grants still have one attempt. Refresh discovery. An owner sponsor can separately delegate `trowel:lead:suppress` for permanent address suppression or `trowel:lead:recover` for numbered local history. A fresh send after refusal requires both recovery and reply scopes. Use separate read authority for intake. Approvals and reviews may contain the intended answer. Keep personal details out. Respond to any complaint or opt-out by stopping contact and recording suppression before erasure. A provider event read alone makes no local change.

**Evidence and limits**

- On .25, 429 and 422 produced `rate_limited` and `rejected` respectively. Even with a new key and current status another attempt conflicted. The stored labels do not preserve the delay header or a fingerprint for comparing corrections. Do not infer a particular error from an old rejection, backfill proof or unlock old rows.
- For new submissions, require agreement between the pinned Resend adapter and the HTTP status of that POST. A 429 has a local minimum wait of 60 seconds. Respect longer Retry-After seconds or HTTP dates. Ordinary 4xx refusals require a changed normalised answer or sender and any applicable wait. An invalid delay keeps the attempt held. A 408, any 409 including an idempotency conflict, redirect, malformed success, timeout, network loss, 5xx or expired claim cannot establish nonacceptance. Even a bounce after acceptance never permits a second send.
- One atomic claim checks current authority and the exact prior attempt after domain verification. Each claim advances the trusted restore checkpoint. Keep the latest attempt in `lead_replies` and prior refusals in `lead_reply_history`. Protect both with the namespace and suppression ledger. The private ledger includes salted answer fingerprints, refusal codes and deadlines. Erasure removes both attempt records and contact links while retaining suppression. The inbox shows the latest attempt. Use the original key hash and numbered local history to reconcile a lost result. Never automate retries.

**Return to .25 with retained storage**

Isolate and drain writers. Freeze recovery, clear the optional reply binding and reconcile both decision queues, pending blocks, uncertain outcomes, withdrawals and retirements. Keep closed work closed. Restore the complete .25 build at the same origin with the same migrated database, ledger, journal and policy. No down migration or snapshot rewind. Check the new tools are absent, prior claims remain spent and owner suppression and erasure work. Use Requests for new complaints. On return to .26 check migration hashes, Stop, Pause, queues and sponsor authority, confirm suppressions and refresh tool discovery and status. Re-enable replies only under separate company authority. Confirm local measurement refusals and original release counts before reopening. For earlier versions also follow the [form isolation](#retained-return) and [door isolation](#updating-to-v0124) procedures below.

**Local evidence** (2026-12-21T01:54:25Z). All 49 focused checks and 6,848 installed conformance points passed. Two managers racing to recover one refusal produced one new simulated POST. Lost responses preserved the refusal and acceptance separately. The .26 → .25 → .26 switch retained both suppression paths, erasure, retired access, local counts and the one-acceptance limit. Neither a .25 throttle nor a .25 rejection gained recovery evidence. The separate [legacy form rehearsal](#retained-return) passed with the original .24 Worker.

Save the unmodified .25 build outside the checkout first. With the candidate built, run the following on synthetic storage. The backoff test waits over a minute. Only the network edge substitutes provider responses. These checks establish no live provider acceptance, delivery, quotas or operational readiness.

```sh
TROWEL_V025_DIST=/path/to/saved/dist node --experimental-strip-types --test --test-concurrency=3 tests/agent.test.mjs tests/discovery-worker.mjs tests/door-upgrade.test.mjs tests/reply-{worker,delivery,policy,recovery,backoff,evidence,complaint,return}.mjs tests/inquiry-worker.mjs tests/lead-publication.test.mjs tests/queue-worker.mjs tests/receipt-worker.mjs
node node_modules/@runeditrun/rer/cli/agent-door.mjs .
```

## Updating to v0.1.25

Start from the matched 0.1.24 build at `32ba388e8af2e3837bdbf0138e44fee89b7a0796`. Keep rer 0.2.262 and both runtime copies together. Coming from an older version, complete [the 0.1.24 isolation and reconciliation procedure](#updating-to-v0124) first. Retain migrations 0039 through 0041, policy, grants, mail settings, suppressions, retirements and closed holds. This update adds no migration, sender or backfill.

### Local measurement and authority

[Read by original release](src/trowel/agent/README.md#count-measured-inquiries). The first valid submission to win the intake key determines measurement. In the same D1 batch the winning measured, non-synthetic capture writes an independent random UUID to `tw_outcome_receipts.receipt_hash`. Previous hashes stay in place. Contact erasure preserves the aggregate and the intake key that prevents retries. An eligible split needs a measured presentation and an active assignment at attribution. Leaving removes the private fit link and blocks new attribution. The release retains earlier counts.

Any DNT or Sec-GPC value of 1, including in combined headers, prefetch in Purpose or Sec-Purpose and the presence of X-Trowel-Check suppress measurement. So does a request that says or shows it is a machine: see [What a count means](src/trowel/agent/README.md#what-a-count-means). The rule is in `src/trowel/outcomes/machines.ts`. New ordinary forms carry a compact random request key. Only a measurable presentation adds the m- prefix. A refused presentation omits it so a later headerless POST stays unmeasured. A refusal on the winning POST suppresses the count even if the original page was measured. These rules cover unchanged forms. Form references cannot authenticate a visitor or distinguish fabricated traffic. The public handler rejects an explicit `synthetic` field. Never use live forms for tests.

Campaign reporting uses existing sensitive read authority. Business Stop cuts off delegated access while public intake continues locally. The [signed decision feed](src/modules/agent-door/relay.ts) serves audit reads. This version reported nothing to the Business. Later versions send [Business inquiry reports](#business-inquiry-reports) for new captures only. Keep missing evidence unknown.

### Retained return

Before either switch isolate traffic and drain writers. Preserve the current store, migration ledger, erasure journal, both approval queues, reply evidence and all withdrawals. For reversal put back the matched 0.1.24 build on that store. Its discovery lacks the new coverage and relay fields. It rejects both new request formats, including outstanding refused forms. It also misses some combined headers and cannot carry a presentation refusal forward. Ordinary forms issued by 0.1.24 use the same UUID format for both choices. On 0.1.25 these submissions enter intake without measurement even if no refusal header remains. Keep affected reads and public forms externally isolated throughout reversal, even under Stop. Correct forward if safe operation cannot be established.

On return check ledger hashes, current authority, Stop, erasures and denials before reopening. Refresh discovery and compare the same release and window across builds. Never rewind data, reopen a hold, infer delivery, resubmit a form or rebuild counts from intake. For local verification save the exact 0.1.24 build separately, build this version and run `TROWEL_V024_DIST=/absolute/path/to/old/dist node --test --test-concurrency=1 tests/inquiry-worker.mjs tests/inquiry-return.mjs`. These tests exercise the built Workers on disposable synthetic data with outbound traffic intercepted.

## Updating to v0.1.24

This procedure takes precedence over all earlier return instructions. Start from 0.1.23 at `71157a3cb93555d917c7a95e88dbdca8c159e952`. Keep public rer 0.2.262, both runtime copies and the edition adapters together. The peeled Base tag `rer-v0.2.262` is `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39`. The npm tarball SHA-256 is `152e875591ad7f33c04b2039752db351be82cf5014455c72f97c05a2f8386f35`.

1. Freeze new work. Account for [both queues](#finding-older-approvals-and-reviews), outstanding decisions and retries. Isolate all door traffic at ingress outside the Worker, including direct and alternate origins, MCP, person pages and APIs, policy and relay routes. Stop scheduled, queued and embedded callers too. Drain every old writer and in-flight approval, delivery and reply. Never approve to drain. Keep an authoritative backup, ledger and current erasure journal. Preserve withdrawals arriving during isolation for reconciliation before reopening.
2. Verify the ledger through unchanged 0039. The 0019 schema already includes installer grants and access revocations, and 0028–0030 supply Business settings and people. Base 0050 is for Business opens, outside this door. Confirm the review table lacks `version`. Apply `0040_agent_review_version.sql` (Base 0051) then `0041_agent_saved_authority.sql` (0052) once, including on fresh installs. Check the review counter and withdrawal, retirement, policy, forget and Stop triggers. Discard old review snapshots. Existing reviews start at version zero with their original marks.
3. Reconcile unbound Business holds closed as `approval_unbound`, including older MCP holds with consent. Never backfill authority, renew a deadline or reopen a claim. Treat executing, uncertain and lost outcomes as possible effects. Use the original operation, native record, audit, saved receipt and independent delivery evidence. Keep unresolved work held. Preserve existing reply scope, suppressions, erasures, usage and retirement records. No key changes, resends or replay.
4. Switch all writers together. Verify ledger hashes, sponsor and scope restrictions, Pause, Stop, token retirements, consent withdrawals, both queues and the [collection rules](src/trowel/agent/README.md#recover-a-missing-reply). Reconcile the current signed policy and outstanding withdrawals before selectively reopening. A D1 guard orders the local claim against locally recorded withdrawals. It cannot cancel an external effect already claimed.

**Return with retained data.** Isolate and drain again. Keep the migrated store, ledger, bindings, journal and all evidence. The old door can disclose facts and does not enforce saved authority. Keep it unreachable even under Pause or Business Stop, including from local clients and background processes. Only serve independently verified compatible paths from the previous build behind an external allowlist. Keep retention and erasure protections active. If isolation or compatibility cannot be proved, stay closed and correct forward. Never rewind schema, restore old state, replay work or revive a closed hold. Recheck the complete matched installation before restoring access.

For a local rehearsal, build the exact .23 source separately and save its dist. Build .24 and check the deployment specification. Run `node --test tests/door-upgrade.test.mjs` and `TROWEL_V023_DIST=/path/to/old/dist node --test tests/door-return.mjs`. The latter exercises only health on .23. The production path is `src/trowel/http.ts` → `src/trowel/agent/index.ts` → `src/modules/agent-door` and its sibling revocation handler. Run `node node_modules/@runeditrun/rer/cli/agent-door.mjs .` for the installed verifier and `node --experimental-strip-types --test tests/receipt-worker.mjs tests/reply-policy.mjs` for retained access and native claim checks.

## Updating to v0.1.23

Apply `0039_lead_replies.sql` after 0038 before switching Workers. It adds private references for existing retained native submissions. It sends nothing. Keep replies off unless the company already authorises this use. Existing credentials, consent choices, grants and limits stay in force.

### Enable one reply per inquiry

1. For an authorised installation, choose the existing **Resend** mail provider. Verify the company's sending domain with Resend and set `MAIL_FROM` to a monitored company mailbox on that exact domain. Use a bare address with a lowercase domain. This is also the installation's sign-in sender. Check existing sign-in requirements before changing it. Disable provider click and open tracking for this use.
2. Keep `MAIL_API_KEY` in the installation secret store. The adapter needs permission to send email and read that domain. Optional delivery checks require permission to retrieve the sent email. A sending-only credential cannot verify the domain. If the available permissions exceed company policy, leave replies off. Put the verified domain UUID in **Verified Resend domain ID for inquiry replies** (`TROWEL_REPLY_DOMAIN_ID`). Clear this setting to disable replies while preserving sign-in. Local auth, demo, missing configuration and other providers cannot send inquiry replies. With the company's mail relay follow [stops across the company's tools](#stops-across-the-companys-tools) in place of steps 1, 2, 4 and 5.
3. Refresh `tools/list`. Give an active owner-sponsored agent explicit `trowel:lead:reply` only for this job. Use separate intake read authority for selection. Follow the [manager guide](src/trowel/agent/reply.md). A standing autonomous rule permits direct execution. If policy requires approval, check the exact release, reply reference, current fit-v1 version and complete plain answer against **Requests** before deciding in **Agent access**. For review after execution, verify the outcome there. The agent remains the recorded actor.
4. Each send checks `GET /domains/{id}` on `https://api.resend.com` for the exact verified sending domain. One durable claim allows at most one `POST /emails` through Base mail with a unique dispatch ID. It carries the installation sender, one original address, fixed subject and plain message including an automated assistant disclosure. The provider receives no receipt, assessment, marketing or tracking fields. Optional `GET /emails/{id}` checks the provider ID, sender, recipient, subject and last event. All three paths refuse redirects. Resend quotas, charges, retention and suppression policies apply. There is no failover.
5. Match the private dispatch and provider IDs in **Requests → Inquiry reply** with Resend's activity for the same sender and time. An accepted response alone establishes no delivery. An unfinished claim becomes uncertain after 60 seconds. Report any unresolved case privately. Even a rejection consumes the single attempt. A withdrawal or Pause blocks future dispatch but cannot recall an already claimed message.

### Retention and withdrawal

For a do-not-contact request, complaint, bounce or provider suppression, use **Permanently suppress replies** in Requests before erasure. This blocks matches across releases and later captures, using case-insensitive comparison of the entire mailbox. Aliases need separate suppression. Trowel does not synchronise provider suppression lists. Provider event checks are read-only. Correct qualification separately when the evidence changes. For the company's other mail tools see [stops across the company's tools](#stops-across-the-companys-tools).

The shorter of 30 days and the captured destination's retention applies. The reply ledger keeps the decision version, acting agent, sponsor, operation, hashed call key, time, sender fingerprint, disposition and private dispatch and provider IDs. Erasure removes this ledger with the address and unlinks the reply reference. An in-flight claim can delay erasure for up to 60 seconds. Retry erasure after it settles. Audit and decision records retain opaque references. Approval and review history can include answer text, so exclude personal details and secrets. Suppression keeps a salted address digest, operator and time under private custody to prevent recontact. Include the salt and suppression ledger in protected backups. Follow the provider's deletion process separately.

### Return to v0.1.22 and come back

1. Pause agent jobs, drain calls and settle or reject pending reply decisions. Check [both queues](#finding-older-approvals-and-reviews), identify uncertain attempts and keep them on hold. Withdraw reply delegation, clear `TROWEL_REPLY_DOMAIN_ID` and account for all running Workers. Keep suppression requests protected during reversal. Record pending suppressions on the candidate before switching. Continue normal erasure and retention.
2. Restore the complete v0.1.22 Worker at the same origin with the same stores, other bindings, queues, migration ledger, 0039 triggers, audit, withdrawals and retirements. No down migration. Verify reply tools are absent. Intake, owner edits and erasure still work. Keep any new address blocks privately for entry before re-enabling. Never restore an earlier snapshot over live history.
3. On return, check migration hashes, queues, Pause, Stop, sponsor status and withdrawals. Record outstanding suppressions, verify the sender and refresh discovery before resuming separately authorised work. Read every prior selection afresh. Keep consumed claims closed across corrections and lost responses. For disaster recovery use the [latest trusted journal](#local-data-and-recovery). A new suppression or dispatch claim advances its checkpoint so older archives cannot silently undo the block.

### Local reply evidence

Save the untouched `dist` from `1f09d0a22dfde57f161a872286c52413b0213ef8` outside the checkout, then build the candidate with the pinned toolchain. Run the focused journeys with `TROWEL_V022_DIST` pointing to that earlier build.

```sh
TROWEL_V022_DIST=/path/to/previous/dist node --test --test-concurrency=2 tests/reply-{worker,delivery,policy,reversal}.mjs
```

On disposable D1 at 2026-12-20T23:35:43Z the built Worker sent one simulated POST for two racing managers. A lost response and Worker restart preserved the result. The .22 → candidate → .22 → candidate journey preserved both queues, retired access, suppression and uncertain attempts. Only the network edge supplied simulated provider evidence. Live sender setup, DNS, real mail acceptance and delivery remain unverified.

## Updating to v0.1.22

Refresh tool discovery and follow the [run history example](src/trowel/agent/README.md#page-through-recorded-runs). No migration, grant or policy change is needed. Sensitive policy measures the requested run page size, including the default of 50.

For a local retained-data check, save the complete b1f6a558 dist outside the checkout before building the candidate. Run `TROWEL_V021_DIST=/path/to/saved/dist node --experimental-strip-types --test tests/runs-worker.mjs`. The old Worker shows 100 empty runs with no evidence continuation. The candidate finds the earlier quota failure on page two.

To return to v0.1.21, suspend jobs, approvals and sends, drain active calls and account for [both queues](#finding-older-approvals-and-reviews). Keep all storage, bindings, migrations, histories, ledgers, withdrawals and original operation keys. Restore the complete earlier Worker and guide at the same origin. Refresh discovery and report run history incomplete on .21. Never replay writes or sync to recover history. On return to .22 refresh discovery and restart the read. Check both queues, Pause, Stop and current authority before resuming on either version.

## Updating to v0.1.21

Refresh manager instructions and tool discovery. Replace cached retry advice with the [missing reply procedure](src/trowel/agent/README.md#recover-a-missing-reply). No migration, grant or policy change is needed.

Base [#976](https://github.com/runeditrun/base/pull/976) at `7633a7a04a52444420e7dcc7b8c3ff957c2133d9`, `modules/agent-door/ADOPTING.md`, `answers.ts` and `page-words.ts`. Both local files remain declared adaptations of `3964f76b29405d0099b0c2f28637044201cf0b04`. Port only refusal, pending, result and activity language for this edition’s states. Keep access advice within existing authority and collection wording conditional. Trowel overrides and discovery point to native readback. No changes to execution, saved summaries, accounting or policy.

For a retained-data check, save the complete c8408649 build outside the checkout, build the candidate and run `TROWEL_V020_DIST=/path/to/saved/dist node --test tests/collection-worker.mjs`. On the older build a blocked collection said “Nothing ran” after publication and a pending repeat said “Result sent to the agent”. Check activity and the original records independently.

To return to v0.1.20, suspend manager jobs, approvals and sends. Drain active calls. Follow [both queues](#finding-older-approvals-and-reviews) through empty windows. Preserve both cursors and selected revision. Reconcile original operations and uncertain deliveries independently. Keep disputed deliveries held and withdraw disputed checks. Never approve to drain. Stay paused if work is unaccounted for. Restore the complete earlier Worker, copy record and guide together at the same origin with unchanged bindings and storage. Warn managers to ignore the old retry advice and labels. Keep all migrations, ledgers, original bodies and keys, histories, queues, holds, windows, retirements and withdrawals. Continue retention and erasure. Never extend a check or restore revoked authority. Verify Pause, Stop, current authority and both queues before resuming on either version. Never roll back data or replay a write.

## Updating to v0.1.20

Review existing grants combining `trowel:experiment:read` and `trowel:lead:quality` for active owners before switching. Together they permit the sensitive split read. Withdraw unwanted access first. Leave `trowel:lead:qualify` ungranted for owner-only decisions. Preserve existing restrictions and apply `0038_experiment_inquiries.sql` after 0037. Confirm the applied ledger and health before admitting traffic. Refresh private discovery and check the [manager example](src/trowel/agent/README.md#compare-one-experiment).

The new private table links an attributed native visit to its original receipt in the capture transaction. An acceptance-only opt-in or form left open from v0.1.19 does not consent to qualification linking. Its credited submission remains unknown in the split. No backfill is possible from the two distinct old hashes. Never match by time, contact or release. Keep the table inside installation custody. Withdrawal and contact erasure delete links even under the retained Worker. Read-time retention excludes expired evidence before cleanup. Continue scheduled erasure and restore only with the latest journal. Prior aggregate reads cannot be recalled.

### Returning to v0.1.19

1. Suspend split reporting and drain calls. Follow [both queues](#finding-older-approvals-and-reviews) through empty pages. Reject pending split reads and settle their reviews with authorised reviewers. Withdraw affected consents and discard cached results and request states. Keep unrelated work intact. Stay on v0.1.20 if outstanding work is unclear.
2. Switch the complete retained Worker at the same origin with the same bindings and storage. Keep 0038 and its triggers, both queues, all ledgers, histories, erasure journals, revocations, checks and windows. Never downgrade the schema or restore a stale snapshot. Verify health, Pause, Stop, discovery, release counts and both queues. The older Worker has no split qualification tool. Captures during reversal will remain unlinked.
3. On return check the ledger, queues and intervening corrections and erasures. Refresh authority and discovery before a new read. Verify the two arm totals against experiment completions. For an earlier rollback follow the [v0.1.18 procedure](#returning-to-v0118) next.

### Local verification of split qualification

Synthetic verification at 2026-12-20T16:04:00Z. Build parent `795786411f1b518a606523fe88c8e4bcc34b1606` and retain its untouched dist outside the checkout. Build the candidate and run `TROWEL_V019_DIST=/path/to/retained/dist node --test tests/split-worker.mjs tests/split-reversal.mjs`. The migration test starts with populated 0037 SQLite. The Worker switches use the same disposable migrated D1 with synthetic submissions and a local network fixture.

## Updating to v0.1.19

Keep 0034–0036 and apply `0037_delegated_qualification.sql` in order before switching Workers. Check all four ledger entries and `/health`. No new binding is required. Existing decisions keep their versions and have no invented evidence. The migration adds a random assessment reference to unerased native requests. The reference changes on each qualification edit, including edits from v0.1.18. A reference alone grants no access.

Refresh private `tools/list`. To reserve decisions to owners, leave `trowel:lead:qualify` ungranted. To delegate across this installation, authorise a specific agent for an active owner and select a policy for sensitive work. The new grant permits a single assessment read or change with a current reference. Finding references through intake also needs `trowel:lead:read`. Aggregate reads still need `trowel:lead:quality`. See the [manager procedure](src/trowel/agent/README.md#qualify-a-request-or-correct-a-decision). Neither delegation nor an approval permits contacting a lead. A processor confirmation window has no bearing on qualification.

Each delegated version keeps the sponsor, agent, operation, source category and two findings in private request history. The owner can inspect the current findings and correct the decision in Requests. The original retention limit applies. Erasure and expiry cleanup remove the reference and all versions. Continue scheduled cleanup and use the latest erasure journal when recovering. Do not reconstruct deleted decisions. Keep queues, receipts and prior results private. Base can retain opaque references, structured proposals and historical acknowledgements. It cannot recall an earlier read. After a correction, check the current row and then refresh release totals.

### Returning to v0.1.18

1. Suspend manager jobs and new qualification edits. Keep Pause, Stop, erasure, retention and withdrawals effective. Drain calls. Keep original keys and resolve lost replies through authorised reads of current state. Follow [both queues](#finding-older-approvals-and-reviews) through empty windows. Reject outstanding assessment and qualification writes and reads, including intake reads with assessment references. Complete reviews with authorised reviewers. Leave unrelated holds, decisions and delivery checks intact. Stay on v0.1.19 if you cannot account for work.
2. Withdraw qualification delegation and revoke affected consents so earlier credentials cannot resume on return. Refresh discovery. Discard cached references and open forms. To undo an incorrect decision use **Correct qualification** against the latest version. Returning to an older Worker leaves recorded decisions in force.
3. Switch the complete Worker back at the same origin with the same stores and bindings. Preserve 0034–0037 and triggers, ledgers, journals, versions, queues, call keys, checks, windows, attempts, releases, grants, revocations and retirements. Never run down migrations or overwrite newer data with an old snapshot.
4. Verify both queues and the owner inbox. v0.1.18 shows the decision and totals but lacks the manager tools, findings and attribution display. Owner edits and erasure still apply. On return check the migration ledger, intervening edits, anonymous counts and authority before any fresh delegation. Verify a fresh reference and version. Follow the separate [v0.1.17 cautions](#returning-to-v0117) before going further back, including the longer recorded deadlines, then each earlier reversal procedure in order.

### Local verification of delegated qualification

Synthetic check at 2026-12-20T15:23:10Z. Build the unchanged v0.1.18 parent `050784e17726939f348be4fc5a28c26399ff7154` and save its `dist` outside the checkout. Build this candidate with the pinned toolchain, then run on disposable local storage.

```sh
TROWEL_V018_DIST=/path/to/saved/dist node --experimental-strip-types --test --test-concurrency=1 \
  tests/delegated-worker.mjs tests/delegated-reversal.mjs tests/qualification-worker.mjs
```

The tests cover independent authority, private discovery, corrections, held decisions, duplicate replies, retention, the original two release totals and reversal with newer owner edits. The separate migration check starts with populated 0036 storage. The Worker test keeps all migrations applied during each switch. These tests establish no live processor or case-system behaviour.

## Updating to v0.1.18

Apply additive migrations `0035_lead_qualifications.sql` and `0036_lead_check_windows.sql` in order after 0034 and before switching Workers. Confirm all three ledger entries are applied and check `/health`. No binding change is needed. Reload Requests and discard old forms. Existing checks keep their stored expiry. Review the [recording window](#delegate-one-verified-answer) with the owner before changing the default.

Older requests start unknown. Follow the [owner procedure](README.md#which-inquiries-fit-the-offer) for retained native requests only. Preserve the meaning of `fit-v1` across releases. A different definition requires a new version and separate reporting.

Qualification history is private. It contains the opaque receipt ID, version, criterion, decision and time. Only the latest version counts. The shorter of 30 days and the original destination limit applies even if that receiver is disabled. Reads exclude expired evidence immediately. Normal retention cleanup removes the history with the contact, including on opening Requests after any active delivery settles. Continue scheduled retention and use the latest erasure journal for recovery. Never reconstruct decisions from archived contacts, intake or processor history.

Refresh discovery. Only a current owner sponsor with literal `trowel:lead:quality` scope can request the sensitive aggregate. Check policy before allowing access. Small groups or differences between reads can reveal a decision. Keep results private, avoid joining them to intake, and discard stale reports on correction, expiry, erasure or loss of access. Trowel cannot recall previously shared results.

## Returning to v0.1.17

1. Suspend qualification edits, new checks, handoffs, retries and agent jobs. Preserve Stop, Pause, withdrawals and erasure. Drain running calls. Check both [decision queues](#finding-older-approvals-and-reviews) through empty windows. Reject pending qualification reads and confirmation approvals and complete reviews with authorised reviewers. Preserve unrelated holds and original call keys. Remove qualification access and refresh discovery. If work cannot be accounted for, stay on v0.1.18.
2. **A v0.1.17 Worker still honours a longer saved expiry.** Reset the window to one hour for future checks. That leaves existing checks untouched. In Requests inspect every release, including retired ones. Independently reconcile or withdraw all outstanding checks, including expired and conflicting ones. Keep unknowns uncertain. Confirm no check remains without a corresponding `confirm:<attempt>` event. Resolve lost replies against history. Discard open forms and cached references.
3. Restore the complete v0.1.17 Worker at the same origin with the same bindings and stores. Keep 0034 through 0036, their triggers, all migration ledgers, journals, release and decision histories, grants and revocations. Never reverse SQL or overwrite the database with a snapshot. Continue erasure and retention.
4. Verify Requests and both queues remain accessible to authorised people, withdrawals hold and qualification and the window control are absent. v0.1.17 stages new checks for one hour, lacks the new stale-form protection and omits `confirmBefore`. Its displayed expiry may exceed retention. Reconcile uncertain outcomes independently before any authorised retry. On re-upgrade check the saved setting, retained decisions, deadlines and intervening erasures before restoring access. Follow the separate [v0.1.16 procedure](#returning-to-v0116) before going further back.

## Returning to v0.1.16

1. Suspend new sharing, handoffs, retries and agent jobs. Preserve Business Stop and Pause. Wait for active calls and sends to settle. Keep withdrawal and erasure available. If authority or evidence prevents accounting for open work, stay on v0.1.17 with delivery suspended.
2. Follow [both decision queues](#finding-older-approvals-and-reviews) through every empty window with the appropriate reviewers. Check actual outcomes and complete reviews. Reject remaining confirmation and handoff approvals under current authority. Preserve unrelated holds, their original inputs and call keys. Never approve work just to clear a queue.
3. In **Requests**, inspect all releases including retired ones. [Reconcile](#reconcile-an-uncertain-delivery) using independent processor evidence while the original receiver is available. Record verified answers directly or withdraw outstanding checks, including expired and conflicting ones. Leave unknown deliveries uncertain. Verify no staged check remains without a matching confirmation. Revoke the separate confirmation scope and refresh discovery.
4. Record which destinations were enabled. Remove `TROWEL_REQUEST_RECEIVER` and disable saved request destinations using step 2 of the [v0.1.14 procedure](#returning-to-v0114). Restore the complete v0.1.16 Worker at the same origin with the same stores and other bindings. Retain 0034, its erasure trigger, migration ledger, journals, decisions, grants, revocations and delivery history. Never restore a database snapshot.
5. Verify the tool is absent, confirmed deliveries remain closed, unknowns stay held and both queues retain their decisions. v0.1.16 understands confirmation events but cannot show staged checks. Recheck withdrawals, consent, processor evidence and authority before restoring only approved destinations and their exact binding. Apply the [v0.1.15 warnings](#returning-to-v0115) if going further back.

## Returning to v0.1.15

1. Suspend agent jobs, new sharing, handoff producers and automated retries. Have the owner pause agents at `/agents`. Preserve any existing Pause or Business Stop. Wait for active calls and sends to drain. Keep erasure and withdrawals available. Pause cannot recall a committed effect.
2. While both queues are navigable, follow every continuation under the appropriate reviewer sessions. Record private links, original call keys and outstanding decisions. Check the exact revision, summary and actual execution outcome. Review completed work. Keep pending holds intact or reject them under current authority. Do not approve to empty the queue or bypass a Stop to inspect it. If you cannot account for open work, keep it paused on this version.
3. Check Requests across all releases, including retired pages. [Reconcile uncertain deliveries](#reconcile-an-uncertain-delivery) against the processor’s original IDs before switching. Keep unknowns on hold. Never infer nonreceipt from expiry or a later refusal. Leave delivery suspended if evidence is incomplete.
4. Restore the complete v0.1.15 build at the same origin with the same bindings and current stores. Keep original bodies, keys, cursors, histories, attempts, confirmations, policy enforcement, retirements, withdrawals, grants and revocations, both queues, migrations, journals and ledgers. Do not restore a database snapshot. v0.1.15 retains delivery holds and owner reconciliation. The [extra safeguards for v0.1.14](#returning-to-v0114) apply if going back further.
5. Recheck counts, pending decisions, exact outcomes, suppression and access before resuming previously enabled work. Open the dashboard without cursor parameters on v0.1.15. Its dashboard and approval API stop at the newest 200 stored rows. The reviews API still paginates. Tool lists can again include unusable names. Re-upgrade for older approvals, refresh private lists and start at the newest windows to catch new work. Resume held calls only with their original inputs and keys. A confirmed miss needs a separate authorised retry. A code reversal undoes no decision or delivery.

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

Version 0.2.282 builds locally and uses Base's `local-plan` for Trowel's
`deploy.json`. Expect `"dryRun": true`, `"deployed": false` and
`"providerChecked": false`. The plan makes zero provider requests. Hosted
readiness still requires an owner-authorized deployment and evidence of upload
acceptance, hosted health and any required production mail delivery. Follow the
public [set-up guide](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md).

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Back up and prove the copy

An archive alone is not the whole installation. Keep these together, private and encrypted, on another computer:

| Keep | It holds |
|---|---|
| The archive from `rer export` (local copy) or the SQL export (hosted) | Every record |
| `.dev.vars` | The private settings of a local copy, your own additions included. Archives never hold them. Save it as `/private/path/dev.vars` |
| `.rer/deploy/` (hosted) | The deployment record and the secrets rer made, such as `INSTALLATION_KEY`. Without it another checkout cannot update the installation |
| The `--env-file` you deploy with (hosted) | Mail and Trowel settings. The provider does not show them again |
| `git bundle create /private/path/trowel.bundle --all` | Your own commits. The application name and colour are one of them |

**A copy on this computer:**

```sh
rer dev --stop
rer export --output /private/path/trowel-2026-12-23.rer
```

**A hosted installation.** `rer export` saves only the local copy and refuses `--target remote`. A backup of the local copy holds none of the hosted records. Take the database name from `rer deploy --dry-run --json` (`plan.d1`), then:

```sh
npx wrangler d1 export trowel-production-db --remote --output /private/path/trowel-2026-12-23.sql
```

The database answers no requests while this runs, so choose a quiet hour. Cloudflare also keeps D1 Time Travel, for 30 days on a paid plan and 7 on the free one. Do not rely on it alone.

**Restore**, into a new and empty checkout, never over the installation:

```sh
git clone /private/path/trowel.bundle trowel-restored && cd trowel-restored
rer install
rer import --input /private/path/trowel-2026-12-23.rer --yes
install -m 600 /private/path/dev.vars .dev.vars
rer setup
rer dev
```

`.dev.vars` goes in before `rer setup`. Without it, setup makes a new file: your own settings are missing and nothing says so.

**Prove it** the same way while the installation stays as it is. For a check beside it, leave out `.dev.vars` and use `rer setup --owner-email you@example.com --port 8809`. `rer import` checks the archive's integrity and prints its tables and rows. These are fewer than in the store, because the archive leaves out sign-in sessions, the migration ledger and its own bookkeeping. Then compare the rows of each table in both copies, a few published pages, Requests, imported leads and stops. Check the saved `.dev.vars` against the original by name and digest, never by printing values. These differ and are no loss: `oa_*` (everyone signs in again, and people other than the owner need a new invite), the times in `d1_migrations`, and `rer_portability_*`, the bookkeeping that export and import keep in either store. Rows can come back in another order, so compare them sorted.

For a hosted SQL file, load it into an empty local store and count there. `rer import` does not read it:

```sh
npx wrangler d1 execute marketing-trowel --local --persist-to /private/path/check --file /private/path/trowel-2026-12-23.sql
```

A copy holds the same waiting reports and stops as the original. Never connect it to the company's mail or relay while the original runs, or both send them. The mails to the owners about requests are different: a restored store does not send the old ones again. See [After a restore](#mail-when-a-request-arrives).

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Local dev
sign-in uses the checkout’s private key; keep `RER_OPEN` private. Private
settings are kept in `.dev.vars` with mode 0600 and are not copied into build output.

To back up, restore and prove a copy follow [the steps above](#back-up-and-prove-the-copy).

Before you restore anything but the newest archive read [Delete a person, and restore a backup afterwards](#delete-a-person-and-restore-a-backup-afterwards). Never bypass a refusal by dropping the journal.
Archive files hold contact information and mode 0600 does not encrypt them. Protect backups and the latest journal in encrypted independent storage.
Scheduling, off-host storage and disaster recovery remain duties of the installation operator.

The first signed version starts with an empty installation. Keep applied migration bytes.
Some unpublished trial checkouts carried earlier SQL under the same migration names. The pinned
migration ledger refuses a mismatched history and `/health` returns 503 on an incompatible schema.
Keep the trial database and its source separately if it contains work that matters. Use a fresh
destination to evaluate this release.

Keep a private source reference and configuration backup. Stop writes before taking a database snapshot. Preserve all applied migration names and bytes. Restore to an empty target, validate owner access and revocations, then compare page digests, live routes and aggregate results. Keep sending and traffic off until the comparison succeeds.

## Delete a person, and restore a backup afterwards

As the signed-in owner, for each address the person used:

1. In **Requests**, open every release they wrote to and choose **Erase contact**. If they also said stop, use **Permanently suppress replies** first, because it needs the address.
2. Under **Import exports** (`/app/move?leads`), find the address and choose **Erase this person from imported leads**. Requests does not show imported leads, and erasing there does not reach them.
3. Ask the company's request receiver and mail tools to delete their copies.
4. Take a new backup now and [prove it](#back-up-and-prove-the-copy). Only then delete the older ones, with the owner's consent, because each still holds the person.

An older backup brings back whoever was erased after it was taken and forgets every later stop. `rer import` only names the day of the backup and says that people erased since are back. It names nobody and says nothing of stops, or of marketing and sharing that a visitor took back. So:

* **Restore the newest archive.** It holds the erasures and stops.
* With any other archive, always give the newest one as the journal, so that nobody who was erased or stopped comes back. It must lie inside the checkout:

  ```sh
  mkdir -p -m 700 .rer/recovery
  install -m 600 /private/path/newest.rer .rer/recovery/newest.rer
  rer import --input /private/path/older.rer --journal .rer/recovery/newest.rer --yes
  ```

  `erasure_epoch` means that since the older one somebody was erased or expired, told Trowel or another of the company's tools to stop, also again on a later day, took a choice back on the request form or changed what they had written there. The restore changed nothing. Restore the newest instead. If two copies ran on from one backup, each can hold stops the other lacks. The refusal then says how to carry them over. Contacts expire after 30 days, so expect this answer for nearly every older archive.

  An older archive that is accepted still holds everything else as it was on its day, and nothing warns of that. Before you turn the site, the schedule and mail on, do again what was done since: retire or roll back pages, revoke agents, stop agents' own keys, take back a lasting yes and a changed company rule, turn **Records coming in** off, and undo imports. The newest archive, restored into another empty checkout, shows what each should be.
* **If only an old archive or SQL file is left**, restore it with the site, the schedule and mail still off. Before you turn them on, repeat every deletion since its date with the steps above, and record every stop since then with `trowel.lead.record_stop` or in Requests. Keep a dated private list of these requests for that day, apart from the backups. The same holds for `wrangler d1 time-travel restore`.

## Public routes and measurement

Only published revisions are served at `/p/{slug}`. For an ordinary measured link Trowel adds `release` to the internal `/go/{revision}` address. The revision must still be live. Trowel checks the release against that revision before counting the click or adding a signed reference. A repeated, unknown or mismatched release, or an ambiguous [older link](#updating-to-v0150), still redirects to the revision’s HTTPS destination without either. The internal field stays off the destination URL. Opt-outs, experiment forms and request forms keep their existing rules.

`/lead/{revision}` accepts same-origin form submissions. Processing consent and optional marketing consent are separate. Reusing the same submitted form
records one request. Sent again without a choice, it takes that choice back unless the receiver may already have the request. Replaced and retired forms cannot accept new submissions. Owners open
**Requests** in release history to view and erase contact details. The form sends no email.
Contact details go 30 days after the request, and with them the yes to marketing. They go sooner where the captured destination policy says so. Expired
contacts are hidden immediately and redacted on the next scheduled sweep or inbox read. The
hosted schedule must be verified on a real installation. Erasure retains a receipt key and
anonymous aggregates, so the same form cannot restore a deleted contact. Another address sent on that form is a
correction. It arrives as a request of its own, also after the first one was erased or has expired, and takes nothing
over from it. Its yes to marketing counts only while no stop is known for that address, because the box may have been
ticked before the stop. Historical delivery
routing is preserved by rollback, including revocation.

### Correcting a request

On the receipt open **Change my answers**. Enter the same email and all current answers, then choose **Replace my answers**. Blank clears the current field. Leaving choices unticked withdraws them where possible. Ticking a box cannot restore a withdrawn choice. A stale correction needs a fresh check against the latest receipt.

The original open form also accepts edits. If earlier wording comes back, or the record of earlier sends is incomplete, **Check your correction** keeps the current answers and offers that same explicit choice. A retry adds no request, measurement or decision. Edits apply to the retained addresses from that form. Correcting an address keeps a separate receipt for it but adds no measured inquiry. Opening the page afresh makes a separate request, even with the same address and words. Back can also reload the page.

In **Requests** match the release, request ID and capture time. Open **Compare earlier answers** for the words in order, change times, explicit corrections and repeats. A repeat marker dates the first return of those words after the indicated change. It cannot distinguish a delayed retry from a change of mind. Even an explicit change proves neither identity nor purchasing authority.

A changed answer reopens a positive or negative qualification as **Unknown**. Earlier assessment references and waiting replies become stale. Verify fit and wanted follow-up independently before recording a new decision. Reopen to verify it. An answer that already went stays on record.

Only the current question and telephone field go in **Download all contacts**. Earlier questions can contain personal details. They stay with the contact under the same access, backup, erasure and expiry rules. The history records only whether the telephone field was filled in. It keeps eight changes and refuses further edits. Changes do not extend retention. With the latest journal, replacing or removing a supplied answer blocks restoring an older backup. The request receiver, goal receiver, Business and campaign counts get none of the answers.

**Upgrade and return.** Apply `0056_request_amendments.sql` after `0055_dealt_elsewhere.sql` before serving this build. To [restore a v0.1.47 archive](#back-up-and-prove-the-copy), use an empty installation and the latest journal. The upgrade leaves recorded decisions and evidence intact. Check older decisions privately. A resend might have changed only the address, and Trowel cannot recover overwritten answers or tell when a decision was made relative to that resend.

For a request resent before history was kept, the Worker refuses an old assessment reference immediately, including on a waiting approval. Opening the request in **Requests** or reading it with qualification access gives it a fresh reference once. A disputed submission can do this first and still needs confirmation. Check the current answers, fit and wanted follow-up before deciding again. Requests with no resend keep their assessment reference.

For a temporary return, press **Pause agents** on `/agents`, drain work in progress and hold edits, approvals and replies. Put back the v0.1.47 Worker and assets together on the same migrated store and journal. Never reverse 0056 or restore a snapshot for this. The older Worker lacks the check on earlier resends, shows only current answers and can accept a delayed POST as an edit. Keep erasure and expiry running. Return to this build on the same store and verify the request IDs, changes, decisions and totals before resuming.

For the offline journey, build v0.1.47 (`f7a926afafa6b392d3ff81916a2b01fb8e781720`) in a separate checkout and build this version here. Run `TROWEL_V047_DIST=/path/to/v0.1.47/dist node --experimental-strip-types --test tests/request-amendment-worker.mjs`. This includes cancellations on 0055, the upgrade, reads before and after the decisions, a paused return and expiry. Run `node --experimental-strip-types --test tests/request-form.test.mjs tests/restore-guard.test.mjs` for older archives and the journal checks.

### Optional request receiver

The company can set the non-secret Worker variable `TROWEL_REQUEST_RECEIVER` to one canonical public HTTPS endpoint it has authorised to process requests. Use a dedicated URL with no credentials, query, fragment or nonstandard port. The exact URL appears on the form. The agent cannot set this variable. Leave it unset for local intake. This authority is independent of the signed goal receiver.

Set this and the two [goal settings](#signed-downstream-goals) through `rer deploy`, so that later deploys keep them. Put the values in a private file (mode 0600) and name the ones to set:

```sh
rer deploy --set-secret TROWEL_REQUEST_RECEIVER --env-file /private/path/settings.env
```

Take one away with `rer deploy --unset-secret TROWEL_REQUEST_RECEIVER`. A plain variable typed into the Cloudflare dashboard is lost at the next `rer deploy`: sharing then stops without an error, and requests wait here. 0.1.36 and earlier could only be set that way, so on the first deploy of a newer version give all the values you use in `--env-file`.

Require the processor to deduplicate POSTs by the opaque `Idempotency-Key`, accept JSON fields `email`, `marketing` and `synthetic`, and return a 2xx acknowledgement. It must handle the request only, honor the visitor's choice and support erasure and the disclosed retention limit. Trowel follows no redirects. No message or subscription is created here. Local erasure blocks further sends. Coordinate erasure of any delivered copies with the processor.

Use a new revision with the exact `requestReceiver` to offer optional sharing. Only an affirmative choice on that form can bind a receipt. Removing or changing the variable stops new handoffs to the previous endpoint. To withdraw an individual request, erase it in **Requests**. Restoring the same endpoint can resume still-consented, retained receipts. Changing endpoints cannot retarget them. Before reverting to software without these features, finish weighted splits, restore or retire pages that rely on suppressed references or optional sharing, verify the public result and remove the receiver binding. Keep the records. Delegated confirmation requires [migration 0034](#delegate-one-verified-answer).

### Reconcile an uncertain delivery

A gateway timeout can follow a successful POST. A send in progress holds a one-minute lease. An expired lease, network failure, HTTP 408 or 5xx leaves delivery uncertain. Trowel holds fresh calls too. A later rejection on an older installation cannot settle a preceding unknown result.

1. As the signed-in owner, open **Requests** and select the release, including a historical release, or use the private link supplied by the agent. Match the request, attempt number, UTC time and original processor. Check the **Delivery ID** against that processor’s durable idempotency record across **all** attempts. Use the company’s approved private channel. Keep any notes there.
2. If the processor confirms the request was accepted, select **Received**. Choose **Never received** only if the processor confirms no copy was accepted and no operation is pending. A missing log entry, late reply or expired deduplication window alone proves neither outcome. Leave unresolved cases open. A disabled or changed receiver stays on hold. Never retarget a stored request.
3. **Record confirmation** saves the owner, time and decision without sending anything. Reopen Requests after a conflict. Check the current attempt again before acting. Received closes delivery. Nonreceipt enters the rejected count and permits a separately authorised retry with a fresh call key, the original processor ID and the identical request body. Delivery gives no evidence of a sale.
4. Keep withdrawals and expiry in force. Erasure removes the delivery ID and unlinks attempts and confirmations. Coordinate any remote erasure before losing the identifier where possible, without delaying local erasure. A local decision cannot recall a POST.

The existing `lead_attempts` history retains the original outcome and failure. A lease-free `confirm:<attempt number>` event records the decision with the existing delivered or rejected status. Exclude these events when counting outbound attempts. Direct owner recording needs no agent grant.

### Delegate one verified answer

Keep `0034_lead_checks.sql` and apply the [v0.1.18 migrations](#updating-to-v0118). Keep evidence in the approved private channel. Trowel relies on the signed-in owner's independent processor check in steps 1 and 2 above. It has no processor lookup or signature verification. Never stage an agent's assertion, timeout, absence from a log or inconclusive answer.

* As owner, open a release in **Requests** and expand **Agent recording window**. Choose 1 hour (default), 4 hours or 24 hours and **Save recording window**. This applies across all releases to checks staged afterwards. Allow for typical approval delays only while the processor can stand behind the answer. Reopen Requests after a concurrent change. Settings history records the owner, version, time and hours.
* Select the independently verified answer and **Delegate recording of verified outcome**. Delivery stays uncertain. Check the displayed UTC deadline. Recording must complete strictly before the earlier of the window from staging and contact expiry (30 days from capture or the shorter destination limit). Refreshes, setting changes in either direction, approvals and replay never move that deadline. For example, a four-hour check staged at 09:00 with retention ending at 11:30 closes at 11:30.
* To stop an existing check, use **Withdraw delegation**, even with the receiver disabled. For disputed, corrected or expired evidence, withdraw, reopen the exact attempt and verify afresh before recording or delegating. A fresh check gets a new reference. A withdrawal counter invalidates older forms for that receipt and is erased with it. Never use an old approval for a correction. Leave uncertain answers open.
* Separately grant an owner-sponsored agent the literal `trowel:lead:confirm` scope and intake read access. Existing read, manage and wildcard scope strings confer no confirmation power. Company policy still decides how sensitive operations run. A wildcard policy alone supplies neither the grant nor the check. See the [MCP procedure](src/trowel/agent/README.md#learn-from-intake-and-hand-off-a-request).
* Only the opaque reference crosses into the confirmation call. Recording checks the original attempt and history head, current owner roles, consent, receiver and retention in the write. The private check keeps the verifier, time and answer. The confirmation records the acting agent and sponsor. Erasure deletes checks and unlinks history. Prior agent decisions can retain opaque references and historical statuses. A replay can return a historical result. Read current state before acting.
* Neither path sends a request, credits a sale or grants retry authority. If evidence is disputed after recording, suspend handoffs and disable the affected destination pending investigation. There is no automatic undo of a processor decision or remote delivery. Never delete history to re-enable dispatch.

Follow the [v0.1.17 reversal precautions](#returning-to-v0117) first, even if planning to return to v0.1.16.

### Local verification of recording windows and qualification

Synthetic check at 2026-12-20T14:09:48Z. Save the untouched `dist` built at v0.1.17 (`e9ff7129f33f624aebc8a84295b7cb2a1000602e`) outside the checkout. Build the v0.1.18 candidate and run with the pinned Node version.

```sh
TROWEL_V017_DIST=/path/to/saved/dist node --experimental-strip-types --test --test-concurrency=2 \
  tests/window-worker.mjs tests/window-reversal.mjs tests/confirm-worker.mjs \
  tests/reconcile-worker.mjs tests/qualification-worker.mjs tests/qualification-reversal.mjs \
  tests/discovery-worker.mjs tests/queue-worker.mjs
```

On populated disposable storage, checks were usable one millisecond before the 1, 4 and 24 hour deadlines and held at equality. A four-hour check was still recordable at one hour. Earlier retention prevailed. Replaying a lost result did not add a confirmation or a POST. Worker reversal and return preserved longer deadlines and withdrawals. The boundary tests control the host clock and use a synthetic receiver. They provide no evidence about a live processor or its retention policy.

### Local verification of delegated recording

Synthetic check at 2026-12-20T12:08:10Z. Save the untouched `dist` built at v0.1.16 (`0501293258755847986e619a924ec064fe9e6372`) outside the checkout. Build v0.1.17 and run the following with the pinned Node version.

```sh
TROWEL_V016_DIST=/path/to/saved/dist node --test --test-concurrency=2 \
  tests/confirm-worker.mjs tests/confirm-reversal.mjs tests/reconcile-worker.mjs \
  tests/queue-worker.mjs tests/discovery-worker.mjs
```

On disposable storage a lost reply stayed at one POST through concurrent recording, restart and replay. Two verified misses and one successful retry used three POSTs with one ID and identical bodies. Rejection of a held approval and withdrawal of its check survived reversal and return without another POST. Both queues crossed two empty windows. These checks use a synthetic processor and provide no live delivery evidence.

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

To accept downstream goals, bind one dedicated high-entropy secret (32 bytes or more) as `TROWEL_GOAL_SECRET` outside Git. [Set it through `rer deploy`](#optional-request-receiver), as `TROWEL_GOAL_DESTINATION` below. It signs goals for any release on this installation, so a new release counts goals without a redeploy. Send JSON to `POST /api/trowel/goal` with the releaseId returned by `release.publish`, an eventId, timestamp and signature. An unknown release answers 404. The signature is lower-case hex HMAC-SHA256 over UTF-8 `JSON.stringify(["trowel.goal.v1", origin, releaseId, eventId, timestamp])`. Use the exact origin without a trailing slash and Unix seconds within five minutes. Re-sign retries with the original opaque event ID. Never use an email or contact identifier for event IDs.

Without this secret, screens say **Not reported** and agents read `goals: null` with `goalReceiver: "none"`. Goals confirmed earlier stay counted. A running test on confirmed goals stays inconclusive until the secret is back. Finished without the secret, it stays inconclusive for good. Before you remove the secret, finish these tests and wait until their last assignment has expired. See [Read a test whose goals may be missing](src/trowel/agent/README.md#read-a-test-whose-goals-may-be-missing).

Since 0.1.46, a confirmed test records `goalReceiver` in the finish receipt. See [Updating to v0.1.46](#updating-to-v0146) for earlier records and rollback.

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
