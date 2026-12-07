// ===== OMR core: pure functions, no DOM =====
const OMR = (() => {
  const T = __TEMPLATE__;
  if (!T.bubbles) T.bubbles = Array.from({ length: 100 }, (_, q) => [0, 1, 2, 3, 4].map(o => [T.cx[((q / 20) | 0) * 5 + o], T.ry[q % 20]]));
  const M = T.markers;
  const MODES = {
    full: { pts: [M.TL, M.TR, M.BR, M.BL], maxQ: 100, x1: 842 },
    half: { pts: [M.TL, M.TM, M.BM, M.BL], maxQ: 60, x1: 530 }
  };
  for (const k in MODES) {
    const p = MODES[k].pts, w = p[1][0] - p[0][0], h = p[3][1] - p[0][1];
    MODES[k].ar = Math.max(w, h) / Math.min(w, h);
    MODES[k].rel = 18 / Math.max(w, h); // marker size relative to the long edge
  }

  // ---------- maths ----------
  function solve(A, b) {
    const n = b.length, X = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(X[r][c]) > Math.abs(X[p][c])) p = r;
      [X[c], X[p]] = [X[p], X[c]];
      if (Math.abs(X[c][c]) < 1e-12) return null;
      for (let r = 0; r < n; r++) if (r !== c) { const f = X[r][c] / X[c][c]; for (let k = c; k <= n; k++) X[r][k] -= f * X[c][k]; }
    }
    return X.map((r, i) => r[n] / r[i]);
  }
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b); return h && [...h, 1];
  }
  const apply = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function sample(img, x, y) {
    const { w, h, g } = img;
    if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return 255;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  }

  // box down-sample by an integer factor (cheap, no canvas)
  function shrink(img, maxDim) {
    const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / maxDim));
    if (f === 1) return { ...img, f: 1 };
    const w = (img.w / f) | 0, h = (img.h / f) | 0, g = new Uint8Array(w * h), ff = f * f;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) { const o = (y * f + dy) * img.w + x * f; for (let dx = 0; dx < f; dx++) s += img.g[o + dx]; }
      g[y * w + x] = s / ff;
    }
    return { w, h, g, f };
  }

  // ---------- find solid dark blobs (corner squares) ----------
  function blobs(img) {
    const { w, h, g } = img, W1 = w + 1;
    const I = new Uint32Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + s; } }
    const R = Math.max(6, Math.round(Math.min(w, h) / 12));
    const bin = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), v = g[y * w + x];
        const m = (I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / ((x1 - x0) * (y1 - y0));
        bin[y * w + x] = v < m * 0.62 && v < 160 ? 1 : 0;
      }
    }
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), out = [];
    const minA = (Math.min(w, h) * 0.005) ** 2, maxA = (Math.min(w, h) * 0.09) ** 2;
    for (let p = 0; p < w * h; p++) {
      if (!bin[p] || seen[p]) continue;
      let sp = 0, n = 0, sx = 0, sy = 0, minx = w, maxx = 0, miny = h, maxy = 0;
      stack[sp++] = p; seen[p] = 1;
      const pts = [];
      while (sp) {
        const q = stack[--sp], qx = q % w, qy = (q / w) | 0;
        n++; sx += qx; sy += qy; if (pts.length < 20000) pts.push(q);
        if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
        if (qx > 0 && bin[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack[sp++] = q - 1; }
        if (qx < w - 1 && bin[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack[sp++] = q + 1; }
        if (qy > 0 && bin[q - w] && !seen[q - w]) { seen[q - w] = 1; stack[sp++] = q - w; }
        if (qy < h - 1 && bin[q + w] && !seen[q + w]) { seen[q + w] = 1; stack[sp++] = q + w; }
      }
      if (n < minA || n > maxA) continue;
      const bw = maxx - minx + 1, bh = maxy - miny + 1;
      if (bw / bh > 2.2 || bh / bw > 2.2 || n / (bw * bh) < 0.45) continue;
      const cx = sx / n, cy = sy / n; let md = 0;
      for (const q of pts) { const dx = q % w - cx, dy = ((q / w) | 0) - cy, d = dx * dx + dy * dy; if (d > md) md = d; }
      const ratio = Math.sqrt(md / n); // square ≈ .71, filled circle ≈ .56
      if (ratio < 0.5 || ratio > 0.92) continue;
      out.push({ x: cx, y: cy, size: Math.sqrt(n), n, sq: ratio >= 0.62 && ratio <= 0.86 });
    }
    return out;
  }

  // ---------- locate the sheet ----------
  function findQuad(cands) {
    const sq = cands.filter(c => c.sq).sort((a, b) => b.n - a.n).slice(0, 20);
    const found = [];
    for (let i = 0; i < sq.length; i++) for (let j = i + 1; j < sq.length; j++)
      for (let k = j + 1; k < sq.length; k++) for (let l = k + 1; l < sq.length; l++) {
        const s = [sq[i], sq[j], sq[k], sq[l]], sz = s.map(c => c.size), mx = Math.max(...sz), mn = Math.min(...sz);
        if (mx / mn > 1.7) continue;
        const cx = (s[0].x + s[1].x + s[2].x + s[3].x) / 4, cy = (s[0].y + s[1].y + s[2].y + s[3].y) / 4;
        const o = s.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
        const e = [dist(o[0], o[1]), dist(o[1], o[2]), dist(o[2], o[3]), dist(o[3], o[0])];
        if (Math.max(e[0], e[2]) / Math.min(e[0], e[2]) > 1.8 || Math.max(e[1], e[3]) / Math.min(e[1], e[3]) > 1.8) continue;
        let bad = false;
        for (let a = 0; a < 4 && !bad; a++) {
          const P = o[(a + 3) % 4], C = o[a], N = o[(a + 1) % 4];
          const c = ((P.x - C.x) * (N.x - C.x) + (P.y - C.y) * (N.y - C.y)) / (dist(P, C) * dist(N, C));
          if (Math.abs(c) > 0.6) bad = true;
        }
        if (bad) continue;
        const L = Math.max((e[0] + e[2]) / 2, (e[1] + e[3]) / 2), Sh = Math.min((e[0] + e[2]) / 2, (e[1] + e[3]) / 2);
        const ar = L / Sh, msz = sz.reduce((a, b) => a + b) / 4;
        for (const mode of ['full', 'half']) {
          const md = MODES[mode];
          const arErr = Math.abs(ar - md.ar) / md.ar, relErr = Math.abs(msz / L - md.rel) / md.rel;
          if (arErr > (mode === 'half' ? 0.2 : 0.3) || relErr > 0.4) continue;
          found.push({ mode, o, msz, score: L * (1 - arErr) * (1 - relErr * 0.5) * (mn / mx) });
        }
      }
    return found.sort((a, b) => b.score - a.score);
  }

  function orient(q, cands) {
    // the small square sits next to the top-left corner, towards the top-right one
    let best = null;
    for (const c of cands) {
      if (q.o.includes(c)) continue;
      const rs = c.size / q.msz; if (rs < 0.3 || rs > 0.75) continue;
      q.o.forEach((k, i) => { const d = dist(c, k) / q.msz; if (d > 0.6 && d < 1.9 && (!best || d < best.d)) best = { d, i, c }; });
    }
    if (!best) return null;
    const i = best.i, TL = q.o[i], n1 = q.o[(i + 1) % 4], n3 = q.o[(i + 3) % 4];
    const vx = best.c.x - TL.x, vy = best.c.y - TL.y;
    const al = n => ((n.x - TL.x) * vx + (n.y - TL.y) * vy) / dist(n, TL);
    const TR = al(n1) > al(n3) ? n1 : n3, BL = TR === n1 ? n3 : n1;
    return [TL, TR, q.o[(i + 2) % 4], BL];
  }

  // sharpen a corner position on the large image: centroid of the dark blob around it
  function refine(img, p, size) {
    const r = Math.round(size * 1.1), x0 = Math.max(0, (p.x - r) | 0), x1 = Math.min(img.w - 1, (p.x + r) | 0);
    const y0 = Math.max(0, (p.y - r) | 0), y1 = Math.min(img.h - 1, (p.y + r) | 0);
    let lo = 255, hi = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = img.g[y * img.w + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const th = (lo + hi) / 2, W = x1 - x0 + 1, seen = new Uint8Array(W * (y1 - y0 + 1));
    let sx = (p.x | 0), sy = (p.y | 0);
    if (img.g[sy * img.w + sx] >= th) return p;
    const st = [[sx, sy]]; seen[(sy - y0) * W + sx - x0] = 1; let n = 0, ax = 0, ay = 0;
    while (st.length) {
      const [x, y] = st.pop(); n++; ax += x; ay += y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy;
        if (X < x0 || X > x1 || Y < y0 || Y > y1) continue;
        const k = (Y - y0) * W + X - x0;
        if (!seen[k] && img.g[Y * img.w + X] < th) { seen[k] = 1; st.push([X, Y]); }
      }
    }
    return n > 4 ? { x: ax / n + 0.5, y: ay / n + 0.5 } : p;
  }

  // printed rings must be where the template says; also gives image sharpness
  function ringCheck(img, H, maxQ) {
    const r = T.r;
    const ringAt = (bx, by) => {
      let ring = 0, out = 0;
      for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6, c = Math.cos(a), s = Math.sin(a);
        ring += Math.min(...[0.9, 1, 1.1].map(f => sample(img, ...apply(H, bx + c * r * f, by + s * r * f))));
        out += sample(img, ...apply(H, bx + c * r * 1.4, by + s * r * 1.4));
      }
      return (out - ring) / 12;
    };
    let good = 0, tot = 0, con = 0, ctl = 0;
    for (let q = 0; q < maxQ; q += 3) for (let o = 0; o < 5; o += 2) {
      const [bx, by] = T.bubbles[q][o], d = ringAt(bx, by);
      tot++; con += d; ctl += ringAt(bx + 12.75, by); if (d > 6) good++;
    }
    return { good: good / tot, contrast: con / tot, score: (con - ctl) / tot };
  }

  // all ways to label a quad's corners (TL,TR,BR,BL) that keep the right edge lengths
  function labelings(q) {
    const o = q.o, out = [], want = MODES[q.mode].ar > 1.3;
    for (let i = 0; i < 4; i++) for (const dir of [1, 3]) {
      const TL = o[i], TR = o[(i + dir) % 4], BR = o[(i + 2) % 4], BL = o[(i + 4 - dir) % 4];
      if (want && dist(TL, TR) < dist(TL, BL)) continue; // full sheet: top edge is the long one
      out.push([TL, TR, BR, BL]);
    }
    return out;
  }

  function locate(big) {
    const small = shrink(big, 1000);
    const cands = blobs(small);
    const quads = findQuad(cands);
    if (!quads.length) return { error: 'หาสี่เหลี่ยมดำไม่ครบ 4 มุม หรือภาพไม่ชัด' };
    const up = p => ({ x: (p.x + 0.5) * small.f, y: (p.y + 0.5) * small.f });
    let best = null;
    for (const q of quads.slice(0, 8)) {
      const md = MODES[q.mode], marked = orient(q, cands);
      for (const lab of marked ? [marked] : labelings(q)) {
        const pts = lab.map(p => refine(big, up(p), q.msz * small.f));
        const H = homography(md.pts, pts.map(p => [p.x, p.y]));
        if (!H) continue;
        const rc = ringCheck(big, H, md.maxQ);
        if (rc.good >= 0.6 && rc.score > 6 && (!best || rc.score > best.score))
          best = { H, mode: q.mode, maxQ: md.maxQ, corners: pts, contrast: rc.contrast, score: rc.score, warn: marked ? null : 'ไม่เห็นจุดเล็กบอกทิศ ระบบหาทิศกระดาษเอง' };
      }
      if (best && best.score > 20) break;
    }
    if (best) return best;
    return { error: 'ตำแหน่งวงกลมไม่ตรงกับแบบกระดาษคำตอบ หรือภาพไม่ชัด' };
  }

  // ---------- read bubbles ----------
  const INNER = (() => { const p = []; for (let y = -0.6; y <= 0.601; y += 0.15) for (let x = -0.6; x <= 0.601; x += 0.15) if (x * x + y * y <= 0.37) p.push([x * T.r, y * T.r]); return p; })();
  const REF = (() => { const p = []; for (const sx of [-1, 1]) for (const k of [1.45, 1.6, 1.75]) for (const vy of [-0.3, 0, 0.3]) p.push([sx * k * T.r, vy * T.r]); return p; })();

  function measure(img, H, nQ) {
    const res = [];
    for (let q = 0; q < nQ; q++) res.push(T.bubbles[q].map(([bx, by]) => {
      let s = 0, sat = 0;
      for (const [dx, dy] of INNER) { const v = sample(img, ...apply(H, bx + dx, by + dy)); s += v; if (v >= 250) sat++; }
      const rv = REF.map(([dx, dy]) => sample(img, ...apply(H, bx + dx, by + dy))).sort((a, b) => a - b);
      const white = Math.max(60, rv[Math.floor(rv.length * 0.7)]);
      return { d: Math.max(0, Math.min(1, 1 - s / INNER.length / white)), sat: sat / INNER.length, white };
    }));
    return res;
  }

  function decide(m) {
    const ds = m.flat().map(b => b.d).sort((a, b) => a - b);
    const base = ds[ds.length >> 1], top = ds[ds.length - 1], gap = top - base;
    const blank = gap < 0.2, mid = base + Math.max(0.18, gap * 0.4), low = base + Math.max(0.1, gap * 0.22);
    const ws = m.flat().map(b => b.white).sort((a, b) => a - b), wMed = ws[ws.length >> 1];
    for (const b of m.flat()) b.glare = b.sat > 0.3 && b.white > wMed + 12; // locally brighter than the rest of the sheet
    const bright = false;
    let glare = 0;
    const answers = m.map(row => {
      const marked = [], amb = [];
      if (!blank) row.forEach((b, i) => { if (b.d >= mid) marked.push(i); else if (b.d >= low) amb.push(i); });
      const gl = !bright && row.some(b => b.glare);
      let ans = null, flag = null;
      if (marked.length === 1) { ans = marked[0]; if (amb.length) flag = 'มีรอยฝนจางอีกวง'; }
      else if (marked.length > 1) {
        const s = marked.sort((a, b) => row[b].d - row[a].d);
        if (row[s[0]].d - row[s[1]].d > gap * 0.35) { ans = s[0]; flag = 'มีรอยฝนอื่นในข้อนี้'; } else flag = 'ฝนมากกว่า 1 วง';
      } else flag = amb.length ? 'ฝนจาง/ไม่ชัด' : 'ไม่ได้ฝน';
      if (gl && ans === null) { flag = 'แสงสะท้อน'; glare++; }
      return { ans, flag };
    });
    return { answers, blank, glare };
  }

  // grey picture of the sheet in template space (for showing to the teacher)
  function picture(img, H, mode, scale) {
    const W = Math.round(MODES[mode].x1 * scale), Ht = Math.round(595 * scale), data = new Uint8ClampedArray(W * Ht * 4);
    for (let y = 0; y < Ht; y++) for (let x = 0; x < W; x++) {
      const [ix, iy] = apply(H, x / scale, y / scale), v = sample(img, ix, iy), i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
    }
    return { W, H: Ht, data, scale };
  }

  // whole pipeline on a grey image {w,h,g}
  function read(img, nQ, opts = {}) {
    const loc = locate(img);
    if (loc.error) return loc;
    if (nQ > loc.maxQ) return { error: `ข้อสอบมี ${nQ} ข้อ แต่ถ่ายมาครึ่งหน้า (ได้ถึงข้อ 60) กรุณาถ่ายเต็มหน้า` };
    const blurry = loc.contrast < 28;
    const m = measure(img, loc.H, nQ);
    const pic = opts.picture === false ? null : picture(img, loc.H, loc.mode, opts.scale || 1.25);
    return { mode: loc.mode, m, pic, blurry, contrast: loc.contrast, warn: loc.warn };
  }

  return { T, MODES, read, decide, homography, apply };
})();
if (typeof module !== 'undefined') module.exports = OMR;
