<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Accept a Trowel installation

The primary journey: The company's agent connects a site or imports a campaign, selects an audience and verified offer, previews the page or search change, publishes it where the business already works, then verifies the live result and tracks measured outcomes.

## Progress

| Tier | Done | Partial | Missing | Total |
| --- | ---: | ---: | ---: | ---: |
| Core | 1 | 18 | 0 | 19 |
| Agent surface | 0 | 1 | 0 | 1 |
| Later | 0 | 0 | 4 | 4 |
| Full target | 1 | 19 | 4 | 24 |

Judged from the code and tests at commit `b186c9a2a8410a50e57e68e55ab9ad5d34892325` (2026-12-13). Field proof register: 0 rows; 0 passed, 0 failed, 0 not run.

## Core

### Core · Native search-to-request workflow

#### PAGE-009 — Publish a sourced answer and count a request

Core · published · **done**

**Requirement.** An installation owner can record one search observation and a cited first-party offer, preview a native landing page based on them, and publish it on the installation. Trowel verifies the served revision and counts consented requests made through the page's native form.

**Acceptance.**

1. Record a query and its observation window, supply the offer assertion and source URL, and preview the resulting page. Publish it, open the public URL, and confirm the owner sees the served revision as verified.
2. Submit one consented request through the public form. The owner sees one counted request and can erase the contact details while retaining the count. A visitor opening the receipt URL cannot read the contact details.
3. Retire the native page. Its public URL returns 404.
4. On the public run site, follow the invented workshop from one search to its source, its page, a request and the counts. The pictures are inert and show only labels the installation shows. The page names what it needs beside Trowel. Open the Run chooser and find the local command for Trowel.

**Evidence.** `tests/open.mjs`, `tests/lead-publication.test.mjs`
**Gap.** None.

### Core · Campaign pages

#### PAGE-001 — Ground a campaign in a real offer

Core · target · **partial**

**Requirement.** Create a campaign from a site URL or a brief, with a named audience, source channel, tagged distribution URL, offer, CTA, measurable goal and versioned claims. Each material claim cites a supplied first-party source, with its quote or exact assertion, URL and capture time. A new operator-supplied fact includes its provenance and owner.

**Acceptance.**

1. From an existing site and email campaign, produce a one-page brief with a working trial CTA and source links for its assertions. A requested unavailable demo CTA results in a named unresolved decision and an alternative action grounded in the site's offer.
2. Change the source pricing. Existing evidence remains inspectable, and a new revision identifies the affected claim without overwriting the earlier one.

**Evidence.** `tests/pages.test.mjs`
**Gap.** The editor uses a cited offer. Automatic site extraction and tagged distribution links remain open.

#### PAGE-002 — Design and edit a campaign page

Core · target · **partial**

**Requirement.** Before a source is available, an editor can save private, unverified editorial copy and notes. Each version has an ID, author and time. It supplies no observation, measurement or publishable artifact. Create a conversion page from the brief by drawing a bespoke design, editing a reusable page, or bringing a page the business owns. Provide mobile and desktop previews with editable sections, image and font usage, accessible text, metadata, links and a lead form or external CTA. Save a named immutable revision with an artifact, visible content evidence and diff from its predecessor.

**Acceptance.**

1. Draw two different campaigns from their briefs and show two attributable designs. Within each, edit a section on desktop, inspect the mobile rendering and see the changed revision without changing the earlier artifact.
2. Inspect a captured unsupported price claim in the proposed copy. The correction pass removes it or associates it with substantiated evidence. If a design provider fails, display the paid job and available artifacts accurately and keep the campaign editable from its real saved revisions.
3. A keyboard user can read the preview, reach the form, recover from a validation error and activate the CTA.
4. With no observation, provider connection or import, save editorial copy through the paired agent. Reopen it by ID and find it as the signed-in owner. A replay preserves the ID, a stale edit conflicts and a draft ID cannot be released. Check the original version after a new save.

**Evidence.** `tests/pages.test.mjs`, `tests/look.test.mjs`
**Gap.** One responsive design supports sourced text and actions, in the company's colour, with its logo, photos and own heading. A section library remains open.

#### PAGE-003 — Move in a campaign with known coverage

Core · target · **partial**

**Requirement.** Rebuild an owned Unbounce or Instapage campaign from permitted page sources or archives, with mappings for original URLs, copy, assets, variants, forms, metadata, scripts, goals and aggregate history. Offer native lead CSV import with field mapping and a preview. Extend `BASE-DATA-001` with an archive that restores campaign-specific drafting and publishing records, and produces a static page bundle with an integration manifest.

**Acceptance.**

1. Stage one Classic or Hybrid Unbounce page and one Instapage page using representative permitted sources. Show a side-by-side render on desktop and mobile, a URL and variant comparison, and an inventory of integrations and data the source did not carry.
2. Import a historical leads CSV twice with a defined source ID mapping. The operator can see counts, duplicates and rejected rows and can confirm there was no outbound delivery.
3. Restore the campaign in a fresh installation and render the released revision. Deploy the static bundle on a separate HTTPS host. Test the declared live form destination or external CTA there.

**Evidence.** `tests/move.test.mjs`, `tests/movein-worker.mjs`
**Gap.** Agents bring pages, results, notes and leads and can undo them. Archive restore needs integration with the operator workspace.

#### PAGE-004 — Publish one revision with a verified destination

Core · target · **partial**

**Requirement.** Publish on a company-controlled custom host using a connected HTTPS target or the portable bundle. Preview the exact revision and destination, show source channel, canonical/index intent, current live state, sender/receiver configuration and the expected change, then record actor, artifact digest, host, route, time and deployment evidence. Declare public page and form routes under `BASE-ACCESS-003`. Private previews use operator access or scoped preview links, with indexing disabled.

**Acceptance.**

1. Preview then publish a landing page at a verified subdomain. Fetch the public URL over HTTPS and match the previewed content and known runtime transformations. Records identify the person or delegated principal, receipt and selected revision.
2. Replay the same release operation twice, and submit another release based on an older live revision. See one deployment of the original revision, and a conflict for the stale operation.
3. The agent deploys the exact bundle through a permitted external host interface and verifies the rendered URL. A downloaded bundle, provider job and verified live page have distinct receipts. A timed-out job is checked against the destination and original operation before any retry.

**Evidence.** `tests/publication.test.mjs`
**Gap.** The installation serves the page. External custom-host provisioning and field proof remain open.

#### PAGE-005 — Restore a previous release

Core · target · **partial**

**Requirement.** Keep immutable release and URL/redirect history. Unpublish or restore a prior confirmed artifact and routing state, with an explicit result when a remote release cannot be reversed through its adapter.

**Acceptance.**

1. Change a campaign path, verify a single redirect hop that preserves permitted campaign parameters, then restore the previous version and its route state. Historical experiment and goal reports retain their original release references.
2. On a host outside the seed's publishing adapter, the agent obtains the rollback package with previous content, route mapping and expected live comparison. It applies the package through a permitted host interface and verifies the public state. If only an external custodian can act, the agent requests the specific reverse change and keeps it open until verified.

**Evidence.** `tests/workspace.test.mjs`, `tests/lead-publication.test.mjs`
**Gap.** The native route supports restoration with retained form routing. Remote reversal still depends on publisher evidence.

#### PAGE-006 — Capture and deliver a lead

Core · target · **partial**

**Requirement.** Accept a validated form submission into a business-owned receipt, with an explicit privacy notice and separate choices for required processing and optional marketing consent. Deliver to an authorised destination through a declared adapter, with stable delivery identifiers and a visible failure and recovery path. Extend `BASE-DATA-003` to campaign leads, delivery recoveries and export staging. Declare recipient fields, destination, retention and token custody under `BASE-DATA-004`.

**Acceptance.**

1. Submit a test lead with marketing consent off. Confirm the form receipt and permitted CRM delivery and see no marketing subscription. Repeat one retry event and see one delivered lead.
2. Simulate destination rejection, leave the visitor's submission captured, and recover delivery through the configured destination. The operator can distinguish captured, delivered, rejected and erased records. Aggregate reporting and default MCP reads expose no contact fields.

**Evidence.** `tests/lead-publication.test.mjs`, `tests/open.mjs`
**Gap.** Native capture, owner erasure and local archive recovery are supported. Live destination enrollment, delivery tools and hosted scheduled retention need field proof.

#### PAGE-007 — Measure the chosen action

Core · target · **partial**

**Requirement.** Report campaign URLs, release, channel and named goal using attributable page and action events. Support native form and CTA events, signed external goal receipts, and a Pencil linked or origin-scoped embedded form. Load the optional embed after the relevant interaction under `BASE-PUBLIC-001`. A form completed signal carries a countable action without putting answers into the page's analytics. Support site-scoped Vane goals and aggregates when connected. Default exposure and measurement respect `BASE-PUBLIC-001`. Use privacy-minimizing first-party counters, keep UTM inputs to an allowed set, distinguish a visit estimate from a goal outcome and identify each reporting source and coverage.

**Acceptance.**

1. Follow a campaign URL, activate a trial link and produce a signed downstream trial event. The report distinguishes the page load, outbound click and completed trial. Repeat the external event and see one completed trial.
2. Run the same journey without any connected analytics tool using first-party collection, then with a mapped Vane goal. The selected measurement source is visible and deduplicates overlapping receipts. Counts with no source, incomplete coverage and measured zero render distinctly from each other. A Pencil form finish counts completion and the operator can inspect qualified outcomes separately.

**Evidence.** `tests/outcomes.test.mjs`
**Gap.** Native and signed actions work. Pencil and Vane connections remain open.

#### PAGE-008 — Run one controlled landing-page experiment

Core · target · **partial**

**Requirement.** Record the hypothesis, hold a stable public URL, set a control and treatment with declared assignment and goal measurement, and report exposures, completion counts, intervals, minimum sample and imbalance. An owned experiment works with local aggregate receipts. When the site delegates measurement to Vane, use its assigned experiment and results and retain only the campaign mapping. Declare any duration of assignment in the report and honor the selected consent mode.

**Acceptance.**

1. Start a paid-campaign split with a real control and treatment. In repeated visits within the advertised assignment window, check stable assignment, one recorded exposure per eligible visit and a goal counted only after exposure.
2. Exercise low sample, balanced null and imbalanced cases. Show the actual counts and an inconclusive result when the interval spans parity or exposure quality is insufficient. Finishing the test returns traffic to the chosen revision with a new receipt.
3. Repeat the mapped journey with Vane and see the same reported counts and decision as the connected measurement source.

**Evidence.** `tests/experiments.test.mjs`
**Gap.** Assignment, reporting and routing with the visitor's consent run on a published page. Vane integration remains open.

### Core · Search growth

#### SEARCH-001 — Register and bound an owned site

Core · target · **partial**

**Requirement.** Register a verified site and URL scope, receiving proof from an authorised provider property, a supported domain proof or a published ownership token. Page work may use a supplied public brand source before domain verification. Search projects can be used with a hosted CMS, a Git repository, Pane or any site without a publishing adapter. Store canonical URL candidates separately from URL strings observed at the crawl or provider.

**Acceptance.**

1. Verify a company homepage and crawl its approved subpaths without creating a campaign or moving its hosting. The operator can see both the provider's URL form and the resolved public canonical.
2. One property cannot write through another property's credentials. Confine crawling and redirects to the declared scope and show skipped destinations, budgets and skipped protected sources in the receipt.

**Evidence.** `tests/sites.test.mjs`, `tests/site-pages.test.mjs`
**Gap.** An owner proves a website with a published token under Site checks, and each check reads it again. Additional property proof methods and registration by an agent remain open.

#### SEARCH-002 — Find and reproduce crawl and index problems

Core · target · **partial**

**Requirement.** Run bounded, rate-limited audits using robots rules and sitemap discovery. Record fetch and render evidence for response codes, redirects, broken links, canonicals, index directives, metadata, headings, internal links and structured-data validation. Add optional rendered checks for JS-dependent public pages, optional synthetic performance evidence, and index inspection where supported.

**Acceptance.**

1. On a bounded company site, identify a redirect loop, missing internal destination, conflicting canonical and page accidentally excluded from indexing. Each issue shows the affected URL, evidence, known scope and the method used to see it.
2. Re-audit an edited page and confirm the old issue is resolved against the live response. A crawl blocked by robots, an unauthorised page, a crawl with unrendered JS and a URL with unknown search index state remain distinguishable.

**Evidence.** `tests/sites.test.mjs`, `tests/site-pages.test.mjs`
**Gap.** An owner or agent checks one page at a time. Checks of a whole website, rendered checks and performance evidence remain open.

#### SEARCH-003 — Read first-party organic search evidence

Core · target · **partial**

**Requirement.** Connect read-only Google Search Console and Bing Webmaster data directly or from a mapped Vane site where available. Show available query and page trends for each provider, metric definitions, attribution scope, date window, provider freshness and query coverage. Expose source freshness and quota interruptions when data is sparse or late.

**Acceptance.**

1. On a verified property, inspect query-to-page evidence with clicks, impressions and available position, then open the recorded source or mapping. Google and Bing totals remain separate and identifiable.
2. A late day, a response limited to top rows and an unauthorised connection each report their condition. A new sync applies new rows once. Disconnecting revokes local use of the credentials and preserves authorised historical snapshots.

**Evidence.** `tests/observations.test.mjs`
**Gap.** Dated imports work. Live provider authorization and Bing integration remain open.

#### SEARCH-004 — Measure first-party answer discovery

Core · target · **partial**

**Requirement.** Read the verified property's Google Search Console generative AI scope and display supported date, page and country observations. The agent retrieves Bing’s site-level or page-level AI citation evidence from a supported export or the authorised report UI where provider terms permit it. Keep report provenance and distinguish first-party model-surface metrics, synthetic samples, observed referrals and conventional organic results.

**Acceptance.**

1. Pull one supported Google page report and show clicks, impressions and CTR with its dates and scope. A request for AI average position or queries returns unsupported with the available dimensions. A thin or empty API response carries a coverage note and leaves missing parts unmeasured.
2. Add a dated Bing AI report snapshot with cited URLs and open the source report evidence from the trend. Google impressions and Bing citations cannot be combined into a single impressions, rank or citation-share number.

**Evidence.** `tests/observations.test.mjs`
**Gap.** Structured evidence is supported. Live first-party retrieval remains open.

#### SEARCH-005 — Sample answer coverage

Core · target · **partial**

**Requirement.** Monitor a small versioned panel of questions a prospective customer might ask. Save claim-level or URL-level citations from allowed surfaces, with timestamp, market, language, provider, model or endpoint, source, prompt revision and observed results. The agent collects evidence through authorised APIs or permitted user-facing surfaces, and can retain a consensually supplied sample with actual actor and provenance. Make costs, sampling count, method and failure coverage visible.

**Acceptance.**

1. Run the same two panel questions twice against a named web-enabled API and compare answer-text mentions with actual linked citations. An answer without a brand citation and an unavailable sample have different records and denominators.
2. Change the market or prompt, then see the old and new series separately. Without an authorised sampling path the observation is unavailable. The display identifies the actual surface, method and attributed collector for each sample.

**Evidence.** `tests/observations.test.mjs`
**Gap.** Panel revisions and citation imports need live authorized collection.

#### SEARCH-006 — Watch the queries that matter

Core · target · **partial**

**Requirement.** Track a group of selected queries for the buying question or page, with market, device and chronology visible. Distinguish Search Console's provider-reported average position from a captured SERP position. Permit repeat samples from a configured data provider and imported historical reports, with observed demand and estimated demand clearly identified.

**Acceptance.**

1. Display a tracked query's Search Console average position beside a separate daily rank observation and link each to its method and scope. A missing provider credential leaves the sampling view unavailable without removing verified-property reporting.
2. Recheck a targeted phrase for another device or region. The affected cohort is labelled, and rank and volume changes visibly distinguish provider evidence, estimated search demand and qualitative hypotheses.

**Evidence.** `tests/observations.test.mjs`
**Gap.** Query tracking needs live provider scope and cost controls.

#### SEARCH-007 — Move in an existing search project

Core · target · **partial**

**Requirement.** Attach an existing provider property and baseline. Retrieve and stage permitted Ahrefs, Semrush and Peec AI exports for ranks, audit findings and answer observations, plus verified-property snapshots and URL/redirect lists where accessible. Show mappings, unsupported fields, time spans, measurement changes and counts before import. Extend `BASE-DATA-001` to preserve project history, claim evidence and deployment receipts for restoration.

**Acceptance.**

1. Stage an owned Semrush site audit, Ahrefs rank export and Peec answer export. Imported findings, competitive ranks and samples retain per-row sources and date coverage. Unrecognized columns or rows are reported with their original file retained within project custody.
2. Import the same files again and get no duplicate series. Export, restore and reconcile the project while keeping old and new providers' definitions visible. Preview intended redirects before any move and keep property data available throughout the change.

**Evidence.** `tests/observations.test.mjs`
**Gap.** Mapped import and export need operator integration and incumbent field proof.

#### SEARCH-008 — Turn an observation into a portable change

Core · target · **partial**

**Requirement.** Link an auditable crawl finding, measured query or observed answer gap to a specific site/page opportunity. Propose a title, canonical, internal link, structured-data or buyer-answer update with a rationale, grounded claims, impacted URLs, editable before/after diff and a check. Use the same fact records as a campaign when the offer is shared.

**Acceptance.**

1. From a high-impression query or a reproducible technical issue, draft one concrete change for the existing URL and show its cause. Use relevant company facts, and compare the proposed claim with its evidence next to the rendered change.
2. Prepare an organic page and a paid-only variant for the same offer. Verify that the canonical, links, sitemap and indexing intent match each one's goal and can be inspected before publication.

**Evidence.** `tests/pages.test.mjs`
**Gap.** Sourced page answers are supported. Existing-site patch integration remains open.

#### SEARCH-009 — Carry a site change to its publishing destination

Core · target · **partial**

**Requirement.** The agent prepares a versioned patch with the target repository, CMS record or live page revision and carries it through a connected Git PR, scoped WordPress draft/publish or permitted external publishing interface. For Pane, it uses the scoped integration token to prepare the exact draft and follows the installed revision's native publication rules. Validate permissions and record who changed what, provider state, public evidence and the reverse change.

**Acceptance.**

1. The agent opens a Git-backed site change against the recorded revision, inspects branch checks and publishes when the repository's rules and company authority allow it. An intervening edit produces a conflict that the agent resolves against the current revision before retry. The merge/deploy receipt and the named live HTML element or redirect confirm the result.
2. The agent sends a scoped WordPress page change as a draft and follows it through the provider's publishing path. An allowed UI or other provider interface can complete the job when the connector lacks the operation. When a destination requires a specific entitled actor, the agent provides the exact revision, destination and required step. Draft, pending prerequisite, provider reported and live verified are distinct states.
3. The agent verifies that the crawl issue is resolved in the public version. If verification fails, it records the actual response and controlling destination, diagnoses the failure and applies a permitted reverse patch or prior revision when needed.

**Evidence.** `tests/change.test.mjs`
**Gap.** The external handoff adapter requires a connected publisher and live verification proof.

#### SEARCH-010 — Follow a verified change through to the outcome

Core · target · **partial**

**Requirement.** Compare pre/post crawl, search visibility and available first-party site results with a dated release annotation and compatible scope. Support sitemap update/submission where exposed, ordinary Google URL inspection when authorised, and optional IndexNow notification for eligible sites and engines. Include confidence, reporting delay, sample size and other known site changes in periodic reports.

**Acceptance.**

1. Publish a change and record the crawl check immediately, any sitemap or supported notification receipt, and a follow-up for provider reporting. A notification receipt indicates submission, and only inspection/provider evidence can mark observed index status.
2. Compare the same URL and applicable metric across comparable date windows and render the tracked search metrics and trial conversions as distinct series. A traffic rise concurrent with a larger launch appears with both annotations and no automatic causal conclusion.

**Evidence.** `tests/outcomes.test.mjs`
**Gap.** Matched windows work. Automated follow-up collection, index notification and engine readback remain open.

## Agent surface

### Agent surface

#### PAGE-AGENT-001 — Manage a page change from evidence to public verification through MCP

Agent surface · target · **partial**

**Requirement.** The agent completes acquisition page and search workflows under standing company authority. The named person and their role are carried through MCP operations and downstream receipts. Each row lists possible risk classes based on the target, data and effect. Company policy determines disposition. People set that policy and Pause. The agent cannot widen its authority, inherit another role, supply a person's password or MFA, solve a CAPTCHA or claim it performed a person's action. Visitor form entry stays on the public page. The tools operate on configuration, synthetic test submissions and appropriately covered delivery records.

| MCP tool | Job | Core clauses served | Possible risk classes |
|---|---|---|---|
| `campaign.create`, `campaign.fact_upsert` | Create a brief, attach a named source and record a claim version | PAGE-001, SEARCH-008 | standard, external, sensitive |
| `change.save_draft` | Save private editorial copy under the same change write scope as a proposal, without importing evidence | PAGE-002 | standard, sensitive |
| `page.read_draft` | Reopen one editorial version with the page read scope used for preview | PAGE-002 | sensitive |
| `page.design`, `page.revise`, `page.preview` | Design or edit page sections and show the exact revision, source facts and assets | PAGE-002, SEARCH-008 | standard, external, money, sensitive |
| `page.import_plan`, `page.import_apply`, `page.export` | Compare incumbent source coverage, stage mapped records and package an artifact | PAGE-003 | standard, sensitive, destructive, live |
| `release.prepare`, `release.publish`, `release.verify` | Resolve release destination, apply or verify an exact artifact and return public evidence | PAGE-004, SEARCH-009 | standard, external, live, commitment, access, gated |
| `release.rollback`, `release.unpublish` | Restore a historical artifact or unpublish a scoped release | PAGE-005, SEARCH-009 | live, external, destructive |
| `lead.configure`, `lead.test`, `lead.delivery_status`, `lead.redeliver`, `lead.erase` | Configure and exercise the intake and destination, inspect or recover delivery, and erase within scope | PAGE-006 | standard, sensitive, external, destructive, security |
| `lead.reply_status`, `lead.reply` | Under separate owner-sponsored reply authority, check one qualified native inquiry, answer the submitter once and verify provider disposition | PAGE-006 | sensitive, external |
| `lead.propose_reply` | Under the same reply authority, ask the owner to decide with one yes that an unassessed native inquiry fits and that the exact answer goes to its submitter | PAGE-006 | sensitive, external |
| `lead.reply_history` | With recovery authority, check a numbered attempt on the original inquiry | PAGE-006 | sensitive |
| `lead.suppress` | With suppression authority, permanently stop replies across releases for the mailbox of a selected native inquiry | PAGE-006 | sensitive, destructive |
| `lead.stops`, `lead.record_stop` | With separate authority, read the people who told Trowel to stop and record those who told another of the company's tools, each safe to repeat and marked with its origin | PAGE-006 | sensitive, destructive |
| `stops.read`, `stops.take` | With separate authority, the two calls all tools of a company share: list who said not to write, since a mark, and add those who said it elsewhere. A stop is only ever added | PAGE-006 | standard |
| `lead.requests`, `lead.assessment`, `lead.qualify`, `lead.qualification` | Find a retained native inquiry, record or correct an explicitly delegated fit decision and independently verify original release totals | PAGE-006, PAGE-007, PAGE-008 | sensitive |
| `lead.record_elsewhere` | Record, correct or take back that the sponsor dealt with a request outside Trowel. It closes the request, sends nothing and is no answer from here and no fit decision | PAGE-006 | sensitive |
| `outside.list` | List requests from a page and stops since a time, by id and time alone, with the read that shows each | PAGE-006 | standard |
| `goal.connect`, `goal.check`, `campaign.results` | Bind native or external goal definitions, validate event receipts and read aggregate outcomes | PAGE-007, SEARCH-010 | standard, access, external, sensitive |
| `experiment.qualification` | Compare current fit-v1 outcomes per mature assignment and per submission for one native lead split under both experiment read and owner-sponsored quality access | PAGE-006, PAGE-007, PAGE-008 | sensitive |
| `experiment.prepare`, `experiment.start`, `experiment.results`, `experiment.finish` | Set up a measured comparison, manage the live split and read evidence | PAGE-008 | standard, external, live |
| `page.look`, `page.set_look` | Read or choose the company's colour, logo and photos for new page versions, with the contrast that was checked | PAGE-002 | standard, sensitive |
| `site.check_page`, `site.list` | Read one page of a website the owner has proven and list the recorded checks | SEARCH-001, SEARCH-002 | standard, external |
| `site.register`, `site.verify`, `site.crawl` | Verify site scope, run a bounded crawl and return evidence and skipped URLs | SEARCH-001, SEARCH-002 | standard, external, access, security, money |
| `provider.connection_prepare`, `provider.connection_state`, `provider.connection_disconnect` | Describe provider scopes and the actual consent entry point, check or revoke stored access | SEARCH-001, SEARCH-003, SEARCH-004, SEARCH-005, SEARCH-006, SEARCH-009 | standard, accounts, gated, access, security, sensitive |
| `search.sync`, `search.observations`, `search.snapshot_import`, `search.report_import` | Sync or stage real provider reporting, explain coverage and inspect retained observations | SEARCH-003, SEARCH-004, SEARCH-007 | standard, external, access, sensitive |
| `answer.panel_revise`, `answer.sample`, `answer.record_observation` | Version the panel, collect permitted samples and record their actual surface and attribution | SEARCH-005 | standard, external, money, sensitive |
| `query.watch`, `query.measure` | Configure scoped rank/demand tracking and collect allowed provider results | SEARCH-006 | standard, external, money |
| `search.import_plan`, `search.import_apply`, `search.export` | Stage incumbent and property history and export a portable project | SEARCH-007 | standard, external, sensitive |
| `change.observe_site` | Record one dated quotation within the declared company site for a private proposal. Treat the question as a hypothesis with no measured demand. This grants no ownership or publication rights. | PAGE-001, SEARCH-001, SEARCH-008 | standard, sensitive |
| `change.propose`, `change.stage`, `change.handoff`, `change.record_receipt` | Prepare a patch, apply it through an authorised publishing route or route a reserved act, then verify evidence and link reversal | SEARCH-008, SEARCH-009, PAGE-004, PAGE-005 | standard, external, gated, live, commitment, access |
| `search.notify`, `search.compare` | Submit a sitemap or available change notification, inspect and compare the release and outcome window | SEARCH-010 | standard, external, access, live |

**Inquiry replies.** Under BASE-DATA-004, only the installed Resend adapter or the company's configured mail relay may send the fixed subject, plain answer, automated assistant disclosure and opaque dispatch ID from the verified installation sender to the original retained email. The agent selects the original release and an opaque receipt reference under `trowel:lead:reply`. Require the current fit-v1 decision, version and precondition. For an unassessed inquiry the owner's approval of the exact answer can record that decision in the same transaction as the claim. No policy rule and no lasting yes stands in for it. The approval page shows the submitter's address to the signed-in owner only and the stored approval never holds it. Suppression, erasure, expiry and retirement block dispatch. A prior attempt also blocks dispatch unless the installation recorded definitive refusal evidence and the agent additionally holds `trowel:lead:recover`. After correction or backoff require fresh status, a new key and independent policy admission. Allow at most one acceptance per inquiry. With separate `trowel:lead:suppress`, use the original release and opaque reference to block future replies permanently. See [recovery and complaints](src/trowel/agent/reply.md). BASE-OPS-003 through BASE-OPS-005 apply across keys and restarts. Check acceptance separately from provider delivery evidence. No marketing authority follows. See [setup and retention](OPERATIONS.md#updating-to-v0123) and [the synthetic Worker journey](tests/reply-worker.mjs).

**Stops.** Under BASE-DATA-004, a person who told the company to stop is never written to again by Trowel, whichever tool they told. Through the company's mail relay each stop told to Trowel is given once, a lost answer is settled by asking and not by repeating, and every reply first asks the relay. An opted-out answer is final. Any other refusal stays apart from it and no answer is never permission. An answer to an inquiry goes as the relay's mail to people outside the company and as no other kind. Each stop goes there with the time it was said, so a late one lifts no newer yes. Through another provider, `stops:read` and `stops:write` let an agent carry stops between the company's tools with when and where each was said. `trowel:lead:stops` does so in Trowel's own words. No other scope includes them. The address is kept beside a stop for 30 days at most, and without a relay erasure removes it at once. A reported spam complaint about a reply is a stop. A yes to marketing that a later stop took back is not handed to a receiver. A person who wrote in again after stopping is shown as such and a person decides. Sign-in mail and owner notices stay outside this. See [operation and undo](OPERATIONS.md#stops-across-the-companys-tools) and [the synthetic Worker journey](tests/stops-worker.mjs).

**Business inquiry reports.** Under BASE-DATA-004, each measured, non-synthetic native inquiry may be reported once to the installation's configured Business relay as `product.lead_received` with its random receipt as the key. No contact, page, release or delivery detail leaves. A report never delays or loses the inquiry, repeats with the same key until answered, and is held by Pause and Stop. Earlier captures are never reported. See [operation and undo](OPERATIONS.md#business-inquiry-reports) and [the synthetic Worker journey](tests/business-relay-worker.mjs).

**The owner's own agent.** A signed-in owner can make, see and stop a key for an agent on their own computer without a connected Business or mail. A key to look opens no tool that writes. A key to look and work opens changes under company policy, and neither opens replies, handoffs, processor answers or a decision on an approval. The key is shown once. Stop ends it at its next call, and Pause holds it with every other agent.

**Import scopes.** The top-level `importScopes` array in `seed.json` lists `trowel:search:write`, `trowel:page:write` and `trowel:page:manage`. The tools `search.snapshot_import` and `search.report_import` use the first for both manual and historical search reports. `page.import_plan` and `page.import_apply` use the others for an incumbent's pages, results, notes and leads. Local search reads, comparisons, site quotations, editorial drafts and live rollback do not ingest historical records. A report import takes up to 1,100 rows. A row can name a query, a page, both or neither. A row with neither is the provider's total. Imported leads never reach an agent reply, inquiry count or experiment. An imported address leads visitors to its live page only while its plan is applied. Archive restoration is separate from the mounted tools.

**Resources.** Scope private records to the actor and verified site. Provide `campaign/{id}/brief`, `page/{id}/revision/{revision}`, `release/{id}/receipt`, `site/{id}/audit/{run}`, `site/{id}/observations` and `change/{id}/patch`. Return revision and source identifiers. Individual lead bodies require the corresponding scoped product role and explicit selection outside the default agent reporting surface.

**Events.** Emit release verified, release failed, lead delivery failed, crawl completed, observation loaded, experiment ended and outcome window due, with a stable id and a link to evidence. Subscriptions send only declared fields to authorised destinations under `BASE-DATA-004`.

**Prompts.** Ship starting workflows for launching a campaign, fixing one crawl issue and investigating an answer-discovery gap. Each starts from a real property or brief and carries the smallest useful change through to public verification. A reserved prerequisite is recorded as open with the evidence needed for the agent to resume.

**Limits and handoffs.** Show request, URL and recipient bounds, provider quotas, optional costs and available permissions. Bind writes to the revision, destination and idempotency key. Use `BASE-OPS-003`, `BASE-OPS-004` and `BASE-OPS-005` for retries, recovery and attribution. The agent uses standing grants through permitted APIs, exports, native interfaces or deploy tooling. It verifies operations from actual state and checks an uncertain outcome before repeating any write. If the provider, company policy or a genuine access restriction reserves one act, identify the named party, exact provider page, required act, scope and waiting condition. Examples are an account creation expressly reserved to a person, personal authentication, and required consent from the account holder. The agent tracks who acted, continues independent work and checks the result before resuming. Delegated DNS, deployment and merge operations stay with the agent within existing permissions and rules.

**Acceptance.**

1. With authority to publish, an agent traces a search observation to a revision, publishes it and reads the live URL back. A successful deployment that still serves the old revision remains unverified. The release links the evidence and the rollback action.
2. With only draft authority, the agent creates and validates the exact patch and uses any existing authorised route to publication. If the destination or company policy requires a native approval with no delegated path, the agent requests only that approval on the exact revision. It observes the ensuing provider state, checks the public URL, records the actual actor and schedules the outcome comparison once.

**Evidence.** `tests/agent.test.mjs`
**Gap.** The native agent path covers one search through verification and results. Per-site delegation, additional connectors and field proof remain open.

## Later

### Later

#### PAGE-101 — Personalise a campaign by explicit audience signal

Later · target · **missing**

**Requirement.** Allow safe, attributable personalization using approved audience keys with stable canonical and CTA behavior. Replace opaque routing with visible conditions and resulting page variants.

**Acceptance.**

1. Visit with a known and unknown key, see the declared result in each case, and show that raw query strings never become page code or personal data in the render.

**Evidence.** None.
**Gap.** Personalise a campaign by explicit audience signal has no tested implementation yet.

#### PAGE-102 — Coordinate multi-client campaigns and localisation

Later · target · **missing**

**Requirement.** Allow an agency or multi-market team to manage separate company brands, access and domain portfolios, with language-specific content evidence.

**Acceptance.**

1. Publish equivalent English and Spanish campaign routes using their own claims and proof. Review a client portfolio and verify that separate clients cannot access each other's leads or artifacts.

**Evidence.** None.
**Gap.** Coordinate multi-client campaigns and localisation has no tested implementation yet.

#### SEARCH-101 — Connect deeper competitive datasets

Later · target · **missing**

**Requirement.** Add named providers for backlink research, competitive keyword discovery and larger project portfolios, with licensed data scope and update cost visible.

**Acceptance.**

1. Add a competitor comparison, distinguish observed site attributes from provider-estimated visibility, and show the operator exactly what is retained or redistributable.

**Evidence.** None.
**Gap.** Connect deeper competitive datasets has no tested implementation yet.

#### SEARCH-102 — Expand multilingual and multi-engine monitoring

Later · target · **missing**

**Requirement.** Extend locale and answer panels to multi-region portfolios with reproducible per-engine sampling and scope choices.

**Acceptance.**

1. Compare a cited URL across stated countries and surfaces using complete labels, comparable windows and explicit missing samples. Show per-project consumption before and after collection.

**Evidence.** None.
**Gap.** Expand multilingual and multi-engine monitoring has no tested implementation yet.

## Field proof register

No field outcomes are claimed. Keep site contents, provider evidence and customer records in the installation.
