<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Trowel homepage claims

A product claim is done when every clause behind it is done, missing when every one is missing, and partial otherwise. Explicit source-bound non-product facts are unassessed; their historical status is history, not current proof.

| # | Section | Claim | Clauses | Backing | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Preview | Turn a search and a quotation into a private landing page preview. | `PAGE-009` done | `src/trowel/pages/index.ts`, `src/trowel/pages/render.ts` | done |
| 2 | Report | Enter a search or reopen a supplied record with its coverage and available counts. | `PAGE-009` done | `src/trowel/search-view.ts`, `src/trowel/observations/store.ts` | done |
| 3 | Source | Inspect the quotation and its source without changing a live page. | `PAGE-009` done | `src/trowel/review.ts`, `src/trowel/revisions.ts` | done |
| 4 | Publication | Compare the intended and saved addresses. The owner can publish and check the served version. | `PAGE-009` done | `src/trowel/proof.ts`, `src/trowel/publishing.ts` | done |
| 5 | Response | Review recorded requests or link clicks. A booking needs separate evidence. | `PAGE-009` done; `PAGE-007` partial | `src/trowel/public.ts`, `src/trowel/outcomes/index.ts` | partial |
| 6 | Drafts | A paired agent can save private drafts or propose a question from a quote. Proposed questions stay out of search reports. | `PAGE-AGENT-001` partial; `PAGE-001` partial | `src/trowel/editorial.ts`, `src/trowel/observations/site.ts`, `src/trowel/observations/store.ts` | partial |

Claims: 6; 4 done, 2 partial, 0 missing.
