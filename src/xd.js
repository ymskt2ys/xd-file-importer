// XD (.agc JSON) → 中間表現 (IR) 変換
// IR は Figma プラグイン側 (code.js) がそのままノードにできる形にしてある。
// 座標はすべて「アートボード左上を原点とした絶対座標」の行列 m = [a, b, c, d, tx, ty]。
(function (g) {
  // ---------- 行列 ----------
  const ID = [1, 0, 0, 1, 0, 0];
  // mul(m, n): n を適用してから m を適用
  function mul(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1],
      m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3],
      m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4],
      m[1] * n[4] + m[3] * n[5] + m[5],
    ];
  }
  const T = (x, y) => [1, 0, 0, 1, x, y];
  function toM(t) {
    if (!t) return ID;
    return [t.a, t.b, t.c, t.d, t.tx, t.ty];
  }
  function apply(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  // 中間データの外接矩形 (おおよそ。グループは子の和、それ以外は箱の 4 隅)
  function irBounds(n, b) {
    if (n.children) { for (const c of n.children) irBounds(c, b); return; }
    if (!n.m) return;
    for (const [x, y] of [[0, 0], [n.w || 0, 0], [0, n.h || 0], [n.w || 0, n.h || 0]]) {
      const p = apply(n.m, x, y);
      if (p[0] < b.x0) b.x0 = p[0]; if (p[1] < b.y0) b.y0 = p[1];
      if (p[0] > b.x1) b.x1 = p[0]; if (p[1] > b.y1) b.y1 = p[1];
    }
  }
  const PASTEBOARD = 'pasteboard';
  // 回転＋平行移動だけ (拡大縮小・反転・せん断なし) か
  function isRigid(m) {
    const e = 1e-3;
    return Math.abs(m[0] * m[0] + m[1] * m[1] - 1) < e &&
      Math.abs(m[2] * m[2] + m[3] * m[3] - 1) < e &&
      Math.abs(m[0] * m[2] + m[1] * m[3]) < e &&
      m[0] * m[3] - m[1] * m[2] > 0;
  }
  // 拡大縮小を取り除いて回転だけ残す (テキスト用)
  function rigidOf(m) {
    const sx = Math.hypot(m[0], m[1]) || 1;
    const a = m[0] / sx, b = m[1] / sx;
    return [a, b, -b, a, m[4], m[5]];
  }

  // ---------- 色・塗り ----------
  function rgb(c) {
    const v = (c && c.value) || { r: 0, g: 0, b: 0 };
    return { r: v.r / 255, g: v.g / 255, b: v.b / 255, a: c && c.alpha != null ? c.alpha : 1 };
  }
  function argb(n) {
    return { r: ((n >>> 16) & 255) / 255, g: ((n >>> 8) & 255) / 255, b: (n & 255) / 255, a: ((n >>> 24) & 255) / 255 };
  }
  function solid(c) {
    return { type: 'SOLID', color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
  }
  function inv(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-12) return ID;
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  }
  // Figma の gradientTransform は [[a, c, tx], [b, d, ty]]
  const fig = (m) => [[m[0], m[2], m[4]], [m[1], m[3], m[5]]];

  function gradientPaint(f, box, warn) {
    const gr = f.gradient || {};
    const res = (((gr.meta || {}).ux || {}).gradientResources) || {};
    const stops = (res.stops || []).map((s) => {
      const c = rgb(s.color);
      return { position: s.offset, color: { r: c.r, g: c.g, b: c.b, a: c.a } };
    });
    // 座標を図形のバウンディングボックス基準 (0〜1) に揃える
    const norm = (x, y) => gr.units === 'userSpaceOnUse'
      ? [(x - box.x) / (box.w || 1), (y - box.y) / (box.h || 1)]
      : [x, y];
    if (res.type === 'radial') {
      const [cx, cy] = norm(gr.cx != null ? gr.cx : 0.5, gr.cy != null ? gr.cy : 0.5);
      const r = gr.units === 'userSpaceOnUse' ? (gr.r || 0) / (box.w || 1) : (gr.r != null ? gr.r : 0.5);
      const m = [2 * r, 0, 0, 2 * r, cx - r, cy - r];
      return { type: 'GRADIENT_RADIAL', gradientStops: stops, gradientTransform: fig(inv(m)) };
    }
    if (res.type && res.type !== 'linear') warn('グラデーション種別 ' + res.type + ' は線形で代用');
    const [x1, y1] = norm(gr.x1 || 0, gr.y1 || 0);
    const [x2, y2] = norm(gr.x2 != null ? gr.x2 : 1, gr.y2 || 0);
    const dx = x2 - x1, dy = y2 - y1;
    // グラデーション空間 (0,0.5)→(1,0.5) を図形の (x1,y1)→(x2,y2) に写す行列の逆
    const m = [dx, dy, -dy, dx, x1 + 0.5 * dy, y1 - 0.5 * dx];
    return { type: 'GRADIENT_LINEAR', gradientStops: stops, gradientTransform: fig(inv(m)) };
  }

  // XD の画像塗り → Figma の IMAGE ペイント
  function imagePaint(f, box, ctx) {
    const p = f.pattern || {};
    const ux = (p.meta && p.meta.ux) || {};
    const uid = ux.uid;
    if (!uid) { ctx.warn('画像参照なし'); return null; }
    ctx.images.add(uid);
    const iw = p.width || 1, ih = p.height || 1, w = box.w || 1, h = box.h || 1;
    const hasOffset = ux.offsetX != null || ux.offsetY != null || ux.scale != null || ux.scaleX != null;
    if (ux.scaleBehavior === 'cover' && !hasOffset) {
      return { type: 'IMAGE', uid, scaleMode: 'FILL' };
    }
    let W, H;
    if (ux.scaleBehavior === 'cover') {
      const s = Math.max(w / iw, h / ih) * (ux.scale || 1);
      W = iw * s; H = ih * s;
    } else {
      // 'fill' = 図形いっぱいに引き伸ばし
      W = w * (ux.scaleX || ux.scale || 1); H = h * (ux.scaleY || ux.scale || 1);
    }
    // 中央配置からのずれ (図形サイズに対する割合)
    const L = (w - W) / 2 + (ux.offsetX || 0) * w;
    const Tp = (h - H) / 2 + (ux.offsetY || 0) * h;
    return {
      type: 'IMAGE', uid, scaleMode: 'CROP',
      imageTransform: [[w / W, 0, -L / W], [0, h / H, -Tp / H]],
    };
  }

  function paints(fill, box, ctx) {
    if (!fill || fill.type === 'none') return [];
    if (fill.type === 'solid') return [solid(rgb(fill.color))];
    if (fill.type === 'gradient') return [gradientPaint(fill, box, ctx.warn)];
    if (fill.type === 'pattern') { const ip = imagePaint(fill, box, ctx); return ip ? [ip] : []; }
    ctx.warn('塗り種別 ' + fill.type + ' は未対応');
    return [];
  }

  const CAP = { butt: 'NONE', round: 'ROUND', square: 'SQUARE' };
  const JOIN = { miter: 'MITER', round: 'ROUND', bevel: 'BEVEL' };
  const ALIGN = { inside: 'INSIDE', outside: 'OUTSIDE', center: 'CENTER' };
  function stroke(st, box, ctx) {
    const s = st && st.stroke;
    if (!s || s.type === 'none' || !s.width) return null;
    return {
      paints: s.type === 'solid' ? [solid(rgb(s.color))] : paints(s, box, ctx),
      weight: s.width,
      align: ALIGN[s.align] || 'CENTER',
      cap: CAP[s.cap] || 'NONE',
      join: JOIN[s.join] || 'MITER',
      dash: s.dash && s.dash.length ? s.dash : null,
    };
  }

  function effects(st, ctx) {
    const out = [];
    for (const f of (st && st.filters) || []) {
      const visible = f.visible !== false;
      const prm = f.params || {};
      if (f.type === 'dropShadow' || f.type === 'uxdesign#innerShadow') {
        const list = prm.dropShadows || prm.innerShadows || [];
        for (const s of list) {
          const c = rgb(s.color);
          out.push({
            type: f.type === 'dropShadow' ? 'DROP_SHADOW' : 'INNER_SHADOW',
            color: { r: c.r, g: c.g, b: c.b, a: c.a },
            offset: { x: s.dx || 0, y: s.dy || 0 },
            radius: s.r || 0, spread: 0, visible, blendMode: 'NORMAL',
          });
        }
      } else if (f.type === 'uxdesign#blur') {
        out.push({ type: prm.backgroundEffect ? 'BACKGROUND_BLUR' : 'LAYER_BLUR', radius: prm.blurAmount || 0, visible });
      } else {
        ctx.warn('エフェクト ' + f.type + ' は未対応');
      }
    }
    return out;
  }

  // XD の背景ぼかしは、図形の塗りの不透明度 (fillOpacity) と明るさ (brightnessAmount, -50〜50) も変える。
  // Figma の背景ぼかしにはこの 2 つがないので、塗りの不透明度を下げ、明るさは白/黒の薄い塗りを重ねて近づける
  function applyBgBlur(fills, st) {
    const f = ((st && st.filters) || []).find((x) => x.type === 'uxdesign#blur' && x.visible !== false && x.params && x.params.backgroundEffect);
    if (!f || f.params.fillOpacity == null) return fills;
    let op = f.params.fillOpacity;
    if (op > 1) op /= 100;
    const out = fills.map((p) => Object.assign({}, p, { opacity: (p.opacity != null ? p.opacity : 1) * op }));
    const b = f.params.brightnessAmount || 0;
    if (Math.abs(b) >= 1) {
      out.push({ type: 'SOLID', color: b > 0 ? { r: 1, g: 1, b: 1 } : { r: 0, g: 0, b: 0 }, opacity: Math.min(1, Math.abs(b) / 100) });
    }
    return out;
  }

  const BLEND = {
    normal: 'NORMAL', multiply: 'MULTIPLY', screen: 'SCREEN', overlay: 'OVERLAY', darken: 'DARKEN',
    lighten: 'LIGHTEN', colordodge: 'COLOR_DODGE', colorburn: 'COLOR_BURN', hardlight: 'HARD_LIGHT',
    softlight: 'SOFT_LIGHT', difference: 'DIFFERENCE', exclusion: 'EXCLUSION', hue: 'HUE',
    saturation: 'SATURATION', color: 'COLOR', luminosity: 'LUMINOSITY',
  };
  const blendOf = (st) => (st && st.blendMode && BLEND[st.blendMode.toLowerCase().replace(/[-_\s]/g, '')]) || null;

  // ---------- パス ----------
  // SVG パス文字列 → 絶対座標の M/L/C/Z だけの配列
  function parsePath(d) {
    const tok = String(d).match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    const out = [];
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lq = null, prev = '';
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
      if (/^[a-zA-Z]$/.test(tok[i])) cmd = tok[i++];
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      const ox = rel ? x : 0, oy = rel ? y : 0;
      if (C === 'Z') {
        out.push(['Z']); x = sx; y = sy; prev = 'Z';
        continue;
      }
      if (i >= tok.length || /^[a-zA-Z]$/.test(tok[i])) { prev = C; continue; }
      if (C === 'M') {
        x = ox + num(); y = oy + num(); sx = x; sy = y; out.push(['M', x, y]);
        cmd = rel ? 'l' : 'L';
      } else if (C === 'L') {
        x = ox + num(); y = oy + num(); out.push(['L', x, y]);
      } else if (C === 'H') {
        x = ox + num(); out.push(['L', x, y]);
      } else if (C === 'V') {
        y = (rel ? y : 0) + num(); out.push(['L', x, y]);
      } else if (C === 'C') {
        const a = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()];
        out.push(['C', ...a]); lcx = a[2]; lcy = a[3]; x = a[4]; y = a[5];
      } else if (C === 'S') {
        const r1x = prev === 'C' || prev === 'S' ? 2 * x - lcx : x;
        const r1y = prev === 'C' || prev === 'S' ? 2 * y - lcy : y;
        const a = [ox + num(), oy + num(), ox + num(), oy + num()];
        out.push(['C', r1x, r1y, ...a]); lcx = a[0]; lcy = a[1]; x = a[2]; y = a[3];
      } else if (C === 'Q' || C === 'T') {
        let qx, qy;
        if (C === 'Q') { qx = ox + num(); qy = oy + num(); }
        else { qx = lq && (prev === 'Q' || prev === 'T') ? 2 * x - lq[0] : x; qy = lq && (prev === 'Q' || prev === 'T') ? 2 * y - lq[1] : y; }
        const ex = ox + num(), ey = oy + num();
        out.push(['C', x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey), ex, ey]);
        lq = [qx, qy]; x = ex; y = ey;
      } else if (C === 'A') {
        const rx = num(), ry = num(), rot = num(), large = num(), sweep = num();
        const ex = ox + num(), ey = oy + num();
        for (const c of arcToCubics(x, y, rx, ry, rot, large, sweep, ex, ey)) out.push(c);
        x = ex; y = ey;
      } else {
        i++; // 不明なコマンドは読み飛ばす
      }
      prev = C;
    }
    return out;
  }

  function arcToCubics(x1, y1, rx, ry, angle, large, sweep, x2, y2) {
    if (rx === 0 || ry === 0) return [['L', x2, y2]];
    const phi = angle * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
    rx = Math.abs(rx); ry = Math.abs(ry);
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    const sign = large === sweep ? -1 : 1;
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    const cxp = coef * rx * y1p / ry, cyp = -coef * ry * x1p / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => {
      const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      return a;
    };
    let t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2));
    const out = [];
    const d = dt / segs, k = 4 / 3 * Math.tan(d / 4);
    for (let s = 0; s < segs; s++) {
      const a1 = t1 + s * d, a2 = a1 + d;
      const p = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
      const dp = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
      const P1 = p(a1), P2 = p(a2), D1 = dp(a1), D2 = dp(a2);
      out.push(['C', P1[0] + k * D1[0], P1[1] + k * D1[1], P2[0] - k * D2[0], P2[1] - k * D2[1], P2[0], P2[1]]);
    }
    return out;
  }

  function rectPath(x, y, w, h, r) {
    const [tl, tr, br, bl] = r.map((v) => Math.min(v || 0, w / 2, h / 2));
    const k = 0.5523;
    const s = [['M', x + tl, y], ['L', x + w - tr, y]];
    if (tr) s.push(['C', x + w - tr + tr * k, y, x + w, y + tr - tr * k, x + w, y + tr]);
    s.push(['L', x + w, y + h - br]);
    if (br) s.push(['C', x + w, y + h - br + br * k, x + w - br + br * k, y + h, x + w - br, y + h]);
    s.push(['L', x + bl, y + h]);
    if (bl) s.push(['C', x + bl - bl * k, y + h, x, y + h - bl + bl * k, x, y + h - bl]);
    s.push(['L', x, y + tl]);
    if (tl) s.push(['C', x, y + tl - tl * k, x + tl - tl * k, y, x + tl, y]);
    s.push(['Z']);
    return s;
  }
  function ellipsePath(cx, cy, rx, ry) {
    const k = 0.5523;
    return [
      ['M', cx + rx, cy],
      ['C', cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry],
      ['C', cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy],
      ['C', cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry],
      ['C', cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy],
      ['Z'],
    ];
  }

  // XD のパスは輪郭を Z で閉じないことが多い (塗りは暗黙に閉じて塗る)。
  // Figma は Z のない輪郭を開いた線として扱い塗らないので、Z を足す。
  // 塗りのない線は、始点と終点が重なる輪郭だけ閉じる (開いた線に余計な辺を足さない)
  function closeSubpaths(segs, filled) {
    const out = [];
    let sx = 0, sy = 0, cx = 0, cy = 0, open = false;
    const close = () => {
      if (open && (filled || Math.hypot(cx - sx, cy - sy) < 0.01)) out.push(['Z']);
      open = false;
    };
    for (const s of segs) {
      if (s[0] === 'M') { close(); sx = cx = s[1]; sy = cy = s[2]; open = true; }
      else if (s[0] === 'Z') { open = false; cx = sx; cy = sy; }
      else { cx = s[s.length - 2]; cy = s[s.length - 1]; }
      out.push(s);
    }
    close();
    return out;
  }

  function mapSegs(segs, f) {
    return segs.map((s) => {
      if (s[0] === 'Z') return s;
      const o = [s[0]];
      for (let i = 1; i < s.length; i += 2) { const p = f(s[i], s[i + 1]); o.push(p[0], p[1]); }
      return o;
    });
  }

  // 曲線の極値まで含めた実際の外接矩形
  function bounds(segs) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
    let cx = 0, cy = 0, mx = 0, my = 0;
    for (const s of segs) {
      if (s[0] === 'M') { cx = mx = s[1]; cy = my = s[2]; add(cx, cy); }
      else if (s[0] === 'L') { cx = s[1]; cy = s[2]; add(cx, cy); }
      else if (s[0] === 'C') {
        const [, ax, ay, bx, by, ex, ey] = s;
        add(ex, ey);
        for (const [p0, p1, p2, p3, isX] of [[cx, ax, bx, ex, true], [cy, ay, by, ey, false]]) {
          const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
          const roots = [];
          if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) roots.push(-c / b); }
          else {
            const disc = b * b - 4 * a * c;
            if (disc >= 0) { const sq = Math.sqrt(disc); roots.push((-b + sq) / (2 * a), (-b - sq) / (2 * a)); }
          }
          for (const t of roots) {
            if (t > 0 && t < 1) {
              const mt = 1 - t;
              const v = mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
              if (isX) add(v, cy); else add(cx, v);
            }
          }
        }
        cx = ex; cy = ey;
      } else if (s[0] === 'Z') { cx = mx; cy = my; }
    }
    if (x0 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  const fmt = (n) => { const v = Math.round(n * 1000) / 1000; return String(Object.is(v, -0) ? 0 : v); };
  function pathString(segs) {
    return segs.map((s) => s[0] === 'Z' ? 'Z' : s[0] + ' ' + s.slice(1).map(fmt).join(' ')).join(' ');
  }

  // ---------- フォントの太さ推定 (フォールバック用) ----------
  function weightOf(style) {
    const s = String(style || '').toLowerCase().replace(/[\s\-_]/g, '');
    let m = s.match(/^w(\d)$/); if (m) return Number(m[1]) * 100;
    const table = [['thin', 100], ['hairline', 100], ['extralight', 200], ['ultralight', 200], ['light', 300],
      ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800], ['heavy', 800], ['bold', 700],
      ['black', 900], ['medium', 500], ['regular', 400], ['normal', 400], ['book', 400]];
    for (const [k, v] of table) if (s.includes(k)) return v;
    const short = { el: 200, l: 300, r: 400, m: 500, db: 600, b: 700, eb: 800, h: 800, u: 900 };
    if (short[s]) return short[s];
    return 400;
  }

  // ---------- ドキュメント ----------
  class XDDocument {
    static async open(blob) {
      const zip = await g.XDZip.open(blob);
      const doc = new XDDocument();
      doc.zip = zip;
      doc.manifest = await zip.readJSON('manifest');
      doc.res = zip.has('resources/graphics/graphicContent.agc')
        ? await zip.readJSON('resources/graphics/graphicContent.agc') : { resources: {}, artboards: {} };
      doc.index = new Map();
      const ux = (((doc.res.resources || {}).meta || {}).ux) || {};
      for (const s of ux.symbols || []) doc.indexNode(s);

      const artwork = (doc.manifest.children || []).find((c) => c.path === 'artwork') || { children: [] };
      doc.artboards = [];
      doc.agc = new Map();
      let pasteboard = null;
      for (const c of artwork.children) {
        const file = 'artwork/' + c.path + '/graphics/graphicContent.agc';
        if (!zip.has(file)) continue;
        const json = await zip.readJSON(file);
        doc.indexNode(json);
        if (c.path === 'pasteboard') { pasteboard = json; continue; }
        const id = c.path.replace(/^artboard-/, '');
        const ab = (doc.res.artboards || {})[id] || {};
        const b = c['uxdesign#bounds'] || {};
        doc.agc.set(id, json);
        doc.artboards.push({
          id, name: c.name || ab.name || id,
          x: ab.x != null ? ab.x : (b.x || 0), y: ab.y != null ? ab.y : (b.y || 0),
          w: ab.width || b.width || 0, h: ab.height || b.height || 0,
        });
      }
      // アートボードの外に置いた要素 (指示書き・差し替え用の素材など)。ドキュメント座標のまま入っている。
      // 中身の外接矩形を 1 枚の疑似アートボードにして、アートボードと同じ位置関係で並べる
      if (pasteboard && (pasteboard.children || []).length) {
        const ctx = { images: new Set(), fonts: new Map(), stats: {}, warn: () => {} };
        const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        for (const c of pasteboard.children) { const ir = doc.convert(c, ID, ctx); if (ir) irBounds(ir, b); }
        if (b.x0 < b.x1 || b.y0 < b.y1) {
          doc.agc.set(PASTEBOARD, pasteboard);
          doc.artboards.push({
            id: PASTEBOARD, name: 'アートボード外', loose: true,
            x: Math.floor(b.x0), y: Math.floor(b.y0),
            w: Math.ceil(b.x1 - Math.floor(b.x0)), h: Math.ceil(b.y1 - Math.floor(b.y0)),
          });
        }
      }
      return doc;
    }

    indexNode(n) {
      if (Array.isArray(n)) { for (const x of n) this.indexNode(x); return; }
      if (!n || typeof n !== 'object') return;
      if (n.id && n.type && n.type !== 'syncRef') this.index.set(n.id, n);
      for (const k in n) {
        const v = n[k];
        if (v && typeof v === 'object') this.indexNode(v);
      }
    }

    // syncRef (コンポーネントの参照) を元の部品で置き換える。上書き分は syncRef 側を優先
    resolve(n, depth) {
      if (!n || n.type !== 'syncRef') return n;
      if ((depth || 0) > 20) return null;
      const src = this.resolve(this.index.get(n.syncSourceGuid), (depth || 0) + 1);
      if (!src) return null;
      const out = Object.assign({}, src, { id: n.guid || src.id });
      for (const k in n) {
        if (k === 'type' || k === 'syncSourceGuid' || k === 'guid') continue;
        if ((k === 'group' || k === 'shape') && src[k] && typeof n[k] === 'object') {
          out[k] = Object.assign({}, src[k], n[k]);
        } else {
          out[k] = n[k];
        }
      }
      return out;
    }

    async readResource(uid) {
      return this.zip.read('resources/' + uid);
    }

    convertArtboard(id) {
      const ab = this.artboards.find((a) => a.id === id);
      const json = this.agc.get(id);
      const node = (json.children || []).find((c) => c.type === 'artboard') || {};
      const warnings = new Map();
      const ctx = {
        images: new Set(),
        fonts: new Map(),
        stats: {},
        warn: (msg) => warnings.set(msg, (warnings.get(msg) || 0) + 1),
      };
      const base = T(-ab.x, -ab.y);
      const children = ((ab.loose ? json : node.artboard || {}).children || [])
        .map((c) => this.convert(c, base, ctx))
        .filter(Boolean);
      const box = { x: 0, y: 0, w: ab.w, h: ab.h };
      return {
        ir: {
          t: 'frame', name: ab.name, w: ab.w, h: ab.h, loose: !!ab.loose,
          fills: ab.loose ? [] : paints((node.style || {}).fill, box, ctx),
          children,
        },
        images: ctx.images,
        fonts: ctx.fonts,
        stats: ctx.stats,
        warnings,
      };
    }

    convert(raw, parentM, ctx) {
      const n = this.resolve(raw);
      if (!n) { ctx.warn('参照先が見つからないコンポーネント'); return null; }
      const m = mul(parentM, toM(n.transform));
      const st = n.style || {};
      const common = {
        name: n.name || '',
        visible: n.visible !== false,
        opacity: st.opacity != null ? st.opacity : 1,
        blend: blendOf(st),
        effects: effects(st, ctx),
      };
      ctx.stats[n.type] = (ctx.stats[n.type] || 0) + 1;
      try {
        if (n.type === 'group') return this.group(n, m, common, ctx);
        if (n.type === 'shape') return this.shape(n, m, common, ctx);
        if (n.type === 'text') return this.text(n, m, common, ctx);
      } catch (e) {
        ctx.warn('変換エラー (' + n.type + '): ' + e.message);
        return null;
      }
      ctx.warn('未対応のノード種別 ' + n.type);
      return null;
    }

    group(n, m, common, ctx) {
      const children = ((n.group || {}).children || []).map((c) => this.convert(c, m, ctx)).filter(Boolean);
      const ux = (n.meta && n.meta.ux) || {};
      let mask = null;
      if (ux.clipPathResources && ux.clipPathResources.children && ux.clipPathResources.children[0]) {
        mask = this.convert(ux.clipPathResources.children[0], m, ctx);
        if (mask) { mask.isMask = true; mask.effects = []; mask.stroke = null; }
      }
      if (!children.length) return null;
      return Object.assign({ t: 'group', children, mask }, common);
    }

    shape(n, m, common, ctx) {
      const sh = n.shape || {};
      const st = n.style || {};
      let segs = null, box, corner = 0;
      const finish = (o) => Object.assign(o, common, {
        fills: applyBgBlur(paints(st.fill, box, ctx), st),
        stroke: stroke(st, box, ctx),
      });

      if (sh.type === 'rect') {
        let r = sh.r == null ? [0, 0, 0, 0] : (Array.isArray(sh.r) ? sh.r : [sh.r, sh.r, sh.r, sh.r]);
        box = { x: sh.x || 0, y: sh.y || 0, w: sh.width || 0, h: sh.height || 0 };
        if (isRigid(m)) {
          return finish({ t: 'rect', m: mul(m, T(box.x, box.y)), w: box.w, h: box.h, radius: r });
        }
        segs = rectPath(box.x, box.y, box.w, box.h, r);
      } else if (sh.type === 'circle' || sh.type === 'ellipse') {
        const rx = sh.type === 'circle' ? sh.r : sh.rx, ry = sh.type === 'circle' ? sh.r : sh.ry;
        box = { x: sh.cx - rx, y: sh.cy - ry, w: rx * 2, h: ry * 2 };
        if (isRigid(m)) {
          return finish({ t: 'ellipse', m: mul(m, T(box.x, box.y)), w: box.w, h: box.h });
        }
        segs = ellipsePath(sh.cx, sh.cy, rx, ry);
      } else if (sh.type === 'line') {
        const p1 = apply(m, sh.x1 || 0, sh.y1 || 0), p2 = apply(m, sh.x2 || 0, sh.y2 || 0);
        const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        const a = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
        box = { x: 0, y: 0, w: len, h: 0 };
        return finish({ t: 'line', m: [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), p1[0], p1[1]], w: len });
      } else if (sh.type === 'path' || sh.type === 'compound') {
        segs = parsePath(sh.path || '');
      } else if (sh.type === 'polygon') {
        const pts = sh.points || [];
        segs = pts.map((p, i) => [i ? 'L' : 'M', p.x, p.y]);
        if (segs.length) segs.push(['Z']);
        // 角丸は全頂点に同じ値。Figma のベクターの cornerRadius で角を丸める
        corner = sh['uxdesign#cornerRadius'] || 0;
      } else {
        ctx.warn('未対応の図形 ' + sh.type);
        return null;
      }
      if (!segs || !segs.length) return null;
      segs = closeSubpaths(segs, !!(st.fill && st.fill.type && st.fill.type !== 'none'));

      // ベクター: 拡大縮小などが入った行列は座標に焼き込む
      let local = m;
      if (!isRigid(m)) {
        segs = mapSegs(segs, (x, y) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y]);
        local = [1, 0, 0, 1, m[4], m[5]];
        corner *= Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      }
      const bb = bounds(segs);
      const moved = mapSegs(segs, (x, y) => [x - bb.x, y - bb.y]);
      // パターン/グラデーションは外接矩形基準
      const pbox = { x: 0, y: 0, w: bb.w, h: bb.h };
      return Object.assign({
        t: 'vector', m: mul(local, T(bb.x, bb.y)), w: bb.w, h: bb.h,
        path: pathString(moved),
        winding: sh.winding === 'evenodd' ? 'EVENODD' : 'NONZERO',
        ...(corner ? { corner } : {}),
      }, common, {
        fills: applyBgBlur(paints(st.fill, pbox, ctx), st),
        stroke: stroke(st, pbox, ctx),
      });
    }

    text(n, m, common, ctx) {
      const st = n.style || {};
      const ux = (n.meta && n.meta.ux) || {};
      const ta = st.textAttributes || {};
      const tx = n.text || {};
      // \r は XD のソフト改行 (Shift+Enter)。Figma は \r を無視するので行区切り文字 U+2028 にする (文字数は同じ)
      const chars = (tx.rawText || '').replace(/\r/g, ' ');
      if (!chars.length) return null;
      const font = st.font || {};
      const baseFill = st.fill && st.fill.type === 'solid' ? rgb(st.fill.color) : { r: 0, g: 0, b: 0, a: 1 };

      const ranges = [];
      let pos = 0;
      for (const r of ux.rangedStyles || []) {
        const len = r.length || 0;
        ranges.push({
          s: pos, e: Math.min(chars.length, pos + len),
          family: r.fontFamily || font.family, style: r.fontStyle || font.style,
          ps: r.postscriptName || font.postscriptName,
          size: r.fontSize || font.size || 12,
          ls: (r.charSpacing || 0) / 10,
          color: r.fill && r.fill.value != null ? argb(r.fill.value) : baseFill,
          underline: !!r.underline, strike: !!r.strikethrough,
          textCase: { uppercase: 'UPPER', lowercase: 'LOWER', titlecase: 'TITLE' }[r.textTransform] || null,
        });
        pos += len;
      }
      if (!ranges.length) {
        ranges.push({
          s: 0, e: chars.length, family: font.family, style: font.style, ps: font.postscriptName,
          size: font.size || 12, ls: (ta.letterSpacing || 0) / 10, color: baseFill,
          underline: false, strike: false, textCase: null,
        });
      }
      ranges[ranges.length - 1].e = chars.length;
      for (const r of ranges) {
        // スタイル名が無く、ファミリー名に PostScript 名が入っているもの (例: "YuGo-Medium")
        if (!r.style && r.family && r.family.includes('-')) {
          const i = r.family.lastIndexOf('-');
          r.style = r.family.slice(i + 1);
          r.family = r.family.slice(0, i);
        }
        if (!r.style) r.style = 'Regular';
        const key = r.family + '\u0000' + r.style;
        if (!ctx.fonts.has(key)) ctx.fonts.set(key, { family: r.family, style: r.style, ps: r.ps, weight: weightOf(r.style) });
      }

      // 行位置: 1 行目のベースライン、行間 (未指定なら行の間隔から推定)
      const lines = [];
      for (const p of tx.paragraphs || []) for (const l of p.lines || []) if (l && l[0]) lines.push(l[0]);
      let lh = ta.lineHeight > 0 ? ta.lineHeight : null;
      if (!lh && lines.length > 1 && lines[1].y > lines[0].y) lh = lines[1].y - lines[0].y;

      const frame = tx.frame || {};
      const mm = isRigid(m) ? m : rigidOf(m);
      if (mm !== m) ctx.warn('拡大縮小されたテキストは等倍で変換');
      return Object.assign({
        t: 'text', m: mm, chars, ranges,
        mode: frame.type === 'area' ? 'area' : frame.type === 'autoHeight' ? 'autoHeight' : 'point',
        w: frame.width || 0, h: frame.height || 0,
        align: { center: 'CENTER', right: 'RIGHT', justify: 'JUSTIFIED', justified: 'JUSTIFIED' }[ta.paragraphAlign] || 'LEFT',
        lh,
        baseY: lines.length ? lines[0].y : null,
        paraSpacing: ta.paragraphAfterSpacing || 0,
      }, common);
    }
  }

  g.XDDocument = XDDocument;
  g.XDUtil = { parsePath, pathString, bounds, weightOf };
})(globalThis);
