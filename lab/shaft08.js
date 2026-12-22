// 0.8. The frozen grip search and head rescue differ only in which anchor
// is required. A shaft-only fit uses stricter ROI, support and rivalry gates.
// Angles describe unoriented image lines. Endpoints bound a fit inside the ROI,
// and must never be treated as the physical ends of the club.
export const axisDelta = (a, b) => ((b - a + 270) % 180) - 90;
export const axisDistance = (a, b) => Math.abs(axisDelta(a, b));
export const axisOf = ([x, y], [u, v]) => (Math.atan2(y - v, u - x) * 180 / Math.PI + 360) % 180;
export const withheld = (reason, diagnostics = {}) => ({
  status: 'withheld',
  reason,
  angleDeg: null,
  ...diagnostics
});

function selectRegion(w, h, boxes, fullHeight, temporal = false) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || !Number.isFinite(fullHeight) ||
    fullHeight < h || !Array.isArray(boxes)) return withheld('invalid input');
  const selected = [
    [],
    [],
    []
  ];
  for (const b of boxes) {
    if (!b || !Number.isFinite(b.score) || b.score < 0 || b.score > 1 || !Number.isInteger(b.class) || !
      selected[b.class]) return withheld('invalid detection');
    if (b.score < (temporal && b.class === 0 ? .25 : .5)) continue;
    const r = b.xyxy;
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) || r[2] <= r[0] || r[3] <= r[1] || r[
      0] < 0 || r[1] < 0 || r[2] > w || r[3] > h) return withheld('invalid detection');
    selected[b.class].push(b);
  }
  const [ss, hh, gg] = selected;
  if (ss.length !== 1 || gg.length > 1 || hh.length > 1) return withheld(
    'missing or ambiguous shaft or anchors');
  const mode = gg.length ? 'grip' : hh.length ? 'head' : 'partial';
  const [x0, y0, x1, y1] = ss[0].xyxy, bw = x1 - x0, bh = y1 - y0, D = Math.hypot(bw, bh);
  if (bw <= 4 || bh <= 4 || D < Math.max(30, fullHeight * .05)) return withheld('short shaft ROI');
  if (temporal) {
    // Only reconsider a weak, uniquely localized shaft or a strong unanchored one.
    if (D < Math.max(60,fullHeight*.065) || (mode === 'partial' ? ss[0].score < .75 : ss[0].score >= .5))
      return withheld('ineligible for temporal check');
  }
  if (!temporal && mode === 'partial' && (ss[0].score < .75 || D < Math.max(60, fullHeight * .065) || Math.min(bw, bh) / Math
      .max(bw, bh) > .46)) return withheld('weak or wide unanchored ROI');
  const anchor = ({
    xyxy: [x, y, u, v]
  }) => ({
    x: (x + u) / 2,
    y: (y + v) / 2,
    r: Math.hypot(u - x, v - y) / 2
  });
  return {
    temporal, mode,
    x0,
    y0,
    x1,
    y1,
    bw,
    bh,
    D,
    g: mode === 'partial' ? null : anchor(gg[0] || hh[0]),
    head: gg.length && hh.length ? anchor(hh[0]) : null
  };
}

// A callback is only asked for the relevant patch, at source resolution.
// This keeps full-resolution reads bounded by the ROI, including on mobile.
export function fitFrame(w, h, boxes, readGray, temporal = false) {
  const roi = selectRegion(w, h, boxes, h, temporal);
  if (roi.status) return roi;
  const pad = Math.ceil(5 * Math.max(1, roi.D / 360)) + 2;
  const x = Math.max(0, Math.floor(roi.x0) - pad),
    y = Math.max(0, Math.floor(roi.y0) - pad);
  const width = Math.min(w, Math.ceil(roi.x1) + pad) - x,
    height = Math.min(h, Math.ceil(roi.y1) + pad) - y;
  const gray = readGray(x, y, width, height);
  return search(gray, width, height, roi, x, y);
}

export function fitShaftPixels(gray, w, h, boxes, fullHeight = h) {
  const roi = selectRegion(w, h, boxes, fullHeight);
  return roi.status ? roi : search(gray, w, h, roi, 0, 0);
}

export function luma(rgb, channels = 4) {
  if (!rgb || ![3, 4].includes(channels) || rgb.length % channels) throw Error('Invalid RGB data');
  const gray = new Float32Array(rgb.length / channels);
  for (let i = 0, k = 0; i < gray.length; i++, k += channels) gray[i] = .299 * rgb[k] + .587 * rgb[k + 1] +
    .114 * rgb[k + 2];
  return gray;
}

function search(gray, w, h, roi, left, top) {
  const {
    mode,
    x0,
    y0,
    x1,
    y1,
    bw,
    bh,
    D,
    g,
    head
  } = roi;
  const fail = (reason, info) => withheld(reason, {
    mode,
    ...info
  });
  if (!gray || gray.length !== w * h) return fail('invalid pixel buffer');
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2;
  const scale = Math.max(1, D / 360),
    step = scale,
    margin = 2 * scale;
  const sample = (x, y) => {
    x -= left;
    y -= top;
    const a = Math.floor(x),
      b = Math.floor(y);
    if (a < 0 || b < 0 || a >= w - 1 || b >= h - 1) return NaN;
    const u = x - a,
      v = y - b,
      i = b * w + a;
    return (gray[i] * (1 - u) + gray[i + 1] * u) * (1 - v) + (gray[i + w] * (1 - u) + gray[i + w + 1] * u) * v
  };
  const cand = [];
  for (let angle = 0; angle < 180; angle += 1) {
    const t = angle * Math.PI / 180,
      dx = Math.cos(t),
      dy = -Math.sin(t),
      nx = -dy,
      ny = dx;
    if (Math.abs(dx) * D < bw * .62 || Math.abs(dy) * D < bh * .62) continue;
    const bound = (Math.abs(nx) * bw + Math.abs(ny) * bh) / 2;
    for (let off = -bound; off <= bound; off += step) {
      const px = cx + off * nx,
        py = cy + off * ny;
      if (g && Math.abs((g.x - px) * nx + (g.y - py) * ny) > g.r * .9 + margin) continue;
      if (head && Math.abs((head.x - px) * nx + (head.y - py) * ny) > head.r * .9 + margin) continue;
      let lo = -Infinity,
        hi = Infinity;
      for (const [p, d, a, b] of [
          [px, dx, x0, x1],
          [py, dy, y0, y1]
        ]) {
        if (Math.abs(d) < 1e-8) {
          if (p < a || p > b) {
            lo = 1;
            hi = 0;
            break
          }
        } else {
          const u = (a - p) / d,
            v = (b - p) / d;
          lo = Math.max(lo, Math.min(u, v));
          hi = Math.min(hi, Math.max(u, v))
        }
      }
      const L = hi - lo;
      if (L < D * .70) continue;
      const tg = g ? (g.x - px) * dx + (g.y - py) * dy : 0;
      if (g && Math.min(Math.abs(tg - lo), Math.abs(tg - hi)) > g.r * 1.6 + margin) continue;
      if (head) {
        const th = (head.x - px) * dx + (head.y - py) * dy;
        if ((tg - (lo + hi) / 2) * (th - (lo + hi) / 2) >= 0 || Math.min(Math.abs(th - lo), Math.abs(th - hi)) >
          head.r * 1.6 + margin) continue
      }
      let n = 0,
        good = 0,
        sum = 0,
        pol = 0;
      const bins = new Uint8Array(10);
      for (let j = 0; j < 60; j++) {
        const u = lo + (j + .5) / 60 * L,
          x = px + u * dx,
          y = py + u * dy,
          c = sample(x, y);
        let best = 0,
          sign = 0;
        for (const rad of [2 * scale, 3.5 * scale, 5 * scale]) {
          const a = sample(x + nx * rad, y + ny * rad) - c,
            b = sample(x - nx * rad, y - ny * rad) - c;
          if (a * b > 0) {
            const s = Math.min(Math.abs(a), Math.abs(b));
            if (s > best) {
              best = s;
              sign = Math.sign(a)
            }
          }
        }
        if (!Number.isFinite(c)) continue;
        n++;
        sum += Math.min(45, best);
        if (best >= 8) {
          good++;
          pol += sign;
          bins[Math.floor(j / 6)]++
        }
      }
      if (n < 50) continue;
      const coverage = good / n,
        continuity = bins.filter(x => x >= 2).length / 10,
        polarity = good ? Math.abs(pol) / good : 0;
      const score = sum / n * (.5 + .5 * continuity) * (.7 + .3 * polarity) * Math.min(1, L / D);
      cand.push({
        angle,
        off,
        score,
        coverage,
        continuity,
        polarity,
        endpoints: [
          [px + lo * dx, py + lo * dy],
          [px + hi * dx, py + hi * dy]
        ],
        lengthPx: L
      });
    }
  }
  cand.sort((a, b) => b.score - a.score);
  const best = cand[0];
  if (!best) return fail('no geometrically compatible line');

  const alt = cand.find(c => axisDistance(c.angle, best.angle) >= 6);
  const ratio = alt && best.score > 0 ? alt.score / best.score : 0;
  const info = {
    ridgeScore: best.score,
    coverage: best.coverage,
    continuity: best.continuity,
    polarity: best.polarity,
    alternativeRatio: ratio
  };

  if (roi.temporal || mode === 'partial') {
    if (best.score < 12 || best.coverage < .72 || best.continuity < .9 || best.polarity < .8) return fail(
      'weak or fragmented pixel ridge', info);
    if (ratio > .65) return fail('competing line orientations', info);
  } else {
    if (best.score < 5 || best.coverage < .45 || best.continuity < .6 || (best.polarity < .35 && !(best
        .coverage >= .85 && best.continuity >= .9 && best.score >= 18 && ratio < .5))) return fail(
      'weak or fragmented pixel ridge', info);
    if (ratio > .82) return fail('competing line orientations', info);

  }
  return {
    status: 'candidate',
    mode,
    angleDeg: best.angle,
    endpoints: best.endpoints,
    lengthPx: best.lengthPx,
    ...info
  };
}
