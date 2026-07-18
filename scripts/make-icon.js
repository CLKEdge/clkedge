// Generates the CLKEdge logo mark — a dark rounded tile (matching the app's
// own header/card gradient) with a broken ring ("C" for CLK) and a sharp
// shard bursting through the gap, blue-to-green gradient (the app's accent
// and "gain" colors) — reads as both a clock face and a breakout/edge arrow.
// Rendered by direct pixel math (no image deps) at 256px, then written as
// build/icon.ico. Also exported as a small PNG for inline use next to the
// text wordmark in the sidebar/titlebar.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function renderMark(S) {
  const px = new Float64Array(S * S * 4); // linear-ish RGBA accumulator, 0-255 scale

  function blend(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= S || y >= S || a <= 0) return;
    const i = (y * S + x) * 4;
    const na = Math.min(1, a);
    px[i]     = r * na + px[i]     * (1 - na);
    px[i + 1] = g * na + px[i + 1] * (1 - na);
    px[i + 2] = b * na + px[i + 2] * (1 - na);
    px[i + 3] = Math.min(255, a * 255 + px[i + 3] * (1 - na));
  }

  const R = Math.round(S * 0.203); // corner radius, matches the app's --r-scaled card corners
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let inside = true;
      const cx = x < R ? R : x >= S - R ? S - R - 1 : x;
      const cy = y < R ? R : y >= S - R ? S - R - 1 : y;
      if ((x < R || x >= S - R) && (y < R || y >= S - R)) {
        const dx = x - cx, dy = y - cy;
        inside = dx * dx + dy * dy <= R * R;
      }
      if (!inside) continue;
      const t = y / S; // vertical gradient, same stops as header/hero-banner
      const r0 = 13, g0 = 20, b0 = 36;   // #0d1424
      const r1 = 13, g1 = 13, b1 = 13;   // #0d0d0d
      blend(x, y, r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t, 1);
    }
  }
  // Faint radial glow behind the mark, echoing header::before
  {
    const gx = S * 0.5, gy = S * 0.42, gr = S * 0.46;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - gx, y - gy) / gr;
      if (d < 1) blend(x, y, 37, 99, 235, (1 - d) * 0.22);
    }
  }

  const cx = S / 2, cy = S / 2;
  const rOut = S * 0.335, rIn = S * 0.335 - S * 0.086; // ring outer/inner radius (stroke width)

  // Angle convention: 0deg = +x (right), positive = counter-clockwise (up is +90deg),
  // matching standard math orientation with y flipped for screen coords.
  const angleOf = (dx, dy) => { let a = Math.atan2(-dy, dx) * 180 / Math.PI; if (a < 0) a += 360; return a; };
  const gapCenter = 50, gapHalf = 34; // gap faces up-right, where the shard bursts through
  const inGap = a => {
    let d = Math.abs(a - gapCenter);
    if (d > 180) d = 360 - d;
    return d < gapHalf;
  };

  // Ring — soft-edged (antialiased) annulus, skipping the gap wedge, color
  // fades from steel-blue at the base to bright accent-blue near the gap.
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x - cx, dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d < rIn - 2 || d > rOut + 2) continue;
      const a = angleOf(dx, dy);
      if (inGap(a)) continue;
      // antialias the inner/outer stroke edges
      let cov = 1;
      if (d < rIn + 1.5) cov *= Math.max(0, (d - (rIn - 1.5)) / 3);
      if (d > rOut - 1.5) cov *= Math.max(0, ((rOut + 1.5) - d) / 3);
      // fade the wedge boundary edges too
      let distToGapEdge = Math.min(Math.abs(a - (gapCenter - gapHalf)), Math.abs(a - (gapCenter + gapHalf)));
      if (distToGapEdge > 180) distToGapEdge = 360 - distToGapEdge;
      if (distToGapEdge < 3) cov *= distToGapEdge / 3;
      // color: cooler/dimmer opposite the gap, brighter near it
      let angDist = Math.abs(a - gapCenter); if (angDist > 180) angDist = 360 - angDist;
      const nearness = 1 - Math.min(1, angDist / 180); // 1 near gap, 0 opposite
      const r = 96  + (56  - 96)  * (1 - nearness);
      const g = 165 + (129 - 165) * (1 - nearness);
      const bch = 250 + (247 - 250) * (1 - nearness);
      blend(x, y, r, g, bch, cov * 0.95);
    }
  }

  // Shard — the ring's missing wedge, continued outward to a point. Sharing
  // rIn/rOut and the exact gap angles with the ring means it fuses with the
  // ring ends seamlessly (no dark seam) rather than floating separately.
  // Gradient: accent blue at the base (fused with the ring) to bright green
  // (the app's "gain" color) at the tip.
  const tipR = rOut + S * 0.15;
  const aLeft = (gapCenter - gapHalf) * Math.PI / 180;
  const aRight = (gapCenter + gapHalf) * Math.PI / 180;
  const aCenter = gapCenter * Math.PI / 180;
  const pt = (r, a) => [cx + Math.cos(a) * r, cy - Math.sin(a) * r];
  const poly = [pt(rIn, aLeft), pt(rOut, aLeft), pt(tipR, aCenter), pt(rOut, aRight), pt(rIn, aRight)];

  function inConvex(px_, py_, pts) {
    let sgn = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx_, by_] = pts[(i + 1) % pts.length];
      const cross = (bx_ - ax) * (py_ - ay) - (by_ - ay) * (px_ - ax);
      if (cross !== 0) {
        const s = cross > 0 ? 1 : -1;
        if (sgn === 0) sgn = s;
        else if (sgn !== s) return false;
      }
    }
    return true;
  }
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  const minX = Math.max(0, Math.floor(Math.min(...xs) - 3));
  const maxX = Math.min(S - 1, Math.ceil(Math.max(...xs) + 3));
  const minY = Math.max(0, Math.floor(Math.min(...ys) - 3));
  const maxY = Math.min(S - 1, Math.ceil(Math.max(...ys) + 3));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!inConvex(x + 0.5, y + 0.5, poly)) continue;
      const distAlong = Math.max(0, Math.min(1, (Math.hypot(x - cx, y - cy) - rIn) / (tipR - rIn)));
      const r = 56  + (74  - 56)  * distAlong; // matches the ring's near-gap blue -> gain green
      const g = 165 + (222 - 165) * distAlong;
      const bch = 250 + (128 - 250) * distAlong;
      blend(x, y, r, g, bch, 1);
    }
  }
  // subtle glow core along the shard's spine, brightest near the tip
  const [bx, by] = pt(rIn, aCenter), [tx, ty] = pt(tipR, aCenter);
  for (let i = 0; i <= 24; i++) {
    const f = i / 24;
    const gx = bx + (tx - bx) * f, gy = by + (ty - by) * f;
    const rad = S * 0.018 * (0.5 + f * 0.8);
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > rad) continue;
      blend(Math.round(gx + dx), Math.round(gy + dy), 255, 255, 255, (1 - d / rad) * 0.4 * f);
    }
  }

  // Small clock-tick accent inside the ring (12 o'clock), a quiet nod to "CLK"
  {
    const tickAngle = 90 * Math.PI / 180;
    const r0 = rIn - S * 0.10, r1 = rIn - S * 0.02;
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const rr = r0 + (r1 - r0) * f;
      const px_ = cx + Math.cos(tickAngle) * rr, py_ = cy - Math.sin(tickAngle) * rr;
      const rad = S * 0.012;
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > rad) continue;
        blend(Math.round(px_+dx), Math.round(py_+dy), 232, 237, 242, (1 - d/rad) * 0.9);
      }
    }
    // center hub dot
    const rad = S * 0.02;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > rad) continue;
      blend(Math.round(cx+dx), Math.round(cy+dy), 232, 237, 242, (1 - d/rad) * 0.9);
    }
  }

  const out = Buffer.alloc(S * S * 4);
  for (let i = 0; i < S * S * 4; i += 4) {
    out[i]   = Math.round(Math.max(0, Math.min(255, px[i])));
    out[i+1] = Math.round(Math.max(0, Math.min(255, px[i+1])));
    out[i+2] = Math.round(Math.max(0, Math.min(255, px[i+2])));
    out[i+3] = Math.round(Math.max(0, Math.min(255, px[i+3])));
  }
  return out;
}

function crc32(buf) {
  let c, table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(rgba, S) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) {
    raw[y * (S * 4 + 1)] = 0;
    rgba.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
// Windows picks whichever embedded size best matches the display context
// (taskbar, shortcut, Alt-Tab, installer) — a single 256px entry gets
// blurrily downscaled everywhere smaller, so ship the standard size set.
function encodeIcoMulti(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4);
  const dirEntries = [];
  const dataBlocks = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // 0 means 256 per ICO spec
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; entry[3] = 0;
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8); entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    dataBlocks.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...dataBlocks]);
}

// Nearest-neighbor downscale — the mark is simple geometric shapes with
// antialiased edges already baked in at 256px, so this holds up fine down
// to 16px (verified visually: ring + shard stay legible at every size).
function downscale(rgba, srcS, dstS) {
  const out = Buffer.alloc(dstS * dstS * 4);
  for (let y = 0; y < dstS; y++) {
    for (let x = 0; x < dstS; x++) {
      const sx = Math.min(srcS - 1, Math.floor(x * srcS / dstS));
      const sy = Math.min(srcS - 1, Math.floor(y * srcS / dstS));
      const si = (sy * srcS + sx) * 4, di = (y * dstS + x) * 4;
      out[di] = rgba[si]; out[di+1] = rgba[si+1]; out[di+2] = rgba[si+2]; out[di+3] = rgba[si+3];
    }
  }
  return out;
}

const MASTER_S = 256;
const rgbaMaster = renderMark(MASTER_S);
const icoSizes = [256, 48, 32, 16];
const icoEntries = icoSizes.map(size => ({
  size,
  png: encodePng(size === MASTER_S ? rgbaMaster : downscale(rgbaMaster, MASTER_S, size), size),
}));
const ico = encodeIcoMulti(icoEntries);

const buildDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(buildDir, { recursive: true });
fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);
console.log('Wrote build/icon.ico (' + ico.length + ' bytes, sizes ' + icoSizes.join('/') + ').');

// Small inline mark for the sidebar/titlebar wordmark — downscaled from the
// same master render (not re-rendered) so the app UI shows the identical
// mark as the taskbar icon, just smaller.
const png64 = encodePng(downscale(rgbaMaster, MASTER_S, 64), 64);
const dataUri = 'data:image/png;base64,' + png64.toString('base64');
fs.writeFileSync(path.join(buildDir, 'logo-mark.txt'), dataUri);
console.log('Wrote build/logo-mark.txt (' + dataUri.length + ' chars, 64px).');
