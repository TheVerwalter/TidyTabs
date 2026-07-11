# TidyTabs Privacy Notice

_This document is the basis for Firefox/Chrome Web Store submissions. It is
written to be truthful and verifiable against the source code. The author does
not claim legal certifications that cannot be supported._

## Summary

TidyTabs organizes your browser tabs by sending a short, derived summary of
each tab to a Large Language Model (LLM) API **that you configure**. The
extension developer does **not** run a server, backend, database, analytics,
advertising, or any third-party tracker. Nothing leaves your browser until you
explicitly consent, and it only ever goes to the API endpoint you entered.

## Data stored locally on your device

All of the following are stored only in your browser's extension local storage
(on the device where you install TidyTabs):

- Your **API key** (for your chosen provider).
- Your **API URL**, **model**, **temperature**, and **answer language**.
- Your **custom prompts** (full categorization and single-tab) if you edited them.
- The **"Automatically sort new tabs"** toggle.
- A **privacy consent record** (a versioned boolean, a timestamp, and the API
  URL it applies to).
- Short-lived session state used to rate-limit auto-sorting (pending tab IDs,
  last API call timestamp).

None of this is ever sent anywhere by the extension developer. It is removed
when you uninstall the extension or clear the extension's storage.

## Data transmitted

TidyTabs transmits data **only** to **your configured API endpoint**, and
**only** when a sort is triggered. There are two flows:

### 1. Manual "Sort" (popup button or "Sort now" keyboard shortcut)

When you click **Sort** in the popup or trigger the **Sort now** command, the
extension builds a list of the sortable (non-pinned, non-internal) tabs in the
current window and sends, per tab:

- the tab **ID** (a browser-internal integer, not stable across sessions),
- the tab **title** (as the browser reports it),
- the tab **hostname/domain** (derived from the URL; the full URL is **never**
  sent),
- optionally the opener tab ID and current group name when available.

Your **API key** is sent in the `Authorization: Bearer <API key>` header to
that endpoint. It is used to authenticate the request and never appears in
request URLs, prompts, logs, or error messages surfaced by the extension. Any
provider error text is sanitized so the configured key cannot be echoed into
the UI or logs.

### 2. Automatic single-tab sorting (when enabled)

When **Automatically sort new tabs** is enabled, each new non-internal tab is
classified once after it finishes loading. For each such tab the extension
sends:

- the tab **ID**,
- the tab **title**,
- the tab **hostname/domain** (full URL is never sent),
- a list of existing group names in that window (for matching).

The same `Authorization` header with your API key is sent to your endpoint.

## What is never sent

- Full page URLs (only the hostname/domain).
- Page body/DOM content (the extension never reads page text).
- Cookies, tokens, local storage, or credentials from websites.
- Browsing history.
- Your API key is never sent anywhere except to your configured API endpoint,
  as a request header.
- No telemetry, no analytics, no crash reporting, no advertising IDs.

## Consent

TidyTabs **will not transmit** until you review the disclosure on the Options
page, check the consent box, and **Save**. This applies to both manual sorting
and automatic sorting.

- **Existing users** (upgrading) start with no consent record and will be
  blocked from transmitting until they review and accept. Settings import
  preserves your API key/URL/model, but consent must be explicitly re-given.
- The consent record is bound to the **exact API URL** you accepted. If you
  change the API URL, you must re-accept before any new requests are made.

## URL validation

To protect your API key from being silently sent over insecure transports,
TidyTabs validates your API URL:

- HTTPS endpoints (any host) are allowed.
- HTTP endpoints are allowed **only** for explicitly local hosts:
  `localhost`, `127.0.0.1`, `::1` (for Ollama / LM Studio / local servers).
- URLs containing embedded username or password credentials are rejected.
- Insecure remote HTTP and unsupported protocols are rejected / blocked.

## Retention and third-party providers

TidyTabs does not retain transmitted data. Retention is governed by **your
chosen API provider's** privacy policy. Possible providers include, but are not
limited to:

- **OpenRouter** (`https://openrouter.ai/api/v1`) — see OpenRouter's privacy
  policy. Many of its upstream model providers have their own policies.
- Any **OpenAI-compatible** provider you configure.
- A **local** server such as Ollama or LM Studio, in which case the data stays
  on your machine.

Because endpoint and model are user-controlled, the specific data handling and
retention depend on that provider. TidyTabs cannot guarantee a provider's
behavior beyond the (HTTPS / local-only) transport rules above. Review your
provider's policy before entering an API key.

## Deletion

To remove all TidyTabs data from your device:

1. Uninstall the extension (Settings > Add-ons / Extensions > Remove), or
2. Clear the extension's storage via your browser's developer tools.

This removes every setting listed under "Data stored locally on your device."
Any data already transmitted to, or retained by, your chosen API provider must
be deleted according to that provider's process — TidyTabs cannot reach into
third-party services.

## Permissions and why they are required

- `tabs`: read titles/URLs to build the tab summary, and to move/group tabs.
- `tabGroups`: create, query, and update tab groups.
- `storage`: save your settings and consent record locally.
- `notifications`: optional, lightweight status feedback (e.g. "tabs
  organized", or a prompt to open Settings) when sorting is triggered via a
  keyboard shortcut without the popup open.
- host permission `<all_urls>`: **required** because the API endpoint is fully
  user-configured. A user may point TidyTabs at any OpenAI-compatible HTTPS
  endpoint (OpenRouter, your employer's gateway, a self-hosted proxy, etc.),
  or a local HTTP server for Ollama/LM Studio. The extension cannot know the
  destination at build time, so a broad host permission is necessary to make the
  request cross-origin. TidyTabs makes requests only to your configured API
  URL; it does not read or inject into page content.

The extension **does not** request `history`, `cookies`, `webNavigation`,
`content_scripts`, content blocking, or any permission not listed above.

## Changes to this notice

Material changes will be reflected in this file and in the in-product
disclosure on the Options page. The consent version is tracked so existing
users are prompted to re-accept after a material change.

## Contact

Open an issue at the project's source repository. TidyTabs is an open-source
project by **BigFabe / Fabi**; it is not affiliated with OpenRouter, OpenAI,
Google, Anthropic, Ollama, LM Studio, the Mozilla Foundation, or browser AI
vendors.