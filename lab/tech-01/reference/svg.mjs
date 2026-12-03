const ns = 'http://www.w3.org/2000/svg';
function element(tag, attributes) {
  const node = document.createElementNS(ns, tag);
  for (const [key, val] of Object.entries(attributes)) node.setAttribute(key, val);
  return node;
}

export function renderer(svg) {
  const layer = element('g', {});
  svg.replaceChildren(layer);
  return {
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
      layer.replaceChildren(fragment);
    },
    camera({x, y, scale}) {
      layer.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
    },
  };
}
