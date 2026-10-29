// .xd を Node で読み、変換結果 (IR) の統計と警告を出す。Figma なしでパーサーを検証する用。
// 使い方: node test/inspect.mjs <file.xd> [...]
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
for (const f of ['zip.js', 'xd.js']) vm.runInThisContext(fs.readFileSync(path.join(here, '../src', f), 'utf8'));

function walk(n, c) {
  c[n.t] = (c[n.t] || 0) + 1;
  if (n.mask) { c.mask = (c.mask || 0) + 1; walk(n.mask, c); }
  for (const x of n.children || []) walk(x, c);
  for (const p of n.fills || []) if (p.type !== 'SOLID') c[p.type] = (c[p.type] || 0) + 1;
  for (const e of n.effects || []) c[e.type] = (c[e.type] || 0) + 1;
}

for (const file of process.argv.slice(2)) {
  const t0 = Date.now();
  const blob = await fs.openAsBlob(file);
  const doc = await globalThis.XDDocument.open(blob);
  console.log('########', path.basename(file), `(${(blob.size / 1048576).toFixed(1)}MB, ${doc.artboards.length} artboards, open ${Date.now() - t0}ms)`);
  const total = {}, warn = new Map(), fonts = new Map(), images = new Set();
  let json = 0;
  for (const ab of doc.artboards) {
    const r = doc.convertArtboard(ab.id);
    walk(r.ir, total);
    json += JSON.stringify(r.ir).length;
    for (const [k, v] of r.warnings) warn.set(k, (warn.get(k) || 0) + v);
    for (const [k, v] of r.fonts) fonts.set(k, v);
    for (const u of r.images) images.add(u);
  }
  const missing = [...images].filter((u) => !doc.zip.has('resources/' + u));
  // 画像 1 枚を実際に展開できるか
  if (images.size) {
    const first = [...images][0];
    const b = await doc.readResource(first);
    total.imageBytesOk = b.length > 0 ? 1 : 0;
  }
  console.log('  nodes  ', JSON.stringify(total));
  console.log('  images ', images.size, 'missing', missing.length, ' IR size', (json / 1048576).toFixed(1) + 'MB');
  console.log('  fonts  ', [...fonts.values()].map((f) => `${f.family}/${f.style}`).join(', '));
  if (warn.size) console.log('  warn   ', [...warn].map(([k, v]) => `${k} ×${v}`).join(' | '));
  console.log('  time   ', Date.now() - t0, 'ms');
}
