## Let your agent bring everything

Give your agent a **Look and work** key from `/agents/keys` and the files, and say what you used. It can bring up to 40 page variants, their old results and your own list of keywords and changes in one step, then each lead file and each Google Search Console export. It previews before it stores anything, and sending the same file twice changes nothing. Its steps are in the folder you run Trowel from, in `src/trowel/agent/README.md` under **Move from another product**.

Three things stay with you. Download the files, because only your sign-in opens your old account. Decide when the old address moves here. Keep the original files, because phone numbers, messages and other form answers in them are not stored in Trowel.

## What changes

- The form here asks for an email address. You can add a question and a telephone number, which visitors may leave out, and one sentence about what happens next. It has no field for a name.
- With a mail service set up, you get a mail with a link when a request arrives. It leaves out who asked and what they wrote. Without one nobody is told, so open **Requests** every working day. It names the newest 50 people who wrote. Your agent can look for you and say how many wrote and for which page, but not who.
- You answer people under **Requests**: choose **Answer**, write, read the whole mail and send it. On a hosted copy it goes through your company's mail service, once for each request. A key from `/agents/keys` answers nobody. An agent of a connected Run Edit Run Business can write an answer for you, where mail goes through Resend or the Business. It waits for your yes under **Agent access**, where you see who asked, what they wrote and the whole mail. One yes says that the request fits and sends the mail.
- Visits, clicks and requests are also counted by campaign when your links carry labels such as `utm_campaign`. Results of the old product stay separate.
- New contacts expire after 30 days or sooner. **Download all contacts** under **Requests** saves them as a CSV.
- The new pages say what your own website says, in Trowel's green until you choose **+ → Colour, logo and photos**. Pages that are already live change only when you publish a new version of them.
- Old leads keep their name, email, time and page. Status, quote, phone number and notes stay in your spreadsheet.
- A "do not contact" mark in your spreadsheet, a tag or a note stops nothing here until your agent records it. Tell it who asked to stop, and how your files say so.

## Get the files

**Leadpages.** Open the Leads library, select all leads and **Export**. The link goes to your account's mailbox and ends after 72 hours. Leadpages offers the export with its larger plans. If your forms had its consent field, the file leaves those answers out. Open the leads in the library and note who refused. Its HTML download only loads the live page, so open each published version in the browser, view the page source and save it. Write down the visits and conversions of each version. There is no file of them, and Leadpages deletes them with the test.

**Unbounce.** Open a page and its **Leads**, choose all dates and **Download CSV**. Do this for every page. Unbounce has no HTML download, so open each published variant, view the page source and save it. Write down the visitors and conversions of each variant from the Page Overview.

**Your spreadsheet.** Save it as CSV. People who came through the old forms are in the lead files too, so your agent takes them from there once.

In Google Search Console open **Performance**, choose the dates and **Export**, then **Download CSV**. The file holds at most 1,000 searches. Its searches never add up to the total in the chart, because Google leaves rare searches out of the list. Trowel keeps both.

## Close a running test

Trowel cannot continue a test that another product began. Its visitors were divided there. Read its numbers on the day you move and let your agent record them as undecided, or finish it first. A new test here starts from nothing.

## Move the old address

Ads that use your own domain can keep their links. Write down the old DNS record and delete it. Then open this Worker in Cloudflare and choose **Settings**, **Domains & Routes**, **Add**, **Custom domain** for the old host name. Cloudflare allows this only for a domain that is active in the same account. A visitor to an old page address then goes to the new page with every tracking parameter, as long as the import is applied and the new page is live. Other old addresses stay unavailable.

An address that belongs to the old product, such as yourname.lpages.co, cannot move. Put the new link into every ad, post and mail that uses it, then close the old page.

Until that moment only the old product receives visitors and forms. Afterwards only Trowel does.

## Know when to cancel

You can cancel the old product once all of this is true:

1. Every ad link opens its new page.
2. A test request of your own shows under **Requests**.
3. No page of the old product takes forms any more. Open the addresses that could not move and see that they are gone.
4. You downloaded the lead files once more after that, and your agent brought them in. Only the new leads are added.

Keep the files of the old product and your spreadsheet for good. If the DNS ever goes back by mistake, forms land in the old product again, or nowhere once it is closed.

## Leave with everything

You can go back, or on to another product, at any time. Your agent can prepare the files. Before you switch:

1. Choose **Download all contacts** under **Requests**. The CSV holds every current contact from here and every imported lead, with email, name, time, page, marketing choice and a "do not contact" mark. Requests made here also carry their question and telephone number. A request from here that is over 30 days old is no longer in it. Your agent cannot download it for you.
2. Keep it with the old lead files and your spreadsheet. Only those hold the phone numbers, form answers, status and quotes of your old leads.
3. Load the people marked "do not contact" into the new tool first, as blocked. Add those your spreadsheet marks. Somebody who asked to stop and is no contact here is missing from the download. Your agent can still read some of these addresses, for 30 days at most and only when no mail relay carries your stops. It also says how many people it cannot name.
4. Rebuild the pages in the new tool under the same endings, such as /storm-damage/. Your agent can hand you the text and the HTML of each page. Their forms and buttons lead to Trowel, so they do not work elsewhere as they are.
5. Ask the new product which files it takes, and try ten leads before you load all of them.

On the day, move the DNS of your own host name and put new links into every ad and post that uses a Trowel address. Results and visits do not carry on in the new tool: keep them as a table. Leave Trowel running for some weeks, look at **Requests** each day and download the contacts once more before you close it.

## Capture one page yourself

Open **More actions** as the owner and choose **Move in from another tool**. Use your own saved HTML. Give the campaign a stable name, name the old product, enter the original HTTPS URL, target path and variant, and paste the captured HTML. The target path is `/p/` and the ending of your new page. With any other path, visitors to the old address are not led on. No provider account connection is required.

Choose **Review import**. Check the copy and missing assets, form fields, scripts and layout before staging. The stored capture stays private. Rebuild a [sourced page](/docs/sources) separately and check it on both screen sizes before publishing.

## Import leads yourself

Choose **Import exports** and paste the whole CSV. Enter the column names exactly. Leave **Source ID column** empty when the file has none, as with Unbounce, and give the submitted time column instead. Email and time then identify each lead. **Source namespace** is your own short name for the old product, such as `unbounce`. Use the same one for later files. Review the counts and rejected rows before applying the plan.

Imported leads stay separate from native requests and public outcomes. Importing never sends a message, moves traffic or publishes a page.

## Find or erase an old lead

Under **Import exports** enter an email address in **Find an imported lead**. It shows the page, the time and the name from the file. **Erase this person from imported leads** removes them for good. No later file brings that address back, whatever page or source it names. If your agent once asked you to approve a lead file, that request still holds the file it carried. Imported leads have no expiry date, so erase them when you no longer need them.
