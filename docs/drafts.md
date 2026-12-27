## One offer, two audiences

Choose **New page** → **Draft from a brief without a search report**, or **Editorial drafts** → **Draft from a brief**. Name the offer and its reference. Paste the claim and the conditions from the brief, and give the placeholder button a label. Choose **Save offer**. This keeps your wording, the editor and the save time together. The copy is private and unverified. The button has no destination.

Choose **Create audience draft**. Name the audience and write the heading. You can change the offer wording for this page and put a supporting section before or after it. Name the version and choose **Save draft**. Choose **Create audience draft** again for the second audience. Each starts with the shared offer.

**Desktop** and **Mobile** switch the preview and the copy you edit. Empty mobile fields follow desktop. Change just the mobile heading or section position and the other fields still follow. **Use desktop** clears one mobile change. Expand **Compare the reference text** to check local wording or put the reference text back on desktop. Save before switching drafts.

## Review a changed claim

Choose **Edit shared offer**, correct the reference text and **Save offer**. The drafts keep their saved copy. Open each **Review offer** link to see the earlier wording, the latest wording and the text on each layout.

**Use latest offer claim on desktop** puts the new text on desktop. A custom mobile claim stays yours to edit. Check the whole page, including the heading, section, button and conditions. Trowel can flag repeated wording and changed quantities. It can miss paraphrases or flag a number used for another purpose. Check the meaning yourself.

Read **Desktop** and **Mobile** before ticking **I checked both layouts**. Save to record that check for this audience and the offer shown. Changing the copy after ticking clears the box. Leave it clear to save work in progress. Look for these labels in **Editorial drafts** or beside the audience.

* **Latest offer · layouts unchecked** means the draft links to the current offer and has no recorded check.
* **Review offer** means the offer changed, a warning remains, or the saved copy needs another look. Follow **Both layouts last checked** to the exact draft and offer, with the editor and time. **Changed since that check** lists the fields to inspect. If a mobile field is empty, also read the desktop text it inherits.
* **Latest offer · layouts checked** records the editor's decision for those fields and that offer. Each audience has its own decision. A version name alone leaves the check intact.

A merge, field restore or other edit that changes checked copy reopens review even for a paraphrase. For example, compare “Choose a dozen for thirty-six dollars” on mobile with “8 prints for £28” and “Saturday pickup only. No shipping.” Read both buttons, correct the wording, check both layouts and save. A person judges the meaning. An earlier quotation or amount can still trigger a warning. If the offer changes during a save, review the newer one separately.

Older drafts recorded fewer details. A changed offer link or a cleared warning shows a check on that version. A later edit with the same link can need a fresh check, even if the old editor showed **Latest offer**. If there is no recorded link to a checked draft, Trowel looks for one in the ten most recent changes. Follow **Previous version** for older history.

## Recover an edit

If somebody else saved first, keep the **Another version was saved** tab open. Choose **Open saved fields in a new tab** to inspect the winner. Compare **Your edit** and **Saved edit**, select the wording to keep and choose **Save combined version**. Changes to separate fields normally carry over together. Saving changed copy adds a version after the winner. **Discard my edits and open latest** leaves the winner alone.

On either comparison screen, use **Copy your work for later** → **Select text**, then copy and paste into a private note if you need to leave. Check the note before closing. It includes your version name and current choices, with both alternatives for undecided fields. You will need to check the wording again.

Only the open tab holds this work. After you interact with the page the browser may warn before leaving. Cancel to stay. A reload can resubmit earlier fields and lose your latest choices. Going Back, closing the tab, a failed connection during submission or an expired session can also lose edits. A server restart leaves the open tab usable if you still have access.

If a save response goes missing, open **Editorial drafts** in another tab. Check the version name, author, time and exact fields before trying another save. Reopen the saved version if present. If the tab is gone and the edit never reached the store, use your private note to re-enter the missing fields. Trowel has no hidden recovery copy.

Open **Version changes** and find the editor, time and version name. Choose **Restore previous** beside one field, inspect both layouts and save a new version. The editor offers the last change to each field in the ten most recent changes. Use **Previous version** to inspect earlier copies and **Open latest version** to return. Older versions are read-only.

## When an older version saved plain text

Open the latest plain edit in **Editorial drafts** and choose **Compare this edit with the saved fields**. You can also reopen the original offer or audience link. The editor shows the new text and notes beside the last saved fields. Follow the plain edit’s title and **Previous version** to check any intermediate edits.

For a shared offer, correct the offer first. Enter the wording you want to keep, tick the comparison box and save. Even keeping the same fields creates a version after the plain edit. Check each audience separately under **Review offer**. Comparing a plain edit never checks **I checked both layouts** for you. While the offer is unresolved you can save work in progress on an audience that already has a saved version.

If two people recover the same plain edit, the second sees the plain text, their wording and the saved version. Even a field the first person kept unchanged is a choice when your correction differs. If **New plain edit to compare** appears, read that text and its notes, then tick the new comparison box. A check of the earlier text covers only that edit. **Version changes** links back to intervening plain text. To undo a correction, restore the earlier fields and save another version.

## When the offer changes before the first audience save

**Audience draft not saved** means the offer changed. Your audience name, desktop and mobile copy, section positions and version name are in the form. No audience version exists yet. Keep this tab open.

1. If there is a plain edit, choose **Compare the shared offer in a new tab**. Read the latest text and notes and resolve the offer there. If a colleague already resolved it, inspect their saved offer. Keep any competing correction you want to make in that second tab.
2. Return to the audience tab and choose **Check offer again**. This only refreshes the comparison. A pending plain edit still blocks the first save. If the offer already has new saved fields, the comparison appears directly.
3. Compare the earlier offer, the latest one and your wording. Inspect **Desktop** and **Mobile**, including overrides. Tick **I checked both layouts** only for the wording you reviewed, then choose **Save draft** once. Leaving the box clear keeps the original offer link and leaves review open. A further offer change brings the comparison back with the check cleared.
4. Verify the version name, offer and review label in **Editorial drafts**. Reopen the saved fields before making further edits. Other audiences keep their own versions.

## Returning to an earlier editor

Save or privately copy outstanding work first. Stop draft writes, including agent writes, and keep the store, migration 0056, migration ledger and latest erasure journal intact. Change the Worker and its matching assets together. This editor adds no migration.

For a code rollback, prefer `8676051b`. On the [local first-save journey](../tests/draft-recovery-browser.mjs) it reopened the original offer, plain edit, both corrections and both audiences on the same store. It can still lose a new audience at the first conflict. Chromium returned 409 on both Save and Back. Resolve outstanding plain edits before starting another audience there.

## Returning to 0.1.48

Use public 0.1.48 (`031095e3`) for read-only inspection. On that same store it reopened the draft list, original offer, plain edit and audiences, but returned 500 for both corrections.

On the [local recovery journey](../tests/draft-recovery-browser.mjs), 0.1.48 returned 200 for `/health` and the plain version at `/app/drafts?id=DRAFT_ID`. It returned 500 opening the offer with a plain edit at the tip. After recovery it returned 200 for the original offer and both audience drafts, but 500 for the recovered offer and its next two versions. The plain row was still in the recent history the old editor tried to read as structured fields. Old review labels can also be incomplete.

If an editor fails, read the text in **Editorial drafts** or at the plain version's address. Keep every version. Put the new Worker and assets back together on the same store. Reopen the offer, both layouts of each audience and their history. Verify the saved corrections and each review state before resuming writes.

## Before you have evidence

Your agent, with a **Look and work** key from `/agents/keys` or from your Business, can save private copy using `trowel.change.save_draft`. Open **Editorial drafts** to review its wording, notes and author. Use **Previous version** and **Newer version** to compare edits. No search observation, public route or measurement is created by a draft.

## Start a separate sourced page

Once you have a report and quote, choose **Start a separate sourced page**. Enter the evidence in the composer. Saving a sourced revision leaves the draft intact.

If you have a quote but no report, a permitted agent can propose a question from a company page. It stays labelled as a hypothesis. Check the source before publishing.
