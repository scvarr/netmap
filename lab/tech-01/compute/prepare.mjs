import {prepare, visible} from '../reference/scene.mjs';
import {buildIndex, indexBuffers} from './spatial.mjs';

export function prepareView(bytes, kind, view, started = () => {}) {
  const ms = {};
  function measure(name, fn) {
    const start = performance.now();
    const result = fn();
    ms[name] = performance.now() - start;
    return result;
  }
  started();
  const source = measure('parse', () => JSON.parse(new TextDecoder().decode(bytes)));
  const scene = kind === 'payload' ? prepare(source, (name, value) => { ms[name] = value; }) : source;
  if (kind === 'overview' && view.level !== 0) throw Error('Open a scoped replay for details');
  const shapes = measure('visibility', () => visible(scene, view));
  const index = measure('index', () => buildIndex(shapes));
  const {bounds, members, areas} = scene;
  return {shapes, index, bounds, members, areas, ms,
    entries: index.records.length / 2,
    indexBytes: indexBuffers(index).reduce((total, buffer) => total + buffer.byteLength, 0)};
}
