# Trowel: agent instructions

Trowel is a Run Edit Run seed at just-every/run-trowel with the run site run-trowel.com: a product its company runs or
changes to fit. `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, `PIN` being the version in `package.json`.

## Launch for review

`rer dev` gives a local look and sets up a fresh checkout itself: allow ten minutes, rerun if it times out.
Give the owner `RER_READY`'s address; `RER_OPEN` is a credential for the owner alone. Stop it with
`rer dev --stop`.

## Set up for a company

Follow the public [set-up skill](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md)
for an authorized company installation. Keep provider inputs in private files and verify the actual installation
before reporting readiness. The README describes the isolated local trial.

## Change it

Read `CONTRACT.md`, then change anything to fit. Every private route and server function checks the session and role
itself. Applied migrations never change; schema changes go in new numbered files. CI runs `rer verify`. Keep the
[agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md) current.

## Update and data

[take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md) merges a release;
a pin move is `node /path/to/base/foundation/pin-move.mjs --to VERSION`, then regenerate the source lock last.
Use the [archive and restore procedure](OPERATIONS.md) with the latest journal after contact erasure.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Trowel

For a first page follow [First page to first inquiry](src/trowel/agent/README.md#first-page-to-first-inquiry).
To use `/mcp`, ask the owner to make a key at `/agents/keys`. That needs no Business and works in a fresh
`rer dev` copy. An installation connected to a Business also takes the agents of that Business.

Before you have evidence, save editorial copy privately with `trowel.change.save_draft` under
`trowel:change:write`. Supply `draft` with a title, body and optional notes. Set `previous` to null
for a first save. Read the returned ID with `trowel.page.read_draft` under `trowel:page:read`.
Return the signed-in path. Keep unverified copy out of observations and releases.

For a sourced revision, find the search with `trowel.search.observations` under `trowel:search:read`.
Read the company’s public site. Save one complete quotation and its actual read time with
`trowel.change.observe_site`. In `trowel.change.propose`, use the search ID for `observationId`, the site
read ID for `support.siteReadId`, the exact fact and per-field `support.citations`. Without a search,
use the site read ID for both and describe the question as a hypothesis. Write the copy in your own
words. Cite the number, price or time for that service in each field. Without `support`, use the
quotation in `brief.fact`. Both writes need `trowel:change:write`.
Open `trowel.page.preview` with `trowel:page:read`. Before reviewing tone, compare the answer, title
and description in `claimReview` with `revision.brief.fact`. Check each service and its conditions,
including `checkService` flags and `conditionNotes`. Stop at the private preview for a draft. Under separate standing authority,
prepare, publish and verify the exact revision, run a consented experiment and check the results.
A refusal covers only this call. For a lost reply keep the key, operation and arguments.
Never repeat the action or change policy to collect. Check the original release with
`trowel.workspace.read` and the public artifact, or the original receipt with
`trowel.lead.requests`, only under existing authority. Otherwise ask the owner privately.
For [local inquiry counts](src/trowel/agent/README.md#count-measured-inquiries), use
`trowel.campaign.results` with the original release ID under `trowel:campaign:read`.
Report `current.counts.leads` with `inquiryCoverage` as measured non-synthetic captures only.
A refusal leaves the count unknown. Read `inquiryRelay` for how many of them the Business has recorded,
what waits and why. Trowel sends those reports itself. Never forward or backfill them. Capture establishes neither delivery nor reading.
To choose a page by customers, follow
[Compare searches by customers](src/trowel/agent/README.md#compare-searches-by-customers).
Call no search better than another unless its `above` names the other.
Read intake with `trowel.lead.requests`. Use `trowel.lead.handoff` only with separate authority
and the selected receipt’s current receiver. Wait for an active send. For an uncertain delivery,
give the owner the private `ownerPath` for verification. Only with `trowel:lead:confirm` and a delegated
`attemptRef` from `trowel.lead.requests`, call `trowel.lead.confirm` before the returned UTC
`confirmBefore` deadline with that reference and a stable key. Never calculate or renew a window.
Keep unknowns held. Read `trowel.lead.requests`
again before any separately authorised retry. Keep delivery IDs out of MCP.
For a native lead split, take the exact experiment ID from `trowel.experiment.list` and check
`trowel.experiment.results`. With an owner sponsor and both `trowel:experiment:read` and
`trowel:lead:quality`, read `trowel.experiment.qualification({id})`. Compare each report.cohort arm’s qualifiedRate,
qualified and unresolved counts over all matureAssignments. Include cutoff, asOf and unattributed intake.
Keep all-window submission counts separate. Never infer unique people, query attribution or a winner.
Check offer wording and unavailable evidence. Refresh after corrections. Use `trowel.lead.qualification`
under owner-sponsored quality authority only for the original releases as a whole.
Keep unknowns separate. Release totals include inquiries outside the split and cannot establish sales or choose a winner.
Leave owner-only decisions in Requests. With an active owner sponsor and explicit `trowel:lead:qualify`,
match a separately authorised private case to the exact original release and receipt. With additional
`trowel:lead:read`, take its `assessmentRef` from `trowel.lead.requests`. Check `trowel.lead.assessment`.
Under standing authority use `trowel.lead.qualify` at that version. Supply only structured `fit-v1` evidence.
Qualify only for verified fit and wanted follow-up, rule out on either known negative and otherwise keep unknown.
Use a random UUIDv4 key. Refresh intake and assessment to verify.
Recheck edits and evidence before correcting. Never infer from delivery, consent or submission.
For an [inquiry reply](src/trowel/agent/reply.md), use standing owner-sponsored `trowel:lead:reply`.
With separate intake read access, match the exact receipt and original release in `trowel.lead.requests`.
Check its `replyRef` with `trowel.lead.reply_status`. Only for an eligible, qualified request, answer once
with `trowel.lead.reply`, the current version and precondition and a random UUIDv4 key. No marketing,
personal details or promises. Read status after a lost result. Hold uncertain outcomes.
Provider acceptance alone gives no proof of delivery. Never retry to check.
With additional `trowel:lead:recover`, reconcile numbered attempts with `trowel.lead.reply_history`.
Only after a definite refusal, verified correction or elapsed backoff and fresh status, authorise a new call separately.
For a complaint or opt-out, stop contact and use `trowel.lead.suppress` with `trowel:lead:suppress` on the exact
release and replyRef before erasure. This blocks the address permanently across releases.
Never write to a person who told any of the company's tools to stop. When somebody says stop to you or to the
owner, take it to `trowel.stops.take` under `stops:write`. Without the company's mail relay, make that one call on every tool
that writes to people before letters go out and at least once each day, with `since`. See
[Carry stops between tools](src/trowel/agent/README.md#carry-stops-between-tools).
Recheck evidence before iterating. Follow the [MCP guide](src/trowel/agent/README.md) for examples, policy decisions, live
artifact checks, comparisons and undo. See `README.md` for the operator workflow.

Pinned reference: https://github.com/runeditrun/base/blob/95ba3ad68ef2100d558c61c47c2bfdd699c00327/TANSTACK-START-MIGRATION.md
Native-session/runtime evidence: https://github.com/runeditrun/base/tree/95ba3ad68ef2100d558c61c47c2bfdd699c00327/default-seed
