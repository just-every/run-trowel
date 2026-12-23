<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Trowel homepage claims

A product claim is done when every clause behind it is done, missing when every one is missing, and partial otherwise. Explicit source-bound non-product facts are unassessed; their historical status is history, not current proof.

| # | Section | Claim | Clauses | Backing | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Search | Answer a recorded search and see its impressions, clicks and state. | `PAGE-009` done | `src/trowel/view.ts`, `src/trowel/observations/store.ts` | done |
| 2 | Source | The answer is a passage from the company's own website, kept with its address and time. | `PAGE-009` done | `src/trowel/review.ts`, `src/trowel/revisions.ts` | done |
| 3 | Publication | Trowel opens the published page and compares it with the chosen version. | `PAGE-009` done | `src/trowel/proof.ts`, `src/trowel/publishing.ts` | done |
| 4 | Requests | See who asked, their question and their telephone number. With a mail service set up, a mail says that a request arrived, and the owner answers it in Trowel. Trowel keeps a contact for 30 days at most. | `PAGE-009` done; `PAGE-006` partial | `src/trowel/utilities.ts`, `src/trowel/lead-view.ts`, `src/trowel/leads/notices/index.ts`, `src/trowel/leads/reply/by-owner.ts` | partial |
| 5 | Stops | Somebody who asks not to be written to gets no answer from Trowel, whichever of the company's tools they told, once that tool's list has reached Trowel. | `PAGE-006` partial | `src/trowel/leads/stops/index.ts`, `src/trowel/leads/stops/share.ts` | partial |
| 6 | Counts | Page views and form receipts for each release of a page. | `PAGE-009` done; `PAGE-007` partial | `src/trowel/release-view.ts`, `src/trowel/outcomes/index.ts` | partial |
| 7 | Agent | An agent with the owner's key brings a report, writes, publishes and tests pages. Publishing can wait for the owner's yes. | `PAGE-AGENT-001` partial; `PAGE-008` partial | `src/trowel/agent/own-keys.ts`, `src/modules/agent-door/approvals.ts` | partial |
| 8 | Move in | Bring old leads, page texts and results. Take the contacts along in one file. | `PAGE-003` partial | `src/trowel/move/index.ts`, `src/trowel/leads/download.ts` | partial |

Claims: 8; 3 done, 5 partial, 0 missing.
