// All geometry is in normalized, uncropped video coordinates.
const VISIBLE_MS = 320;
const RETAIN_MS = 1500;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const foot = box => ({ x: box.x + box.w / 2, y: box.y + (box.head ? .5 : .94) * box.h });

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

  checkLine(t, previous) {
    const { a, b } = this;
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) return;
    const p = t.point;
    const distance = ((p.y - a.y) * dx - (p.x - a.x) * dy) / length;
    // Test the actual crossing point against the finite gate. A chord between
    // distant samples on opposite sides of the deadband can cut a corner.
    if (t.side && t.side * t.distance > 0 && t.side * distance <= 0) {
      const f = t.distance / (t.distance - distance);
      const x = previous.x + (p.x - previous.x) * f;
      const y = previous.y + (p.y - previous.y) * f;
      const along = ((x - a.x) * dx + (y - a.y) * dy) / (length * length);
      t.crossed = along >= -1e-8 && along <= 1 + 1e-8;
    }
    t.distance = distance;
    const band = clamp((Math.abs(dx) * t.box.h * 0.055 + Math.abs(dy) * t.box.w * 0.1) / length, 0.014, 0.038);
    if (Math.abs(distance) < band) {
      t.since = null;
      return;
    }
    const separated = Math.abs(distance) >= 2.2 * band;
    const side = Math.sign(distance);
    if (side !== t.side) {
      // A track born on the line needs evidence beyond normal detector jitter.
      // A brief jump in estimated shoe position must not create an instant U-turn.
      const cooled = this.now - (t.passage ?? -Infinity) >= 280;
      if (t.side && t.crossed && cooled && (t.armed || (!t.counted && separated))) {
        if (side > 0) this.forward++;
        else this.backward++;
        this.total++;
        t.passage = this.now;
        t.counted = true;
        t.armed = false;
      }
      t.side = side;
      t.since = this.now;
    }
    t.crossed = false;
    // A real turnaround may be fast. Re-arm on clear separation or a stable dwell.
    t.since ??= this.now;
    if (separated || this.now - t.since >= 420) t.armed = true;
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
        t = { id: this.nextId++, hits: 0, vx: 0, vy: 0, side: 0, armed: false, inside: false };
        this.tracks.push(t);
      }
      const previous = t.point;
      observe(t, box, this.now);
      if (this.mode === 'area') this.checkArea(t);
      else this.checkLine(t, previous);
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
