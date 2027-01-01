# Trowel · Search and landing pages

Trace a visitor’s question to a published answer. Inspect the exact revision and count the action the visitor came to take.

## Run a private copy

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-trowel
```

This needs Git and brings its own Node and pnpm. It puts Trowel into the folder `run-trowel` and starts it. Run it again from the same place to start it again.

In a checkout you already have, with Node 22.20.0 and pnpm 10.12.4, run these commands instead.

```sh
pnpm install --frozen-lockfile
pnpm exec rer dev
```

Open the private `RER_OPEN` address on that computer. Development suppresses email. Keep this address, configuration and exports private. Stop with `pnpm exec rer dev --stop`. For a deployment use the [operations guide](OPERATIONS.md).

A private copy publishes its pages on this computer only. Buyers can open them once the installation has a [public address](OPERATIONS.md#give-it-a-public-address).

## Let your own agent in

The agent on your computer, such as Claude Code or Codex, can work here. That takes no Business account and no mail set-up, and it works in a private copy too.

1. Sign in as the owner. In a private copy, opening the `RER_OPEN` address does that. If you see **Finish setup**, choose it.
2. Open `/agents/keys` on the same address, or choose **+** and then **Let your own agent in**.
3. Name the agent and choose **Look only** or **Look and work**. Choose how long the key works, then **Make key**.
4. The key is shown once. Check the address and suggested connection name against your settings. Leave other connections in place.
   * **Claude Code** needs a version that can read JSON from standard input. Run the whole Claude Code block in an interactive Bash or zsh terminal with `stty`. Wait for **Paste key (hidden)**. Only then copy **Key** separately, paste it there and press Enter. Never paste it at a shell prompt. Run `claude mcp list` to check the connection.
   * **Codex** shows a block that includes the key. Put it in your private `~/.codex/config.toml`.
5. Both clients store the key in plain text. Protect settings, clipboard and backups. Choose **I have saved it** to refresh the list. Restart your agent, ask it to read `tools/list` and check `trowel.workspace.version`.

Every new key has its own identity. Check its rules even if you reuse a display name. **Stop** an exposed key immediately at `/agents/keys`. Open the list afresh if it still looks empty. When replacing a key, stop the prior key there too. Removing a client entry alone leaves the key working.

Remove the old client entry separately. Check the actual name, address, profile and scope first. An older entry might be called `trowel` or have a name you chose. For a verified Claude Code user entry, run `claude mcp remove --scope user NAME` with that name. In Codex remove only the matching block.

| Key | What the agent can do |
|---|---|
| **Look only** | Read pages, searches, results, how many people wrote and when, what came of the requests of each month, who here dealt with one, and who asked to stop. It changes nothing. |
| **Look and work** | Also record searches, write, publish and take down pages, run comparisons, assess requests, record that you dealt with one elsewhere and record who asked to stop. |

Neither key shows who wrote, answers anybody or says yes for you. The one thing both can read about people is the address of each person who asked to stop, so that your other tools leave them alone. A key made before version 0.1.41 cannot use the two calls for that, so make a new one. Without a Business it publishes without asking. To be asked before anything goes live or is taken down, open `/agents`, set **Running services** to **Ask first** and save. The choices then show as text. Where the keys page says **Ask first or Allow**, the stricter one counts and the agent waits for you. A waiting request shows on the start page and at `/agents`. To change a choice later, open **Edit policy document** there.

`/agents/keys` lists every key with its last action. **Stop** revokes that key. **Pause agents** on `/agents` holds all agents here. A request from your **Look and work** key can still be waiting for your yes after **Resume agents**. [Check what still waits](OPERATIONS.md#pause-and-waiting-approvals) before deciding. Keep keys out of chats and shared files.

An agent begins with [First page to first inquiry](src/trowel/agent/README.md#first-page-to-first-inquiry). It never needs your private owner link. An installation connected to a Business also takes the agents of that Business. There, open Trowel from the Business before you make a key.

Where Trowel's mail reaches you, `/agents/keys` first asks you to confirm that it is you. Choose **Mail me a link** and open that link in the same browser, or open Trowel from the Business again. You can then make keys for 10 minutes.

## Move in from Leadpages, Unbounce or Instapage

Give your agent the files of your old account and your spreadsheet. The [guide for owners](docs/move-in.md) says which files, what comes across, what stays behind, when you can cancel and how to [leave with everything](docs/move-in.md#leave-with-everything). Agents follow [Move from another product](src/trowel/agent/README.md#move-from-another-product).

## Draft from an offer

Choose **New page** → **Draft from a brief without a search report**. Save the exact offer and its conditions once. Choose **Create audience draft** for each audience. In [Editorial drafts](docs/drafts.md), compare the desktop and mobile copy, review changed claims and restore an individual edit. These private previews use a placeholder button.

## Save copy before you have a source

Ask your agent to save the proposed title, text and any open questions as an editorial draft. Sign in and open **Editorial drafts** in the workspace. Select a saved version to see its copy, notes, author and time. The agent can use the latest ID to save an edit and send back a private link. Earlier versions remain available.

Drafts have no public address, traffic counts or publication action. Once you have evidence, review the copy against it and create a separate sourced revision.

## Draft from a company page

An editor can use the [agent workflow](src/trowel/agent/README.md) to record a dated quotation, propose an answer and share a private preview before any search reports exist. Trowel keeps the proposed question out of search reports. The page read establishes neither demand nor ownership.

## Follow one search

For agent-written copy, use the [two-page MCP example](src/trowel/agent/README.md#write-and-compare-two-answers-to-one-search).
The agent pairs a search observation with a dated site quotation and writes the heading, offer, answer,
title, description and button. The agent can lead with the answer and put a price in the search
description. Before reviewing tone, open **Evidence**. Under **Copy and citations**, compare each
figure in the answer and search text with the service it describes in the source. Trowel catches
some mix-ups and privately flags conditions the page may have left out. Check meaning, pricing,
qualifications and destination.
**Verified live** checks the served artifact only.

For a quotation page in the signed-in composer, follow these steps.

1. Open **New page**. Choose a recorded search or enter the query, original URL, source, observation dates and coverage. Leave missing counts blank.
2. Paste the complete offer as the answer, describe the change and cite its source. Choose a unique page address, a goal and either an HTTPS link or a first-party request form. Save and preview the revision.
3. Check the full preview. **Publish and check** changes the installation’s public `/p/` route. Trowel reads that address back, compares the release identity and HTML digest, and records the result. A stale or unreachable response stays unverified. Check again after the host serves the new version.
4. Visit the public address as a separate visitor. Follow the link or submit the form with permission. Reopen the revision. A click measures intent, a form receipt measures a request, and a signed downstream receipt can confirm completion. Compare like time windows and account for reporting delays.
5. An owner opens **Requests** to read, answer or erase contacts. **Answer** shows the whole mail before it goes, once, through your company's mail service. No Business is needed. See [Answer a request yourself](OPERATIONS.md#answer-a-request-yourself). The form is first-party and sends the visitor no mail. On a hosted copy with a mail service, each owner gets a mail with a link when a request arrives, and turns it off under **Requests**. Without one nobody is told: open **Requests** every working day, or let your agent look. It asks for an email address and, when you tick them in the editor, for a question and a telephone number that visitors may leave out. You can also say what happens next, above the button and on the thank-you page. Contact details go 30 days after the request, and with them the yes to marketing. They go sooner where the policy of a connected receiver says so. The anonymous count remains after erasure. If somebody telephoned or wrote from their own mailbox, open the request and record it under **Dealt with elsewhere**. **What came of them** counts the requests of each month. See [Requests dealt with elsewhere, and what came of them](OPERATIONS.md#requests-dealt-with-elsewhere-and-what-came-of-them). For uncertain handoffs, [check with the original processor](OPERATIONS.md#reconcile-an-uncertain-delivery). Record the answer directly or delegate recording for that attempt.
6. Open **+ → Colour, logo and photos** to make the pages look like your company. Choose a colour, a logo and photos, then make a private version of a page to see them on it. In the editor you can also give one page a heading in your own words, which the browser tab shows too. Published pages stay as they are until you publish a new version. See [The company's look](OPERATIONS.md#the-companys-look).
7. Edit a copy to preserve the previous version. Restore a verified revision from its release history or unpublish the route. Each change keeps its own measurements.

### How long can an agent record a verified answer?

In **Requests**, open any release and expand **Agent recording window**. An owner can save 1 hour (default), 4 hours or 24 hours for new processor checks across the installation. Use the shortest window that covers the usual delay and for which the processor's evidence remains reliable. Existing deadlines stay fixed, even when you shorten the setting. Use **Withdraw delegation** to stop a pending check.

[Verify the exact attempt privately](OPERATIONS.md#delegate-one-verified-answer) before delegating. Read the UTC deadline on the request. Contact retention may shorten it. If the answer changes, expires or conflicts, withdraw it and check again with the processor. Leave any uncertainty on hold. This setting grants no permission to record, send or retry.

### How many inquiries did a page receive?

The [manager guide](src/trowel/agent/README.md#count-measured-inquiries) shows how to read measured submissions by original release. Requests can contain additional inquiries from visitors who declined measurement. With the Business mail relay configured, Trowel also reports each new measured inquiry to the company's Business once. `inquiryRelay` in campaign results shows what was reported, what waits and why. See [Business inquiry reports](OPERATIONS.md#business-inquiry-reports).

### Which inquiries fit the offer?

In **Requests**, open the original release, including an older one if needed. Match the exact request ID and capture time. Two inquiries from one address can have different answers. Under **fit-v1**, choose **Qualified** only when the business has verified both that the stated need fits this offer and that the requester wants follow-up. Choose **Ruled out** if either is known to be false. Leave incomplete evidence **Unknown**. Submission, marketing permission and delivery alone establish neither condition.

For an amended request, open **Compare earlier answers**. A repeat can be an old submission or a change of mind. Check the current need and wanted follow-up independently before deciding again. See [Correcting a request](OPERATIONS.md#correcting-a-request) for what survives a restart and how to handle an earlier version.

Use **Record qualification**, then reopen the request to check the decision. Use **Correct qualification** to change it or return it to **Unknown**. If another decision won, refresh and review before acting. No notes, handoffs or messages are involved. Contact erasure and expiry remove all decisions for that inquiry.

To keep decisions owner-only, leave `trowel:lead:qualify` ungranted. To delegate, give an owner-sponsored manager this explicit scope and separate intake read access. Decide whether sensitive work runs autonomously, needs prior approval or gets reviewed afterwards. The manager must already have authorised evidence for the exact request. Trowel checks consistency with the decision and cannot establish the truth of the evidence.

In **Requests**, check the latest agent, sponsor and findings. For a pending approval, expand **For an agent’s assessment that waits for your yes: the reference to compare**. Compare the reference, original release and version against the proposal in `/agents`. Check both facts privately before approving. Reject doubtful proposals. Each edit invalidates the prior reference. See the [manager workflow](src/trowel/agent/README.md#qualify-a-request-or-correct-a-decision).

Choose **Results** in the menu and open the page. There owners can compare **Split qualification** with **Release qualification**. Use the share of mature assignments with at least one qualified inquiry. Check unresolved windows and unattributed intake alongside the rate. Repeat submissions can raise the submission count without changing that share. One qualified request before a test can raise a release total while leaving the split unchanged. For a particular test, an owner-sponsored manager with both experiment read and quality access can use [this worked example](src/trowel/agent/README.md#compare-one-experiment). See the [upgrade and reversal steps](OPERATIONS.md#updating-to-v0127).

### Can an agent answer somebody who wrote?

Yes, and you decide once. Your agent writes the answer and gives you a link. The page behind it shows you who asked, what they wrote and the whole mail. **Approve** says that the request fits and sends the mail. **Decline** sends nothing. The address stands on that page only while you are signed in here. The approval itself keeps none, because your Run Edit Run Business can read it. See [Ask the owner once](src/trowel/agent/reply.md#ask-the-owner-once).

### Can a manager answer a qualified inquiry?

Yes, after [enabling the verified sender](OPERATIONS.md#updating-to-v0123). Give an owner-sponsored manager `trowel:lead:reply` separately from intake read access and set company policy for sensitive and external work. Where no rule names external work, the first answer [waits for the owner's yes](src/trowel/agent/reply.md#wait-for-the-owners-first-yes), for that answer or for later ones too. Follow the [worked example](src/trowel/agent/reply.md) for a single plain answer to the original submitter. Qualification alone never sends mail. Marketing and processor sharing remain independent.

Open **Requests → Inquiry reply** to match an approval or check the original dispatch. Acceptance by Resend leaves delivery unconfirmed. Keep uncertain results on hold. Choose **Permanently suppress replies** for a request to stop future replies to that address across the installation. Suppress before erasing if the requester has withdrawn contact permission. Mail in flight cannot be recalled.

Delegate permanent complaint handling separately with `trowel:lead:suppress`. For a definitively refused inquiry, add `trowel:lead:recover` to reply authority only when company policy allows a new attempt after correction or backoff. See the [manager procedure](src/trowel/agent/reply.md#recover-a-refused-attempt) and [operational limits](OPERATIONS.md#inquiry-recovery-and-complaints).

### What if someone tells another of our tools to stop?

Trowel does not write to them. If the company sends through the Run Edit Run mail relay, Trowel asks the relay before each reply and gives it each new stop once, so your other tools on that relay stop too. With your own mail provider, let an agent carry stops both ways once a day, with the two calls all your tools share, `trowel.stops.read` and `trowel.stops.take`. A stop said to you in person goes in the same way. **Requests → Inquiry reply** shows whom they told, and whether they have written in again since. Then you decide. See [stops across the company's tools](OPERATIONS.md#stops-across-the-companys-tools).

An explicitly assigned installation editor can save and preview drafts. Owners control publication, retirement and contact details. This installation has one workspace. Separate sites requiring separate access need separate installations. Search reports can be reviewed and entered in the editor. Old pages, their results and lead files come in through the agent or the owner's **Move in from another tool**.

The agent works under the company’s existing role, policy and Pause settings. With delegated authority it can publish and verify, run a consented split and use [request counts and approved handoffs](src/trowel/agent/README.md#learn-from-intake-and-hand-off-a-request) to inform the next edit. Only an act expressly reserved by a provider or an actual restriction goes to the entitled person. Skip prohibited promotion. Never supply passwords, solve a CAPTCHA or substitute a different actor.

If a publish or handoff reply goes missing, [check the original release or request](src/trowel/agent/README.md#recover-a-missing-reply). Even a blocked call can follow an earlier effect. Keep uncertain deliveries on hold.

[Product contract](CONTRACT.md) · [Acceptance](ACCEPTANCE.md) · [Claims](docs/CLAIMS.md) · [Base duties](BASELINE.md)
