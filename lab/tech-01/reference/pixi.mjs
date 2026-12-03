import { Container, Graphics, Sprite, Texture, VERSION, WebGLRenderer, WebGPURenderer } from 'pixi.js';

const paint = {
  body: {fill: '#dce7f1', stroke: '#315a82', width: 3},
  panel: {fill: '#d1dfed', stroke: '#527499'},
  board: {fill: '#64748b', stroke: '#384b62'},
  anchor: {fill: '#254f78'},
  optic: {fill: '#a42b20'},
  socket: {fill: '#fff', stroke: '#718196'},
  route: {stroke: '#526e89', width: 3},
  continuation: {stroke: '#526e89', width: 3},
  portal: {fill: '#176d64'},
  cable: {stroke: '#a42b20', width: 4},
  selection: {stroke: '#b13700', width: 3},
};

function dashedLine(graphics, [first, ...points]) {
  graphics.moveTo(...first);
  let [x, y] = first;
  let ink = true, remaining = 6;
  for (const [endX, endY] of points) {
    const dx = endX - x, dy = endY - y;
    const length = Math.hypot(dx, dy);
    for (let offset = 0; offset < length;) {
      const step = Math.min(remaining, length - offset);
      offset += step;
      remaining -= step;
      const nextX = x + dx * (offset / length), nextY = y + dy * (offset / length);
      if (ink) graphics.lineTo(nextX, nextY);
      else graphics.moveTo(nextX, nextY);
      if (remaining === 0) {
        ink = !ink;
        remaining = ink ? 6 : 3;
      }
    }
    x = endX;
    y = endY;
  }
}

function geometry(graphics, shape, scale = 1) {
  const {fill, stroke, width = 1} = paint[shape.kind];
  if (shape.kind === 'continuation') dashedLine(graphics, shape.points);
  else if (shape.points) {
    const [first, ...rest] = shape.points;
    graphics.moveTo(...first);
    for (const point of rest) graphics.lineTo(...point);
  } else graphics.roundRect(shape.x, shape.y, shape.w, shape.h, 2);
  if (fill) graphics.fill(fill);
  if (stroke) graphics.stroke({color: stroke, width: width / scale, cap: 'butt', join: 'miter', miterLimit: 4});
}

const font = '14px system-ui';

function labelTexture(text, measure, timed) {
  const {actualBoundingBoxAscent, actualBoundingBoxDescent, actualBoundingBoxLeft, actualBoundingBoxRight, width} =
    timed('gpuGlyphMeasure', () => measure.measureText(text));
  // Preserve the alphabetic baseline and leave padding for texture filtering.
  const left = Math.ceil(Math.max(0, actualBoundingBoxLeft)) + 2;
  const top = Math.ceil(actualBoundingBoxAscent) + 2;
  const resolution = 2;
  const surface = timed('gpuGlyphRaster', () => {
    const canvas = document.createElement('canvas');
    canvas.width = (left + Math.ceil(Math.max(width, actualBoundingBoxRight)) + 2) * resolution;
    canvas.height = (top + Math.ceil(Math.max(0, actualBoundingBoxDescent)) + 2) * resolution;
    const ctx = canvas.getContext('2d');
    ctx.scale(resolution, resolution);
    ctx.font = font;
    ctx.fillStyle = '#172539';
    ctx.fillText(text, left, top);
    return canvas;
  });
  const texture = timed('gpuTextureCreate', () => Texture.from({resource: surface, resolution, autoGenerateMipmaps: true}, true));
  return {texture, left, top};
}

function timeCalls(target, methods, phase, timed) {
  for (const key of methods) {
    const original = target[key].bind(target);
    target[key] = (...args) => timed(phase, () => original(...args));
  }
}

const software = /swiftshader|llvmpipe|lavapipe|software|basic render|warp/i;

export async function pixiRenderer(canvas, mode, phases, record, onLoss) {
  let initializing = true;
  const timed = (key, fn) => {
    const start = performance.now();
    const result = fn();
    const elapsed = performance.now() - start;
    if (initializing) phases[key] = (phases[key] ?? 0) + elapsed;
    else record(key, elapsed);
    return result;
  };
  const rect = canvas.getBoundingClientRect();
  const options = {canvas, width: rect.width, height: rect.height, resolution: devicePixelRatio,
    backgroundAlpha: 0, antialias: true, eventFeatures: {move: false, globalMove: false, click: false, wheel: false},
    accessibilityOptions: {enabled: false}};
  const backendStart = performance.now();
  let renderer, attributes, device, gl;
  if (mode === 'R4') {
    if (!isSecureContext) throw Error('R4: WebGPU requires a secure context');
    if (!navigator.gpu) throw Error('R4: navigator.gpu unavailable');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw Error('R4: requestAdapter returned null');
    const {vendor, architecture, device: adapterDevice, description, isFallbackAdapter} = adapter.info;
    if (isFallbackAdapter || software.test([vendor, architecture, description].join(' '))) {
      throw Error('R4: software WebGPU adapter: ' + JSON.stringify({vendor, architecture, description, isFallbackAdapter}));
    }
    device = await adapter.requestDevice();
    timeCalls(device, ['createShaderModule', 'createRenderPipeline'], 'gpuShaderApi', timed);
    timeCalls(device, ['createTexture'], 'gpuTextureAllocateApi', timed);
    timeCalls(device.queue, ['copyExternalImageToTexture', 'writeTexture'], 'gpuTextureUploadApi', timed);
    renderer = new WebGPURenderer();
    await renderer.init({...options, gpu: {adapter, device}});
    if (renderer.gpu.device !== device || !canvas.getContext('webgpu')) throw Error('R4: WebGPU context mismatch');
    timeCalls(renderer.texture, ['onUpdateMipmaps'], 'gpuMipmapApi', timed);
    attributes = {backend: 'WebGPU', vendor, architecture, adapterDevice, description, isFallbackAdapter};
  } else {
    gl = canvas.getContext('webgl2', {alpha: true, antialias: true, stencil: true, failIfMajorPerformanceCaveat: true});
    if (!gl) throw Error('R3: no WebGL2 context without a major performance caveat');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const driver = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    if (!driver || software.test(driver)) throw Error('R3: hardware WebGL renderer unverified: ' + driver);
    timeCalls(gl, ['compileShader', 'linkProgram'], 'gpuShaderApi', timed);
    timeCalls(gl, ['createTexture'], 'gpuTextureAllocateApi', timed);
    timeCalls(gl, ['texImage2D', 'texSubImage2D', 'texStorage2D'], 'gpuTextureUploadApi', timed);
    timeCalls(gl, ['generateMipmap'], 'gpuMipmapApi', timed);
    renderer = new WebGLRenderer();
    await renderer.init({...options, context: gl});
    if (renderer.gl !== gl) throw Error('R3: WebGL context mismatch');
    attributes = {backend: 'WebGL2', driver, context: gl.getContextAttributes()};
  }
  phases.gpuBackendInit = performance.now() - backendStart;
  initializing = false;

  const objectsStart = performance.now();
  const stage = new Container({eventMode: 'none'});
  const content = new Container();
  const highlight = new Graphics();
  stage.addChild(content, highlight);
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = font;
  let overlay, selectionScale;
  let labels = new Map();
  function submit() {
    renderer.render(stage);
  }
  const observer = new ResizeObserver(([entry]) => {
    const {width, height} = entry.contentRect;
    if (width === renderer.screen.width && height === renderer.screen.height && devicePixelRatio === renderer.resolution) return;
    renderer.resize(width, height, devicePixelRatio);
    submit();
  });
  observer.observe(canvas);
  phases.gpuRootObjects = performance.now() - objectsStart;
  let disposed = false;
  const reportLoss = reason => { if (!disposed) onLoss?.(reason); };
  const lost = event => {
    event.preventDefault();
    reportLoss('webglcontextlost');
  };
  if (gl) canvas.addEventListener('webglcontextlost', lost);
  if (device) device.lost.then(info => reportLoss('device.lost: ' + info.reason));
  return {
    resources: () => ({graphicsAndSprites: content.children.length + 1, labelTextures: labels.size, gpuContexts: 1}),
    lose() {
      if (device) { device.destroy(); return true; }
      const extension = gl.getExtension('WEBGL_lose_context');
      extension?.loseContext();
      return Boolean(extension);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      stage.destroy({children: true});
      for (const {texture} of labels.values()) texture.destroy(true);
      labels.clear();
      renderer.destroy();
      device?.destroy();
      canvas.width = canvas.height = 0;
    },
    contextAttributes: () => ({...attributes, pixi: VERSION, renderer: renderer.name, secureContext: isSecureContext}),
    render(shapes) {
      const previous = content.removeChildren();
      const nextLabels = new Map();
      timed('gpuSceneObjects', () => {
        for (const shape of shapes) {
          if (shape.kind === 'text') {
            const label = nextLabels.get(shape.text) ?? labels.get(shape.text) ?? labelTexture(shape.text, measure, timed);
            nextLabels.set(shape.text, label);
            const sprite = new Sprite(label.texture);
            sprite.position.set(shape.x - label.left, shape.y - label.top);
            content.addChild(sprite);
          } else {
            const graphics = new Graphics();
            geometry(graphics, shape);
            content.addChild(graphics);
          }
        }
      });
      timed('gpuRelease', () => {
        for (const child of previous) child.destroy();
        for (const [text, {texture}] of labels) if (!nextLabels.has(text)) texture.destroy(true);
      });
      labels = nextLabels;
    },
    camera({x, y, scale}) {
      stage.position.set(x, y);
      stage.scale.set(scale);
      if (selectionScale !== scale) {
        selectionScale = scale;
        this.selection(overlay);
      }
    },
    selection(shape) {
      overlay = shape;
      highlight.clear();
      if (shape) geometry(highlight, shape, selectionScale);
    },
    submit,
  };
}
