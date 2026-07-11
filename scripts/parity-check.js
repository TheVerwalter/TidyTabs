#!/usr/bin/env node
/**
 * scripts/parity-check.js
 *
 * Verifies that dist/firefox and dist/chrome contain exactly the same shell of
 * files as the source tree (shared/, popup/, options/, background/, icons/),
 * differing only in the browser-specific manifest.json.
 *
 * Exits non-zero on mismatch. Used by CI to catch build drift.
 */

import fs from 'node:fs';
import path from 'node:path';

const SOURCE_DIRS = ['shared', 'popup', 'options', 'background', 'icons'];
const BROWSERS = ['firefox', 'chrome'];

function walk(dir, base = dir) {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walk(full, base));
        } else {
            out.push(path.relative(base, full));
        }
    }
    return out;
}

function fail(msg) {
    console.error(`parity-check: ${msg}`);
    process.exit(1);
}

let ok = true;

for (const browser of BROWSERS) {
    const bundleDir = path.join('dist', browser);
    if (!fs.existsSync(bundleDir)) {
        fail(`missing ${bundleDir} (run \`npm run build\` first)`);
    }

    // 1. Source file list must equal bundle file list (minus manifest.json)
    const sourceFiles = new Set();
    for (const dir of SOURCE_DIRS) {
        for (const f of walk(dir)) sourceFiles.add(`${dir}/${f}`);
    }
    sourceFiles.add('manifest.json');

    const bundleFiles = new Set(walk(bundleDir));

    for (const f of sourceFiles) {
        if (!bundleFiles.has(f)) {
            console.error(`parity-check: missing in dist/${browser}: ${f}`);
            ok = false;
        }
    }
    for (const f of bundleFiles) {
        if (!sourceFiles.has(f)) {
            console.error(`parity-check: unexpected in dist/${browser}: ${f}`);
            ok = false;
        }
    }

    // 2. Byte-equal contents for every shared source file (not manifest)
    for (const dir of SOURCE_DIRS) {
        const files = walk(dir);
        for (const f of files) {
            const rel = `${dir}/${f}`;
            const src = fs.readFileSync(rel);
            const dst = fs.readFileSync(path.join(bundleDir, rel));
            if (!src.equals(dst)) {
                console.error(`parity-check: content differs for dist/${browser}/${rel}`);
                ok = false;
            }
        }
    }
}

// 3. Manifests match their browser source exactly
for (const browser of BROWSERS) {
    const src = fs.readFileSync(`${browser}/manifest.json`);
    const dst = fs.readFileSync(`dist/${browser}/manifest.json`);
    if (!src.equals(dst)) {
        console.error(`parity-check: manifest differs for dist/${browser}/manifest.json`);
        ok = false;
    }
}

// 4. Both manifests must parse as JSON and share the version
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
for (const browser of BROWSERS) {
    let m;
    try {
        m = JSON.parse(fs.readFileSync(`${browser}/manifest.json`, 'utf8'));
    } catch (e) {
        fail(`${browser}/manifest.json is not valid JSON: ${e.message}`);
    }
    if (m.version !== pkg.version) {
        console.error(`parity-check: ${browser}/manifest.json version (${m.version}) != package.json version (${pkg.version})`);
        ok = false;
    }
    if (m.name !== 'TidyTabs') {
        console.error(`parity-check: ${browser}/manifest.json name is ${m.name}, expected TidyTabs`);
        ok = false;
    }
}

if (!ok) process.exit(1);
console.log('parity-check: OK (source and bundles match)');