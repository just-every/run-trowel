# Trowel operations

Start a fresh copy with one line: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev just-every/run-trowel`
(set up only: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION setup just-every/run-trowel`; without
Node, `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-trowel`).
It clones, installs, sets up a local owner and starts the app; to start it again
later, run `cd run-trowel && npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev`. Run all other
first-party operations from the composed, runnable edition checkout the same way
(`rer VERB` below is `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION VERB`; a person may install a bare
`rer` with `npx -y @runeditrun/rer cli install`). `VERSION` is one rer version for the whole session: the newest npm has listed for at least 10 minutes, which the first command in `RUN-LOCALLY.md` prints (`@latest` can name a version npm cannot install yet for minutes after each publish). The detailed flags and
effects are in `RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`.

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

```sh
rer build
rer reset --yes
rer deploy
rer describe
```

Before a deploy, run the tests of the files you touched and `rer build`; add
`rer deploy --dry-run` to validate the real target. `rer verify` is the whole
suite and runs in CI, so do not run it locally before a deploy.

To back up and restore this installation, use:

```sh
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination. Use
the signed-in import door when bringing records in.

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Local dev
sign-in uses the checkout’s private key; keep `RER_OPEN` private. Private
settings are kept in `.dev.vars` with mode 0600 and are not copied into build output.

Keep a private source reference and configuration backup. Stop writes before taking a database snapshot. Preserve all applied migration names and bytes. Restore to an empty target, validate owner access and revocations, then compare page digests, live routes and aggregate results. Keep sending and traffic off until the comparison succeeds.

## Public routes and measurement

Only published revisions are served at `/p/{slug}`. A request to `/go/{revision}` counts a link activation and redirects to the revision’s HTTPS destination. `/lead/{revision}` accepts same-origin form submissions. Processing consent and optional marketing consent are separate. Local capture sends no email. A configured delivery destination must be authorised for this release before an agent can deliver.

To accept a downstream goal, bind a release ID as `TROWEL_GOAL_RELEASE` and its dedicated high-entropy secret as `TROWEL_GOAL_SECRET` outside Git. Send JSON to `POST /api/trowel/goal` with releaseId, eventId, timestamp and signature. The signature is lower-case hex HMAC-SHA256 over UTF-8 `JSON.stringify(["trowel.goal.v1", origin, releaseId, eventId, timestamp])`. Use the exact origin without a trailing slash and Unix seconds within five minutes. Re-sign retries with the original opaque event ID. Never use an email or contact identifier for event IDs.
