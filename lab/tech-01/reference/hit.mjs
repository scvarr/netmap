const cell = 64;
const key = (x, y) => Math.floor(x / cell) + ':' + Math.floor(y / cell);

function near(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx - x, ay + t * dy - y) <= 5;
}

export function index(shapes) {
  const cells = new Map();
  for (const shape of shapes) {
    if (!shape.pick && !shape.blocker) continue;
    const bounds = shape.points
      ? [Math.min(...shape.points.map(p => p[0])) - 5, Math.min(...shape.points.map(p => p[1])) - 5,
         Math.max(...shape.points.map(p => p[0])) + 5, Math.max(...shape.points.map(p => p[1])) + 5]
      : [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
    for (let x = Math.floor(bounds[0] / cell); x <= Math.floor(bounds[2] / cell); x++) {
      for (let y = Math.floor(bounds[1] / cell); y <= Math.floor(bounds[3] / cell); y++) {
        const k = key(x * cell, y * cell);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(shape);
      }
    }
  }
  return (x, y) => {
    const candidates = cells.get(key(x, y)) ?? [];
    for (let i = candidates.length - 1; i >= 0; i--) {
      const shape = candidates[i];
      const hit = shape.points
        ? shape.points.some((p, j) => j > 0 && near(x, y, shape.points[j - 1], p))
        : x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h;
      if (hit) return shape.pick ?? null;
    }
    return null;
  };
}
