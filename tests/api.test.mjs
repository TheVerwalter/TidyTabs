import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeGroupName, buildGroupsFromResponse } from '../shared/api.js'

const MAX = 12

test('sanitizeGroupName returns "" for non-string', () => {
    assert.equal(sanitizeGroupName(undefined), '')
    assert.equal(sanitizeGroupName(null), '')
    assert.equal(sanitizeGroupName(123), '')
    assert.equal(sanitizeGroupName({}), '')
})

test('sanitizeGroupName trims and collapses whitespace', () => {
    assert.equal(sanitizeGroupName('   Dev   '), 'Dev')
    assert.equal(sanitizeGroupName('a\t\tb  c'), 'a b c')
})

test('sanitizeGroupName strips C0/C1 control characters', () => {
    assert.equal(sanitizeGroupName('a\u0000b\u007Fc'), 'a b c')
    assert.equal(sanitizeGroupName('a\u0086b\u0092c'), 'a b c')
})

test('sanitizeGroupName truncates by Unicode code points, not UTF-16 code units', () => {
    const emoji = '🛒'
    assert.equal(emoji.length, 2, 'precondition: emoji is a surrogate pair')
    const ascii = 'Shopping!!'
    const out = sanitizeGroupName(emoji + ascii)
    assert.equal(out, '🛒Shopping!!', 'first 12 code points kept')
    const overlong = emoji.repeat(20)
    const truncated = sanitizeGroupName(overlong)
    const points = Array.from(overlong)
    assert.equal(Array.from(truncated).length, MAX)
    assert.deepEqual(Array.from(truncated), points.slice(0, MAX),
        'truncated result must be an exact code-point slice, no split surrogate')
    assert.ok(!/[\uD800-\uDBFF]/.test(truncated.slice(-1)) === true || Array.from(truncated).length === MAX)
})

test('sanitizeGroupName truncates high-codepoint emoji without splitting pairs', () => {
    const astral = '🦄'.repeat(20)
    const out = sanitizeGroupName(astral)
    assert.equal(Array.from(out).length, MAX)
    assert.equal([...out].every(c => c.codePointAt(0) > 0xFFFF), true, 'all kept chars are astral')
})

test('sanitizeGroupName empty result for blank', () => {
    assert.equal(sanitizeGroupName('     '), '')
    assert.equal(sanitizeGroupName('\u0000\u0000'), '')
})

test('buildGroupsFromResponse maps valid groups and tabs', () => {
    const tabData = [{ id: 1, title: 'a' }, { id: 2, title: 'b' }, { id: 3, title: 'c' }]
    const parsed = { groups: [{ name: 'Dev', tabIndices: [1, 2] }, { name: 'Misc', tabIndices: [3] }] }
    const out = buildGroupsFromResponse(parsed, tabData)
    assert.equal(out.length, 2)
    assert.equal(out[0].name, 'Dev')
    assert.equal(out[0].tabs.length, 2)
    assert.equal(out[0].tabs[0].id, 1)
    assert.equal(out[1].name, 'Misc')
})

test('buildGroupsFromResponse skips groups with empty/sanitized-away names', () => {
    const tabData = [{ id: 1 }, { id: 2 }]
    const parsed = { groups: [{ name: '   ', tabIndices: [1] }, { name: 'Dev', tabIndices: [2] }] }
    const out = buildGroupsFromResponse(parsed, tabData)
    assert.equal(out.length, 1)
    assert.equal(out[0].name, 'Dev')
})

test('buildGroupsFromResponse drops fabricated/invalid ids and empty groups', () => {
    const tabData = [{ id: 1 }, { id: 2 }]
    const parsed = { groups: [
        { name: 'A', tabIndices: [1, 999, 'x', 2.5] },
        { name: 'Empty', tabIndices: [999] }
    ] }
    const out = buildGroupsFromResponse(parsed, tabData)
    assert.equal(out.length, 1)
    assert.equal(out[0].name, 'A')
    assert.equal(out[0].tabs.length, 1)
    assert.equal(out[0].tabs[0].id, 1)
})

test('buildGroupsFromResponse deduplicates ids first-wins across groups', () => {
    const tabData = [{ id: 1 }, { id: 2 }, { id: 3 }]
    const parsed = { groups: [
        { name: 'First', tabIndices: [1, 2] },
        { name: 'Second', tabIndices: [2, 3] }
    ] }
    const out = buildGroupsFromResponse(parsed, tabData)
    assert.equal(out.length, 2)
    assert.equal(out[0].name, 'First')
    assert.equal(out[0].tabs.map(t => t.id).join(','), '1,2')
    assert.equal(out[1].name, 'Second')
    assert.equal(out[1].tabs.map(t => t.id).join(','), '3')
})

test('buildGroupsResponse throws when groups array missing', () => {
    const tabData = [{ id: 1 }]
    assert.throws(() => buildGroupsFromResponse({}, tabData), /groups/)
    assert.throws(() => buildGroupsFromResponse({ groups: 'no' }, tabData), /groups/)
})

test('buildGroupsFromResponse sanitizes group names (code-point truncation applied to model output)', () => {
    const tabData = [{ id: 1 }]
    const longName = '🛒' + 'x'.repeat(20)
    const parsed = { groups: [{ name: longName, tabIndices: [1] }] }
    const out = buildGroupsFromResponse(parsed, tabData)
    assert.equal(out.length, 1)
    assert.equal(Array.from(out[0].name).length, MAX)
})