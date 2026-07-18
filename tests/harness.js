// Shared test harness — every test file slices real functions straight out
// of CLKEdge.html (the actual shipped source, not a reimplementation) and
// runs them in a Node `vm` sandbox. This is the same technique used to
// verify every fix during development; bundling it here means future
// changes get checked automatically instead of the proof being rederived
// by hand each time.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The dev source is the source of truth (app/CLKEdge.html is just a synced
// packaging copy — see scripts/copy-src.js). Override with
// CLKEDGE_SOURCE=<path> if the layout ever changes.
const SOURCE_PATH = process.env.CLKEDGE_SOURCE
  || 'C:/Users/lande/OneDrive/Desktop/CLKEdge/CLKEdge.html';

function loadSource() {
  const html = fs.readFileSync(SOURCE_PATH, 'utf8');
  const match = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/);
  if (!match) throw new Error(`Could not find the main <script> block in ${SOURCE_PATH}`);
  return match[1];
}

// Extracts src.slice(indexOf(a), indexOf(b, from-a)) — throws with a clear
// message if either marker has gone stale (renamed/moved), so a broken test
// fails loudly with "why" instead of a confusing downstream ReferenceError.
function makeSlicer(src) {
  return function slice(startMarker, endMarker) {
    const s = src.indexOf(startMarker);
    if (s < 0) throw new Error(`slice(): start marker not found — CLKEdge.html changed shape: ${JSON.stringify(startMarker)}`);
    const e = src.indexOf(endMarker, s);
    if (e < 0) throw new Error(`slice(): end marker not found after start — CLKEdge.html changed shape: ${JSON.stringify(endMarker)}`);
    return src.slice(s, e);
  };
}

// Runs `pieces` (an array of source fragments, or a single string) in a
// fresh vm context seeded with `sandboxExtras`. Returns the sandbox so the
// caller can invoke whatever functions/read whatever values it just defined.
// NOTE: top-level `const`/`let` in the sliced source are NOT exposed as
// sandbox properties (a vm quirk) — use vm.runInContext('NAME', sandbox) to
// read one, or pass `exposeConsts: ['NAME', ...]` to get them auto-attached.
function runSlice(pieces, sandboxExtras = {}, exposeConsts = []) {
  const src = Array.isArray(pieces) ? pieces.join('\n\n') : pieces;
  const sandbox = { console, Date, Math, Set, Array, JSON, Object, Number, Promise, ...sandboxExtras };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  for (const name of exposeConsts) sandbox[name] = vm.runInContext(name, sandbox);
  return sandbox;
}

// ── Minimal assertion collector ──────────────────────────────────────
class Suite {
  constructor(name) {
    this.name = name;
    this.results = [];
  }
  check(name, cond, detail) {
    this.results.push({ name, pass: !!cond, detail: cond ? '' : (detail ?? '') });
  }
  get passed() { return this.results.filter(r => r.pass).length; }
  get failed() { return this.results.filter(r => !r.pass).length; }
  print() {
    for (const r of this.results) {
      console.log(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : '\n        -> ' + r.detail}`);
    }
  }
}

module.exports = { SOURCE_PATH, loadSource, makeSlicer, runSlice, Suite };
