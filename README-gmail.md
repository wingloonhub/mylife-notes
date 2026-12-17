# Gmail → My Office Work

Turns matching Gmail messages into cards in MyLife Hub, keeps the newest ten,
and sends each new one to Telegram. Runs on a schedule, like the reminders.

The endpoint is `api/gmail-sync.js`. It only ever asks Gmail for *metadata* —
sender, subject, date and the short snippet Gmail already shows in the list.
Message bodies are never fetched, and nothing is written back to the mailbox.
Deleting a card deletes the card, never the email.

## What you have to do once

**1. Google Cloud project**
- <https://console.cloud.google.com> → new project (any name).
- APIs & Services → Library → enable **Gmail API**.

**2. OAuth consent screen**
- User type **External**.
- Add the scope `https://www.googleapis.com/auth/gmail.readonly`.
- **Set Publishing status to "In Production".** This matters more than it looks:
  a project left on **Testing** issues refresh tokens that expire after **7
  days**, so the sync would quietly stop every week. Unverified is fine — it
  caps you at 100 users and you are one. You will see an "unverified app"
  warning when you authorise; continue through *Advanced*.

**3. OAuth client**
- Credentials → Create credentials → OAuth client ID → **Web application**.
- Authorised redirect URI: `https://developers.google.com/oauthplayground`
- Keep the **Client ID** and **Client secret**.

**4. One refresh token**
- Open <https://developers.google.com/oauthplayground>.
- Gear icon → tick *Use your own OAuth credentials* → paste the ID and secret.
- In the scope list pick **Gmail API v1 → `.../auth/gmail.readonly`**.
- *Authorise APIs* → sign in → *Exchange authorisation code for tokens*.
- Copy the **refresh token**.

**5. Vercel → Settings → Environment Variables**

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from step 3 |
| `GOOGLE_CLIENT_SECRET` | from step 3 |
| `GMAIL_REFRESH_TOKEN` | from step 4 |
| `GMAIL_QUERY` | optional — default `label:office newer_than:7d` |
| `GMAIL_KEEP` | optional — default `10` |
| `GMAIL_OWNER` | optional — only if `MLN_USERS` has several people |

`CRON_SECRET`, `MLN_USERS`, `FB_API_KEY` and `FB_PROJECT` are already set.

**6. Decide what counts as work mail**

`GMAIL_QUERY` is an ordinary Gmail search, so whatever works in Gmail's search
box works here. The default expects a label called `office` — make one in Gmail
and add a filter that applies it. Pointing this at your whole inbox would turn
every newsletter into a card and a Telegram message, which is why it starts
narrow.

Useful forms:

    label:office newer_than:7d
    from:(boss@company.com OR hr@company.com)
    label:office is:unread
    to:me -category:promotions newer_than:3d

**7. Schedule it**

Add this to the same scheduler that pings `send-reminders`:

    https://<your-site>/api/gmail-sync?key=<CRON_SECRET>

Every 15 minutes matches the reminders. Hourly is plenty for mail.

## Checking it

Append `&dry=1` to read Gmail and report what *would* happen without writing a
card or sending anything. The reply says how many matched, how many are new,
and how many would be dropped.

The first real run fills the category **without** sending Telegram messages, so
importing ten old emails does not produce ten pings. Notifications start with
the next email that arrives.

## When it stops working

`Google refused the refresh token` means the refresh token died. Causes, in
order of likelihood:

- the consent screen is still on **Testing** (7-day tokens) — see step 2;
- you changed your Google account password, which revokes tokens holding Gmail
  scopes;
- access was withdrawn at <https://myaccount.google.com/permissions>;
- six months with no use.

Redo step 4 for a new refresh token and update the variable.

## Turning it off

Remove the scheduler ping. To cut access entirely, revoke it at
<https://myaccount.google.com/permissions> — that stops the sync immediately
without touching anything else in the app.
