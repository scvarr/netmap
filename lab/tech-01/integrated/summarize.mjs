import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const [out] = process.argv.slice(2);
const lines = file => readFileSync(join(out, file), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const stats = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return {n: sorted.length, p50: quantile(.5), p95: quantile(.95), max: sorted.at(-1) ?? null};
};
const select = (rows, check) => rows.filter(row => row.check === check);
const difference = (value, baseline) => baseline > 0 && value !== null ? 100 * (value / baseline - 1) : null;
const profiles = {};

for (const profile of ['STANDARD', 'LIMITED']) {
  const files = readdirSync(out).filter(name => name.startsWith('browser-' + profile) && name.endsWith('.jsonl')).sort();
  const measurementChecks = {
    journey: new Set(['journey', 'journey-unavailable', 'api', 'cable', 'channel']),
    lifecycle: new Set(['lifecycle-cycle', 'lifecycle-end']),
  };
  const repeated = new Set(files.flatMap(file => file.slice(('browser-' + profile).length, -'.jsonl'.length)
    .split('-').filter(kind => measurementChecks[kind])));
  const all = files.flatMap(file => {
    if (file !== 'browser-' + profile + '.jsonl') return lines(file);
    return lines(file).filter(row => ![...repeated].some(kind => measurementChecks[kind].has(row.check)));
  });
  const groups = Object.groupBy(all, row => row.check);
  const system = select(all, 'environment').at(-1);
  const relative = profile === 'STANDARD' ? 50 : 100;
  const background = select(all, 'background');
  const kinds = Object.fromEntries(['table', 'form', 'filter', 'tab'].map(kind => {
    const actions = mode => background.filter(row => row.mode === mode).flatMap(row => {
      const byPost = new Map(row.campaign?.jobs.map(job => [job.posted, job]));
      return row.actions.filter(action => action.kind === kind).map(action => ({
        wall: action.observed - action.input, trusted: action.trusted,
        beforeCampaignEnd: action.observed < row.campaign?.finished,
        beforeActiveJobEnd: action.observed < byPost.get(action.jobPosted)?.completed,
        longTasks: row.tasks.filter(task => task.startTime < action.observed &&
          task.startTime + task.duration > action.input).map(task => task.duration),
      }));
    });
    const idleActions = actions('idle');
    const idle = stats(idleActions.map(action => action.wall));
    const worker = actions('worker');
    const loaded = stats(worker.map(action => action.wall));
    const growth = difference(loaded.p95, idle.p95);
    return [kind, {idle, loaded, growth, correct: worker.length, trusted: worker.filter(action => action.trusted).length,
      beforeCampaignEnd: worker.filter(action => action.beforeCampaignEnd).length,
      beforeActiveJobEnd: worker.filter(action => action.beforeActiveJobEnd).length,
      idleActionLongTasks: stats(idleActions.flatMap(action => action.longTasks)),
      loadedActionLongTasks: stats(worker.flatMap(action => action.longTasks)),
      absolute: loaded.n ? loaded.p95 <= relative : null, relative: growth === null ? null : growth <= 25}];
  }));
  const journeys = Object.fromEntries(['live', 'replay'].map(source => {
    const rows = select(all, 'journey').filter(row => row.i >= 0 && row.source === source);
    const phase = label => stats(rows.map(row => (row[label].interactionReady ?? row[label].ready) - row[label].started));
    return [source, {overview: phase('start'), area: phase('area'), focus: phase('focus'), return: phase('returned'),
      detailsAndOccupancyAfterFocus: stats(rows.map(row => row.focus.detailsReady - row.focus.ready)),
      restored: rows.filter(row => row.restored).length}];
  }));
  const requests = select(all, 'api').flatMap(row => row.requests);
  profiles[profile] = {
    files,
    errors: select(all, 'error'),
    environment: system && {chromium: system.chromium, flags: system.flags, viewport: system.viewport,
      features: system.features, featureStatus: system.gpu.featureStatus,
      renderer: system.gpu.auxAttributes?.glRenderer},
    checks: Object.fromEntries(Object.entries(groups).map(([name, data]) => [name, data.length])),
    control: {exact: select(all, 'control').filter(row => JSON.stringify(row.expected) === JSON.stringify(row.observed.picked)).length,
      visual: select(all, 'control').filter(row => (row.ink > 0) === Boolean(row.expected)).length,
      kinds: Object.fromEntries(Object.entries(Object.groupBy(select(all, 'control'), row => row.expected?.type ?? 'miss'))
          .map(([kind, rows]) => [kind, rows.length]))},
    journeys,
    live: {globalL2Requests: requests.filter(row => row.layer === 'L2' && !row.scope?.include_entities.length).length,
      requests: Object.entries(Object.groupBy(requests, row => row.path)).map(([path, rows]) => ({
        path, n: rows.length, statuses: [...new Set(rows.map(row => row.status))],
        sqlCounts: [...new Set(rows.map(row => row.sql))], wall: stats(rows.map(row => row.wall)),
      }))},
    medium: stats(select(all, 'readiness').filter(row => row.i >= 0).map(row => row.ready - row.started)),
    background: {kinds, campaigns: background.map(({mode, run, elapsed, campaign, tasks}) => ({
      mode, run, elapsed, duration: campaign && campaign.finished - campaign.started,
      tasks: stats(tasks.map(task => task.duration)),
      jobs: campaign && stats(campaign.jobs.map(job => job.sent - job.posted)),
      phaseSum: campaign && campaign.jobs.reduce((total, job) =>
        total + Object.values(job.phases ?? {}).reduce((a, b) => a + b, 0), 0),
      gapsBetweenJobs: campaign && stats(campaign.jobs.slice(1).map((job, i) => job.posted - campaign.jobs[i].completed)),
    }))},
    motion: select(all, 'motion').map(({name, run, duration, samples, tasks, presentedFrames}) => ({
      name, run, callbacks: samples.length, duration: duration ?? samples.at(-1).callback - samples[0].callback,
      lodTransitions: samples.slice(1).filter((sample, i) => sample.level !== samples[i].level).length,
      callbackGaps: stats(samples.slice(1).map((sample, i) => sample.callback - samples[i].callback)),
      callbackToSubmission: stats(samples.map(sample => sample.submitted - sample.callback)),
      longTasks: stats(tasks.map(task => task.duration)), presentedFrames,
    })),
    lifecycle: select(all, 'lifecycle-end').map(({name, baseline, final}) => {
      const cycles = select(all, 'lifecycle-cycle').filter(row => row.name === name);
      const samples = cycles.flatMap(row => [...[row.during].flat(), row.loaded]);
      return {name, cycles: cycles.length, baselineWS: baseline.workingSet,
        finalWS: final.workingSet, residualWS: difference(final.workingSet, baseline.workingSet),
        sampledPeakWS: stats(samples.map(row => row.workingSet)).max,
        baselineJS: baseline.usedSize, finalJS: final.usedSize,
        sampledPeakJS: stats(samples.map(row => row.usedSize)).max,
        sampledWorkerJS: stats(samples.map(row => row.workerHeap?.usedSize)),
        gpuDedicatedPeak: stats(samples.flatMap(row => row.gpuMemory ?
          [row.gpuMemory.reduce((total, adapter) => total + adapter.DedicatedUsage, 0)] : [])).max,
        gpuSharedPeak: stats(samples.flatMap(row => row.gpuMemory ?
          [row.gpuMemory.reduce((total, adapter) => total + adapter.SharedUsage, 0)] : [])).max,
        swap: null,
        released: cycles.filter(({released}) => !released.scenes && !released.indexBytes &&
          !released.worker && !released.jobs && !released.listeners).length};
    }),
  };
}
const server = [1, 4].map(clients => {
  const [row] = lines('server-' + clients + '.jsonl');
  return {clients, warmups: row.warmups.length, ...row.summary, sqlCounts: [...new Set(row.trials.map(t => t.sql_queries))]};
});
console.log(JSON.stringify({profiles, server, concurrencyRatio: server[1].p95_ms / server[0].p95_ms}, null, 2));
