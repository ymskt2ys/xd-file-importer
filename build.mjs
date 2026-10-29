// src/ → dist/ を作る。Figma の UI は 1 枚の HTML でないといけないので、JS を埋め込む。
// 使い方: node build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const html = src('ui.html').replace(/\/\*@include ([\w.]+)\*\//g, (_, f) => src(f));
fs.writeFileSync(path.join(root, 'dist', 'ui.html'), html);
fs.writeFileSync(path.join(root, 'dist', 'code.js'), src('code.js'));
console.log('dist/ を更新しました');
