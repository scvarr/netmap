import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const [stage] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(join(stage, file), 'utf8').replace(/^\uFEFF/, ''));
for (const name of ['AREA', 'FOCUS']) {
  const live = read('live-' + name + '.json');
  const archived = read('data/' + name + '.json');
  assert.equal(live.fixture, archived.fixture);
  assert.equal(live.provenance.canonicalRowsSha256, archived.provenance.canonicalRowsSha256);
  assert.equal(live.provenance.bodySha256, archived.provenance.bodySha256);
  assert.equal(live.scope, name);
  assert.deepEqual(live.query, archived.query);
  assert.deepEqual(live.response, archived.response);
  console.log(JSON.stringify({name, fixture: live.fixture, map: live.map, seed: live.seed,
    archivedAndLiveEqual: true, provenance: live.provenance}));
}
