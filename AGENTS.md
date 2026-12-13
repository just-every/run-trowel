# Trowel: agent instructions

Trowel is a Run Edit Run seed at just-every/run-trowel with the run site run-trowel.example: a product its company runs or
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

See `README.md`.

Pinned reference: https://github.com/runeditrun/base/blob/95ba3ad68ef2100d558c61c47c2bfdd699c00327/TANSTACK-START-MIGRATION.md
Native-session/runtime evidence: https://github.com/runeditrun/base/tree/95ba3ad68ef2100d558c61c47c2bfdd699c00327/default-seed
