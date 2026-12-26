# D1 Notes

Privately hosted, single-user notes and receipt archive. Built to replace a hosted notes app with a Cloudflare Worker, Static Assets, D1, and R2.

The installable PWA lives in [`/public`](./public). The native iOS app lives in [`/client`](./client).

Private notes are encrypted in the browser with a hybrid post-quantum scheme (ML-KEM-768 + X25519 + HKDF-SHA256 + AES-256-GCM). D1 stores ciphertext, wrapped keys, sessions, and public snapshots only.

## Features

- Passkey authentication with HttpOnly sessions (no Cloudflare Access)
- First-run setup wizard: instance title, owner display name, date/theme defaults, master PQC keypair, recovery-passphrase wrap, and optional WebAuthn PRF wrap
- Cross-device passkey enrollment with a local QR code and a one-time link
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
- Public notes at `https://notes.example.com/<shortURL>`
- Public collections at `https://<collection>.example.com`

## Local development

```bash
npm install
npx wrangler d1 migrations apply d1-notes --local --config wrangler.jsonc
npm run build:client
npm run dev
```

Open `http://localhost:8787`. Passkeys work on `localhost`. The tracked `wrangler.jsonc` uses placeholder hostnames and a placeholder D1 id so local `wrangler dev` and `npm run build` work without a Cloudflare account.

Vite uses `public/` as the PWA root (`public/index.html`, `public/src`, manifest, icons, and service worker). The production client build still writes to `dist/client` for Wrangler Static Assets.

## Tests

```bash
npm run typecheck
npm run build
npm test
```

## Self-hosting on Cloudflare

You need a Cloudflare account with Workers, D1, R2, and a DNS zone you control.

The public repository never stores your real D1 database id, R2 bucket, Worker routes, or domain. Keep those values in gitignored `wrangler.local.jsonc`. `npm run setup` can write that file for you.

### 1. Create D1 and R2

```bash
npx wrangler login
npx wrangler d1 create d1-notes
npx wrangler r2 bucket create d1-notes-attachments
```

`wrangler d1 create` prints a `database_id`. You will paste that id into your local Wrangler config. Use your own database and bucket names if you prefer; keep the Worker bindings named `DB` and `ATTACHMENTS`.

### 2. Write per-deployment Wrangler config

Interactive helper:

```bash
npm run setup
```

The helper asks for Worker name, app hostname, base domain, D1 database name, `database_id`, and R2 bucket name. It writes `wrangler.local.jsonc`. To create the Cloudflare resources in the same step:

```bash
npm run setup -- --create
```

Or copy the example and edit it yourself:

```bash
cp wrangler.jsonc.example wrangler.local.jsonc
```

Fill in:

| Field | What to put |
| --- | --- |
| `name` | Your Worker name |
| `vars.APP_NAME` | Default instance title before first-run setup |
| `vars.APP_HOSTNAME` | App host, for example `notes.example.com` |
| `vars.BASE_DOMAIN` | Parent domain for collection sites, for example `example.com` |
| `vars.IOS_APP_ID` | Optional. Apple app ID `<TEAM_ID>.<BUNDLE_ID>` for native iOS Passkeys. Comma-separated IDs are accepted. Leave empty to skip AASA. |
| `d1_databases[0].database_name` | The name you passed to `wrangler d1 create` |
| `d1_databases[0].database_id` | The id printed by `wrangler d1 create` |
| `r2_buckets[0].bucket_name` | The bucket you passed to `wrangler r2 bucket create` |

Leave bindings as `DB`, `ATTACHMENTS`, and `ASSETS`. Do not commit `wrangler.local.jsonc`.

Existing deployments should copy their current Worker name, D1 `database_id`, R2 bucket, `APP_HOSTNAME`, and `BASE_DOMAIN` into `wrangler.local.jsonc` before the next deploy. The tracked `wrangler.jsonc` is only a public placeholder config.

### 3. Apply migrations

```bash
npm run db:migrate:remote
```

That command uses `wrangler.local.jsonc` and refuses to run if the D1 id is still the placeholder.

### 4. DNS and TLS

In your zone, for example `example.com`:

1. Keep Universal SSL enabled. Cloudflare's free certificate covers `*.example.com`.
2. Create a proxied record for the app host:
   - Type: `CNAME` (or the custom-domain record Wrangler creates)
   - Name: `notes`
   - Target: the Worker / `notes.example.com` custom domain
3. Create a proxied wildcard record for public collections:
   - Type: `CNAME`
   - Name: `*`
   - Target: `notes.example.com` (or `@`, as long as it is proxied)
4. After the first deploy, attach Worker routes/custom domains (kept out of the tracked config so local `wrangler dev` stays on `localhost`):
   - Custom domain: `notes.example.com`
   - Route: `*.example.com/*` on zone `example.com`

### 5. Deploy

```bash
npm run deploy
npx wrangler domains add notes.example.com --config wrangler.local.jsonc
```

Then in the Cloudflare dashboard, add a Worker route `*.example.com/*` for your zone so public collection subdomains reach the same Worker.

Open `https://notes.example.com`, complete first-run setup, and save the downloaded recovery file. If `wrangler domains add` is unavailable in your Wrangler version, attach the app hostname under the Worker’s **Settings → Domains & Routes**.

Already-initialized deployments skip first-run setup automatically. Existing passkeys, notes, and wrapped keys stay in D1.

### 6. Custom domains checklist

| Host | Purpose |
| --- | --- |
| `notes.example.com` | App, API, per-note public links |
| `blog.example.com` | Public collection site when Blog is toggled public |
| `*.example.com` | Other public collections |

## First-run setup

On a brand-new instance the app asks for:

1. Instance title and owner display name
2. Date format, theme, default collection name, and whether public notes are allowed
3. A recovery passphrase, a device label, and the first passkey

Those instance settings are stored in D1 and can be edited later in Settings.

## Add a passkey on another device

Settings → Devices / Passkeys can:

- Rename or delete passkeys (the last remaining passkey cannot be deleted)
- Create a 10-minute, single-use enrollment invite
- Show a QR code generated in the browser, plus a copyable link and manual code

Scan the QR code with a phone, or open the link on another computer. The new device registers a passkey and signs in.

Encryption handoff: the signed-in device wraps the master private key with a random AES-GCM key and stores only that ciphertext on the server. The wrap key is placed in the URL `#fragment`, which browsers never send to the Worker. The new device reads the fragment, unwraps the master key locally, and stores it in IndexedDB. If the fragment is missing, the new device falls back to the recovery passphrase. The Worker never receives the plaintext master key.

## Encryption model

1. The browser generates a master hybrid keypair. The public key is stored in D1. The private key stays in the browser and in a recovery-passphrase wrap.
2. Each collection has a random DEK wrapped to the master public key, plus a collection hybrid keypair whose private key is wrapped with the collection DEK.
3. Owner writes encrypt note JSON with the collection DEK.
4. Bot writes `POST /api/v1/notes` with a write token. The Worker encrypts the inbound Markdown to the collection public key and stores only ciphertext. The Worker sees plaintext only for the duration of that request.
5. Bot reads return ciphertext. Minting a read token in the UI also exports a one-time collection DEK bundle so the bot can decrypt locally.
6. Publishing is explicit: the browser decrypts, then uploads a public Markdown/HTML snapshot. Unpublishing deletes that snapshot.

## Bot client

```bash
export D1_NOTES_URL=https://notes.example.com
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
   - URL: `https://notes.example.com/api/v1/notes`
   - Method: `POST`
   - Headers: `Authorization: Bearer <write token>`, `Content-Type: application/json`
   - JSON: `collection`, `title`, `markdown`, optional `tags`
3. If a file was shared, **Get Contents of URL** again:
   - URL: `https://notes.example.com/api/v1/attachments`
   - Method: `POST`
   - Form fields: `collection`, `file`, optional `noteId`

Mint the write token in Settings. Restrict it to Paper Trail if the Shortcut is only for receipts.

## Environment

| Name | Default | Purpose |
| --- | --- | --- |
| `APP_NAME` | `D1 Notes` | Default instance title and WebAuthn RP name |
| `APP_HOSTNAME` | `notes.example.com` | App and per-note public host |
| `BASE_DOMAIN` | `example.com` | Parent domain for collection subdomains |
| `IOS_APP_ID` | empty | Optional Apple app ID `<TEAM_ID>.<BUNDLE_ID>` used to serve `/.well-known/apple-app-site-association`. Comma-separated IDs are accepted. When unset, that path returns 404. |

Bindings: `DB` (D1), `ATTACHMENTS` (R2), `ASSETS` (Static Assets).

## Native iOS app

The SwiftUI client lives in [`/client`](./client). Open `client/D1Notes.xcodeproj` in Xcode, set your Team ID and Associated Domains, and point the app at any D1 Notes instance. Set Worker `IOS_APP_ID` so `https://<APP_HOSTNAME>/.well-known/apple-app-site-association` is served for that app. See [`client/README.md`](./client/README.md) for signing, Passkeys, enrollment invites, and tests.

## License

MIT. See [LICENSE](LICENSE).
