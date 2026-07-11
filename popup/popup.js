/**
 * TidyTabs - Popup Script
 */

import api from '../shared/browser.js'
import { callLLM } from '../shared/api.js'
import { isInternalUrl } from '../shared/tab-utils.js'
import { readConsent, isConsentValidForSettings } from '../shared/privacy.js'

const sortBtn = document.getElementById('sortBtn');
const ungroupBtn = document.getElementById('ungroupBtn');
const statusEl = document.getElementById('status');
const noApiKeyEl = document.getElementById('noApiKey');
const consentWarningEl = document.getElementById('consentWarning');
const resultEl = document.getElementById('result');
const openSettingsLink = document.getElementById('openSettings');
const consentSettingsLink = document.getElementById('consentSettings');

document.addEventListener('DOMContentLoaded', async () => {
    const settings = await api.storage.local.get(['apiKey', 'apiUrl']);
    const consent = await readConsent(api.storage.local);
    const decision = isConsentValidForSettings(consent, settings);

    if (!settings.apiKey) {
        noApiKeyEl.classList.remove('hidden');
        sortBtn.disabled = true;
        return;
    }

    if (!decision.allowed) {
        consentWarningEl.classList.remove('hidden');
        sortBtn.disabled = true;
    }
});

sortBtn.addEventListener('click', () => sortTabs());
ungroupBtn.addEventListener('click', () => ungroupAllTabs());
openSettingsLink.addEventListener('click', (e) => {
    e.preventDefault();
    api.runtime.openOptionsPage();
});
if (consentSettingsLink) {
    consentSettingsLink.addEventListener('click', (e) => {
        e.preventDefault();
        api.runtime.openOptionsPage();
    });
}

async function sortTabs() {
    try {
        sortBtn.disabled = true;
        resultEl.classList.add('hidden');

        const settings = await api.storage.local.get(['apiKey', 'apiUrl', 'model', 'temperature', 'answerLanguage', 'systemPrompt', 'singleTabPrompt']);
        if (!settings.apiKey) {
            setStatus('error', 'No API key. Open Settings to add one.');
            consentWarningEl.classList.remove('hidden');
            return;
        }

        const consent = await readConsent(api.storage.local);
        const decision = isConsentValidForSettings(consent, settings);
        if (!decision.allowed) {
            setStatus('error', decision.reason);
            consentWarningEl.classList.remove('hidden');
            return;
        }
        consentWarningEl.classList.add('hidden');
        setStatus('loading', 'Analyzing...');

        const tabs = await api.tabs.query({ currentWindow: true });
        const sortableTabs = tabs.filter(tab => {
            if (tab.pinned) return false;
            if (isInternalUrl(tab.url)) return false;
            return true;
        });

        if (sortableTabs.length < 2) {
            setStatus('error', 'At least 2 sortable tabs required.');
            return;
        }

        // Build a lookup of the tab IDs we are sending, so we only reference
        // opener IDs that are actually part of the sortable set.
        const sortableIdSet = new Set(sortableTabs.map(t => t.id));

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

            const openerTabId = (tab.openerTabId !== undefined && sortableIdSet.has(tab.openerTabId)) ? tab.openerTabId : undefined;

            const groupName = tab.groupId !== undefined && tab.groupId !== -1 ? groupMap.get(tab.groupId) : undefined;
            return {
                index,
                id: tab.id,
                title: tab.title || 'Untitled',
                url: hostname,
                openerTabId,
                groupName
            };
        });

        setStatus('loading', 'Categorizing with AI...');
        const groups = await callLLM(settings, tabData);

        setStatus('loading', 'Grouping...');
        await applyTabGroups(sortableTabs, groups);

        setStatus('success', `${groups.length} group${groups.length === 1 ? '' : 's'}`);
        showResult(groups);

    } catch (error) {
        console.error('Sort error:', error && error.message ? error.message : 'unknown error');
        setStatus('error', error && error.message ? error.message : 'Error');
    } finally {
        sortBtn.disabled = false;
    }
}

async function ungroupAllTabs() {
    try {
        ungroupBtn.disabled = true;
        setStatus('loading', 'Ungrouping...');

        const tabs = await api.tabs.query({ currentWindow: true });
        const tabIds = tabs.filter(t => !t.pinned && !isInternalUrl(t.url)).map(t => t.id);

        if (tabIds.length > 0) await api.tabs.ungroup(tabIds);
        setStatus('success', 'Ungrouped');
        resultEl.classList.add('hidden');

    } catch (error) {
        console.error('Ungroup error:', error && error.message ? error.message : 'unknown error');
        setStatus('error', error && error.message ? error.message : 'Error');
    } finally {
        ungroupBtn.disabled = false;
    }
}

async function applyTabGroups(sortableTabs, groups) {
    const allTabIds = sortableTabs.map(t => t.id);
    try { await api.tabs.ungroup(allTabIds); } catch (e) { }

    for (const group of groups) {
        if (!group.tabs || group.tabs.length === 0) continue;
        const tabIds = group.tabs.map(t => t && t.id).filter(id => id !== undefined && id !== null);
        if (tabIds.length === 0) continue;
        // De-duplicate defensively before grouping
        const uniqueIds = [...new Set(tabIds)];

        try {
            const groupId = await api.tabs.group({ tabIds: uniqueIds });
            try { await api.tabGroups.update(groupId, { title: group.name }); } catch (e) { }
        } catch (err) {
            console.error('Group error:', err && err.message ? err.message : 'unknown error');
        }
    }
}

function setStatus(type, message) {
    statusEl.classList.remove('hidden', 'loading', 'success', 'error');
    statusEl.classList.add(type);
    statusEl.textContent = message;
}

function showResult(groups) {
    resultEl.textContent = '';
    for (const g of groups) {
        const div = document.createElement('div');
        div.className = 'group';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'group-name';
        nameSpan.textContent = g.name;
        const countSpan = document.createElement('span');
        countSpan.className = 'group-count';
        countSpan.textContent = `(${g.tabs.length})`;
        div.append(nameSpan, countSpan);
        resultEl.appendChild(div);
    }
    resultEl.classList.remove('hidden');
}