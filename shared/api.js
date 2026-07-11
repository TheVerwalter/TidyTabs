/**
 * Shared LLM API functions
 *
 * Security/data notes:
 *   - Outgoing requests go ONLY to URLs validated by shared/privacy.js
 *     (HTTPS or explicitly local HTTP). Insecure remote HTTP is rejected.
 *   - The API key is sent only as an Authorization header to the chosen
 *     endpoint. It is never put in error messages, logs, or response bodies.
 *   - Model responses are validated before use: structure, types, and that
 *     returned tab IDs belong to the tabs we sent (prevents malformed output,
 *     duplicates, or fabricated IDs from causing bad grouping).
 */

import { isAllowedApiUrl, normalizeApiUrl } from './privacy.js'

const DEFAULT_SYSTEM_PROMPT = `You are a browser tab organizer. Your goal: clarity.

Input format per line: ID: "TITLE" (DOMAIN) [Opener: #ID] [Current group: NAME]

Grouping rules:
1.  **Build clusters:** Create 2-6 groups. Combine tabs that are related by topic or by their "opener" (source tab).
2.  **Naming:**
    -   Maximum 12 characters.
    -   Optional: Start with a fitting emoji (for example "🛒 Shopping").
    -   Prefer existing group names when a tab fits well there.
3.  **Handle leftovers:**
    -   Avoid groups with only 1 tab ("orphans").
    -   If a tab does not fit anywhere, leave it ungrouped (or put it into a group like "Misc").
4.  **Priority:** Topic/context > domain. (Example: a YouTube video about React belongs in "Dev", not "Video").

Answer in [[language]].`

const DEFAULT_SINGLE_TAB_PROMPT = `You categorize ONE new tab into existing groups.

Existing groups:
{groupsList}

New tab:
ID: {tabId}: "{title}" ({hostname})

Rules:
1. If the tab clearly fits an existing group → return that exact group name
2. If no group fits → create a new group name (max 12 characters, optional emoji)
3. Topic > domain (for example a YouTube tutorial about React → "Dev", not "Video")
4. Return only the group name
5. Answer in [[language]].`

const DEFAULT_API_URL = 'https://openrouter.ai/api/v1'
const DEFAULT_MODEL = 'google/gemini-2.5-flash-lite'

const RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
        groups: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    name: { type: 'string' },
                    tabIndices: { type: 'array', items: { type: 'integer' } }
                },
                required: ['name', 'tabIndices'],
                additionalProperties: false
            }
        }
    },
    required: ['groups'],
    additionalProperties: false
}

const SINGLE_TAB_SCHEMA = {
    type: 'object',
    properties: {
        groupName: { type: 'string', description: 'Existing group name or new name' }
    },
    required: ['groupName'],
    additionalProperties: false
}

const MAX_GROUP_NAME_LENGTH = 12

function applyLanguagePlaceholder(prompt, answerLanguage) {
    const language = answerLanguage || 'English'

    if (prompt.includes('[[language]]')) {
        return prompt.replaceAll('[[language]]', language)
    }

    return `${prompt}\n\nAnswer in ${language}.`
}

function clampTemperature(value, fallback) {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(2, Math.max(0, parsed))
}

/**
 * Sanitise a group name returned by the model into a safe, bounded label:
 *  - collapse it to a trimmed string
 *  - strip control characters and line breaks
 *  - cap the length
 *  - return '' (meaning "leave ungrouped") if it ends up empty
 *
 * Used both for multi-tab groups and for single-tab classification.
 */
function sanitizeGroupName(rawName) {
    if (typeof rawName !== 'string') return ''
    const cleaned = rawName
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return Array.from(cleaned).slice(0, MAX_GROUP_NAME_LENGTH).join('')
}

function redactSecret(text, secret) {
    if (typeof text !== 'string' || text.length === 0) return ''
    if (typeof secret !== 'string' || secret.length === 0) return text
    return text.split(secret).join('[redacted]')
}

/**
 * Build the endpoint URL safely. Validates the configured URL and appends
 * "/chat/completions" exactly once. Returns null if the URL is not allowed.
 */
function buildChatUrl(rawApiUrl) {
    const check = isAllowedApiUrl(rawApiUrl)
    if (!check.ok) return null
    const base = normalizeApiUrl(rawApiUrl)
    return `${base}/chat/completions`
}

async function readErrorBody(response) {
    try {
        const data = await response.json()
        const msg = data && data.error && data.error.message
        if (typeof msg === 'string' && msg.length > 0 && msg.length < 500) {
            return msg
        }
    } catch (_e) {
        // body wasn't JSON or was unreadable
    }
    return ''
}

async function executeChatRequest(settings, payload) {
    const url = buildChatUrl(settings.apiUrl || DEFAULT_API_URL)
    if (!url) {
        throw new Error('API URL is not allowed. Use HTTPS, or a local host (localhost, 127.0.0.1, ::1).')
    }

    if (!settings.apiKey || typeof settings.apiKey !== 'string' || settings.apiKey.length === 0) {
        throw new Error('API key is missing. Add it in Settings.')
    }

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify(payload)
    })

    if (!response.ok) {
        const detail = await readErrorBody(response)
        const safeDetail = redactSecret(detail, settings.apiKey)
        throw new Error(safeDetail ? `API error ${response.status}: ${safeDetail}` : `API error ${response.status}`)
    }

    const data = await response.json()
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
    if (typeof content !== 'string' || content.length === 0) {
        throw new Error('No response from model.')
    }

    let parsed
    try {
        parsed = JSON.parse(content)
    } catch (_e) {
        throw new Error('Model did not return valid JSON.')
    }

    return parsed
}

/**
 * Validate and map the multi-tab grouping response into the list of
 * { name, tabs } objects the caller applies.
 *
 * Rules enforced:
 *   - `parsed.groups` must be an array
 *   - each item.name must become a non-empty sanitised string (else skipped)
 *   - each item.tabIndices must be an array of finite integers
 *   - only IDs that were actually sent are kept
 *   - a tab may appear in only one group (first occurrence wins; later
 *     duplicates are dropped)
 *   - empty groups are dropped from the result
 */
function buildGroupsFromResponse(parsed, tabData) {
    if (!parsed || !Array.isArray(parsed.groups)) {
        throw new Error('Model response is missing the "groups" array.')
    }

    const validIds = new Set(tabData.map(t => t.id))
    const used = new Set()
    const result = []

    for (const group of parsed.groups) {
        if (!group || typeof group !== 'object') continue

        const name = sanitizeGroupName(group.name)
        if (!name) continue

        const indices = Array.isArray(group.tabIndices) ? group.tabIndices : []
        const tabs = []
        for (const raw of indices) {
            if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) continue
            if (!validIds.has(raw)) continue
            if (used.has(raw)) continue
            used.add(raw)
            const tab = tabData.find(t => t.id === raw)
            if (tab) tabs.push(tab)
        }

        if (tabs.length === 0) continue

        result.push({ name, tabs })
    }

    return result
}

async function callLLM(settings, tabData) {
    const model = settings.model || DEFAULT_MODEL
    const temperature = clampTemperature(settings.temperature, 0.3)
    const answerLanguage = settings.answerLanguage || 'English'
    const systemPrompt = applyLanguagePlaceholder(settings.systemPrompt || DEFAULT_SYSTEM_PROMPT, answerLanguage)

    const tabList = tabData.map(t => {
        // 1. Clean URL (hostname only saves tokens and is clearer)
        let domain = t.url
        try {
            domain = new URL(t.url).hostname.replace('www.', '')
        } catch (e) {
            // If it is an internal URL (for example chrome://)
        }

        // 2. IMPORTANT: Use t.id instead of t.index for stability
        let entry = `${t.id}: "${t.title}" (${domain})`

        // 3. Use opener ID (not index)
        if (t.openerTabId !== undefined) {
            entry += ` [Opener: #${t.openerTabId}]`
        }

        if (t.groupName) {
            entry += ` [Current group: ${t.groupName}]`
        }

        return entry
    }).join('\n')

    const parsed = await executeChatRequest(settings, {
        model,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `Categorize:\n${tabList}` }
        ],
        response_format: {
            type: 'json_schema',
            json_schema: { name: 'tab_groups', strict: true, schema: RESPONSE_SCHEMA }
        },
        temperature
    })

    return buildGroupsFromResponse(parsed, tabData)
}

async function classifySingleTab(settings, tabId, title, hostname, existingGroups) {
    const model = settings.model || DEFAULT_MODEL
    const temperature = clampTemperature(settings.temperature, 0.2)
    const answerLanguage = settings.answerLanguage || 'English'

    const groupsList = existingGroups.map(g => `- "${g}"`).join('\n') || '(No groups yet)'

    const formattedPrompt = applyLanguagePlaceholder(settings.singleTabPrompt || DEFAULT_SINGLE_TAB_PROMPT, answerLanguage)
        .replace('{groupsList}', groupsList)
        .replace('{tabId}', tabId)
        .replace('{title}', title)
        .replace('{hostname}', hostname)

    const parsed = await executeChatRequest(settings, {
        model,
        messages: [
            { role: 'system', content: formattedPrompt },
            { role: 'user', content: `Categorize tab ${tabId}` }
        ],
        response_format: {
            type: 'json_schema',
            json_schema: { name: 'single_tab_group', strict: true, schema: SINGLE_TAB_SCHEMA }
        },
        temperature
    })

    if (!parsed || typeof parsed !== 'object') {
        throw new Error('Model response was not a valid object.')
    }

    const groupName = sanitizeGroupName(parsed.groupName)
    return { groupName }
}

export { callLLM, classifySingleTab, sanitizeGroupName, buildGroupsFromResponse }