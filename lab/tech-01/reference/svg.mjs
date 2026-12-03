const ns = 'http://www.w3.org/2000/svg';
function element(tag, attributes) {
  const node = document.createElementNS(ns, tag);
  for (const [key, val] of Object.entries(attributes)) node.setAttribute(key, val);
  return node;
}

export function renderer(svg) {
  const layer = element('g', {});
  const primitives = element('g', {});
  const selection = element('g', {'aria-hidden': 'true', 'pointer-events': 'none'});
  layer.append(primitives, selection);
  svg.replaceChildren(layer);
  return {
    dispose() { svg.replaceChildren(); },
    render(shapes) {
      const fragment = document.createDocumentFragment();
      for (const s of shapes) {
        const attributes = {class: s.kind, 'data-shape': s.id};
        let node;
        if (s.points) {
          node = element('polyline', {...attributes, points: s.points.map(p => p.join(',')).join(' ')});
        } else if (s.kind === 'text') {
          node = element('text', {...attributes, x: s.x, y: s.y});
          node.textContent = s.text;
        } else {
          node = element('rect', {...attributes, x: s.x, y: s.y, width: s.w, height: s.h, rx: 2});
        }
        fragment.append(node);
      }
      primitives.replaceChildren(fragment);
    },
    selection(shape) {
      selection.replaceChildren(...(shape ? [element('rect', {class: shape.kind,
        'data-selection-for': shape.target, x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: 2})] : []));
    },
    camera({x, y, scale}) {
      layer.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
    },
  };
}
