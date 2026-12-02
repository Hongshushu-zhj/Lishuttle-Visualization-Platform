const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanSource } = require('../src/scanner');
const { rasterPreview } = require('../src/rasterPreview');
const { paletteFor, defaultColorRange, validColorRange } = require('../src/plotColors');

test('detects an indoor building TXT by structure and previews only its walls', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'indoor-building-'));
  t.after(() => {
    fs.unlinkSync(path.join(task, 'index.txt'));
    fs.unlinkSync(path.join(task, 'model-export.TXT'));
    fs.unlinkSync(path.join(task, 'report.txt'));
    fs.rmdirSync(task);
    fs.rmdirSync(path.dirname(task));
    fs.rmdirSync(root);
  });
  const task = path.join(root, 'pred', '0');
  fs.mkdirSync(task, { recursive: true });
  fs.writeFileSync(path.join(task, 'index.txt'), '0 3 0 4 1\n');
  fs.writeFileSync(path.join(task, 'report.txt'), '10 20 30 40\n');
  const wallsFile = path.join(task, 'model-export.TXT');
  fs.writeFileSync(wallsFile, '1 2\n1 -2 1 8 1\n2 8 1 8 6\nintersections\n');
  const source = scanSource(root);
  const building = source.types.BUILDING;
  assert.equal(source.wallsFile, wallsFile);
  assert.equal(building.layers.length, 1);
  const result = rasterPreview({ dataType: 'BUILDING', wallsFile, indoor: true, bounds: building.bounds });
  assert.equal(result.geometryOnly, true);
  assert.deepEqual(result.overlays.walls, [[-2, 1, 8, 1], [8, 1, 8, 6]]);
  assert.deepEqual(result.bounds, { left: -2, right: 8, bottom: 1, top: 6, res: 1 });
});

test('uses the same discrete color table in either direction and keeps indoor defaults', () => {
  const ramp = paletteFor('BESTSERVER'), reversed = paletteFor('RSRP');
  assert.equal(ramp.length, 256);
  assert.deepEqual(reversed, ramp.slice().reverse());
  assert.deepEqual(defaultColorRange('RSRP', true), [-110, -40]);
  assert.deepEqual(defaultColorRange('RSRP', false), [-120, -40]);
});

test('rejects incomplete, reversed and non-finite color limits', () => {
  assert.equal(validColorRange([-104, -48]), true);
  for (const range of [null, [0], [0, 0], [1, 0], [0, Infinity], [-Number.MAX_VALUE, Number.MAX_VALUE]]) {
    assert.equal(validColorRange(range), false);
  }
});
