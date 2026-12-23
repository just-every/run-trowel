## Read the counts

Choose **Results** in the menu and open a page. Page views, CTA clicks, form receipts and confirmed goals measure different things. A click cannot prove that a trial started. Crawlers, link previews and other machines that show themselves are left out since 0.1.36. Do not compare older counts with newer ones. Privacy preferences can limit coverage. Each release has its own counts, so a page you publish again or restore starts at zero. **Confirmed goals** needs a server of your own that reports each one, such as your signup server. Until such a server is connected the screen says **Not reported** and never 0. Once it is connected, 0 means that it confirmed none. In **Requests** the owner can inspect a release’s contacts. **Erase contact** clears the contact details and keeps the anonymous count.

## Read a test

Open **Results** on a revision in a recorded test. Compare the two releases, exposure counts and completions for the chosen goal. The minimum sample counts, for each version, the visitors who saw it and whose time to act has passed. Too few of them, an uneven split, or a difference that chance could explain makes the result inconclusive. So does a running test on confirmed goals while no server reports them.

## Run a trial test

An editor can prepare two verified revisions of one URL through the agent door. Both need the same action destination and goal. Headings, offers, answers, metadata and button labels can differ. For confirmed trials, connect the signup receiver and check that it returns the signed click reference with each confirmed trial. An agent acting for an owner can start the test against the current release. Set `treatmentPercent` from 1 to 99 when preparing a local test. The default is 50. Imbalance is measured against the planned allocation. A test of clicks on a link, or of requests through the form, needs no receiver.

Visitors see the control and can use its link without taking part. Choosing **Allow measurement and view version** assigns one version at random. This tab remembers the assignment for the stated window when tab storage is available. A return visit requires another affirmative choice. **Leave test and clear this assignment** stops further attribution. Privacy signals, prefetches and verification requests are excluded.

Compare exposures, CTA clicks and confirmed goals separately. Each visit can contribute at most one of each. A confirmed trial requires a signed downstream receipt. Counts for a release can also include actions outside the experiment.

## Finish a test

An owner can use **Finish test and publish revision** on the revision to keep. This creates a new release and checks it. A replacement on the same URL supersedes the experiment and blocks stale decisions. To undo the choice, restore the previous verified release from [release history](/docs/revisions). Earlier test counts stay with their original releases. A confirmed trial from an earlier click can still arrive after finish within the assignment window.
