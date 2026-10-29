// 開発用: 1 アートボード分の IR と code.js の生成部分を 1 本のスクリプトにまとめる。
// Figma MCP の use_figma で生成処理だけを試すときに使う (画像は入らない)。
// 使い方: node test/snippet.mjs <file.xd> <アートボード番号> [子要素の開始] [個数] > out.js
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
for (const f of ['zip.js', 'xd.js']) vm.runInThisContext(fs.readFileSync(path.join(here, '../src', f), 'utf8'));

const [file, idx = '0', from, count] = process.argv.slice(2);
const doc = await globalThis.XDDocument.open(await fs.openAsBlob(file));
const ab = doc.artboards[Number(idx)];
const r = doc.convertArtboard(ab.id);
if (from != null) r.ir.children = r.ir.children.slice(Number(from), Number(from) + Number(count || 1e9));

let code = fs.readFileSync(path.join(here, '../src/code.js'), 'utf8');
code = code.replace(/^figma\.showUI[^\n]*\n/m, '').split('figma.ui.onmessage')[0].replace(/^\s*\/\/.*$/gm, '').replace(/\n\s*\n/g, '\n');
const out = `${code}
const IR = ${JSON.stringify(r.ir, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v === null || (Array.isArray(v) && !v.length) || (k === 'visible' && v) || (k === 'opacity' && v === 1) || (k === 'name' && v === '') ? undefined : v))};
const missing = await setupFonts(${JSON.stringify([...r.fonts.values()])});
const frame = buildArtboard(IR, rightEdge(), 0);
return { id: frame.id, name: frame.name, nodes: frame.findAll(() => true).length, errors: errors.slice(0, 30), errorCount: errors.length, missing };
`;
process.stdout.write(out);
process.stderr.write(`${ab.name}: children ${r.ir.children.length}, ${out.length} chars\n`);
