## Read the counts

Choose **Results** in the menu and open a page. Page views, CTA clicks, form receipts and confirmed goals measure different things. A click cannot prove that a trial started. Crawlers, link previews and other machines that show themselves are left out since 0.1.36. Do not compare older counts with newer ones. Privacy preferences can limit coverage. Each release has its own counts. **Confirmed goals** counts signed confirmations from a server such as your signup server. With a receiver connected, 0 means no confirmations have arrived for this release. Without a receiver, earlier confirmations stay visible and an empty count reads **Not reported**. Form receipts count only measured requests. In **Requests** the owner can inspect a release’s contacts. **Erase contact** clears the contact details and keeps the anonymous count.

For an earlier publication, open **Release history** and choose **Release results** beside its date and release ID. Clicking the active **Results** tab keeps that publication selected. Opening a revision by itself shows its latest publication. A confirmation that arrives late still counts for the original release, even if the page now has a different goal. A qualified inquiry alone cannot confirm a downstream action, and Trowel cannot verify payment.

Check the release ID on each side. Compare the same customer action, even when the goal names match. Different goals or unequal time in front of visitors cannot tell you which offer did better. The contact CSV proves neither campaign attribution nor completion.

## Read a test

Open **Results** on a revision in a recorded test. Compare the two releases, exposure counts and completions for the chosen goal. The minimum sample counts, for each version, the visitors who saw it and whose time to act has passed. Too few of them, an uneven split, or a difference that chance could explain makes the result inconclusive. So does a running test on confirmed goals while no server reports them.

## Run a trial test

An editor can prepare two verified revisions of one URL through the agent door. Both need the same action destination and goal. Headings, offers, answers, metadata and button labels can differ. For confirmed trials, connect the signup receiver and check that it returns the signed click reference with each confirmed trial. An agent acting for an owner can start the test against the current release. Set `treatmentPercent` from 1 to 99 when preparing a local test. The default is 50. Imbalance is measured against the planned allocation. A test of clicks on a link, or of requests through the form, needs no receiver.

Visitors see the control and can use its link without taking part. Choosing **Allow measurement and view version** assigns one version at random. This tab remembers the assignment for the stated window when tab storage is available. A return visit requires another affirmative choice. **Leave test and clear this assignment** stops further attribution. Privacy signals, prefetches and verification requests are excluded.

Compare exposures, CTA clicks and confirmed goals separately. Each visit can contribute at most one of each. A confirmed trial requires a signed downstream receipt. Counts for a release can also include actions outside the experiment.

## Finish a test

An owner can use **Finish test and publish revision** on the revision to keep. This creates a new release and checks it. A replacement on the same URL supersedes the experiment and blocks stale decisions. To undo the choice, restore the previous verified release from [release history](/docs/revisions). Earlier test counts stay with their original releases. A confirmed trial from an earlier click can still arrive after finish within the assignment window.
