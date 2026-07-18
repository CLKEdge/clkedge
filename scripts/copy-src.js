// Pulls the current CLKEdge.html + proxy.js from the development folder
// into app/ for packaging. The dev files stay the source of truth — run
// this (or `npm run dist`, which runs it automatically) after any change.
//
// Two packaging-only patches are applied to the COPY of proxy.js (the
// original file is never touched):
//  1. The personal Anthropic API key is stripped — a distributed app must
//     not ship someone's private key. App users set ANTHROPIC_KEY as an
//     environment variable if they want the AI Chart Analyzer; everything
//     else works without it.
//  2. The EADDRINUSE handler's process.exit(1) is guarded so a port clash
//     can't kill the whole desktop app when the proxy runs in-process.
const fs = require('fs');
const path = require('path');

const SRC = 'C:/Users/lande/OneDrive/Desktop/CLKEdge';
const DEST = path.join(__dirname, '..', 'app');
fs.mkdirSync(DEST, { recursive: true });

// Dashboard HTML — copied as-is.
fs.copyFileSync(path.join(SRC, 'CLKEdge.html'), path.join(DEST, 'CLKEdge.html'));

// Proxy — copied with the two patches above.
let proxy = fs.readFileSync(path.join(SRC, 'proxy.js'), 'utf8');

const keyPattern = /const ANTHROPIC_KEY = process\.env\.ANTHROPIC_KEY \|\| '[^']*';/;
if (!keyPattern.test(proxy)) {
  throw new Error('ANTHROPIC_KEY line not found in proxy.js — packaging aborted so a key is never shipped by accident.');
}
proxy = proxy.replace(keyPattern, "const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY || '';");
// Placeholder text like "sk-ant-..." in comments is fine — only a real
// key shape (long base64-ish tail) aborts the build.
if (/sk-ant-[A-Za-z0-9_-]{20,}/.test(proxy)) {
  throw new Error('A real sk-ant- key still appears in the packaged proxy.js — packaging aborted.');
}

if (!proxy.includes('process.exit(1);')) {
  throw new Error('process.exit(1) not found in proxy.js — the embed guard patch no longer applies; update copy-src.js.');
}
proxy = proxy.replace('process.exit(1);', 'if (!process.versions.electron) process.exit(1);');

fs.writeFileSync(path.join(DEST, 'proxy.js'), proxy);
console.log('Synced CLKEdge.html and proxy.js into app/ (key stripped, exit guarded).');
