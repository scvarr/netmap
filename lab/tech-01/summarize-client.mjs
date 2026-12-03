import { readdirSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { basename, join } from 'node:path';

const read = file => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const sourceMapDir = process.env.LAB_VERIFIED_SOURCE_MAPS;
const sourceMaps = new Map();
const reactCommitLines = new Map();
for (const name of sourceMapDir ? readdirSync(sourceMapDir).filter(name => name.endsWith('.js.map')) : []) {
  const payload = JSON.parse(readFileSync(join(sourceMapDir, name), 'utf8'));
  sourceMaps.set(name.slice(0, -4), new SourceMap(payload));
  for (const [index, source] of payload.sources.entries()) {
    if (!source.endsWith('/react-dom-client.production.js')) continue;
    const lines = payload.sourcesContent[index].split('\n');
    reactCommitLines.set(source, new Set(lines.flatMap((line, lineNumber) =>
      /^function (commitRoot|flushMutationEffects|flushLayoutEffects)\(/.test(line) ? [lineNumber] : [])));
  }
}
const percentile = (sorted, p) => sorted[Math.ceil(sorted.length * p) - 1];
function stats(values, complete = true) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, .5), p95: complete && sorted.length >= 50
    ? percentile(sorted, .95) : undefined, max: sorted.at(-1) };
}
function network(row) {
  const counts = {};
  for (const request of row.requests ?? []) {
    const key = [request.method, request.path, request.layer, request.scopeSize].filter(value => value !== undefined).join(' ');
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return { requests: row.requests?.length ?? 0,
    globalL2: row.requests?.filter(item => item.layer === 'L2' && !item.scopeSize).length ?? 0,
    fullInventory: row.requests?.filter(item => item.path === '/api/v1/catalog/inventory').length ?? 0,
    duplicates: Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 1)),
    resources: row.resources?.map(({ name, startTime, responseEnd, encodedBodySize, decodedBodySize }) =>
      ({ path: new URL(name).pathname + new URL(name).search, startTime, responseEnd, encodedBodySize, decodedBodySize })),
  };
}
function diagnostics(row) {
  const { nodes, samples, timeDeltas } = row.profileData;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const parentById = new Map(nodes.flatMap(node => (node.children ?? []).map(child => [child, node.id])));
  const originalById = new Map(nodes.map(({ id, callFrame }) => [
    id, sourceMaps.get(basename(callFrame.url))?.findEntry(callFrame.lineNumber, callFrame.columnNumber),
  ]));
  const reactCommitFrames = new Set(nodes.filter(({ id }) => {
    const entry = originalById.get(id);
    return reactCommitLines.get(entry?.originalSource)?.has(entry.originalLine);
  }).map(({ id }) => id));
  const self = {};
  const selfBySource = {};
  let reactCommitSampleMs = 0;
  for (const [index, id] of samples.entries()) {
    const frame = byId.get(id).callFrame;
    const source = frame.url ? basename(frame.url) : '';
    const key = [frame.functionName || '(anonymous)', source, frame.lineNumber, frame.columnNumber].join(' ');
    const time = timeDeltas[index] / 1000;
    self[key] = (self[key] ?? 0) + time;
    const original = originalById.get(id)?.originalSource;
    const origin = original ?? (source || frame.functionName || '(unknown)');
    selfBySource[origin] = (selfBySource[origin] ?? 0) + time;
    for (let ancestor = id; ancestor !== undefined; ancestor = parentById.get(ancestor)) {
      if (reactCommitFrames.has(ancestor)) {
        reactCommitSampleMs += time;
        break;
      }
    }
  }
  const timeline = {};
  for (const event of row.traceEvents) {
    const key = `${event.pid}/${event.tid}/${event.name}`;
    const group = timeline[key] ?? { count: 0, maxMs: 0 };
    group.count++;
    group.maxMs = Math.max(group.maxMs, event.dur / 1000);
    timeline[key] = group;
  }
  return { topSelfSamplesMs: Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 25),
    selfBySourceMs: Object.entries(selfBySource).sort((a, b) => b[1] - a[1]),
    reactCommitSampleMs: sourceMaps.size ? reactCommitSampleMs : undefined, timeline };
}

for (const directory of process.argv.slice(2)) {
  for (const name of readdirSync(directory).filter(name => name.endsWith('.jsonl'))) {
    const file = join(directory, name);
    const rows = read(file);
    const actions = new Set(rows.filter(row => row.ok !== undefined).map(row => row.action ?? 'control-open'));
    for (const action of actions) {
      const all = rows.filter(row => (row.action ?? 'control-open') === action && row.ok !== undefined);
      const data = all.filter(row => row.phase !== 'warmup' && row.ok);
      const expected = action === 'applied-exact-selection' || /^(exact-pointer|table-filter|form-input)/.test(action)
        ? 100 : action === 'warm-reload' || /^(table-navigation|face|collapse-expand|hide-empty)$/.test(action) ? 50 : 0;
      const complete = expected > 0 && data.length === expected;
      const errors = all.filter(row => !row.ok).map(row => ({ phase: row.phase, error: row.error }));
      const cutoff = rows.filter(row => row.action === action && row.cutoff).map(row => row.cutoff);
      const optics = action === 'control-open' ? data.map(row => ({ label: row.label,
        readyMs: row.structuralObservedMs, layoutMs: row.geometry.layout.map(item => item.duration),
        selected: row.selection.selectedSource, routes: row.geometry.routePaths.length })) : undefined;
      const motion = action === 'pan-zoom-30s' ? data.map(row => ({
        callbacks: row.frames.length, intervalMs: stats(row.frames.slice(1).map((value, i) => value - row.frames[i])),
        cameraChanges: row.cameraChanges, layoutRecalculations: row.layoutRecalculations,
        nodes: row.physicalNodes, anchors: row.anchors, edges: row.edges, viewportIntersection: row.viewportIntersection,
      })) : undefined;
      console.log(JSON.stringify({ file, action, trials: all.length, errors, cutoff,
        ms: stats(data.map(row => row.ms), complete),
        readyMs: stats(data.map(row => row.readyFromNavigationMs), complete),
        layoutMs: stats(data.flatMap(row => (row.measures ?? []).filter(e => e.name === 'netmap:layout-duration').map(e => e.duration)), complete),
        longTasksMs: stats(data.flatMap(row => (row.longTasks ?? []).map(item => item.duration)), false),
        network: /client-paths|presence/.test(name) ? all.map(row => ({ phase: row.phase, ...network(row) })) : undefined,
        optics, motion }));
    }
    for (const row of rows.filter(row => row.action === 'cpu-profile')) {
      console.log(JSON.stringify({ file, action: 'cpu-profile', phase: row.phase, ...diagnostics(row) }));
    }
  }
}
