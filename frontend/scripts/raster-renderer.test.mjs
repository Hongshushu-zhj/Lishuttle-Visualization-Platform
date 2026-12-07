import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import * as renderer from '../src/rasterRenderer.js';

const preview = {
  data: Buffer.from(new Int16Array([-10000, -9000, -8000, -32768]).buffer).toString('base64'),
  width: 2, height: 2, original: { width: 2, height: 2 }, invalid: -32768, divisor: 100,
  bounds: { left: 0, right: 2, bottom: 0, top: 1, res: 1 },
  extent: { left: -.5, right: 1.5, bottom: 0, top: 0 },
  unit: 'dBm', overlays: { walls: [], buildings: [], cells: [] },
};

test('collapsed raster extent is rejected before drawing and valid extents stay unchanged', () => {
  assert.equal(typeof renderer.rasterExtent, 'function');
  assert.throws(() => renderer.rasterExtent(preview), /坐标范围无效/);
  const valid = { ...preview.extent, bottom: -.5, top: 1.5 };
  assert.deepEqual(renderer.rasterExtent({ ...preview, extent: valid }), valid);
});
test('DAS export uses wall vertices and checks the floor identifier', () => {
  const das = 'FloorID: 2\nAltitude: 6\n2 0 0 0\n1 2 0 5 2 0 5 2 3 1 2 3 0.2 1\n5 2 0 5 8 0 5 8 3 5 2 3 0.2 1';
  assert.deepEqual(renderer.readDasBounds(das, 'F2'), { left: 1, right: 5.1, bottom: 1.9, top: 8 });
  assert.throws(() => renderer.readDasBounds(das, 'F1'), /对应的楼层/);
  const second = 'FloorID：3\nAltitude: 9\n0 1 0 0\n10,20,0,14,20,0,14,20,3,10,20,3,0.4,1';
  assert.deepEqual(renderer.readDasBounds(`${das}\n${second}`, 'F3'), { left: 10, right: 14, bottom: 19.8, top: 20.2 });
});
let chromium;
if (process.env.PLAYWRIGHT_MODULE_PATH) ({ chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE_PATH));
test('real Canvas/WebGL previews and exported PNG contain colored valid pixels and transparent invalid cell', { skip: !chromium && 'Set PLAYWRIGHT_MODULE_PATH to run real browser pixel regression' }, async () => {
  const source = await readFile(new URL('../src/rasterRenderer.js', import.meta.url), 'utf8');
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', request.url === '/renderer.js' ? 'text/javascript' : 'text/html');
    response.end(request.url === '/renderer.js' ? source : '<!doctype html><html><body></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const results = await page.evaluate(async preview => {
      const { createRasterPainter, downloadCoveragePng, drawPreview, renderDasCoverage } = await import('/renderer.js');
      const results = [];
      for (const useGpu of [false, true]) {
        const painter = createRasterPainter(preview, useGpu);
        const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 665;
        drawPreview(canvas, painter, preview, { sourceName: 'demo', taskName: 'indoor', dataType: 'RSRP', layerLabel: '1' }, [-115, -45]);
        const ctx = canvas.getContext('2d');
        const pixels = [[.25,.75],[1.25,.75],[.25,.25],[1.25,.25]].map(([x,y]) => Array.from(ctx.getImageData(Math.round(100+x*475),Math.round(90+(1-y)*475),1,1).data));
        const png = new Image(); png.src = canvas.toDataURL('image/png'); await png.decode();
        const restored = document.createElement('canvas'); restored.width = canvas.width; restored.height = canvas.height;
        const restoredCtx = restored.getContext('2d'); restoredCtx.drawImage(png,0,0);
        results.push({ mode:painter.mode, pixels, savedPixel:Array.from(restoredCtx.getImageData(219,209,1,1).data) });
        painter.dispose();
      }
      let coverage;
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        const png = new Image();
        png.src = this.href;
        coverage = png.decode().then(() => {
          const canvas = document.createElement('canvas');
          canvas.width = png.naturalWidth;
          canvas.height = png.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(png, 0, 0);
          return { size: [canvas.width, canvas.height], pixels: Array.from(ctx.getImageData(0, 0, 2, 2).data) };
        });
      };
      try {
        const figure = { sourceName: 'demo source', taskName: 'indoor', dataTypeLabel: 'RSRP', layerLabel: '1' };
        const index = await downloadCoveragePng(figure, { ...preview, bounds: { ...preview.extent, res: 1 } }, [-100, -80]);
        const native = await coverage;
        const dasBounds = { left: -1.5, right: 1.5, bottom: -.5, top: 1.5 };
        const dasIndex = await downloadCoveragePng(figure, preview, [-100, -80], dasBounds);
        const dasExport = await coverage;
        const source = document.createElement('canvas');
        source.width = 2;
        source.height = 2;
        source.getContext('2d').fillRect(0, 0, 2, 2);
        const das = renderDasCoverage(source, { ...preview, extent: { left: 0, right: 2, bottom: 0, top: 2 } },
          { left: -1, right: 2, bottom: 0, top: 2 });
        return { results, coverage: native, index: await index.text(), dasIndex: await dasIndex.text(), dasExport, dasSize: [das.width, das.height],
          dasAlpha: Array.from(das.getContext('2d').getImageData(0, 0, 3, 1).data).filter((_, i) => i % 4 === 3) };
      } finally {
        HTMLAnchorElement.prototype.click = click;
      }
    }, { ...preview, extent: { ...preview.extent, bottom: -.5, top: 1.5 } });
    assert.deepEqual(results.coverage.size, [2, 2]);
    assert.equal(results.index, 'demo_source_indoor_RSRP_1_覆盖层.png -0.5 1.5 -0.5 1.5 1\n');
    assert.equal(results.dasIndex, 'demo_source_indoor_RSRP_1_DAS覆盖层.png -1.5 1.5 -0.5 1.5 1\n');
    assert.deepEqual(results.dasExport.size, [3, 2]);
    assert.deepEqual(results.dasExport.pixels.filter((_, i) => i % 4 === 3), [0, 255, 0, 255]);
    assert.deepEqual(results.dasSize, [3, 2]);
    assert.deepEqual(results.dasAlpha, [0, 255, 255]);
    const pixels = results.coverage.pixels;
    assert.deepEqual(pixels.slice(0, 3), renderer.jet(0));
    assert.deepEqual(pixels.slice(8, 11), renderer.jet(1));
    assert.deepEqual([pixels[3], pixels[7], pixels[11], pixels[15]], [255, 255, 255, 0]);
    for (const result of results.results) {
      for (const [index, pixel] of result.pixels.entries()) {
        if (index === 3) assert.deepEqual(pixel, [255,255,255,255], `${result.mode}: invalid cell remains transparent over white`);
        else assert.ok(Math.min(...pixel.slice(0,3)) < 200 && pixel[3] === 255, `${result.mode}: valid cell ${index} must be colored, got ${pixel}`);
      }
      assert.ok(Math.min(...result.savedPixel.slice(0,3)) < 200, `${result.mode}: exported PNG must contain the raster`);
    }
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
