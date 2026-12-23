# Trowel changelog

## 0.1.39 — 2026-12-23

A buyer who notices a slip in the address and sends the form again is now heard: both addresses reach you and count as one visitor. A page opened over http or under the workers.dev name of your installation leads to its proper address, so its form works. When an agent asks for your yes you now read what it will send or save: the whole answer to a customer, the whole address behind a button, the words and search text of a draft page and the figures of a search record. When an import takes a working old address away from a live page, the question names that page, and when an old import would change nothing, it says so. Everybody can sign out from every workspace screen, under the + button. Erasing a person now also clears what was written to them, in waiting requests and in reviews, and the same happens when their inquiry expires after 30 days. Imported people are found and erased in every spelling of their address, also with accents and umlauts in capitals. Names in the contact file stay plain text in a spreadsheet. A mail address in an answer becomes a link only when it is linked whole. Pages and results read less of the database as your history grows. Answer what waits for your yes and make a new backup before you update, because some of those questions would have to be asked again. There is no migration. To go back, put 0.1.38 back on the same data. Nothing is lost, and these improvements are gone until you return. No money fault is known in Trowel, which moves no money.

Read Update, and go back and Updating to v0.1.39 in OPERATIONS.md first. Before the switch, have the owner decide every waiting request. A yes given after it to a waiting lead.reply, search.snapshot_import, change.observe_site, change.save_draft, change.propose or release.verify, to a page whose button address has brackets, or to an import that takes an old address away from a live page or changes nothing answers approval_evidence_changed and nothing runs: ask again with a new key. Make a new backup and prove it. A proxy of your own in front of the Worker must pass the configured https address on unchanged. Keep rer 0.2.278 and the frozen lock, and switch the Worker and assets together. There is no migration and no new tool, argument, scope or policy setting. Afterwards read /health, a published page, Requests and /agents. Different on purpose: a page opened over http or under workers.dev answers 302 to the configured address. One form sent again with another address keeps both and counts one visitor. What a yes covers stands in summary.text, a reply's words too. A waiting answer to somebody who was erased, or whose inquiry expired, closes as subject_erased, and decided requests and reviews read withheld erased. An import names the live pages that lose an old address, or says that nothing changes. contacts.csv puts ' before what a spreadsheet would run. The earlier holds still apply, among them: a relay URL containing /managed-mail/domain/ takes no inquiry reports or replies, Business Stop holds reports, replies and stops, and nothing marked unconfirmed is sent again. For undo decide every waiting request first, then put back signed 0.1.38 on the same store, on a hosted installation with rer deploy --put-back VERSION_ID. If that cannot prove the settings, deploy the 0.1.38 checkout. 0.1.38 refuses a yes to a request of the kinds above that was asked on 0.1.39 as approval_evidence_changed. Below 0.1.35 nobody answers waiting requests. Follow OPERATIONS.md.

## 0.1.38 — 2026-12-23

An agent that has never seen Trowel can now put up a page for a buyer's question in a few minutes, from the guide alone. When it words something your company's site does not say, the refusal names a sentence that fits, where there is one. It can tell you how many people asked instead of only how many requests came, how many visits, clicks and requests each newsletter or advertisement brought, and whether buyers can open the page or only you on your own computer. A page can sell something you offer elsewhere, such as a course: the button can use your site's own words, such as Buy the course, and passes the campaign on to the checkout. You can move in from Leadpages, or from any other page builder. An agent brings over the leads, who asked not to be contacted, notes and past results, tells you first what will differ, and says when it is safe to cancel the old product. You can save all your contacts as one file, with those who must not be contacted marked. Requests names the newest people on one screen. Before an agent answers its first inquiry you are asked, unless you have made a rule for messages to people outside the company. You can say yes to that one answer or to all later ones, and take it back on /agents. If your Run Edit Run Business supports it, the question also shows on your Today there. Trowel still sends you no mail when a request arrives, and its form asks for an email address only. Answer what waits for your yes and make a new backup before you update. If answers go out today under one rule for everything, the next one will wait for you. There are two small migrations, applied before the new version starts. Visits counted before the update have no campaign recorded, and the results say so instead of showing zero. To go back, put 0.1.37 back on the same data. Nothing is lost, but 0.1.37 does not ask you before a first answer under one rule for everything.

Read Update, and go back and Updating to v0.1.38 in OPERATIONS.md, then refresh tools/list: descriptions, one argument and some outputs changed, no tool name, scope or saved policy did. Before the switch, have the owner decide every waiting request, and ask whether replies to inquiries should keep going out unasked. If only a rule for everything (*) allows them today, the next lead.reply waits for the owner. An autonomous rule for external, or one lasting yes to trowel.inquiry-reply, lets them go out. Make a new backup and prove it. Use rer 0.2.278 with the new frozen lock, apply 0045_agent_standing_approvals.sql and then 0046_receipt_labels.sql before the new Worker serves, and switch the Worker and assets together. Afterwards read /health, a published page, Requests and /agents. Different on purpose: the first lead.reply under a rule for everything is held. campaign.results adds campaigns, where unrecorded is what 0.1.37 or older counted and is not zero. lead.requests adds senders and sameSenderAs: say how many asked from those, not from the number of requests. lead.reply_status names a missing mail setting. release.verify says reach this-computer when nobody else can open the page. A button to another address tells that site the host of your page. An import takes any provider name, and the ones accepted before still work. The earlier holds still apply, among them: a relay URL containing /managed-mail/domain/ takes no inquiry reports or replies, Business Stop holds reports, replies and stops, and nothing marked unconfirmed is sent again. For undo decide every waiting request first, export from 0.1.38, and add an approval rule for external if the owner wants to be asked, because 0.1.37 asks nobody before a reply under a rule for everything. Then put back signed 0.1.37 on the same store and keep the table, the column and the ledger. A hosted Worker goes back with npx wrangler rollback. 0.1.37 refuses a yes to a first reply that waited for lack of a rule, as approval_evidence_changed, and what it counts reads unrecorded after you return. Below 0.1.35 nobody answers waiting requests. Follow OPERATIONS.md.

## 0.1.37 — 2026-12-23

This release makes an installation safer. Update soon, above all if your pages are open to the public, if agents ask for your yes before they publish, or if you share inquiries or count confirmed goals through a server of your own. One network can now leave 60 new inquiries in a quarter of an hour, so one machine cannot bury the real ones. Later ones are asked to try again and are not stored. When an agent asks to publish a page, bring an older one back or end a test, the question now shows the heading, where the button leads, whether that changes and whether a running test ends. For an opt-out it says that your mail relay is told. Addresses are shown the way a browser opens them, and text that a person cannot see is refused in pages, replies and imported leads. Visitors get the page and its link even when the visit cannot be counted. Settings for shared inquiries and confirmed goals now stay in place from one deploy to the next. When something is wrong, /health says what it is and what to do. Make a new backup before you update. Do it today if you deleted a person or recorded a stop since your last one, if your installation is hosted and you only have files from rer export, which saves only the copy on your computer, or if your private settings are not saved beside it. Back up and prove the copy in OPERATIONS.md has the commands and shows how to test the copy. If you ever restored an older backup without the newest one beside it, repeat the deletions and stops since its date. Answer what waits for your yes before the update, because some of those questions would have to be asked again. There is no migration. To go back, put 0.1.36 back on the same data. Nothing is lost, and these protections are gone until you return. No money fault is known in Trowel, which moves no money.

Read Update, and go back, Back up and prove the copy and Updating to v0.1.37 in OPERATIONS.md. Before the switch, have the owner decide every waiting release.publish, release.rollback, experiment.finish and lead.suppress, and every release.unpublish of a page in a running experiment: a yes given after the update to one that already waited answers approval_evidence_changed and nothing runs, so ask again with a new key. Make a new backup and prove it. Whoever erased a person or recorded a stop since the last one needs it at once, and so does a hosted installation that has only rer export files. On a hosted installation put TROWEL_REQUEST_RECEIVER, TROWEL_GOAL_SECRET and TROWEL_GOAL_DESTINATION into the --env-file of this deploy, each only if it is in use. Later deploys keep them. No live Worker may have a setting named RER_DEMO. During the update keep rer 0.2.273 and the frozen lock, and switch the Worker and assets together. There is no new tool, argument, scope or policy setting, and 0044_lead_stops.sql is still the last migration. Afterwards read /health, a published page, Requests and /agents, and add a Cloudflare rate limiting rule or challenge on /lead/* if there is none. Different on purpose: one network can leave 60 new inquiries in 15 minutes, and the next answers 429 and is not stored, while a repeat of a stored one is still confirmed. Invisible characters in a page or a reply are refused with the field named: remove them and send again. A lead file leaves out such a row and gives its number. An approval names the heading, where the button leads and a running experiment that ends. A visit or click that cannot be stored is served and named in the log. /health gives reason and next with 503, and can carry schedule with 200. search.observations view ranked names the latest period recorded in its refusal. The earlier holds still apply, among them: requests that waited from before 0.1.35 keep their short deadline, a relay URL containing /managed-mail/domain/ takes no inquiry reports or replies, Business Stop holds reports, replies and stops, and nothing marked unconfirmed is sent again. For undo decide the requests of those kinds first, then put back signed 0.1.36 on the same store. It refuses a yes to one asked on 0.1.37 as approval_evidence_changed, has no limit on new inquiries and leaves nothing to undo in the database. If rer deploy --put-back cannot prove the settings, deploy the 0.1.36 checkout. Below 0.1.35 nobody answers waiting requests. Follow OPERATIONS.md.

## 0.1.36 — 2026-12-22

An agent can now put up a page that sends buyers to a form or checkout at another address, and tell you truthfully how often people opened it and how often they went on. Until now crawlers, link previews, uptime checks and scripts counted as people. Trowel now leaves out every request that says or shows it is a machine, in tests between two pages too, and still shows the page to everyone. It stores nothing new about a visitor. A machine that behaves exactly like a browser still counts, and a person whose browser or company network hides what a browser normally sends can be missed. A click means that somebody left for the other address, not that they opened, started or finished anything there. Older counts stay as they were and can include machines, so your figures will drop at the update: Trowel says from when the new rule holds and does not compare the two. An agent that asks for all live pages without dates now gets the last 28 days. Every request that waits for your yes is listed under Agents, new ones too, newest first. There is no migration. To go back, put 0.1.35 back on the same data. Nothing is lost, and machines are counted again from then on. No money fault is known in Trowel, which moves no money.

Read Send buyers to a form somewhere else and What a count means in src/trowel/agent/README.md, then refresh tools/list: descriptions and the campaign.results output changed. There is no new tool, argument, scope or policy setting, and 0044_lead_stops.sql is still the last migration. Keep rer 0.2.273 and the frozen lock, and switch the Worker and assets together. campaign.results, search.compare and workspace.read now carry counting: since is the first visit or click counted with machines left out, and earlier is the part of the figure from before that. Say so when you report older figures. Different on purpose: the visits, clicks and leads in delta are null when only one of the two releases was counted that way. A machine takes no assignment in a split. A script of your own that opened public pages to be counted no longer is. workspace.read view pages without dates answers for the last 28 days up to today and names them. One date alone is still refused and names the other. search.observations view ranked still needs both dates, and its refusal gives the dates of the report recorded last. The earlier holds still apply. For undo put back signed 0.1.35 on the same store. It counts machines again. After you go forward again everything up to then shows as earlier. Follow OPERATIONS.md.

## 0.1.35 — 2026-12-22

When an agent asks for your yes, you now have 30 days to answer, or as long as your company's own policy says. Until now the request died with the agent's key, after about five minutes. The request now waits for you, not for that key: the agent can come back later with the same request, and after your yes it collects the receipt. A late yes or a second yes still runs the act once, and a reply goes out once. No, Stop, Pause, unpairing, and a revoked key, agent or consent still end a request at once, and a yes does nothing if your policy has come to forbid the act. A request keeps what it was asked with, contacts included, until it is settled, so that can now be up to 30 days. Requests already waiting at the update keep their short deadline. If you undo to 0.1.34, do not answer requests that were already waiting: a late yes there closes them and nothing runs. There is no migration. No money fault is known in Trowel, which moves no money.

Read Recover a missing reply in src/trowel/agent/README.md. There is no new tool, argument, scope or policy setting, and 0044_lead_stops.sql is still the last migration. Keep rer 0.2.273 and the frozen lock, and switch the Worker and assets together. The resource metadata now says bearer_max_lifetime_seconds 86400, so the Business can issue keys that last up to a day. A key longer than 15 minutes ends when a newer policy is adopted. A company policy that names a shorter wait still wins. Requests already waiting keep their old deadline: answered in time they run, and after it they stay expired, so ask again with a new key. Different on purpose: a yes given after a newer policy was adopted is decided under that policy, so it runs if the act is still allowed and is refused as policy_blocked if not. A later bearer of the same agent collects an approved read. Collecting an inquiry report again after a revision that asks for approval answers approval_required, so make a new request. A 409 refusal over MCP now carries its own fields. The earlier holds still apply. For undo put back signed 0.1.34 on the same store. It lists the newer requests, but a yes given there after the key they were asked with has ended closes them as approval_authority_lost, also after you go forward again, so the agent has to ask again. 0.1.34 cannot retire a key that has already expired: send such a revocation again after you go forward, before anyone answers. Follow OPERATIONS.md.

## 0.1.34 — 2026-12-22

A person who tells one of the company's tools to stop now gets no reply from Trowel either. Through the Run Edit Run mail relay, Trowel asks before each reply leaves and passes on a new stop the relay does not have, once. When nobody can say whether a person may be written to, nothing is sent and the agent can try again later. With another mail provider, an agent can carry stops between the tools, by its own name for each tool and with the time the person said it. The agent and the owner see where a person said stop, whether the relay has it and whether that person has written in again. A company on the relay can now answer inquiries through it, once the owner turns on mail to people outside the company. A sign-in link now tells the relay that the person asked for it, so that an earlier opt-out does not hold it. Moving in is easier too: old pages of up to 1.5 MB fit in one plan, and a file that is too large names its size and the limit. A call that waited for approval no longer keeps the contacts it carried once it is settled.

Read Carry stops between tools in src/trowel/agent/README.md and When the relay holds a reply in src/trowel/agent/reply.md, then refresh tools/list: lead.stops and lead.record_stop are new and need the new scope trowel:lead:stops and an owner sponsor. No existing token gains it. Before the switch, let the owner decide every held page.import_plan and page.import_apply: approved afterwards, they are refused with approval_evidence_changed and nothing runs. Apply 0044_lead_stops.sql after 0043, before the new Worker serves. 0.1.33 runs safely on a store that has it. Use rer 0.2.273 and the new frozen lock, and switch the Worker and assets together. Policies stay as they are. With MAIL_PROVIDER=rer, lead.reply was always sender_unavailable and can now send, under the policy and approvals it already has, so check those first. Different on purpose: a reply can be refused as recipient_opted_out, relay_unanswered, relay_limited or, with the reason, not_sent. rate_limited through the relay names limit and retryAfter. Never send again after unconfirmed, by any key or tool. A stop recorded before this release reads not_given and is never passed on by itself. A waiting call that names an erased person closes as subject_erased, so send all stops of such a lead.record_stop again as new work. A source too large is invalid_arguments with size and limit. The earlier holds still apply: reload open editors, keep affected approvals, actions and paid reads held, and isolate reads and writes externally through Stop, undo and return. A relay URL containing /managed-mail/domain/ still takes no inquiry reports and no inquiry replies. Business Stop holds reports, replies and stops. For undo decide or reject held lead file imports and held stop calls, collect finished paid reads, then put back signed 0.1.33 on the same store and keep the table. It still blocks every recorded stop but asks no relay and passes none on. After 30 days there, clear waiting addresses with the statement in OPERATIONS.md. Import no leads while a company is back on the 0.1.32 screen, because 0.1.32 does not know who was erased. Follow OPERATIONS.md.

## 0.1.33 — 2026-12-22

An agent can now move a company in from Unbounce or Instapage, Google Search Console and its own spreadsheet. It brings up to 40 old page variants with their results, up to 1,000 notes on what the company tried, and lead files of up to 5,000 rows each. A plan shows the counts and the rejected rows first, repeating it adds nothing, and undo takes it back. A search report now takes a whole Search Console export and keeps the total apart from its listed searches. Old results, notes and leads stay marked as the previous product's. They never count as visits, inquiries or test results here, and nobody on an old list is written to. Once the owner points the old address here, its visitors reach the new page with every tracking parameter. The owner can find or erase one old lead, and no later file brings that address back.

Read Move from another product in src/trowel/agent/README.md, then refresh tools/list: page.import_plan and page.import_apply are new, workspace.read takes view imports, and search.report_import takes up to 1,100 rows. New scopes: page.import_plan needs trowel:page:write and page.import_apply needs trowel:page:manage and the owner role. No earlier tool used either, so an existing token gains nothing until the owner grants them. Policies stay as they are. Both tools are sensitive, undo is also destructive, and an apply or undo that changes where visitors to a live page arrive is also live. A limit counts every row of a file. Different on purpose: view ranked lists searches only, so choose by page or by total for the other rows and read others. query and url can be null, and campaign.results can say no-url. workspace.version changes once with the update. No migration: 0043_inquiry_reports.sql is still the last. Keep rer 0.2.262 and both frozen locks. Switch the Worker and assets together. The earlier holds still apply: reload open editors, keep affected approvals, actions and paid reads held, and isolate reads and writes externally through Stop, undo and return. A relay URL containing /managed-mail/domain/ still takes no inquiry reports, so they wait as relay-unavailable, and Business Stop still holds them. For undo decide held page imports first and point old addresses away from this Worker, because 0.1.32 has neither the tools nor the redirect, then put back signed 0.1.32 on the same store. Imported pages, results, leads and erased addresses stay. Follow OPERATIONS.md.

## 0.1.32 — 2026-12-22

An agent can now run several pages from one week's search report. It records a whole report of up to 500 searches in one call, with average positions, and sees the most shown searches first beside the live page for each. One read lists every live page with its claim, visits and inquiries between two dates and the same number of days before. An agent can also see which searches brought inquiries, add won, lost and open deal counts from any CRM and learn whether one search clearly brings more customers. A search with fewer than ten inquiries, or with an equal share, is never called better. Missing counts stay unknown, and Trowel adds the deal counts to no record. When a call is wrong, one answer names up to six places to correct and what fits in each.

Read Run several pages through a week, Compare searches by customers and Arguments in src/trowel/agent/README.md, then refresh tools/list: search.report_import is new, search.observations, workspace.read and lead.requests take new views, and lead.requests also returns origin and capturedAt. Different on purpose: a new write with an argument the tool does not declare is refused with undeclared_arguments and nothing runs. Remove the argument and call again with the same key. It was ignored before. Reads and saved answers still return and name what they left out in _notice. invalid_arguments names up to six places instead of one. tools/list now states the 500 characters that coverage always took. No migration: 0043_inquiry_reports.sql from 0.1.31 is still the last. No scope or policy change. Keep rer 0.2.262 and both frozen locks. Switch the Worker and assets together. The earlier holds still apply: reload open editors, keep affected approvals, actions and paid reads held, and isolate reads and writes externally through Stop, undo and return. A relay URL containing /managed-mail/domain/ still takes no inquiry reports, so they wait as relay-unavailable, and Business Stop still holds them. For undo decide held report imports first, because 0.1.31 refuses them, then put back signed 0.1.31 on the same store. Recorded reports and positions stay. Follow OPERATIONS.md.

## 0.1.31 — 2026-12-22

An agent can take an empty Trowel from search evidence to a published page and a counted inquiry. The visitor's question can head the page, one refusal names everything to correct, and the agent guide covers the whole path. With the Business mail relay configured, Trowel now reports each new measured inquiry to the company's Business once, so its manager can see leads in the handover. The report says only that an inquiry arrived, with a random key, and nothing about the visitor or page. Visitors who declined measurement are never reported. Campaign results show how many were reported, what waits and why.

Apply 0043_inquiry_reports.sql after 0042, before switching the Worker, then refresh tools/list because inquiryRelay has new states and counts. Reporting starts by itself where MAIL_PROVIDER is rer with its assigned relay URL and key. Without them counts stay local. A relay URL containing /managed-mail/domain/ takes no reports yet: inquiries are kept and their reports wait as relay-unavailable. Earlier inquiries are never reported. Business Stop holds reports, and this app has no control to lift it. No scope or policy change. Keep rer 0.2.262 and both frozen locks. The 0.1.30 holds still apply: reload open editors, keep affected approvals, actions and paid reads held, and isolate reads and writes externally through Stop, undo and return. For undo put back signed 0.1.30 on the same store and keep the 0043 table and ledger. Follow OPERATIONS.md.

0.1.30 still serves a page headed by its question but refuses an edit that keeps that heading on authored copy.

## 0.1.30 — 2026-12-21

Trowel checks the original JSON for exact integer limits and duplicate names on owner saves and signed policy deliveries. The rebuilt editor preserves the entered text. The agent guide explains how to check a lost reply and when a completed action can be collected at the daily limit.

Keep rer 0.2.262, both frozen locks and migrations through 0042. Isolate reads and writes externally even under Stop. Switch Worker and assets together and reload all editors. Older clients can lose digits before submission. Hold affected approvals, actions and paid reads. Follow OPERATIONS.md for reconciliation and isolated undo to 0.1.29.

## 0.1.29 — 2026-12-21

Delegated reads now require matching Business settings and policy. Trowel rechecks authority before returning data. Approved rereads require both the original and current credentials. Collecting a matching completed mutation under the same policy revision counts the effect once.

Keep rer 0.2.262, both frozen locks, existing permissions and migrations through 0042. Isolate traffic and drain calls. Deliver matching signed settings before policy and refresh tools/list. Follow OPERATIONS.md for reconciliation and isolated undo to 0.1.28.

## 0.1.28 — 2026-12-21

Self-host setup can now recognize Trowel’s existing native owner check. The signed challenge and owner sign-in are still required. This edition also updates runtime and build dependencies.

Keep rer 0.2.262, permissions and migrations through 0042. Install from the frozen lockfile. Follow OPERATIONS.md for isolation and retained return to 0.1.27.

## 0.1.27 — 2026-12-21

Managers can compare the share of mature assignments with at least one qualified inquiry in a native lead split. The report separates unresolved assignments, unattributed intake and all-window submissions.

Keep rer 0.2.262, migrations through 0042 and existing permissions. Refresh tools/list. With an owner sponsor and both trowel:experiment:read and trowel:lead:quality, use experiment.qualification report.cohort. See OPERATIONS.md for retained return to 0.1.26.

## 0.1.26 — 2026-12-21

Managers can permanently suppress inquiry replies after a complaint or opt-out. Separate recovery authority allows a fresh attempt after a proven refusal and correction or backoff. Accepted, uncertain and legacy attempts stay closed.

Drain writers and apply 0042 after 0041. Keep rer 0.2.262 and existing grants. Refresh tools/list. Use trowel:lead:suppress with the original release and replyRef. Recovery requires both trowel:lead:recover and trowel:lead:reply, fresh status and a new decision. Never retry automatically. Follow OPERATIONS.md for retained return to 0.1.25.

## 0.1.25 — 2026-12-21

Campaign results identify measured inquiry captures by original release. New local counts use independent random receipts. Ordinary forms carry measurement refusals through submission. Business event reporting remains unavailable.

Keep the matched 0.1.24 runtime, migrations through 0041 and current grants. Refresh tools/list. Check current.counts.leads, inquiryCoverage and inquiryRelay in trowel.campaign.results. Never backfill. Follow OPERATIONS.md for retained return.

## 0.1.24 — 2026-12-21

Agents can collect the original receipt for an approved operation under current authority. Pending and refused calls withhold report values and receipts. Approval events show only the relevant classes.

Isolate the door and drain all writers before applying 0040 then 0041 after 0039. Switch the Worker and rer together. Refresh MCP instructions. Keep the original arguments and approval handle. Never reopen closed holds or replay uncertain work. Follow OPERATIONS.md for reconciliation and return.

## 0.1.23 — 2026-12-20

Managers with separate reply authority can answer a qualified inquiry once and check what the mail provider accepted or delivered. Owners can suppress future replies to an address in Requests.

Apply 0039 after 0038 and refresh tools/list. Replies stay off without a verified Resend domain and explicit trowel:lead:reply under an active owner sponsor. With separate intake read access, select the original receipt in lead.requests. Check lead.reply_status before and after lead.reply. Keep uncertain results on hold. Follow OPERATIONS.md before reverting to v0.1.22. Retain all migrations, suppressions and history.

## 0.1.22 — 2026-12-20

Managers can page through recorded search runs, including failures and empty results, independently of search evidence.

Refresh tools/list. With existing trowel:search:read access use search.observations with view "runs" and site. Require format "trowel-runs-1" on every page. Pass next as after with the same filters until next is explicitly null. Evidence next covers evidence only. No migration or new grant is needed.

## 0.1.21 — 2026-12-20

Managers can check a missing publication or handoff reply against the original release or request. Refusals describe the current call. Activity distinguishes a repeated request from a tool result.

Refresh MCP instructions and tools/list. Discard old retry advice. Keep original keys and arguments. Check unresolved effects with existing read access or the owner. Never repeat a live action to recover a reply. No migration, grant or policy change is needed.

## 0.1.20 — 2026-12-20

Managers can compare qualified, ruled out and unknown inquiries for one native experiment. Only submissions credited to each original arm count. Earlier submissions without a link remain unknown. Release totals stay separate.

Apply 0038_experiment_inquiries.sql after 0037 before switching Workers. Refresh tools/list. An owner-sponsored agent needs both trowel:experiment:read and trowel:lead:quality for experiment.qualification. Review existing combined grants. Drain split reads before returning to v0.1.19 as described in OPERATIONS.md. Keep all migrations, histories and queues.

## 0.1.19 — 2026-12-20

Owners can keep qualification in Requests or let a manager record and correct decisions using verified offer fit and follow-up interest. Each edit checks the exact inquiry and version. Uncertain cases stay unknown. Qualification sends nothing and proves neither delivery nor a sale.

Apply 0037_delegated_qualification.sql after 0034–0036 before switching Workers. Refresh tools/list. Leave trowel:lead:qualify ungranted for owner-only decisions. With an owner sponsor and explicit authority, use lead.requests under separate intake access, then lead.assessment and lead.qualify. Verify the original release under separate quality access. Before returning to v0.1.18, drain work and withdraw delegation as described in OPERATIONS.md. Keep all migrations, queues and histories.

## 0.1.18 — 2026-12-20

Owners can mark each request as qualified or ruled out and correct a decision in Requests. Compare both releases under one definition, with unknowns shown separately. Erasure and expiry return a request to unknown. Qualification does not confirm delivery or a sale. Owners can also choose 1, 4 or 24 hours for an authorised agent to record a newly verified processor answer. One hour remains the default. Retention can end the window sooner. Existing deadlines stay fixed.

Apply 0035_lead_qualifications.sql and 0036_lead_check_windows.sql in order before switching Workers. Refresh tools/list. Only an owner-sponsored agent with trowel:lead:quality can use lead.qualification. Compare original release totals separately from split attribution. Use lead.confirm only with explicit authority and a current attemptRef before confirmBefore. Before returning to v0.1.17, drain checks and qualification work as described in OPERATIONS.md. Older Workers honour longer saved deadlines. Retain all migrations and data.

## 0.1.17 — 2026-12-20

After checking a delivery privately with the processor, an owner can delegate recording the answer for that exact attempt for one hour. The agent cannot choose the answer, read contacts or send a request with this permission. Unknown deliveries stay on hold. Receipt does not establish a sale.

Apply 0034_lead_checks.sql before switching Workers. Refresh tools/list. An owner-sponsored agent needs trowel:lead:confirm to record an answer and separate trowel:lead:read access to find the delegated reference. Re-read lead.requests before any separately authorised retry of a proven miss. Before returning to v0.1.16, drain checks and approvals, reconcile deliveries and suspend handoffs as described in OPERATIONS.md. Retain 0034 and all current data.

## 0.1.16 — 2026-12-20

Reviewers can reach older approvals and reviews even when two or more pages contain only other people’s work. Each queue keeps its own place. Agents see tools that match their current scopes and sponsor’s workspace role. Calls and decisions still check authority.

Refresh tools/list after access changes. Trowel offers no list-change subscription. Follow each queue’s Link header through empty results. Keep original keys for held calls. No migration is required. Before returning to v0.1.15, pause jobs, drain calls, check both queues and reconcile open deliveries as described in OPERATIONS.md. Keep all current data and holds.

## 0.1.15 — 2026-12-20

When a processor may have accepted a request but its reply was lost, a new call key no longer sends a second copy. In Requests, the owner can check the original delivery ID with the processor and record the outcome. Agents see when to wait, stop or seek separate authority to retry. Contact details and delivery IDs stay out of the agent response.

Read lead.requests again after confirmation. Only retry a confirmed miss with current authority, the same receipt and receiver, and a fresh call key. Leave unknowns on hold. No migration is needed. Before returning to v0.1.14, suspend sharing and handoffs, remove TROWEL_REQUEST_RECEIVER and disable saved request destinations as described in OPERATIONS.md. Keep the installation and its history intact.

## 0.1.14 — 2026-12-20

Agents can page through older evidence and run experiments with a chosen traffic split. A page can suppress signed goal references. On native forms, visitors can separately opt in to sharing a request with the named company receiver. An agent with handoff authority can send that request without seeing the contact details.

Use separate lead read and manage scopes. Check the exact receiver and reconcile uncertain deliveries before retrying. No migration is required. Before returning to v0.1.13, finish weighted tests, restore or retire affected pages and verify the results. Reconcile pending work, remove the receiver binding and disable its saved destinations. Follow OPERATIONS.md and preserve the entire installation.

## 0.1.13 — 2026-12-20

Agents can write two different pages for the same search. Each heading, offer, answer, title, description and custom action links to a passage from a saved company page quotation. Reviewers can inspect the wording, terms and capture time before publication. Live checks verify the served artifact. Claim accuracy remains unverified.

Supply the exact site read and field citations with the proposal. Check the meaning and current terms before publishing or restoring a release. No migration is required. Before returning to v0.1.12, finish or supersede active splits, verify each route and retain the full installation and original archives. Suspend edits, publication, experiments and archive transfers for cited pages until upgraded. See OPERATIONS.md for the downgrade procedure.

## 0.1.12 — 2026-12-20

Visitors can see the exact goal of a signed experiment before choosing whether to link their page view and click to a confirmed outcome. A test for a first paid start now names that event. Visitors can continue without joining or leave to stop further linking.

Use a public goal label on both verified releases. End any test that named the wrong goal and verify its publishedReleaseId before starting a new experiment with fresh participation. Require separate receiver consent before retaining a reference or reporting an outcome. Discard unapproved references and never backfill earlier visits or clicks. Handle withdrawal at the receiver separately. No migration is required. Before restoring v0.1.11, finish active tests and verify the chosen releases. Keep non-signup signed tests off on v0.1.11. Preserve all stores, bindings, assignments, receipts, grants, retirements and the migration ledger.

## 0.1.11 — 2026-12-20

Agents can run a split between verified revisions and compare clicks, signed trial completions or accepted native inquiries. A signed trial counts once across both arms. Only consented, eligible exposures receive inquiry credit. The report separates unattributed requests. Finishing publishes the chosen revision under the existing owner controls.

Apply 0032_experiment_clicks.sql and 0033_experiment_leads.sql before the Worker. Upgrade the receiver to readHandoff before enabling v2 trials. Before returning to v0.1.10, finish active splits including lead tests and verify each publishedReleaseId. Queue v2 receipts while downgraded and re-sign them after upgrading with the original event ID, click, release, goal and completion time. Keep the same stores, publications, inquiries, receipts, grants, retirements, both migrations and the full migration ledger.

<!-- hosted-d1-upgrade -->

## 0.1.10 — 2026-12-20

Agents can use the pages view of trowel.search.observations to compare published URLs for one organic query over the same dates and provider scope. Each URL shows corrected reports and coverage. Missing days leave totals unknown. Impressions can overlap across pages.

No new migration is required. Stop using the pages view before returning to v0.1.9. Retain observations, corrections, sync history, revisions, routes and releases. Keep the same stores, migrations and migration ledger.

## 0.1.9 — 2026-12-20

Agents can compare corrected search clicks, impressions and click-through rates for the same URL and reporting scope over complete UTC days after publication. A full set of daily observations takes precedence over overlapping summaries, including in a 100-day window. Agents can still read the original observations.

No new migration is required. Keep all observations, sync runs, releases, signed goals and migrations. Returning to v0.1.8 restores the prior reporting logic and can count corrections twice.

## 0.1.8 — 2026-12-20

A measured click to the configured HTTPS destination carries a signed release reference. The signup server can verify it and credit a delayed completion to the clicked release after the page changes. Opted-out clicks keep the plain destination. Agent refusals explain what happened and what to do next. The agent door honors Business token retirements.

No schema change. Configure TROWEL_GOAL_DESTINATION and a trusted receiver as described in OPERATIONS.md. Unset the destination to stop new references or return to v0.1.7 with receipt history intact.

## 0.1.7 — 2026-12-19

An agent can take a dated search observation through the agent door on a loopback installation, publish the page, verify it, count a signed goal for the new release, and read before/after results with search lag. Goals are now signed with one installation TROWEL_GOAL_SECRET for any release the installation published; TROWEL_GOAL_RELEASE is removed and ignored if still set, and the goal test changed on purpose: a signed goal for another existing release now counts.

## 0.1.6 — 2026-12-15

Choose a search in Answers to inspect its source, page preview, live check and counts. Compare revisions, review site checks and stage supplied exports. The new on-site guides walk through each step.

## 0.1.5 — 2026-12-15

Read the whole query before choosing a recorded search for a private page. Long questions wrap in the menu so you can tell similar searches apart.

## 0.1.4 — 2026-12-14

If a visitor question is too long, the editor now points to the search query or wording you can change. Your answer and source details stay in place. Correct the question and save once without leaving an extra search record.

The public homepage follows a pottery studio from a search report to a private workshop preview. Trace the answer to the class page, see what a click measures and open the Run chooser.

## 0.1.3 — 2026-12-14

Draft a sourced page one step at a time. Switch between a recorded report and your own search notes without losing your entries. Compare the saved canonical address with the intended URL in the private preview. Each revision shows its source and ID so you can tell similar copies apart before opening one.

## 0.1.2 — 2026-12-13

Save a private page draft before you have a source or search report. Your paired agent can revise the copy and reopen any version by ID. Open Editorial drafts to read it in your workspace. Publication still requires a separate revision with evidence.

## 0.1.1 — 2026-12-13

Draft a private answer from one dated quotation on your company’s site. An editor can record the page, propose the answer and open its preview without importing a search report. The question is a hypothesis and traffic remains unmeasured.

## 0.1.0 — 2026-12-13

Turn a dated search observation and a first-party quotation into a landing page. Preview, publish and check the exact release, count consented requests and restore or retire the page. The same workflow supports scoped agent access and Pause.
