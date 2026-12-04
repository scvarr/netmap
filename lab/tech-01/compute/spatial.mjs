// One leaf record per rectangle or segment. Morton ordering groups nearby
// centers, and the hierarchy rejects by actual padded bounds, not by center.
const tolerance = 5;
const leafSize = 8;

function morton(x, y) {
  let code = 0;
  for (let bit = 0; bit < 15; bit++) {
    code |= ((x >> bit) & 1) << (2 * bit);
    code |= ((y >> bit) & 1) << (2 * bit + 1);
  }
  return code;
}

export function buildIndex(shapes) {
  const entries = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function add(shape, segment, left, top, right, bottom) {
    const cx = (left + right) / 2, cy = (top + bottom) / 2;
    minX = Math.min(minX, cx);
    minY = Math.min(minY, cy);
    maxX = Math.max(maxX, cx);
    maxY = Math.max(maxY, cy);
    entries.push({shape, segment, left, top, right, bottom, cx, cy});
  }
  for (const [ordinal, shape] of shapes.entries()) {
    if (!shape.pick && !shape.blocker) continue;
    if (!shape.points) {
      add(ordinal, 0, shape.x, shape.y, shape.x + shape.w, shape.y + shape.h);
      continue;
    }
    for (let segment = 1; segment < shape.points.length; segment++) {
      const [ax, ay] = shape.points[segment - 1], [bx, by] = shape.points[segment];
      add(ordinal, segment, Math.min(ax, bx) - tolerance, Math.min(ay, by) - tolerance,
        Math.max(ax, bx) + tolerance, Math.max(ay, by) + tolerance);
    }
  }

  const scaleX = 32767 / (maxX - minX || 1), scaleY = 32767 / (maxY - minY || 1);
  for (const entry of entries) entry.code = morton((entry.cx - minX) * scaleX, (entry.cy - minY) * scaleY);
  entries.sort((a, b) => a.code - b.code);
  const records = new Uint32Array(entries.length * 2);
  const boxes = new Float64Array(entries.length * 4);
  const leafCount = Math.ceil(entries.length / leafSize);
  const base = 2 ** Math.ceil(Math.log2(Math.max(1, leafCount)));
  const bounds = new Float64Array(base * 8);
  for (let i = 0; i < base * 2; i++) bounds.set([Infinity, Infinity, -Infinity, -Infinity], i * 4);
  function merge(offset, from, source) {
    bounds[offset] = Math.min(bounds[offset], source[from]);
    bounds[offset + 1] = Math.min(bounds[offset + 1], source[from + 1]);
    bounds[offset + 2] = Math.max(bounds[offset + 2], source[from + 2]);
    bounds[offset + 3] = Math.max(bounds[offset + 3], source[from + 3]);
  }
  entries.forEach(({shape, segment, left, top, right, bottom}, i) => {
    records.set([shape, segment], i * 2);
    boxes.set([left, top, right, bottom], i * 4);
    merge((base + Math.floor(i / leafSize)) * 4, i * 4, boxes);
  });
  for (let i = base - 1; i > 0; i--) {
    merge(i * 4, i * 8, bounds);
    merge(i * 4, i * 8 + 4, bounds);
  }
  return {records, boxes, bounds, base};
}

export const indexBuffers = ({records, boxes, bounds}) => [records.buffer, boxes.buffer, bounds.buffer];

function near(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx - x, ay + t * dy - y) <= tolerance;
}

export function lookup(shapes, {records, boxes, bounds, base}, x, y, stats) {
  let winner = -1;
  const contains = (array, i) => x >= array[i] && y >= array[i + 1] &&
    x <= array[i + 2] && y <= array[i + 3];
  function search(node) {
    if (!contains(bounds, node * 4)) return;
    if (node < base) {
      search(node * 2);
      search(node * 2 + 1);
      return;
    }
    const first = (node - base) * leafSize;
    const end = Math.min(first + leafSize, records.length / 2);
    for (let i = first; i < end; i++) {
      if (!contains(boxes, i * 4)) continue;
      if (stats) stats.candidates++;
      const ordinal = records[i * 2], segment = records[i * 2 + 1];
      if (ordinal <= winner) continue;
      const {points} = shapes[ordinal];
      if (!segment || near(x, y, points[segment - 1], points[segment])) winner = ordinal;
    }
  }
  search(1);
  return shapes[winner]?.pick ?? null;
}
