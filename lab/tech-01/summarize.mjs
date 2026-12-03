// Summaries derived from the committed raw LAB-01 rows.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2] ?? 'lab/tech-01/results/LAB-01';
const files = readdirSync(directory);
const read = (file) => JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/, ''));
function rows(file) {
  const contents = readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/, '');
  return contents.split('\n').flatMap((line, i) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line)];
    } catch {
      console.error(`${file}:${i + 1} invalid or unfinished JSON row`);
      process.exitCode = 1;
      return [];
    }
  });
}
const round = (n) => Math.round(n * 10) / 10;

function distribution(samples, minForP95 = 50) {
  const sorted = samples.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return { count: 0 };
  const quantile = (q) => {
    const index = (sorted.length - 1) * q;
    return round(sorted[Math.floor(index)] + (index % 1) * (sorted[Math.ceil(index)] - sorted[Math.floor(index)]));
  };
  return { count: sorted.length, p50: quantile(.5), p95: sorted.length >= minForP95 ? quantile(.95) : null, max: quantile(1) };
}

const fixtures = Object.fromEntries(files.filter((file) => /-\d\d\.json$/.test(file)).map((file) => [file, read(file)]));
const byHash = new Map(Object.values(fixtures).map((fixture) => [fixture.fixture_rows_sha256, fixture]));
for (const file of files.filter((name) => name.endsWith('.jsonl'))) {
  const records = rows(file);
  console.log(file);
  if (file.startsWith('server-')) {
    for (const item of records) {
      if (item.summary) {
        const samples = item.trials.filter((trial) => [200, 201].includes(trial.status) && !trial.error);
        console.log(item.case, JSON.stringify({
          warmups: item.warmups.map((trial) => ({ status: trial.status, ms: round(trial.total_ms), error: trial.error })),
          failures: item.summary.failed, cutoff: item.cutoff, http: distribution(samples.map((trial) => trial.total_ms)),
          body: distribution(samples.map((trial) => trial.body_ms)), bytes: samples[0]?.bytes,
          sql: [...new Set(samples.map((trial) => trial.sql_queries))],
        }));
      }
      if (item.diagnostic) {
        const d = item.diagnostic;
        const result = d.evidence?.results;
        const parent = records.find((row) => row.summary && row.case === item.case);
        const expected = byHash.get(parent?.fixture_sha256)?.pairs;
        const evidence = result && expected && {
          length: result.length, completeness: d.evidence.completeness,
          exactOrder: result.length === expected.length && result.every((trace, i) =>
            trace.query.from.point_id === expected[i].from.point_id &&
            trace.query.from.member_index === expected[i].from.member_index &&
            trace.query.to.point_id === expected[i].to.point_id &&
            trace.query.to.member_index === expected[i].to.member_index),
          reachableWithCableAndMember: result.filter((trace) => trace.verdict === 'REACHABLE' &&
            trace.edges.some((edge) => ['Cable', 'ConnectionMember'].every((type) =>
              edge.evidence_refs.some((ref) => ref.entity_type === type)))).length,
        };
        console.log(item.case, 'diagnostic', JSON.stringify({
          appMs: round(d.app_ms), resolverMs: d.resolver_ms, queryCounts: d.counts,
          validationMs: d.response_validation_ms, jsonMs: d.json_render_ms, sqlCursorMs: d.diagnostic_ms.sql,
          dominantQueryCounts: d.plans.map((plan) => plan.count), evidence,
        }));
      }
    }
  } else if (file.startsWith('browser-')) {
    const actions = new Set(records.map((row) => row.action).filter((action) => action && action !== 'cpu-profile'));
    for (const action of actions) {
      const attempts = records.filter((row) => row.action === action && row.ok !== undefined);
      const observed = attempts.filter((row) => row.phase !== 'warmup');
      const samples = observed.filter((row) => row.ok);
      const frames = samples.flatMap((row) => Array.isArray(row.frames)
        ? row.frames.slice(1).map((frame, i) => frame - row.frames[i]) : []);
      const longTasks = samples.flatMap((row) => row.longTasks?.map((task) => task.duration) ?? []);
      const layers = samples.map((row) => (row.requests ?? row.api ?? []).filter((entry) => entry.layer === 'L2').length);
      console.log(action, JSON.stringify({
        failures: observed.length - samples.length, warmupFailures: attempts.filter((row) => !row.ok && row.phase === 'warmup').length,
        firstErrors: attempts.filter((row) => !row.ok).slice(0, 2).map((row) => row.error),
        cutoff: records.find((row) => row.action === action && row.cutoff)?.cutoff,
        elapsed: distribution(samples.map((row) => row.readyFromNavigationMs ?? row.ms)),
        inputToFrame: distribution(samples.map((row) => row.inputToFrameMs), 100),
        frames: distribution(frames), longTaskMax: longTasks.length ? Math.max(...longTasks) : null,
        layout: distribution(samples.flatMap((row) =>
          (row.measures ?? []).filter((entry) => entry.name === 'netmap:layout-duration').map((entry) => entry.duration))),
        visible: samples[0] && { dom: samples[0].dom, anchors: samples[0].anchors, edges: samples[0].edges, nodes: samples[0].physicalNodes },
        logicalProjection: distribution(layers),
      }));
    }
  }
}
