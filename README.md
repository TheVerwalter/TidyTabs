# TidyTabs

TidyTabs is a Firefox and Chrome extension that uses a Large Language Model
(LLM) to automatically categorize and organize your open tabs into tab
groups — inspired by the Arc Browser tab experience. The LLM endpoint and
model are **yours to choose**: OpenRouter, any OpenAI-compatible API, or a
local server such as Ollama / LM Studio.

> **Status:** open source (MIT licensed), ready for side-loading/CI. Not
> published to any browser store yet — install manually (see below) or build
> from source.

## Features

- **One-click sorting** of the current window's tabs into AI-suggested groups.
- **Ungroup** to clear all groups at once.
- **Automatic sorting** for new tabs as they load (optional).
- **Keyboard shortcut** to sort without opening the popup (`Alt+S` opens the
  popup; the "Sort now" command sorts immediately).
- **Fully configurable**: API URL, model, temperature, answer language, and
  both the full-categorization and single-tab prompts.
- **Bring your own model**: default OpenRouter `google/gemini-2.5-flash-lite`,
  or any OpenAI-compatible HTTPS endpoint, or a local HTTP server for Ollama /
  LM Studio.
- **Privacy-first consent gating**: nothing is sent until you review the
  disclosure on the Options page and accept; changing the API URL requires
  re-accept.
- **No backend, no analytics, no ads.** The extension developer does not run a
  server or collect any data. See [PRIVACY.md](./PRIVACY.md).

## Privacy

TidyTabs sends, per sortable tab, only the **tab title**, **hostname/domain**
(not the full URL), and a browser-internal **tab ID** to **your configured API
endpoint**. Your **API key** is sent only as an `Authorization` header to that
same endpoint. Full page URLs, page body/DOM content, cookies, and history are never
sent. All settings are stored locally in your browser.

- Consent is required before any API-backed sorting (manual or automatic).
- Only HTTPS (any host) and local HTTP (`localhost`, `127.0.0.1`, `::1`)
  endpoints are accepted — your key is never sent over insecure remote HTTP.
- The retention and handling of anything sent is governed by **your chosen
  provider's** privacy policy.

See [PRIVACY.md](./PRIVACY.md) for the full, store-submission-ready notice.

## Setup

1. Open TidyTabs Settings (click the toolbar icon, then **Settings**, or via
   your browser's add-ons/extension management page > TidyTabs > Options).
2. Review the **Privacy & data disclosure** card at the top.
3. Enter your:
   - **API Key** from your provider.
   - **API URL** (default OpenRouter; `http://localhost:11434/v1` for Ollama;
     `http://localhost:1234/v1` for LM Studio; or any OpenAI-compatible HTTPS
     endpoint).
   - **Model** (default `google/gemini-2.5-flash-lite` for OpenRouter; for
     Ollama use e.g. `llama3.1`, for LM Studio the model id shown in the
     server tab).
4. Check the **consent box** and click **Save**.
5. Sort using the popup button, the keyboard shortcut, or enable
   **Automatically sort new tabs**.

### OpenRouter (default)

```
API URL:  https://openrouter.ai/api/v1
Model:    google/gemini-2.5-flash-lite
API Key:  <your OpenRouter key>
```

### Generic OpenAI-compatible API

```
API URL:  https://your-provider.example.com/v1
Model:    <model id understood by your provider>
API Key:  <your key>
```

### Local Ollama

Start Ollama with the OpenAI-compatible server (`ollama serve`), then:

```
API URL:  http://localhost:11434/v1
Model:    llama3.1
API Key:  <any non-empty string; Ollama ignores it>
```

### Local LM Studio

Enable the local server in LM Studio, then:

```
API URL:  http://localhost:1234/v1
Model:    <the model id shown in LM Studio's server tab>
API Key:  <any non-empty string; LM Studio ignores it>
```

## Manual installation

### Firefox

1. Build or fetch the Firefox bundle (see [Packaging](#packaging)).
2. Go to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select the built
   `dist/firefox/manifest.json`. Temporary add-ons installed this way are
   removed when Firefox restarts.

### Chrome / Edge / Brave

1. Build the Chrome bundle first (`npm run build:chrome`), or fetch it (see
   [Packaging](#packaging)).
2. Go to `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the built `dist/chrome` directory.

## Development, build, and packaging

Requires Node.js 20+ and `zip` on the PATH.

```bash
# Install dev dependencies (web-ext, used for Firefox linting in CI/dev)
npm install

# Build both extension bundles into dist/
npm run build

# Clean build outputs
npm run clean

# Lint the Firefox bundle with Mozilla web-ext
npm run lint:firefox

# Package both browsers into versioned ZIPs in the repo root
npm run package

# Package a single browser
npm run package:firefox
npm run package:chrome
```

Build outputs (`dist/`), packaged bundle ZIPs, and web-ext artifacts are
build-only and are never committed to the repository (see `.gitignore`).

### Packaging

`npm run package` builds `dist/` from source first, then produces reproducible,
deterministic ZIP bundles:

- `tidytabs-firefox-10.0.0.zip`
- `tidytabs-chrome-10.0.0.zip`

The version is read from `package.json`. Each ZIP archives the contents of the
matching `dist/<browser>/` directory (with `manifest.json` at the archive
root). Determinism is achieved by sorting entries recursively, stripping file
metadata, and using a fixed timestamp for every entry, so rebuilding from the
same source produces byte-identical archives. Source-only archives are not
produced by this script; release source tarballs should be created from the
git tag (e.g. `git archive`).

## Permissions

| Permission | Why it's needed |
|---|---|
| `tabs` | Read tab titles/URLs to build the summary sent to the LLM, and to move/group tabs. |
| `tabGroups` | Create, query, and update tab groups (the core feature). |
| `storage` | Save your settings and consent record locally. |
| `notifications` | Lightweight status feedback when sorting is triggered by a keyboard shortcut without the popup. |
| `<all_urls>` (host) | The API endpoint is fully user-configured (OpenRouter, third-party gateways, or a local server). The extension cannot know the destination at build time, so a broad host permission is required to make cross-origin requests. TidyTabs only ever calls **your configured API URL**; it does not read or inject into page content. |

## Project structure

```
.
|-- background/
|   `-- background.js          # Event-driven service worker / background script
|-- popup/
|   |-- popup.html
|   |-- popup.css
|   `-- popup.js              # "Sort" / "Ungroup" UI
|-- options/
|   |-- options.html          # Settings + consent disclosure
|   `-- options.js            # Settings, consent, URL validation
|-- shared/
|   |-- api.js                # LLM call + structured-output validation
|   |-- browser.js           # browser/chrome API shim
|   |-- privacy.js           # Consent helpers + API URL validation
|   `-- tab-utils.js          # isInternalUrl helper
|-- chrome/
|   `-- manifest.json
|-- firefox/
|   `-- manifest.json
|-- icons/                    # 16/32/48/128 px PNGs
|-- .github/
|   `-- workflows/
|       `-- ci.yml            # Build, lint, parity, package checks
|-- package.json
|-- PRIVACY.md
|-- LICENSE
`-- README.md
```

## License

MIT (c) 2026 BigFabe / Fabi. See [LICENSE](./LICENSE).