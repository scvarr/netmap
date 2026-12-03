import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const dir = process.argv[2] ?? 'lab/tech-01/results/LAB-03A/REV-01';
const files = readdirSync(dir).sort();
const read = file => readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '');
const rows = file => read(file).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const distribution = (values, min = 50) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const q = fraction => {
    const rank = (sorted.length - 1) * fraction;
    const low = Math.floor(rank), high = Math.ceil(rank);
    return Number((sorted[low] + (rank - low) * (sorted[high] - sorted[low])).toFixed(3));
  };
  return {n: sorted.length, p50: q(.5), p95: sorted.length >= min ? q(.95) : null, max: q(1)};
};
const delta = stamps => stamps.slice(1).map((value, i) => value - stamps[i]);
const summaries = {};
for (const file of files.filter(name => /^(R[0-4]-|control-browser).*\.jsonl$/.test(name) && !name.endsWith('-backend.jsonl'))) {
  const records = rows(file);
  const items = Object.groupBy(records.filter(row => row.action), row => row.action);
  const requests = records.flatMap(row => row.requests ?? []);
  const projection = requests.filter(r => r.path.includes('/projection'));
  const actions = {};
  for (const [action, samples] of Object.entries(items)) {
    const measured = samples.filter(row => ['measured', 'cold', 'probe'].includes(row.phase));
    const valid = measured.filter(row => row.ok !== false);
    if (!measured.length) continue;
    const stat = fn => distribution(valid.map(fn));
    const result = {warmup: samples.filter(row => row.phase === 'warmup').length,
      measured: measured.length, observedFailures: samples.filter(row => row.ok === false).length,
      ms: stat(row => row.verifiedMs ?? row.coldVerifiedMs ?? row.wallMs ?? row.ms)};
    if (valid[0]?.phases) {
      result.phasesMs = Object.fromEntries([...new Set(valid.flatMap(row => Object.keys(row.phases)))]
        .filter(key => !['membership', 'start', 'structureAt', 'firstRafAt'].includes(key))
        .map(key => [key, stat(row => row.phases[key])]));
      result.structureMs = stat(row => row.phases.structureAt - row.phases.start);
      result.firstRafCallbackMs = stat(row => row.phases.firstRafAt - row.phases.start);
      if (valid[0].phases.rendererStage !== undefined) {
        result.graphicsWorkMs = stat(row => row.phases.rendererInit + row.phases.rendererStage + row.phases.renderSubmission);
      }
    }
    const raf = valid.map(row => row.frames ?? row.motion?.frames).filter(Boolean);
    if (raf.length) result.motion = valid.map((row, i) => ({
      callbackIntervalsMs: distribution(delta(raf[i])),
      elapsedSampleMs: Number((raf[i].at(-1) - raf[i][0]).toFixed(2)),
      rafCallbackHz: Number(((raf[i].length - 1) * 1000 / (raf[i].at(-1) - raf[i][0])).toFixed(2)),
      cameraChanges: row.cameraChanges,
      cycles: row.cycles,
      scheduledCycles: row.scheduledCycles,
      dispatchLagMs: distribution(row.dispatchLagMs ?? []),
      motionSubmission: row.motionSubmission,
      layoutRecalculations: row.layoutRecalculations,
      routingRecalculations: row.routingRecalculations ?? null,
      longTasksMs: distribution((row.longTasks ?? []).map(task => task.duration)),
      longTaskCount: row.longTasks?.length ?? null,
      metricsDelta: row.metricsAfter ? Object.fromEntries(['LayoutDuration', 'RecalcStyleDuration',
        'ScriptDuration', 'TaskDuration'].map(key => [key, row.metricsAfter[key] - row.metricsBefore[key]])) : null,
      processCpuSeconds: row.processesAfter ? Object.fromEntries(Object.entries(Object.groupBy(
        row.processesAfter.filter(after => row.processesBefore.some(before => before.id === after.id && before.type === after.type)),
        process => process.type)).map(([type, group]) => [type, group.reduce((sum, after) =>
        sum + after.cpuTime - row.processesBefore.find(before => before.id === after.id).cpuTime, 0)])) : null,
    }));
    const pointer = row => row.pointer ?? row.interaction?.pointer ?? row.exact?.pointer;
    if (valid[0] && pointer(valid[0])) {
      result.pointerUpEventToCaptureMs = stat(row => pointer(row)?.eventToCaptureMs);
      if (pointer(valid[0]).eventToSubmissionMs !== undefined) {
        result.pointerUpEventToApplicationStateMs = stat(row => pointer(row)?.eventToAppliedMs);
        result.pointerUpEventToSubmissionMs = stat(row => pointer(row)?.eventToSubmissionMs);
        result.wallBeforePixelVerificationMs = stat(row => row.appliedWallMs ?? row.wallMs ?? row.exact?.wallMs);
      } else {
        result.pointerUpEventToAppliedDomMs = stat(row => pointer(row)?.eventToAppliedMs);
      }
    }
    if (valid[0]?.filterMs !== undefined) {
      result.filterMs = stat(row => row.filterMs);
      result.formMs = stat(row => row.formMs);
      result.areaMs = stat(row => row.areaMs);
      result.extraPrepareLayoutMs = stat(row => row.rebuild?.layout);
      if (valid[0].rebuild) result.extraRebuildMs = stat(row => row.rebuild?.structureAt - row.rebuild?.start);
      const gpuPhases = [...new Set(valid.flatMap(row => Object.keys(row.rebuild ?? {}).filter(key => key.startsWith('gpu'))))];
      if (gpuPhases.length) {
        result.extraRebuildGpuPhasesMs = Object.fromEntries(gpuPhases.map(key => [key, stat(row => row.rebuild?.[key])]));
      }
    }
    actions[action] = result;
  }
  const memory = records.find(row => row.action === 'cdp-metrics');
  const bytes = entries => entries?.reduce((sum, p) => sum + p.WorkingSet64, 0) ?? null;
  summaries[file] = {records: records.length, failures: records.filter(row => row.ok === false).length,
    requests: requests.length ? {total: requests.length, l1: projection.filter(r => r.layer === 'L1').length,
      l2: projection.filter(r => r.layer === 'L2').length} : null,
    actions,
    controls: records.filter(row => row.action === 'independent-counters').map(
      ({arm, layouts, routes, camera, longTasks}) => ({arm, layouts, routes, camera,
        longTasks: longTasks.length, longTaskMs: distribution(longTasks.map(task => task.duration))})),
    memory: memory ? {blankWorkingSet: bytes(memory.blankMemory), loadedWorkingSet: bytes(memory.loadedMemory),
      blankHeap: memory.blank.JSHeapUsedSize, loadedHeap: memory.loaded.JSHeapUsedSize,
      longTasks: memory.longTasks.length, longTaskMs: distribution(memory.longTasks.map(task => task.duration))} : null};
}
const traces = {};
for (const file of files.filter(name => name.startsWith('trace-') && name.endsWith('.json.gz'))) {
  const events = JSON.parse(gunzipSync(readFileSync(join(dir, file))));
  traces[file] = Object.fromEntries(Object.entries(Object.groupBy(events, row => row.name)).map(([name, group]) => [name, {
    count: group.length, totalMs: Number((group.reduce((sum, e) => sum + e.dur, 0) / 1000).toFixed(3)),
    durationMs: distribution(group.map(event => event.dur / 1000)),
  }]));
}
const sceneVersions = [...new Set(files.filter(file => /^R[1-4]-.*\.jsonl$/.test(file))
  .flatMap(file => rows(file).map(row => row.sceneVersion)).filter(Boolean))];
console.log(JSON.stringify({sceneVersions, series: summaries, traces, presentedFrames: null, gpuUtilization: null}, null, 2));
