#!/usr/bin/env node
// Version consistency gate: index.js VERSION == package.json == version.json.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (f) => readFileSync(join(root, f), 'utf8');
const fails = [];
const ok = (name, cond, detail = '') => { if (!cond) fails.push(`${name}${detail ? ` — ${detail}` : ''}`); };

const src = read('index.js');
const m = src.match(/const VERSION = "([^"]+)"/);
ok('index.js has a VERSION constant', Boolean(m));
const srcVersion = m ? m[1] : null;
const pkg = JSON.parse(read('package.json'));
const vjson = JSON.parse(read('version.json'));

ok('package.json version matches source', pkg.version === srcVersion, `${pkg.version} vs ${srcVersion}`);
ok('version.json version matches source', vjson.version === srcVersion, `${vjson.version} vs ${srcVersion}`);
ok('version.json has a date', Boolean(vjson.date));
ok('version.json has notes', Boolean(vjson.notes));
ok('changelog mentions the current version', new RegExp(`^## \\[?${srcVersion.replace(/\./g, '\\.')}\\]?`, 'm').test(read('CHANGELOG.md')), srcVersion);

const imgs = [...read('README.md').matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((x) => x[1]);
for (const img of imgs) {
  try { readFileSync(join(root, img)); } catch { ok(`README image exists: ${img}`, false, 'missing'); }
}

if (fails.length) { console.error('FAIL:\n' + fails.map((f) => ' - ' + f).join('\n')); process.exit(1); }
console.log(`verify: version ${srcVersion} consistent, ${imgs.length} README image(s) present`);
