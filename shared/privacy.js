/**
 * TidyTabs - Shared privacy helpers
 *
 * Centralised, dependency-free utilities that keep the data-handling rules
 * described in PRIVACY.md enforceable in code:
 *
 *   - isAllowedApiUrl: allow HTTPS endpoints and explicitly local HTTP
 *     endpoints (localhost / 127.0.0.1 / ::1) for Ollama, LM Studio, etc.
 *     Reject insecure remote HTTP, URLs carrying user/password credentials,
 *     and malformed URLs.
 *   - consent helpers: read/write the explicit, opt-in consent record the
 *     options page records before any API-backed sorting or automatic sorting
 *     is allowed to transmit data.
 *
 * No secrets, keys, tab content or telemetry is handled here.
 */

const CONSENT_KEY = 'privacyConsent'
const CONSENT_VERSION = 1

const LOCAL_HOSTS = new Set([
    'localhost',
    '127.0.0.1',
    '::1'
])

/**
 * Validate a user-configured OpenAI-compatible API endpoint URL.
 *
 * Rules:
 *   - Must be a parseable URL with an explicit origin.
 *   - https: is always allowed (any host).
 *   - http: is allowed ONLY for explicitly local hosts (localhost, 127.0.0.1,
 *     ::1) so users can point TidyTabs at local Ollama / LM Studio servers.
 *     Insecure remote HTTP is rejected. 0.0.0.0 is intentionally NOT treated
 *     as a safe local endpoint because it binds to every interface and is not
 *     an origin-local address.
 *   - URLs carrying embedded username/password credentials are rejected, so a
 *     key or password is never silently placed in the URL.
 *   - Everything else (file:, chrome-extension:, moz-extension:, about:,
 *     javascript:, data:, blobs, relative URLs, ...) is rejected.
 *
 * Returns { ok: true, url: URL } on success, { ok: false, reason: string } on
 * failure. The reason is an actionable, user-facing string that must NOT
 * contain the API key or any secret.
 */
function isAllowedApiUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
        return { ok: false, reason: 'API URL is empty.' }
    }

    const trimmed = rawUrl.trim()
    if (trimmed.length === 0) {
        return { ok: false, reason: 'API URL is empty.' }
    }

    let url
    try {
        url = new URL(trimmed)
    } catch (_e) {
        return { ok: false, reason: 'API URL is not a valid URL.' }
    }

    if (!url.protocol || !url.host || url.protocol === ':') {
        return { ok: false, reason: 'API URL is not a valid URL.' }
    }

    // Reject URLs that embed credentials (user:pass@host). A secret must never
    // live in the URL where it can be logged or leaked.
    if (url.username !== '' || url.password !== '') {
        return { ok: false, reason: 'API URLs must not contain embedded username or password credentials.' }
    }

    if (url.protocol === 'https:') {
        return { ok: true, url }
    }

    if (url.protocol === 'http:') {
        // url.hostname keeps brackets for IPv6 literals (e.g. "[::1]"); strip
        // them so "::1" matches LOCAL_HOSTS.
        const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
        if (LOCAL_HOSTS.has(host)) {
            return { ok: true, url }
        }
        return {
            ok: false,
            reason: 'Remote HTTP endpoints are not allowed. Use HTTPS, or a local host (localhost, 127.0.0.1, ::1). 0.0.0.0 is not accepted.'
        }
    }

    return {
        ok: false,
        reason: `API URLs with protocol "${url.protocol}" are not allowed. Use https: (or local http:).`
    }
}

/**
 * Returns the URL string with no trailing slash, so it can be combined with
 * "/chat/completions" and serialised consistently. Empty/invalid input
 * returns an empty string.
 */
function normalizeApiUrl(rawUrl) {
    const result = isAllowedApiUrl(rawUrl)
    if (!result.ok) return ''
    return result.url.href.replace(/\/+$/, '')
}

/**
 * Read the consent record from local storage. Returns a plain object:
 *   { given: boolean, version: number|null, timestamp: number|null,
 *     apiUrl: string|null }
 * Missing/invalid data is treated as "not given".
 */
async function readConsent(storageArea) {
    const stored = await storageArea.get([CONSENT_KEY])
    const record = stored[CONSENT_KEY]
    if (!record || typeof record !== 'object') {
        return { given: false, version: null, timestamp: null, apiUrl: null }
    }
    return {
        given: record.given === true && record.version === CONSENT_VERSION,
        version: typeof record.version === 'number' ? record.version : null,
        timestamp: typeof record.timestamp === 'number' ? record.timestamp : null,
        apiUrl: typeof record.apiUrl === 'string' ? record.apiUrl : null
    }
}

/**
 * Persist the consent decision. Passing { given: true, apiUrl } records the
 * exact endpoint the user agreed to. Passing { given: false } revokes.
 */
async function writeConsent(storageArea, decision) {
    if (!decision || decision.given !== true) {
        const revoked = { given: false, version: CONSENT_VERSION, timestamp: Date.now(), apiUrl: null }
        await storageArea.set({ [CONSENT_KEY]: revoked })
        return revoked
    }

    const normalized = normalizeApiUrl(decision.apiUrl)
    if (!normalized) {
        const revoked = { given: false, version: CONSENT_VERSION, timestamp: Date.now(), apiUrl: null }
        await storageArea.set({ [CONSENT_KEY]: revoked })
        return revoked
    }

    const record = {
        given: true,
        version: CONSENT_VERSION,
        timestamp: Date.now(),
        apiUrl: normalized
    }
    await storageArea.set({ [CONSENT_KEY]: record })
    return record
}

/**
 * Decide whether the extension may transmit to the API right now, given the
 * supplied settings object (must include the configured `apiUrl`).
 *
 * Consent is considered valid only when ALL are true:
 *   - a consent record exists and `given` is true at the current version
 *   - the recorded apiUrl matches the configured apiUrl (after normalisation
 *     and ignoring trailing slashes). Changing the endpoint therefore forces
 *     the user to re-consent before any new transmissions happen.
 *
 * Returns { allowed: boolean, reason: string } where `reason` is an empty
 * string when allowed, and an actionable (secret-free) message otherwise.
 */
function isConsentValidForSettings(consent, settings) {
    if (!consent || !consent.given) {
        return {
            allowed: false,
            reason: 'Privacy consent required before sorting. Open Settings to review and accept.'
        }
    }

    const configured = normalizeApiUrl(settings && settings.apiUrl)
    if (!configured) {
        return { allowed: false, reason: 'Configure a valid API URL in Settings.' }
    }

    const recorded = normalizeApiUrl(consent.apiUrl)
    if (recorded !== configured) {
        return {
            allowed: false,
            reason: 'API endpoint changed. Open Settings to review and re-accept before sorting.'
        }
    }

    return { allowed: true, reason: '' }
}

export {
    CONSENT_KEY,
    CONSENT_VERSION,
    isAllowedApiUrl,
    normalizeApiUrl,
    readConsent,
    writeConsent,
    isConsentValidForSettings
}