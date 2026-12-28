# D1 Notes for iOS

Native SwiftUI client for a D1 Notes instance. Notes and attachments use the same hybrid post-quantum wire format as the PWA in `/public`, so a vault unlocked on the phone can read notes written in the browser and the other way around.

## Prerequisites

- macOS with Xcode 16 or later (iOS 18 SDK or later)
- An Apple Developer Team ID for device installs and Passkeys
- A running D1 Notes Worker, for example `https://notes.example.com`

The project is generated from `project.yml`. If `D1Notes.xcodeproj` is missing:

```bash
brew install xcodegen
cd client
xcodegen generate
```

## Open and run

1. Open `client/D1Notes.xcodeproj` in Xcode.
2. Select the **D1Notes** target → **Signing & Capabilities**.
3. Choose your Team. Leave the bundle ID as `me.mclarty.d1notes` or change it to one you own.
4. Pick an iPhone or iPad simulator, or a signed device, and run.

On first launch, set the server URL to your instance. The default placeholder is `https://notes.example.com`.

## Passkeys and Associated Domains

Native Passkeys require the app to be associated with the same relying-party host the Worker uses (`APP_HOSTNAME`).

1. In the Apple Developer portal, enable **Associated Domains** for the App ID.
2. Set Worker var `IOS_APP_ID` to `<TEAM_ID>.<BUNDLE_ID>` (comma-separated IDs are accepted). The Worker then serves `GET /.well-known/apple-app-site-association` and `GET /apple-app-site-association` as:

```json
{
  "webcredentials": {
    "apps": ["TEAMID.me.mclarty.d1notes"]
  },
  "applinks": {
    "apps": [],
    "details": [
      {
        "appID": "TEAMID.me.mclarty.d1notes",
        "paths": ["/enroll", "/enroll/*"]
      }
    ]
  }
}
```

When `IOS_APP_ID` is unset or empty, those paths return 404. Keep the value in gitignored `wrangler.local.jsonc`; do not commit a personal Team ID.
3. Point `D1Notes/D1Notes.entitlements` at your host (`webcredentials:<APP_HOSTNAME>` and `applinks:<APP_HOSTNAME>`). The tracked file keeps the `notes.example.com` placeholder. For OTA builds, set repository variable or secret `IOS_ASSOCIATED_DOMAIN` to your host; the **iOS OTA** workflow injects that domain before archive.
4. The Worker already derives `rpID` and origin from the request host. Sign in from the app against that same host.

Passkeys on the simulator work for `localhost` only when the Worker RP ID is `localhost`. Production hosts need a real device or a properly associated domain.

## First-run setup and cross-device enrollment

- A brand-new instance shows the same first-run wizard as the PWA: instance title, display name, date/theme defaults, recovery passphrase, and the first passkey.
- After setup, **Settings → Devices / Passkeys** can add a passkey on this device or create a 10-minute enrollment invite with a QR code, link, and manual code.
- On a new device, paste the invite link (including the `#k=` fragment) or open it if Associated Domains are configured. The app registers a passkey, unwraps the master key locally, and stores it in the Keychain.
- If the fragment is missing, the app falls back to the recovery passphrase.

The Worker never receives the plaintext master key.

## Feature parity

The app covers passkey sign-in, recovery unlock, collections, notes, a live rich Markdown editor, tags, search, pagination, pull-to-refresh on the collections and notes lists, silent foreground refresh when the app becomes active, encrypted attachments from Photos or Files, public sharing, Markdown copy / Share Sheet / AirPrint, API tokens, instance settings, and enrollment invites.

Collection delete is not exposed because the Worker API does not provide it.

## Tests

```bash
cd client
xcodebuild test -scheme D1Notes -destination 'platform=iOS Simulator,name=iPhone 16' -quiet
```

`D1NotesTests` decrypts fixtures produced by the PWA WebCrypto helpers, including collection DEK wraps, recovery-passphrase wraps, enrollment blobs, and KEM note envelopes, covers the live Markdown highlighter and GFM table parser, checks API token row revoke/revoked presentation, and checks that failed pull-to-refresh or silent refresh keeps already-loaded notes, the active search/tag filter, and any unsaved editor buffer. `D1NotesUITests` launches with `-UITesting` and checks compact iPhone drilldown, canceling notes search without losing the back button or sidebar access, the single live Markdown editor with no Edit/Preview tabs, rendered Markdown tables, saving note edits, Settings collections/passkeys/API tokens, notes-list swipe actions that mirror the note view, and pull-to-refresh that keeps drilldown, tag filters, and swipe actions working.

## Publishing

Archive in Xcode and distribute with TestFlight, or publish a signed IPA with the **iOS OTA** GitHub Actions workflow. Do not commit signing certificates, provisioning profiles, or API tokens.

The workflow runs on `macos-latest` for `workflow_dispatch` and for pushes to `main` that change `client/**`. If the signing or OTA secrets are missing, the job exits successfully and prints which secrets are absent. That keeps forks of this public repo from failing.

Set these repository secrets:

| Secret | Purpose |
| --- | --- |
| `APPLE_CERT_P12_BASE64` | Base64-encoded Apple Development or Ad Hoc `.p12` |
| `APPLE_CERT_PASSWORD` | Password for that `.p12` |
| `APPLE_PROVISION_PROFILE_BASE64` | Base64-encoded `.mobileprovision` |
| `APPLE_TEAM_ID` | 10-character Team ID. Optional if the profile contains `TeamIdentifier` |
| `OTA_URL` | OTA server origin |
| `OTA_PUBLISH_TOKEN` | Bearer token for the OTA HTTP Publish API |
| `IOS_ASSOCIATED_DOMAIN` | Optional. App host for Associated Domains, for example `notes.example.com`. May also be set as a repository variable. When present, the workflow writes `webcredentials:` and `applinks:` for that host into `D1Notes.entitlements` before archive. |

Encode the signing files on macOS:

```bash
base64 -i Certificates.p12 | gh secret set APPLE_CERT_P12_BASE64
base64 -i D1Notes.mobileprovision | gh secret set APPLE_PROVISION_PROFILE_BASE64
gh secret set APPLE_CERT_PASSWORD
gh secret set APPLE_TEAM_ID
gh secret set OTA_URL
gh secret set OTA_PUBLISH_TOKEN
gh variable set IOS_ASSOCIATED_DOMAIN
```

`gh secret set` reads the secret value from stdin when you omit the value. Dispatch **iOS OTA** with optional build notes, or push a `client/**` change to `main`. The workflow prints the install page URL in the Actions summary.
