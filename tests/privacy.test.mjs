import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    CONSENT_KEY,
    CONSENT_VERSION,
    isAllowedApiUrl,
    normalizeApiUrl,
    readConsent,
    writeConsent,
    isConsentValidForSettings
} from '../shared/privacy.js'

function makeStorage(initial = {}) {
    const store = { ...initial }
    return {
        get: async (keys) => {
            if (keys === null || keys === undefined) return { ...store }
            if (Array.isArray(keys)) {
                const out = {}
                for (const k of keys) if (k in store) out[k] = store[k]
                return out
            }
            if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {}
            const out = {}
            for (const [k, def] of Object.entries(keys)) out[k] = k in store ? store[k] : def
            return out
        },
        set: async (obj) => { Object.assign(store, obj) },
        _store: store
    }
}

test('isAllowedApiUrl accepts HTTPS any host', () => {
    const r = isAllowedApiUrl('https://openrouter.ai/api/v1')
    assert.equal(r.ok, true)
    assert.equal(r.url.protocol, 'https:')
})

test('isAllowedApiUrl accepts local HTTP hosts only', () => {
    for (const u of ['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/v1']) {
        const r = isAllowedApiUrl(u)
        assert.equal(r.ok, true, `${u} should be allowed`)
    }
})

test('isAllowedApiUrl rejects 0.0.0.0 even on HTTP', () => {
    const r = isAllowedApiUrl('http://0.0.0.0:11434/v1')
    assert.equal(r.ok, false)
    assert.match(r.reason, /0\.0\.0\.0/)
})

test('isAllowedApiUrl rejects remote HTTP', () => {
    const r = isAllowedApiUrl('http://example.com/v1')
    assert.equal(r.ok, false)
    assert.match(r.reason, /HTTPS|local/)
})

test('isAllowedApiUrl rejects embedded credentials', () => {
    for (const u of ['https://user:pass@example.com/v1', 'http://user:pass@localhost:11434/v1']) {
        const r = isAllowedApiUrl(u)
        assert.equal(r.ok, false, `${u} should be rejected`)
        assert.match(r.reason, /credential/i)
    }
})

test('isAllowedApiUrl rejects empty, non-string, and unsupported protocols', () => {
    assert.equal(isAllowedApiUrl('').ok, false)
    assert.equal(isAllowedApiUrl('   ').ok, false)
    assert.equal(isAllowedApiUrl(null).ok, false)
    assert.equal(isAllowedApiUrl(123).ok, false)
    assert.equal(isAllowedApiUrl('file:///etc/passwd').ok, false)
    assert.equal(isAllowedApiUrl('chrome-extension://abc/foo').ok, false)
    assert.equal(isAllowedApiUrl('javascript:void(0)').ok, false)
    assert.equal(isAllowedApiUrl('not a url').ok, false)
})

test('normalizeApiUrl strips trailing slashes and returns "" for invalid', () => {
    assert.equal(normalizeApiUrl('https://example.com/v1/'), 'https://example.com/v1')
    assert.equal(normalizeApiUrl('https://example.com/v1///'), 'https://example.com/v1')
    assert.equal(normalizeApiUrl('http://user:p@x.com/'), '')
    assert.equal(normalizeApiUrl(''), '')
})

test('writeConsent given true with valid URL records given:true', async () => {
    const s = makeStorage()
    const rec = await writeConsent(s, { given: true, apiUrl: 'https://example.com/v1/' })
    assert.equal(rec.given, true)
    assert.equal(rec.version, CONSENT_VERSION)
    assert.equal(rec.apiUrl, 'https://example.com/v1')
    const stored = s._store[CONSENT_KEY]
    assert.equal(stored.given, true)
    assert.equal(stored.apiUrl, 'https://example.com/v1')
})

test('writeConsent given false revokes', async () => {
    const s = makeStorage()
    await writeConsent(s, { given: true, apiUrl: 'https://example.com/v1' })
    await writeConsent(s, { given: false })
    const rec = await readConsent(s)
    assert.equal(rec.given, false)
    assert.equal(rec.apiUrl, null)
})

test('writeConsent given true with INVALID URL does NOT create given:true record', async () => {
    for (const bad of ['', 'not a url', 'http://0.0.0.0/v1', 'http://example.com/v1', 'https://u:p@x.com/v1']) {
        const s = makeStorage()
        const rec = await writeConsent(s, { given: true, apiUrl: bad })
        assert.equal(rec.given, false, `expected revoked for invalid url ${bad}`)
        assert.equal(rec.apiUrl, null)
        const stored = s._store[CONSENT_KEY]
        assert.equal(stored.given, false)
    }
})

test('isConsentValidForSettings blocks when apiUrl missing from settings (popup/background mismatch guard)', async () => {
    const s = makeStorage()
    await writeConsent(s, { given: true, apiUrl: 'https://example.com/v1' })
    const consent = await readConsent(s)

    assert.equal(isConsentValidForSettings(consent, { apiKey: 'k' }).allowed, false,
        'settings without apiUrl must be blocked even when consent is fully valid')

    assert.equal(isConsentValidForSettings(consent, { apiKey: 'k', apiUrl: 'https://example.com/v1' }).allowed, true,
        'settings with matching apiUrl and valid consent must be allowed')
})

test('isConsentValidForSettings mismatches when endpoint changes', async () => {
    const s = makeStorage()
    await writeConsent(s, { given: true, apiUrl: 'https://example.com/v1' })
    const consent = await readConsent(s)
    const d = isConsentValidForSettings(consent, { apiKey: 'k', apiUrl: 'https://other.example.com/v1' })
    assert.equal(d.allowed, false)
    assert.match(d.reason, /endpoint|re-accept|configure/i)
})

test('isConsentValidForSettings blocks revoked consent', () => {
    const d = isConsentValidForSettings({ given: false }, { apiKey: 'k', apiUrl: 'https://example.com/v1' })
    assert.equal(d.allowed, false)
})

test('isConsentValidForSettings treats wrong consent version as not given', async () => {
    const s = makeStorage({ [CONSENT_KEY]: { given: true, version: 999, timestamp: 1, apiUrl: 'https://example.com/v1' } })
    const consent = await readConsent(s)
    assert.equal(consent.given, false)
    assert.equal(isConsentValidForSettings(consent, { apiKey: 'k', apiUrl: 'https://example.com/v1' }).allowed, false)
})