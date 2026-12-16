// All geometry is in normalized, uncropped video coordinates.
const VISIBLE_MS = 320;
const RETAIN_MS = 1500;
const MAX_HALF_WIDTH = .05;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const foot = box => ({ x: box.x + box.w / 2, y: box.y + (box.head ? .5 : .94) * box.h });

// The overlay and the tracker use exactly the same boundaries. Keep room for a
// return trip when someone draws a line near the edge of the camera image.
export function gateBand({ a, b }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  const nx = -dy / length, ny = dx / length;
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  const margin = Math.min(nx ? Math.min(cx, 1 - cx) / Math.abs(nx) : Infinity,
                          ny ? Math.min(cy, 1 - cy) / Math.abs(ny) : Infinity);
  const halfWidth = clamp(margin / 4, .012, MAX_HALF_WIDTH);
  const offset = (p, d) => ({x:p.x + d * nx, y:p.y + d * ny});
  const edge = d => ({a:offset(a, d), b:offset(b, d)});
  return {negative:edge(-halfWidth), positive:edge(halfWidth), halfWidth, nx, ny, length};
}

// Apply only when editing or restoring a line, never while tracking. Leave
// room on BOTH sides for the re-arm distance used by checkLine(). Margins
// follow the normal: a horizontal gate can still span the entire width.
export function fitGate(line) {
  const band = gateBand(line);
  if (!band) return line; // The editor discards a collapsed drag on release.
  const {a,b} = line;
  const dx = b.x - a.x, dy = b.y - a.y;
  const fit = clearance => {
    const x = clearance * Math.abs(band.nx), y = clearance * Math.abs(band.ny);
    // Saved zones have four decimal places. Tolerate angle changes from
    // rounding, but never allow the re-arm boundary to leave the frame.
    const minX = Math.max(2*band.halfWidth*Math.abs(band.nx), x-.0005);
    const minY = Math.max(2*band.halfWidth*Math.abs(band.ny), y-.0005);
    if ([a,b].every(p => Math.min(p.x,1-p.x) >= minX && Math.min(p.y,1-p.y) >= minY)) return line;
    // Translate the gate intact. Shorten uniformly only when a diagonal is
    // too long to fit, preserving the angle and the selected direction.
    const scale = Math.min(1, dx ? (1-2*x)/Math.abs(dx) : 1, dy ? (1-2*y)/Math.abs(dy) : 1);
    const halfX = dx * scale / 2, halfY = dy * scale / 2;
    const center = (mid,margin) => clamp(mid, margin, 1-margin);
    const cx = center((a.x+b.x)/2, x+Math.abs(halfX));
    const cy = center((a.y+b.y)/2, y+Math.abs(halfY));
    return {a:{x:cx-halfX,y:cy-halfY}, b:{x:cx+halfX,y:cy+halfY}};
  };
  const reserve = width => Math.max(.08, 2*width+.005);
  const clearance = reserve(band.halfWidth);
  const adjusted = fit(clearance);
  // Moving a sloped line inward can also widen its band.
  if (adjusted!==line && reserve(gateBand(adjusted).halfWidth) > clearance+.0001) return fit(reserve(MAX_HALF_WIDTH));
  return adjusted;
}

// A sampled step may jump across the whole band. Clip it to the two boundary
// planes before checking both ends against the finite length of the gate.
function staysInsideGate(gate, from, to) {
  const { halfWidth: w, length } = gate;
  const low = Math.min(from.d, to.d), high = Math.max(from.d, to.d);
  if (high < -w || low > w) return true;
  const inside = u => u >= -1e-8 && u <= length + 1e-8;
  if (from.d === to.d) return inside(from.u) && inside(to.u);
  const along = d => from.u + (to.u - from.u) * (d - from.d) / (to.d - from.d);
  return inside(along(Math.max(low, -w))) && inside(along(Math.min(high, w)));
}

function overlap(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return w * h / (a.w * a.h + b.w * b.h - w * h);
}

function clean(detections) {
  const boxes = [];
  for (const item of detections) {
    if (!item) continue;
    const { x, y, w, h, score = 1 } = item;
    if (![x, y, w, h, score].every(Number.isFinite) || score <= 0) continue;
    const left = Math.max(0, x), top = Math.max(0, y);
    const width = Math.min(1, x + w) - left, height = Math.min(1, y + h) - top;
    if (width > 0 && height > 0) boxes.push({ x: left, y: top, w: width, h: height, score, head: item.head });
  }
  // The detector normally runs NMS. Only suppress near-identical residual boxes.
  boxes.sort((a, b) => b.score - a.score);
  const unique = [];
  for (const box of boxes) {
    if (!unique.some(other => overlap(box, other) > 0.91)) unique.push(box);
  }
  return unique;
}

function matchCost(track, box, now) {
  const prev = track.box;
  const dh = Math.abs(Math.log(box.h / prev.h)), dw = Math.abs(Math.log(box.w / prev.w));
  if (dh > 0.9 || dw > 1.2) return 2;
  const dt = (now - track.seen) / 1000;
  const horizon = Math.min(dt, 0.75);
  const predicted = {
    x: prev.x + track.vx * horizon, y: prev.y + track.vy * horizon,
    w: prev.w, h: prev.h
  };
  // A larger person can move further across the frame in the same time.
  const sx = Math.min(0.42, 0.018 + (prev.w + box.w) * (0.75 + 1.65 * horizon));
  const sy = Math.min(0.42, 0.014 + (prev.h + box.h) * (box.head ? .85+1.9*horizon : .45+.85*horizon));
  const distance = ref => Math.hypot(
    (box.x - ref.x + (box.w - ref.w) / 2) / sx,
    (box.y - ref.y + (box.h - ref.h) / 2) / sy
  );
  // Also allow a stop or U-turn, at a penalty compared to continued motion.
  const delta = Math.min(distance(predicted), distance(prev) + 0.28);
  if (delta > 1) return 2;
  return 0.75 * delta + 0.13 * (1 - overlap(predicted, box)) +
    0.10 * (dh + dw) + Math.min(0.24, track.misses * 0.06);
}

// Rectangular Hungarian assignment. A private empty column for each detection
// costs 1, so new arrivals need not steal an existing person's track.
function associate(tracks, boxes, now) {
  const n = boxes.length, m = tracks.length + n;
  const matches = Array(n).fill(null);
  if (!n || !tracks.length) return matches;
  const costs = boxes.map(box => tracks.map(t => matchCost(t, box, now)));
  const u = new Float64Array(n + 1), v = new Float64Array(m + 1);
  const owner = new Int32Array(m + 1), via = new Int32Array(m + 1);
  const used = new Uint8Array(m + 1), slack = new Float64Array(m + 1);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let j = 0;
    used.fill(0);
    slack.fill(Infinity);
    do {
      used[j] = 1;
      const row = owner[j];
      let step = Infinity, next = 0;
      for (let k = 1; k <= m; k++) {
        if (used[k]) continue;
        const cost = k <= tracks.length ? costs[row - 1][k - 1] : (k === tracks.length + row ? 1 : 2);
        const reduced = cost - u[row] - v[k];
        if (reduced < slack[k]) {
          slack[k] = reduced;
          via[k] = j;
        }
        if (slack[k] < step) {
          step = slack[k];
          next = k;
        }
      }
      for (let k = 0; k <= m; k++) {
        if (used[k]) {
          u[owner[k]] += step;
          v[k] -= step;
        } else slack[k] -= step;
      }
      j = next;
    } while (owner[j]);
    while (j) {
      owner[j] = owner[via[j]];
      j = via[j];
    }
  }
  for (let j = 1; j <= tracks.length; j++) {
    if (owner[j]) matches[owner[j] - 1] = tracks[j - 1];
  }
  return matches;
}

function observe(track, box, now) {
  if (track.hits) {
    const dt = Math.max(0.016, (now - track.seen) / 1000);
    const weight = track.hits === 1 ? 1 : 0.62;
    const dx = box.x - track.box.x + (box.w - track.box.w) / 2;
    const dy = box.y - track.box.y + (box.h - track.box.h) / 2;
    track.vx += weight * (clamp(dx / dt, -2, 2) - track.vx);
    track.vy += weight * (clamp(dy / dt, -2, 2) - track.vy);
  }
  track.hits++;
  track.seen = now;
  track.misses = 0;
  track.box = box;
  track.point = foot(box);
}

export class PeopleTracker {
  constructor({ mode, a, b }) {
    if (!['line', 'area'].includes(mode) || ![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) {
      throw new TypeError('Expected line or area and two finite points');
    }
    this.mode = mode;
    this.a = { ...a };
    this.b = { ...b };
    this.gate = mode === 'line' ? gateBand(this) : null;
    this.nextId = 1;
    this.forward = this.backward = this.total = this.peak = 0;
    this.clearTracks();
  }

  clearTracks() {
    this.tracks = [];
    this.current = 0;
    this.now = -Infinity;
  }

  // Preserve identities, side of the gate, and motion between adjacent windows.
  nextWindow() {
    this.forward = this.backward = 0;
    this.peak = this.total = this.mode === 'area' ? this.current : 0;
    for (const t of this.tracks) {
      if (this.mode === 'area') t.counted = t.inside && t.hits >= 2 && this.now - t.seen <= VISIBLE_MS;
    }
  }

  checkArea(t) {
    const { a, b } = this;
    const { x, y } = t.point;
    const pad = t.inside ? 0.008 : 0;
    t.inside = x >= Math.min(a.x, b.x) - pad && x <= Math.max(a.x, b.x) + pad &&
      y >= Math.min(a.y, b.y) - pad && y <= Math.max(a.y, b.y) + pad;
    if (t.hits >= 2 && t.inside && !t.counted) {
      t.counted = true;
      this.total++;
    }
  }

  checkLine(t) {
    if (!this.gate) return;
    const { nx, ny, halfWidth } = this.gate;
    const x = t.point.x - this.a.x, y = t.point.y - this.a.y;
    const prev = t.gatePoint;
    const here = t.gatePoint = { d:x * nx + y * ny, u:x * ny - y * nx };
    const distance = Math.abs(here.d);
    const side = distance + 1e-8 >= halfWidth ? Math.sign(here.d) : 0;
    const clear = distance + 1e-8 >= 2 * halfWidth;

    // After a passage the same track must leave the vicinity before another
    // passage can count. Neighbouring tracks have independent locks.
    if (t.locked) {
      if (clear) { t.locked = false; t.side = side; }
      return;
    }
    // If we pick up a new track inside the gate it might be someone who was
    // just occluded while loitering. Wait for a clear side before arming.
    if (!prev || !staysInsideGate(this.gate, prev, here)) {
      t.side = side;
      t.locked = !side;
      t.pending = false;
      return;
    }
    if (!side || side === t.side) {
      t.pending = false;
      return;
    }
    // Confirm the far boundary on a second observation or immediately if
    // already well clear. A single noisy frame just across it is insufficient.
    const confirmed = clear || t.pending;
    t.pending = true;
    if (!confirmed || this.now - (t.passage ?? -Infinity) < 280) return;
    if (side > 0) this.forward++;
    else this.backward++;
    this.total++;
    t.passage = this.now;
    t.side = side;
    t.pending = false;
    t.locked = !clear;
  }

  // Call once per detector result, including empty results. Never use render
  // frames between inferences as evidence that a person has disappeared.
  update(detections, nowMs = performance.now()) {
    if (!Number.isFinite(nowMs)) throw new TypeError('Expected a finite time in milliseconds');
    this.now = Math.max(this.now, nowMs);
    this.tracks = this.tracks.filter(t => this.now - t.seen <= RETAIN_MS);
    const boxes = clean(detections);
    const matches = associate(this.tracks, boxes, this.now);
    for (const t of this.tracks) t.misses++;
    boxes.forEach((box, i) => {
      let t = matches[i];
      if (!t) {
        t = { id: this.nextId++, hits: 0, vx: 0, vy: 0, side: 0, inside: false };
        this.tracks.push(t);
      }
      observe(t, box, this.now);
      if (this.mode === 'area') this.checkArea(t);
      else this.checkLine(t);
    });
    const tracks = this.tracks
      .filter(t => t.hits >= 2 && this.now - t.seen <= VISIBLE_MS)
      .map(t => ({ id: t.id, ...t.box, point: { ...t.point }, inside: t.inside }));
    this.current = this.mode === 'area' ? tracks.filter(t => t.inside).length : tracks.length;
    this.peak = Math.max(this.peak, this.current);
    const { forward, backward, total, current, peak } = this;
    return { tracks, forward, backward, total, current, peak };
  }
}
