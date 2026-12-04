// Deliberately independent of the tree and production narrow phase.
export function brute(shapes, x, y) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    if (!shape.pick && !shape.blocker) continue;
    const hit = shape.points ? shape.points.some(([bx, by], j) => {
      if (!j) return false;
      const [ax, ay] = shape.points[j - 1];
      const dx = bx - ax, dy = by - ay, px = x - ax, py = y - ay;
      if (px * dx + py * dy <= 0) return px ** 2 + py ** 2 <= 25;
      const qx = x - bx, qy = y - by;
      if (qx * dx + qy * dy >= 0) return qx ** 2 + qy ** 2 <= 25;
      if (dx === 0) return Math.abs(px) <= 5;
      if (dy === 0) return Math.abs(py) <= 5;
      return (px * dy - py * dx) ** 2 <= 25 * (dx ** 2 + dy ** 2);
    }) : x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h;
    if (hit) return shape.pick ?? null;
  }
  return null;
}

export function probes(shapes) {
  const cases = [[-103, -103], [-64, 0], [0, 0], [64, 64]];
  const kinds = new Map();
  for (const shape of shapes) {
    if (!shape.pick && !shape.blocker) continue;
    const key = shape.pick?.member === undefined ? shape.kind : shape.kind + ':member';
    const set = kinds.get(key) ?? [];
    set.push(shape);
    kinds.set(key, set);
  }
  for (const kind of kinds.values()) {
    for (let i = 0; i < kind.length; i += Math.ceil(kind.length / 30)) {
      const {x, y, w, h, points} = kind[i];
      if (!points) {
        cases.push([x, y], [x + w, y + h], [x + w / 2, y + h / 2], [x + w + 0.01, y + h]);
        continue;
      }
      for (let j = 1; j < points.length; j++) {
        const [ax, ay] = points[j - 1], [bx, by] = points[j];
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        cases.push([ax, ay], [mx, my], [Math.floor(mx / 64) * 64, Math.floor(my / 64) * 64]);
        if (ax === bx) cases.push([ax + 5, my], [ax + 5.01, my], [ax - 5, my]);
        if (ay === by) cases.push([mx, ay + 5], [mx, ay + 5.01], [mx, ay - 5]);
      }
    }
  }
  return cases;
}
