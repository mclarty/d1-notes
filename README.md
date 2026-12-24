# D1 Notes

Privately hosted, single-user notes and receipt archive. Built to replace Craft with a Cloudflare Worker, Static Assets, D1, and R2.

Private notes are encrypted in the browser with a hybrid post-quantum scheme (ML-KEM-768 + X25519 + HKDF-SHA256 + AES-256-GCM). D1 stores ciphertext, wrapped keys, sessions, and public snapshots only.

## Features

- Passkey authentication with HttpOnly sessions (no Cloudflare Access)
- First-run setup: master PQC keypair, recovery-passphrase wrap, optional WebAuthn PRF wrap
- Collections, tags, live GFM Markdown editor, attachments in R2
- YYYY-MM-DD dates by default, with a Settings option for locale short dates
- Editor Created/Updated timestamps in relative time, with ISO 8601 hover titles
- Compact last-modified pills on each note in the list (`now`, `2m`, `3h`, `5d`, `6w`, `3mo`, `1y`)
- Debounced autosave with a quiet save indicator, IndexedDB draft backup, and offline write queue
- Mobile drilldown: collections and tags, then the notes list, then a full-view editor, with a back button and swipe-right to return
- Tag filters toggle off when the active tag is tapped again; on mobile the notes list also shows a tag chip with a clear button
- Pop-out editor windows for a single note, synced across windows
- Export menu: copy a note as Markdown (`# Title` is added unless the body already starts with that heading) or open a print preview pop-out
- PWA with IndexedDB offline cache and client-side search
- Desktop/Android `share_target`, plus an iOS Shortcut guide
- Scoped bot API (`read` / `write`) with SHA-256 token hashes
- Public notes at `https://notes.mclarty.me/<shortURL>`
- Public collections at `https://<collection>.mclarty.me`

## Local development

```bash
npm install
npx wrangler d1 migrations apply d1-notes --local
npm run build:client
npx wrangler dev
```

Open `http://localhost:8787`. Passkeys work on `localhost`.

## Tests

```bash
npm run typecheck
npm run build
npm test
```

## Cloudflare deployment

You need a Cloudflare account with the `mclarty.me` zone, Workers, D1, and R2.

### 1. Create D1 and R2

```bash
npx wrangler login
npx wrangler d1 create d1-notes
npx wrangler r2 bucket create d1-notes-attachments
```

Copy the D1 `database_id` into `wrangler.jsonc`.

### 2. Apply migrations

```bash
npx wrangler d1 migrations apply d1-notes --remote
```

### 3. DNS and TLS

In the `mclarty.me` zone:

1. Keep Universal SSL enabled. Cloudflare's free certificate covers `*.mclarty.me`.
2. Create a proxied record for the app host:
   - Type: `CNAME` (or the custom-domain record Wrangler creates)
   - Name: `notes`
   - Target: the Worker / `notes.mclarty.me` custom domain
3. Create a proxied wildcard record for public collections:
   - Type: `CNAME`
   - Name: `*`
   - Target: `notes.mclarty.me` (or `@`, as long as it is proxied)
4. After the first deploy, attach Worker routes/custom domains (kept out of `wrangler.jsonc` so local `wrangler dev` stays on `localhost`):
   - Custom domain: `notes.mclarty.me`
   - Route: `*.mclarty.me/*` on zone `mclarty.me`

`APP_HOSTNAME` defaults to `notes.mclarty.me`. `BASE_DOMAIN` defaults to `mclarty.me`.

### 4. Deploy

```bash
npm run deploy
npx wrangler domains add notes.mclarty.me
```

Then in the Cloudflare dashboard, add a Worker route `*.mclarty.me/*` for zone `mclarty.me` so public collection subdomains reach the same Worker.

Open `https://notes.mclarty.me`, complete first-run setup, and save the downloaded recovery file. If `wrangler domains add` is unavailable in your Wrangler version, attach `notes.mclarty.me` under the Worker’s **Settings → Domains & Routes**.

### 5. Custom domains checklist

| Host | Purpose |
| --- | --- |
| `notes.mclarty.me` | App, API, per-note public links |
| `blog.mclarty.me` | Public collection site when Blog is toggled public |
| `*.mclarty.me` | Other public collections |

## Encryption model

1. The browser generates a master hybrid keypair. The public key is stored in D1. The private key stays in the browser and in a recovery-passphrase wrap.
2. Each collection has a random DEK wrapped to the master public key, plus a collection hybrid keypair whose private key is wrapped with the collection DEK.
3. Owner writes encrypt note JSON with the collection DEK.
4. Bot writes `POST /api/v1/notes` with a write token. The Worker encrypts the inbound Markdown to the collection public key and stores only ciphertext. The Worker sees plaintext only for the duration of that request.
5. Bot reads return ciphertext. Minting a read token in the UI also exports a one-time collection DEK bundle so the bot can decrypt locally.
6. Publishing is explicit: the browser decrypts, then uploads a public Markdown/HTML snapshot. Unpublishing deletes that snapshot.

## Bot client

```bash
export D1_NOTES_URL=https://notes.mclarty.me
export D1_NOTES_TOKEN=d1n_...

npx tsx scripts/bot-client.ts write --collection paper-trail --title "Coffee" --markdown "Receipt photo notes" --tag receipt
npx tsx scripts/bot-client.ts collections
D1_NOTES_KEY_BUNDLE='{"collectionDeks":{"COLLECTION_ID":"BASE64URL_DEK"},"collectionSecrets":{"COLLECTION_ID":"BASE64URL_COLLECTION_SK"}}' \
  npx tsx scripts/bot-client.ts read --collection paper-trail
```

Read tokens return envelopes. Owner-created notes use `kind: "dek"` and decrypt with the collection DEK. Bot-created notes use `kind: "kem"` and decrypt with the collection secret key.

## iOS Share Sheet Setup

iOS Safari does not support the Web Share Target API. Create a 3-action Shortcut:

1. **Receive** Shortcut Input from the Share Sheet (text, URLs, files). Name the shortcut **Save to D1 Notes** and enable **Show in Share Sheet**.
2. **Get Contents of URL**
   - URL: `https://notes.mclarty.me/api/v1/notes`
   - Method: `POST`
   - Headers: `Authorization: Bearer <write token>`, `Content-Type: application/json`
   - JSON: `collection`, `title`, `markdown`, optional `tags`
3. If a file was shared, **Get Contents of URL** again:
   - URL: `https://notes.mclarty.me/api/v1/attachments`
   - Method: `POST`
   - Form fields: `collection`, `file`, optional `noteId`

Mint the write token in Settings. Restrict it to Paper Trail if the Shortcut is only for receipts.

## Environment

| Name | Default | Purpose |
| --- | --- | --- |
| `APP_HOSTNAME` | `notes.mclarty.me` | App and per-note public host |
| `BASE_DOMAIN` | `mclarty.me` | Parent domain for collection subdomains |

Bindings: `DB` (D1), `ATTACHMENTS` (R2), `ASSETS` (Static Assets).
