const fs = require('fs');
const path = require('path');
const { GROUND_LAYER } = require('./plotTypes');
const { scanTask } = require('./scanner');
const { createHash } = require('crypto');
const { resolveOutput, prepareOutput } = require('./outputPaths');
const { atomicWriteJson } = require('./jsonStore');

function createCache({ CACHE_DIR, sourcesStore, config = { outputMode: 'source' } }) {
const RESULTS_DIR_NAME = '路损结果图';

function resultsDir(sourceId, taskId) {
  const source = sourcesStore.get(sourceId);
  if (!source) throw new Error(`数据源不存在: ${sourceId}`);
  return resolveOutput({ source, taskId: taskId === undefined ? undefined : sourcesStore.task(sourceId, taskId).id, settings: { ...config } }).directory;
}
function outputSettings() { return { ...config }; }

function safeSegment(value) {
  if (!value || value === '.' || value === '..' || /[\\/\\\\:\x00]/.test(value)) {
    throw new Error(`结果图路径不合法: ${value}`);
  }
  return value;
}

// 渲染逻辑版本:绘图脚本或默认渲染参数变更时递增,
// 已缓存的 PNG 会自动判定为过期并重新绘制(无需手动清缓存)。
const RENDER_VERSION = 5;

// 变体名追加在文件名里:ground.png / ground@u1a2b3c4d.png / ground@rel-ll.png
// 变体用于区分"同一张图的不同渲染口径"(统一坐标范围、相对坐标显示等)。
function layerFileName(layer, variant) {
  const base = layer === GROUND_LAYER ? 'ground' : layer;
  return variant ? `${base}@${variant}.png` : `${base}.png`;
}

function parseLayerFile(fileName) {
  const m = String(fileName).match(/^(.+?)(?:@([^@]+))?\.png$/i);
  if (!m) return null;
  return { layer: m[1], variant: m[2] || '' };
}

function resultFileName(sourceId, dataType, layer, variant = '', taskId) {
  const source = sourcesStore.get(sourceId);
  if (!source) throw new Error(`数据源不存在: ${sourceId}`);
  const task = sourcesStore.task(sourceId, taskId);
  const type = task.types[dataType];
  const info = type && type.layers.find((l) => l.key === layer);
  const label = info ? info.label : layer === GROUND_LAYER ? '地面' : layer;
  const mode = variant.includes('rel-center') ? '相对坐标-区域中心'
    : variant.includes('rel-ll') ? '相对坐标-左下角' : '绝对坐标';
  const range = variant.match(/(?:^|_)(u[0-9a-f]+)(?:_|$)/);
  const indoorPolicy = variant.match(/^ip1_([0-9a-f]{16})(?:_|$)/);
  const color = variant.match(/(?:^|_)c([\d.e+-]+)to([\d.e+-]+)$/);
  const name = `${source.name}_${task.name}_${dataType}_${label}_${mode}${range ? `_对比范围-${range[1].slice(1)}` : ''}${indoorPolicy ? `_ip1-${indoorPolicy[1]}` : ''}${color ? `_色标${color[1]}至${color[2]}` : ''}.png`;
  return name.replace(/[<>:"/\\\\|?*\x00-\x1f]/g, '_');
}

function outputFor(sourceId, dataType, layer, variant = '', taskId) {
  safeSegment(layerFileName(layer, variant));
  const task = sourcesStore.task(sourceId, taskId);
  return resolveOutput({ source: sourcesStore.get(sourceId), taskId: task.id, dataType, fileName: resultFileName(sourceId, dataType, layer, variant, task.id), settings: { ...config } });
}
function pngPath(...args) { return outputFor(...args).file; }

function metaPath(sourceId, dataType, layer, variant = '', taskId) {
  return pngPath(sourceId, dataType, layer, variant, taskId) + '.meta.json';
}

// 小型索引与叠加文件计算内容签名,包含缺失状态,新增/删除文件也会使缓存失效。
function dependencySignature(sourceId, taskId) {
  const source = sourcesStore.get(sourceId);
  if (!source) throw new Error(`数据源不存在: ${sourceId}`);
  const task = sourcesStore.task(sourceId, taskId);
  const scan = scanTask(source.path, task.predDir);
  if (!scan.ok) throw new Error(scan.error);
  const files = [path.join(scan.predDir, 'index.txt')];
  if (scan.indoor) {
    if (scan.wallsFile) files.push(scan.wallsFile);
  } else {
    files.push(path.join(scan.predDir, 'building1'), path.join(scan.predDir, 'cells1.txt'));
  }
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(JSON.stringify(file));
    if (fs.existsSync(file)) hash.update(fs.readFileSync(file));
    else hash.update('<missing>');
  }
  return hash.digest('hex');
}

// 有效性判断:.dem 路径/mtime/大小、索引/叠加文件内容、渲染版本均需一致
function isCached(sourceId, dataType, layer, demFile, variant = '', taskId) {
  const png = pngPath(sourceId, dataType, layer, variant, taskId);
  const meta = metaPath(sourceId, dataType, layer, variant, taskId);
  // 旧平台缓存按需复制到数据源目录,保留原文件以便回退。
  if (!fs.existsSync(png) && config.outputMode === 'source') migrateSource(sourceId);
  if (!fs.existsSync(png) || !fs.existsSync(meta)) return false;
  try {
    const st = fs.statSync(demFile);
    const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
    return (
      m.demPath === demFile &&
      m.mtimeMs === st.mtimeMs &&
      m.size === st.size &&
      m.renderVersion === RENDER_VERSION &&
      m.dependencies === dependencySignature(sourceId, taskId)
    );
  } catch (e) {
    return false;
  }
}

function inputSignature(figure) {
  const inputFile = figure.inputFile || figure.demFile;
  const stat = fs.statSync(inputFile, { bigint: true });
  return JSON.stringify([inputFile, String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs), dependencySignature(figure.sourceId, figure.taskId)]);
}
function assertInputs(figure) { if (figure.inputSignature && figure.inputSignature !== inputSignature(figure)) throw Object.assign(new Error('绘图期间源文件发生变化，请重新绘图'), { code: 'INPUT_CHANGED' }); }
function markCached(sourceId, dataType, layer, demFile, variant = '', axes = null, taskId, figure) {
  if (figure) assertInputs(figure);
  const st = fs.statSync(demFile);
  const meta = figure?.pngFile ? figure.pngFile + '.meta.json' : metaPath(sourceId, dataType, layer, variant, taskId);
  fs.mkdirSync(path.dirname(meta), { recursive: true });
  atomicWriteJson(
    meta,
    {
      demPath: demFile,
      mtimeMs: st.mtimeMs,
      size: st.size,
      renderVersion: RENDER_VERSION,
      dependencies: dependencySignature(sourceId, taskId),
      variant,
      axes, // 该图实际使用的坐标范围(便于事后核对渲染口径)
      at: new Date().toISOString(),
    }, { backup: false }
  );
}

// 旧目录没有任务维度,仅通过元数据中的 DEM 路径确定归属,避免把任务结果混用。
function migrateSource(sourceId) {
  const source = sourcesStore.get(sourceId);
  if (!source || !fs.existsSync(source.path)) return 0;
  let count = 0;
  const tasks = Object.values(source.scan.tasks || {});
  for (const task of tasks) {
    for (const [dataType, type] of Object.entries(task.types)) {
      const dirs = [...new Set([path.join(resultsDir(sourceId), safeSegment(dataType)), path.join(source.path, RESULTS_DIR_NAME, safeSegment(dataType)), path.join(CACHE_DIR, sourceId, dataType)])];
      for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of fs.readdirSync(dir).filter((n) => /\.png$/i.test(n))) {
          const old = path.join(dir, file);
          let meta;
          try { meta = JSON.parse(fs.readFileSync(old + '.meta.json', 'utf8')); } catch { continue; }
          const layer = type.layers.find((l) => {
            const dem = path.join(task.predDir, type.flat || l.key === GROUND_LAYER ? '' : l.key, l.file || type.file);
            return path.resolve(dem).toLowerCase() === path.resolve(meta.demPath).toLowerCase();
          });
          if (!layer) continue;
          const variant = meta.variant || (parseLayerFile(file) || {}).variant || '';
          const target = pngPath(sourceId, dataType, layer.key, variant, task.id);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          if (!fs.existsSync(target)) {
            fs.copyFileSync(old, target, fs.constants.COPYFILE_EXCL);
            count++;
          }
          if (!fs.existsSync(target + '.meta.json')) fs.copyFileSync(old + '.meta.json', target + '.meta.json', fs.constants.COPYFILE_EXCL);
        }
      }
    }
  }
  return count;
}

return { RENDER_VERSION, RESULTS_DIR_NAME, resultsDir, outputSettings, resultFileName, migrateSource, pngPath, outputFor, inputSignature, assertInputs, isCached, markCached, layerFileName, parseLayerFile };
}
const { lazyService } = require('./lazyService');
module.exports = lazyService(() => { const runtime = require('./config'); return createCache({ config: runtime.config, CACHE_DIR: runtime.CACHE_DIR, sourcesStore: require('./sourcesStore') }); }, { createCache });
