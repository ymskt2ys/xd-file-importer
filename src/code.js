// Figma プラグイン本体: UI から受け取った IR を Figma のノードにする
figma.showUI(__html__, { width: 440, height: 600, themeColors: true });

const imageHashes = new Map(); // XD の画像 uid → Figma imageHash
let fontMap = new Map(); // "family\0style" → { font, exact, k: 基準線係数 }
let styles = new Map(); // 名前 → TextStyle (XD の指定をスタイル名に残す)
let usage = new Map(); // "family\0style" → { family, style, sizes, count } (フォント一覧表用)
let errors = [];
let created = [];

const norm = (s) => String(s || '').toLowerCase().replace(/[\s\-_]/g, '');
// メーカー名の接頭辞を外す。XD と Mac で付け方が違うことがある (例: "TsukuAntiqueSMinStd" と "FOT-TsukuAntiqueSMin Std")
const bare = (k) => k.replace(/^(fot|aotf|apotf)(?=[a-z])/, '');
// 明朝・セリフ系か (代用先を明朝にするため)
const isSerif = (k) => /min|serif|明朝/.test(k);

function weightOf(style) {
  const s = norm(style);
  const m = s.match(/^w(\d)$/);
  if (m) return Number(m[1]) * 100;
  const table = [['thin', 100], ['hairline', 100], ['extralight', 200], ['ultralight', 200], ['light', 300],
    ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800], ['heavy', 800], ['bold', 700],
    ['black', 900], ['medium', 500], ['regular', 400], ['normal', 400], ['book', 400]];
  for (const [k, v] of table) if (s.indexOf(k) >= 0) return v;
  const short = { el: 200, l: 300, r: 400, m: 500, db: 600, b: 700, eb: 800, h: 800, u: 900 };
  return short[s] || 400;
}

function closestStyle(fam, style) {
  const w = weightOf(style);
  let best = null, bestD = Infinity;
  for (const f of fam.fonts) {
    if (/italic|oblique/i.test(f.style) && !/italic|oblique/i.test(style)) continue;
    const d = Math.abs(weightOf(f.style) - w);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best || fam.fonts[0];
}

// 基準線の位置を測る: 1 行目のベースラインが箱の上端から何 px 下か
// Figma は行間を上下に均等に配分するので、offset = 行間/2 + k × 文字サイズ (k はフォント固有)
async function calibrate(font) {
  const t = figma.createText();
  t.fontName = font;
  t.fontSize = 100;
  t.characters = 'H';
  const measure = () => {
    const rb = t.absoluteRenderBounds;
    if (!rb || !rb.height) return null;
    return rb.y + rb.height - t.absoluteTransform[1][2];
  };
  t.lineHeight = { unit: 'PIXELS', value: 100 };
  const fixed = measure();
  t.lineHeight = { unit: 'AUTO' };
  const auto = measure();
  t.remove();
  return {
    kFixed: fixed != null ? (fixed - 50) / 100 : 0.38,
    kAuto: auto != null ? auto / 100 : 1.0,
  };
}

async function setupFonts(list) {
  const avail = await figma.listAvailableFontsAsync();
  const families = new Map();
  for (const f of avail) {
    const k = norm(f.fontName.family);
    if (!families.has(k)) families.set(k, { family: f.fontName.family, fonts: [] });
    families.get(k).fonts.push(f.fontName);
  }
  const bareFamilies = new Map();
  for (const [k, v] of families) if (!bareFamilies.has(bare(k))) bareFamilies.set(bare(k), v);
  const sansFam = families.get('notosansjp') || families.get('hiraginosans') || families.get('inter');
  const serifFam = families.get('notoserifjp') || families.get('hiraginominchopron') || sansFam;

  fontMap = new Map();
  const missing = [];
  for (const f of list) {
    const key = f.family + '\u0000' + f.style;
    // ファミリー名 → PostScript 名 (例: "NotoSansJP-Bold" → "Noto Sans JP") → 接頭辞を外した名前、の順に探す
    const names = [norm(f.family)];
    if (f.ps) names.push(norm(f.ps.split('-')[0]));
    let fam = null;
    for (const n of names) fam = fam || families.get(n);
    for (const n of names) fam = fam || bareFamilies.get(bare(n));
    let font = null, exact = false;
    if (fam) {
      font = fam.fonts.find((x) => norm(x.style) === norm(f.style)) || null;
      exact = !!font;
      if (!font) font = closestStyle(fam, f.style);
    }
    const fallbackFam = names.some(isSerif) ? serifFam : sansFam;
    if (!font && fallbackFam) font = closestStyle(fallbackFam, f.style);
    if (!font) font = { family: 'Inter', style: 'Regular' };
    if (!exact) missing.push({ want: f.family + ' ' + f.style, use: font.family + ' ' + font.style });
    fontMap.set(key, { font, exact });
  }
  const loaded = new Map();
  for (const v of fontMap.values()) {
    const k = v.font.family + '\u0000' + v.font.style;
    if (!loaded.has(k)) {
      await figma.loadFontAsync(v.font);
      loaded.set(k, await calibrate(v.font));
    }
    v.k = loaded.get(k);
  }
  return missing;
}

// ---------- ノード生成 ----------
const fig = (m) => [[m[0], m[2], m[4]], [m[1], m[3], m[5]]];
function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function toPaints(list) {
  const out = [];
  for (const p of list || []) {
    if (p.type === 'IMAGE') {
      const hash = imageHashes.get(p.uid);
      if (!hash) continue;
      const ip = { type: 'IMAGE', imageHash: hash, scaleMode: p.scaleMode };
      if (p.imageTransform) ip.imageTransform = p.imageTransform;
      out.push(ip);
    } else {
      out.push(p);
    }
  }
  return out;
}

function applyCommon(node, ir) {
  if (ir.name) node.name = ir.name;
  if (ir.opacity != null && ir.opacity < 1) node.opacity = ir.opacity;
  if (ir.blend) node.blendMode = ir.blend;
  if (ir.effects && ir.effects.length) node.effects = ir.effects;
  if (ir.visible === false) node.visible = false;
}

function applyPaint(node, ir) {
  node.fills = toPaints(ir.fills);
  const s = ir.stroke;
  if (s) {
    node.strokes = toPaints(s.paints);
    node.strokeWeight = s.weight;
    if (node.type !== 'LINE') node.strokeAlign = s.align;
    if (s.cap && 'strokeCap' in node) node.strokeCap = s.cap;
    if (s.join) node.strokeJoin = s.join;
    if (s.dash) node.dashPattern = s.dash;
  } else {
    node.strokes = [];
  }
}

// ---------- テキストスタイル (XD の指定を残す) ----------
const num = (n) => String(Math.round(n * 100) / 100);

// 例: "XD/A P-SK IshiiGothic StdN B/50 (行間 28)"
function styleName(r, ir) {
  const parts = ['行間 ' + (ir.lh ? num(ir.lh) : '自動')];
  if (r.ls) parts.push('字間 ' + num(r.ls * 10));
  if (r.underline) parts.push('下線');
  else if (r.strike) parts.push('取り消し線');
  if (r.textCase) parts.push({ UPPER: '大文字', LOWER: '小文字', TITLE: '先頭大文字' }[r.textCase]);
  if (ir.paraSpacing) parts.push('段落後 ' + num(ir.paraSpacing));
  return 'XD/' + r.family + ' ' + r.style + '/' + num(r.size) + ' (' + parts.join(', ') + ')';
}

async function loadStyles() {
  styles = new Map();
  for (const s of await figma.getLocalTextStylesAsync()) if (s.name.indexOf('XD/') === 0) styles.set(s.name, s);
}

async function styleFor(r, ir) {
  const name = styleName(r, ir);
  const f = fontMap.get(r.family + '\u0000' + r.style);
  const describe = () => 'XD の指定: ' + r.family + ' ' + r.style + ' / ' + num(r.size) + 'px / 行間 ' + (ir.lh ? num(ir.lh) + 'px' : '自動') +
    (r.ls ? ' / 字間 ' + num(r.ls * 10) : '') + '\n' +
    'Figma の表示: ' + f.font.family + ' ' + f.font.style + (f.exact ? '' : ' (代用)');
  const have = styles.get(name);
  if (have) {
    // 前回は代用だったフォントが今回は見つかった: スタイルを本物のフォントに直す (前回のフレームも直る)。
    // 今回も見つからないときは触らない (手で差し替えたフォントを上書きしない)
    const hf = have.fontName;
    if (f.exact && (hf.family !== f.font.family || hf.style !== f.font.style)) {
      have.fontName = f.font;
      have.description = describe();
    } else {
      await figma.loadFontAsync(hf);
    }
    return have;
  }
  const s = figma.createTextStyle();
  s.name = name;
  s.fontName = f.font;
  s.fontSize = r.size;
  s.lineHeight = ir.lh ? { unit: 'PIXELS', value: ir.lh } : { unit: 'AUTO' };
  if (r.ls) s.letterSpacing = { unit: 'PERCENT', value: r.ls };
  if (r.underline) s.textDecoration = 'UNDERLINE';
  else if (r.strike) s.textDecoration = 'STRIKETHROUGH';
  if (r.textCase) s.textCase = r.textCase;
  if (ir.paraSpacing) s.paragraphSpacing = ir.paraSpacing;
  s.description = describe();
  styles.set(name, s);
  return s;
}

function countUsage(ir) {
  const seen = new Set();
  for (const r of ir.ranges) {
    const key = r.family + '\u0000' + r.style;
    if (!usage.has(key)) usage.set(key, { family: r.family, style: r.style, sizes: new Set(), count: 0 });
    const u = usage.get(key);
    u.sizes.add(r.size);
    if (!seen.has(key)) { u.count++; seen.add(key); }
  }
}

async function buildText(ir, parent) {
  const t = figma.createText();
  parent.appendChild(t);
  const r0 = ir.ranges[0];
  const f0 = fontMap.get(r0.family + '\u0000' + r0.style);
  t.fontName = f0.font;
  t.fontSize = r0.size;
  t.characters = ir.chars;
  // フォント・サイズ・行間・字間などはスタイル側に持たせる。色だけ文字ごとに上書き
  for (const r of ir.ranges) {
    if (r.e <= r.s) continue;
    const s = await styleFor(r, ir);
    await t.setRangeTextStyleIdAsync(r.s, r.e, s.id);
    t.setRangeFills(r.s, r.e, [{ type: 'SOLID', color: { r: r.color.r, g: r.color.g, b: r.color.b }, opacity: r.color.a }]);
  }
  countUsage(ir);
  t.textAlignHorizontal = ir.align;

  if (ir.mode === 'point') {
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
  } else if (ir.mode === 'autoHeight') {
    t.textAutoResize = 'HEIGHT';
    t.resize(Math.max(1, ir.w), Math.max(1, t.height));
  } else {
    t.textAutoResize = 'NONE';
    t.resize(Math.max(1, ir.w), Math.max(1, ir.h));
  }

  // XD は 1 行目のベースライン位置を持っている。Figma の箱の上端をそこから逆算する
  const S = r0.size;
  const k = f0.k || { kFixed: 0.38, kAuto: 1 };
  const off = ir.lh ? ir.lh / 2 + k.kFixed * S : k.kAuto * S;
  const baseY = ir.baseY != null ? ir.baseY : (ir.mode === 'point' ? 0 : k.kAuto * S);
  let dx = 0;
  if (ir.mode === 'point') {
    if (ir.align === 'CENTER') dx = -t.width / 2;
    else if (ir.align === 'RIGHT') dx = -t.width;
  }
  t.relativeTransform = fig(mul(ir.m, [1, 0, 0, 1, dx, baseY - off]));
  return t;
}

async function build(ir, parent) {
  let node = null;
  if (ir.t === 'group') {
    const kids = [];
    if (ir.mask) {
      const mk = await safeBuild(ir.mask, parent);
      if (mk) {
        if (!mk.fills || !mk.fills.length) mk.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }];
        mk.isMask = true;
        kids.push(mk);
      }
    }
    for (const c of ir.children) {
      const n = await safeBuild(c, parent);
      if (n) kids.push(n);
    }
    if (!kids.length) return null;
    node = figma.group(kids, parent);
    applyCommon(node, ir);
    return node;
  }
  if (ir.t === 'text') {
    node = await buildText(ir, parent);
    applyCommon(node, ir);
    return node;
  }
  if (ir.t === 'rect') {
    node = figma.createRectangle();
    parent.appendChild(node);
    node.resize(Math.max(0.01, ir.w), Math.max(0.01, ir.h));
    const r = ir.radius || [0, 0, 0, 0];
    node.topLeftRadius = r[0] || 0;
    node.topRightRadius = r[1] || 0;
    node.bottomRightRadius = r[2] || 0;
    node.bottomLeftRadius = r[3] || 0;
  } else if (ir.t === 'ellipse') {
    node = figma.createEllipse();
    parent.appendChild(node);
    node.resize(Math.max(0.01, ir.w), Math.max(0.01, ir.h));
  } else if (ir.t === 'line') {
    node = figma.createLine();
    parent.appendChild(node);
    node.resize(Math.max(0.01, ir.w), 0);
  } else if (ir.t === 'vector') {
    node = figma.createVector();
    parent.appendChild(node);
    node.vectorPaths = [{ windingRule: ir.winding, data: ir.path }];
    if (ir.corner) node.cornerRadius = ir.corner;
  } else {
    return null;
  }
  node.relativeTransform = fig(ir.m);
  applyPaint(node, ir);
  applyCommon(node, ir);
  return node;
}

async function safeBuild(ir, parent) {
  try {
    return await build(ir, parent);
  } catch (e) {
    errors.push((ir.name || ir.t) + ': ' + (e && e.message ? e.message : e));
    return null;
  }
}

async function buildArtboard(ir, x, y) {
  const frame = figma.createFrame();
  // アートボード外の枠はアートボードと重なる範囲に広がるので、一番下に置いてアートボードのクリックを邪魔しない
  if (ir.loose) figma.currentPage.insertChild(0, frame);
  else figma.currentPage.appendChild(frame);
  frame.name = ir.name;
  frame.resize(Math.max(1, ir.w), Math.max(1, ir.h));
  frame.x = x;
  frame.y = y;
  frame.fills = toPaints(ir.fills);
  // アートボード外の要素は塗りなし・はみ出しを隠さない枠にまとめる
  frame.clipsContent = !ir.loose;
  for (const c of ir.children) await safeBuild(c, frame);
  created.push(frame);
  return frame;
}

// ---------- フォント一覧表 ----------
async function pickUiFont() {
  const avail = await figma.listAvailableFontsAsync();
  const has = (family, style) => avail.some((f) => f.fontName.family === family && f.fontName.style === style);
  for (const [family, r, b] of [['Noto Sans JP', 'Regular', 'Bold'], ['Hiragino Sans', 'W3', 'W6'], ['Inter', 'Regular', 'Bold']]) {
    if (has(family, r) && has(family, b)) {
      const reg = { family, style: r }, bold = { family, style: b };
      await figma.loadFontAsync(reg);
      await figma.loadFontAsync(bold);
      return { reg, bold };
    }
  }
  return null;
}

async function buildFontTable(fileName) {
  const ui = await pickUiFont();
  if (!ui || !usage.size) return null;
  const GRAY = { r: 0.45, g: 0.45, b: 0.45 }, RED = { r: 0.8, g: 0.15, b: 0.1 }, GREEN = { r: 0.1, g: 0.5, b: 0.25 };
  const text = (s, opt) => {
    const t = figma.createText();
    t.fontName = opt && opt.bold ? ui.bold : ui.reg;
    t.fontSize = (opt && opt.size) || 13;
    t.characters = s;
    t.fills = [{ type: 'SOLID', color: (opt && opt.color) || { r: 0.1, g: 0.1, b: 0.1 } }];
    if (opt && opt.width) { t.textAutoResize = 'HEIGHT'; t.resize(opt.width, t.height); }
    return t;
  };
  const W = [320, 280, 70, 90, 260];
  const autoLayout = (dir, name, spacing) => {
    const f = figma.createFrame();
    f.name = name;
    f.layoutMode = dir;
    f.primaryAxisSizingMode = 'AUTO';
    f.counterAxisSizingMode = 'AUTO';
    f.itemSpacing = spacing;
    return f;
  };
  const row = (cells, header) => {
    const r = autoLayout('HORIZONTAL', header ? 'ヘッダー' : cells[0], 16);
    r.paddingTop = r.paddingBottom = 10;
    r.strokes = [{ type: 'SOLID', color: { r: 0.88, g: 0.88, b: 0.88 } }];
    r.strokeTopWeight = r.strokeLeftWeight = r.strokeRightWeight = 0;
    r.strokeBottomWeight = 1;
    r.fills = [];
    cells.forEach((c, i) => r.appendChild(text(c.s || c, { width: W[i], bold: header, color: header ? GRAY : c.color, size: header ? 11 : 13 })));
    return r;
  };

  const table = autoLayout('VERTICAL', 'XD フォント一覧', 0);
  table.paddingTop = table.paddingBottom = table.paddingLeft = table.paddingRight = 40;
  table.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  table.cornerRadius = 8;
  table.appendChild(text('XD フォント一覧', { bold: true, size: 22 }));
  const sub = text(fileName + '\nテキストを選ぶと、右パネルのテキストスタイル名 (XD/…) で XD の指定がわかります。\n' +
    '「代用」のフォントは、Mac に入れて Figma を再起動し、XD/… のスタイルのフォントを差し替えると全体が直ります。', { color: GRAY, width: 1100 });
  sub.lineHeight = { unit: 'PERCENT', value: 160 };
  table.appendChild(sub);
  const gap = figma.createFrame();
  gap.resize(10, 20);
  gap.fills = [];
  table.appendChild(gap);
  table.appendChild(row(['XD の指定', 'Figma での表示', '状態', 'テキスト数', 'サイズ (px)'], true));

  const list = Array.from(usage.values()).sort((a, b) => b.count - a.count);
  for (const u of list) {
    const f = fontMap.get(u.family + '\u0000' + u.style);
    const sizes = Array.from(u.sizes).sort((a, b) => a - b).map(num).join(', ');
    table.appendChild(row([
      u.family + ' ' + u.style,
      f.font.family + ' ' + f.font.style,
      { s: f.exact ? 'あり' : '代用', color: f.exact ? GREEN : RED },
      String(u.count),
      sizes,
    ], false));
  }

  let right = -Infinity, top = Infinity;
  for (const n of created) { right = Math.max(right, n.x + n.width); top = Math.min(top, n.y); }
  table.x = right + 400;
  table.y = top;
  return table;
}

function rightEdge() {
  let max = null;
  for (const n of figma.currentPage.children) {
    const r = n.x + n.width;
    if (max === null || r > max) max = r;
  }
  return max === null ? 0 : max + 400;
}

figma.ui.onmessage = async (msg) => {
  const reply = (data) => figma.ui.postMessage(Object.assign({ reqId: msg.reqId }, data));
  try {
    if (msg.type === 'start') {
      errors = [];
      created = [];
      usage = new Map();
      const missing = await setupFonts(msg.fonts);
      await loadStyles();
      reply({ ok: true, missing, originX: rightEdge() });
    } else if (msg.type === 'image') {
      if (!imageHashes.has(msg.uid)) {
        const img = figma.createImage(msg.bytes);
        imageHashes.set(msg.uid, img.hash);
      }
      reply({ ok: true });
    } else if (msg.type === 'artboard') {
      const before = errors.length;
      await buildArtboard(msg.ir, msg.x, msg.y);
      reply({ ok: true, errors: errors.slice(before) });
    } else if (msg.type === 'done') {
      const table = await buildFontTable(msg.fileName || '');
      if (table) created.push(table);
      if (created.length) {
        figma.currentPage.selection = created;
        figma.viewport.scrollAndZoomIntoView(created);
      }
      figma.notify('XD の変換が終わりました (' + created.length + ' アートボード)');
      reply({ ok: true });
    } else if (msg.type === 'close') {
      figma.closePlugin();
    }
  } catch (e) {
    reply({ ok: false, error: e && e.message ? e.message : String(e) });
  }
};
