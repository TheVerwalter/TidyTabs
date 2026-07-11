/**
 * TidyTabs - Background Script
 */

import api from '../shared/browser.js'
import { callLLM, classifySingleTab } from '../shared/api.js'
import { isInternalUrl } from '../shared/tab-utils.js'
import { readConsent, isConsentValidForSettings } from '../shared/privacy.js'

const sessionStore = api.storage.session || api.storage.local
const pendingTabsCache = new Map();
let pendingTabsLoaded = false;
const RATE_LIMIT_MS = 1000;

const CONSENT_REQUIRED_KEYS = ['apiKey', 'apiUrl', 'model', 'temperature', 'answerLanguage', 'systemPrompt', 'singleTabPrompt']
const ALL_SETTINGS_KEYS = [...CONSENT_REQUIRED_KEYS, 'autoSortNewTabs']

async function getPendingTabs() {
    if (!pendingTabsLoaded) {
        const { pendingTabs = {} } = await sessionStore.get('pendingTabs');
        for (const [id, ts] of Object.entries(pendingTabs)) {
            pendingTabsCache.set(Number(id), ts);
        }
        pendingTabsLoaded = true;
    }
    return pendingTabsCache;
}

async function savePendingTabs(map) {
    const data = {};
    for (const [id, ts] of map.entries()) {
        data[String(id)] = ts;
    }
    await sessionStore.set({ pendingTabs: data });
}

async function addPendingTab(tabId) {
    const map = await getPendingTabs();
    map.set(tabId, Date.now());
    await savePendingTabs(map);
}

async function removePendingTab(tabId) {
    const map = await getPendingTabs();
    map.delete(tabId);
    await savePendingTabs(map);
}

async function getLastApiCall() {
    const { lastApiCall = 0 } = await sessionStore.get('lastApiCall');
    return lastApiCall;
}

async function setLastApiCall(value) {
    await sessionStore.set({ lastApiCall: value });
}

/**
 * Load the full settings plus the current consent record, and decide whether
 * the extension is allowed to transmit to the API right now. Returns
 * { allowed, settings, consent, reason }. `reason` is a secret-free,
 * user-facing string (never includes the API key).
 */
async function getSettingsAndConsent(keys) {
    const settings = await api.storage.local.get(keys || CONSENT_REQUIRED_KEYS)
    const consent = await readConsent(api.storage.local)
    const decision = isConsentValidForSettings(consent, settings)
    return { allowed: decision.allowed, settings, consent, reason: decision.reason }
}

api.commands.onCommand.addListener(async (command) => {
    if (command === 'sort-tabs-now') {
        await sortTabsQuick();
    }
});

api.tabs.onCreated.addListener(async (tab) => {
    if (!tab.windowId) return;

    const { allowed, settings } = await getSettingsAndConsent(ALL_SETTINGS_KEYS)
    if (!settings.autoSortNewTabs) return;
    if (!allowed) return;

    if (tab.url && !isInternalUrl(tab.url)) {
        await sortSingleTab(tab.id);
    } else {
        await addPendingTab(tab.id);
    }
});

api.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    const pendingTabs = await getPendingTabs();
    if (!pendingTabs.has(tabId)) return;

    if (changeInfo.status === 'complete' && tab.url) {
        if (!isInternalUrl(tab.url)) {
            await sortSingleTab(tabId);
        }
        await removePendingTab(tabId);
    }
});

api.tabs.onRemoved.addListener(async (tabId) => {
    await removePendingTab(tabId);
});

async function sortTabsQuick() {
    try {
        const { allowed, settings, reason } = await getSettingsAndConsent();

        if (!settings.apiKey && !allowed) {
            showNotification('API key missing', 'Open Settings to add your API key and accept the privacy notice.');
            api.runtime.openOptionsPage();
            return;
        }

        if (!settings.apiKey) {
            showNotification('API key missing', 'Open Settings to add your API key.');
            api.runtime.openOptionsPage();
            return;
        }

        if (!allowed) {
            showNotification('Consent required', reason || 'Open Settings to review and accept before sorting.');
            api.runtime.openOptionsPage();
            return;
        }

        const tabs = await api.tabs.query({ currentWindow: true });
        const sortableTabs = tabs.filter(tab => {
            if (tab.pinned) return false;
            if (isInternalUrl(tab.url)) return false;
            return true;
        });

        if (sortableTabs.length < 2) return;

        // Map tab IDs to their new index in the sortable list
        const tabIdMap = new Set(sortableTabs.map(t => t.id));

        // Fetch existing groups
        const groupMap = new Map();
        try {
            const groups = await api.tabGroups.query({ windowId: api.windows.WINDOW_ID_CURRENT });
            for (const g of groups) {
                groupMap.set(g.id, g.title || '');
            }
        } catch (e) { }

        const tabData = sortableTabs.map((tab, index) => {
            let hostname = 'unknown';
            try { hostname = new URL(tab.url).hostname; } catch (e) { }

            // Only keep the opener id if it is part of the same sortable set
            const openerId = (tab.openerTabId !== undefined && tabIdMap.has(tab.openerTabId)) ? tab.openerTabId : undefined;

            const groupName = tab.groupId !== undefined && tab.groupId !== -1 ? groupMap.get(tab.groupId) : undefined;

            return {
                index,
                id: tab.id,
                title: tab.title || 'Untitled',
                url: hostname,
                openerTabId: openerId,
                groupName
            };
        });

        const groups = await callLLM(settings, tabData);

        // Ungroup first
        const allTabIds = sortableTabs.map(t => t.id);
        try { await api.tabs.ungroup(allTabIds); } catch (e) { }

        // Create groups
        for (const group of groups) {
            if (!group.tabs || group.tabs.length === 0) continue;
            const tabIds = group.tabs.map(t => t && t.id).filter(id => id !== undefined && id !== null);
            if (tabIds.length === 0) continue;
            // De-duplicate, just in case the validation ever relaxes
            const uniqueIds = [...new Set(tabIds)];

            try {
                const groupId = await api.tabs.group({ tabIds: uniqueIds });
                try { await api.tabGroups.update(groupId, { title: group.name }); } catch (e) { }
            } catch (e) { }
        }

        showNotification('Tabs organized', `${groups.length} group${groups.length === 1 ? '' : 's'} created.`);

    } catch (error) {
        // Never log the API key. error.message comes from our own code and
        // never contains the key.
        console.error('Sort error:', error && error.message ? error.message : 'unknown error');
    }
}

async function sortSingleTab(tabId) {
    try {
        const now = Date.now();
        const lastApiCall = await getLastApiCall();
        if (now - lastApiCall < RATE_LIMIT_MS) {
            setTimeout(() => sortSingleTab(tabId), RATE_LIMIT_MS - (now - lastApiCall));
            return;
        }

        const { allowed, settings, reason } = await getSettingsAndConsent();
        if (!settings.apiKey) return;
        if (!allowed) {
            // Do not silently transmit; abort auto-sort until consent is fixed.
            console.error('Auto-sort blocked:', reason || 'consent required');
            return;
        }

        const tab = await api.tabs.get(tabId);
        if (isInternalUrl(tab.url)) return;

        const allGroups = await api.tabGroups.query({ windowId: tab.windowId });

        const existingGroups = allGroups.map(g => g.title || '').filter(Boolean);

        let hostname = 'unknown';
        try { hostname = new URL(tab.url).hostname; } catch (e) { }

        await setLastApiCall(Date.now());
        const result = await classifySingleTab(settings, tabId, tab.title, hostname, existingGroups);

        const groupName = result && typeof result.groupName === 'string' ? result.groupName.trim() : '';
        if (!groupName) return;

        const existingGroup = allGroups.find(g => g.title === groupName);

        if (existingGroup) {
            try { await api.tabs.group({ tabIds: [tabId], groupId: existingGroup.id }); } catch (e) { }
        } else {
            try {
                const groupId = await api.tabs.group({ tabIds: [tabId] });
                try { await api.tabGroups.update(groupId, { title: groupName }); } catch (e) { }
            } catch (e) { }
        }

    } catch (error) {
        console.error('Single tab sort error:', error && error.message ? error.message : 'unknown error');
    }
}

function showNotification(title, message) {
    try {
        api.notifications.create({
            type: 'basic',
            iconUrl: api.runtime.getURL('icons/icon-48.png'),
            title: title || 'TidyTabs',
            message: message || ''
        });
    } catch (_e) {
        // notifications may be disabled or unsupported; never fatal
    }
}