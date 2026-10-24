# Shift Watch

Alerts you when a new volunteer opportunity or shift opens on MyImpactPage
(Better Impact), so you don't have to keep refreshing the page.

Each person connects **their own** MyImpactPage login. That login is stored
encrypted and is only ever used to read that person's own opportunity list.
One person's login is never used to check anything for anyone else.

## Two parts

- `web/` — the page people use. Static HTML/CSS/JS, hosted on Firebase Hosting
  (free). Connect screen, alert feed, opportunity layouts, phone-alert setup.
- `server/` — a small Node app that does the checking. Runs anywhere that stays
  on 24/7 (Hack Club Nest, a small cloud VM, a home machine). Holds the database
  and the encryption key.

## Running the server

```sh
cd server
npm install
npm run keys          # creates server/.env with the encryption + push keys
# edit server/.env: set ALLOWED_ORIGINS to your Firebase site, VAPID_CONTACT to your email
npm start
```

`npm run keys` writes all secrets straight into `server/.env` (git-ignored), so
nothing needs to be pasted anywhere. Changing `BI_ENCRYPTION_KEY` later would
lock out every saved login, so keep that file safe and backed up.

### Server environment (server/.env)

| name | what |
|------|------|
| `BI_ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts saved passwords. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push keys for phone alerts. |
| `VAPID_CONTACT` | `mailto:you@example.com`. |
| `ALLOWED_ORIGINS` | Your site address(es), comma separated. |
| `CHECK_MINUTES` | How often to check (minimum 5). |
| `DB_FILE` | SQLite path (default `./data/app.db`). |

## Hosting the web page

```sh
npm install -g firebase-tools
firebase login
firebase use --add            # pick your Firebase project
# set web/config.js API_BASE to your server's public address
firebase deploy --only hosting
```

## Testing

```sh
cd server && npm test
```

Covers encryption, HTML parsing, the new-opportunity diff, and an end-to-end
flow against a fake MyImpactPage (connect, alert, bad password, delete),
including a check that passwords never reach the database.

## Being a good neighbor

- Checks run no more than every 5 minutes, with a small gap between users and a
  30-minute backoff if the site ever rate-limits.
- Tell your volunteer coordinator this exists before sharing it widely, so a
  burst of checks isn't mistaken for an attack.
- Not affiliated with or endorsed by Better Impact or any organization.
