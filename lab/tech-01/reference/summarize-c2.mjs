import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [directory] = process.argv.slice(2);
const result = {};
const total = (list, key) => list?.length && list.every(item => Number.isFinite(item[key]))
  ? list.reduce((sum, item) => sum + item[key], 0) : null;
const maximum = list => list.filter(Number.isFinite).length ? Math.max(...list.filter(Number.isFinite)) : null;
const percentage = (value, baseline) => Number.isFinite(value) && baseline > 0
  ? Number((100 * (value / baseline - 1)).toFixed(2)) : null;

for (const file of readdirSync(directory).filter(name => /^R[1-4]-.*\.jsonl$/.test(name)).sort()) {
  const rows = readFileSync(join(directory, file), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const lifecycle = rows.filter(row => row.action === 'lifecycle');
  const baseline = lifecycle.find(row => row.phase === 'baseline');
  const retained = lifecycle.find(row => row.phase === 'retained');
  const failed = rows.filter(row => row.ok === false);
  const series = Object.fromEntries(Object.entries(Object.groupBy(rows.filter(row => row.phase === 'measured'),
    row => row.action)).map(([action, samples]) => [action, {
    attempts: samples.length, correct: samples.filter(row => row.ok).length,
  }]));
  const workingSet = row => total(row?.processes, 'WorkingSet64');
  const dedicated = row => total(row?.gpu, 'DedicatedUsage');
  const shared = row => total(row?.gpu, 'SharedUsage');
  const memory = (metric, cap) => ({
    baseline: metric(baseline) ?? null, sampledPeak: maximum(lifecycle.map(metric)),
    retained: metric(retained) ?? null, residualPct: percentage(metric(retained), metric(baseline)),
    cap: cap ?? null,
  });
  const scene = rows.find(row => row.action === 'scene-equivalence');
  result[file] = {series, failures: failed.map(({action, index, error}) => ({action, index, error})),
    cutoff: rows.find(row => row.action === 'budget-cutoff') ?? null, levels: scene?.levels ?? null,
    backend: rows.filter(row => row.action === 'startup-fallback' || row.action === 'recovery'),
    replayRequests: rows.find(row => row.action === 'replay-requests')?.paths ?? null,
    motion: rows.filter(row => row.motion).map(row => ({
      cycles: row.cycles, scheduled: row.scheduledCycles, cameraUpdates: row.cameraChanges,
      lodUpdates: row.lodUpdates, lodCounts: Object.fromEntries((row.lodTiming ?? []).map(({level, count}) => [level, count])),
      mainThreadMaxMs: maximum(row.longTasks.map(task => task.duration)),
      indexMs: (row.lodTiming ?? []).reduce((ms, update) => ms + update.indexMs, 0),
      stageMs: (row.lodTiming ?? []).reduce((ms, update) => ms + update.stageMs, 0),
      submitMs: (row.lodTiming ?? []).reduce((ms, update) => ms + update.submitMs, 0), presentedFrames: null,
    })),
    lifecycle: lifecycle.length ? {
      cycles: lifecycle.filter(row => row.phase === 'released').length,
      workingSetBytes: memory(workingSet, file.includes('-LARGE_') ? 1_500_000_000 : 1_000_000_000),
      jsHeapBytes: memory(row => row?.heap),
      gpuDedicatedBytes: memory(dedicated), gpuSharedBytes: memory(shared), swapBytes: null,
      resources: lifecycle.filter(row => row.phase === 'released').map(row => row.resources),
    } : null,
  };
}
console.log(JSON.stringify(result, null, 2));
