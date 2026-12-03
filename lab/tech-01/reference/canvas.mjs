const paint = {
  body: {fill: '#dce7f1', stroke: '#315a82', width: 3},
  panel: {fill: '#d1dfed', stroke: '#527499'},
  board: {fill: '#64748b', stroke: '#384b62'},
  anchor: {fill: '#254f78'},
  optic: {fill: '#a42b20'},
  socket: {fill: '#fff', stroke: '#718196'},
  route: {stroke: '#526e89', width: 3},
  continuation: {stroke: '#526e89', width: 3, dash: [6, 3]},
  portal: {fill: '#176d64'},
  cable: {stroke: '#a42b20', width: 4},
  text: {fill: '#172539'},
  selection: {stroke: '#b13700', width: 3},
};

function drawShape(ctx, shape, scale) {
  const {fill, stroke, width = 1, dash = []} = paint[shape.kind];
  if (shape.kind === 'text') {
    ctx.fillStyle = fill;
    ctx.fillText(shape.text, shape.x, shape.y);
    return;
  }
  ctx.beginPath();
  if (shape.points) {
    const [first, ...rest] = shape.points;
    ctx.moveTo(...first);
    for (const point of rest) ctx.lineTo(...point);
  } else {
    ctx.roundRect(shape.x, shape.y, shape.w, shape.h, 2);
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = shape.kind === 'selection' ? width / scale : width;
    ctx.setLineDash(dash);
    ctx.stroke();
  }
}

export function renderer(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Canvas 2D context unavailable');
  let shapes, overlay, camera;
  let cssWidth, cssHeight, dpr;
  function resize({width, height}) {
    cssWidth = width;
    cssHeight = height;
    dpr = devicePixelRatio;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.miterLimit = 4; // SVG default for the acute joins of exact Cable lines.
  }
  resize(canvas.getBoundingClientRect());
  const observer = new ResizeObserver(([entry]) => {
    const {width, height} = entry.contentRect;
    if (width === cssWidth && height === cssHeight && dpr === devicePixelRatio) return;
    resize(entry.contentRect);
    submit();
  });
  observer.observe(canvas);

  function submit() {
    if (!camera || !cssWidth || !cssHeight) return;
    const {x, y, scale} = camera;
    const sx = canvas.width / cssWidth, sy = canvas.height / cssHeight;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale * sx, 0, 0, scale * sy, x * sx, y * sy);
    ctx.font = '14px system-ui';
    for (const shape of shapes) drawShape(ctx, shape, scale);
    if (overlay) drawShape(ctx, overlay, scale);
  }
  return {
    render(next) { shapes = next; },
    selection(next) { overlay = next; },
    camera(next) { camera = next; },
    submit,
    dispose() {
      observer.disconnect();
      canvas.width = canvas.height = 0;
      shapes = overlay = camera = undefined;
    },
    contextAttributes: () => ctx.getContextAttributes(),
  };
}
