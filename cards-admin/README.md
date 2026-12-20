# Cards admin

A web interface for the "Cards Content" Google Sheet. Runs as a Google Apps Script web app attached to the sheet. No server, no extra login.

## Setup (about 5 minutes)

1. Open the sheet. Go to **Extensions > Apps Script**.
2. Replace the contents of `Code.gs` with `Code.gs` from this folder.
3. Click **+ > HTML**, name it `Index`, and paste in `Index.html`.
4. Click **Deploy > New deployment**. Type: **Web app**. Execute as: **Me**. Who has access: **Only myself**.
5. Approve the permission prompt, then open the web app URL. Bookmark it.

After changing the code later: **Deploy > Manage deployments > Edit > Version: New version**.

## What it does

- **Library:** search, filter by topic, add, edit and delete cards in `Sheet1`.
- **Inbox:** form submissions with an empty "Added" column. Approve appends the card to `Sheet1` and marks the row `x`. Reject marks it `rejected`. Flags possible duplicates and unknown topics.
- **Topics:** card counts per topic (lowest first), add a topic, rename or merge topics.
- **Cleanup:** previews formatting fixes before applying them (invisible characters, extra spaces, `Isaiah 26.3` to `Isaiah 26:3`, `C.S.Lewis` to `C.S. Lewis`), and lists likely duplicates.
- **JSON:** `<web app URL>?format=json` returns `[{ "topic", "items": [{ "body", "source" }] }]`.

New and edited cards are cleaned the same way on save.

## Notes

- Sheet and column names are in `CONFIG` at the top of `Code.gs`.
- Every write checks that the row still holds what the page loaded. If you edited the sheet directly in the meantime, the app asks you to reload instead of overwriting.
- With access set to "Only myself", the JSON link works only in your browser. If another app needs to fetch it, that needs a separate change.
