<template>
  <div v-loading="loading">
    <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon />
    <template v-if="preview">
      <div v-if="!compact && !preview.geometryOnly" class="range-controls">
        <strong>色标下限</strong>
        <el-input-number v-model="lower" :step="1" :precision="2" :disabled="preview.categorical" @change="commitRange" />
        <strong>上限</strong>
        <el-input-number v-model="upper" :step="1" :precision="2" :disabled="preview.categorical" @change="commitRange" />
        <span>{{ preview.unit }}</span>
        <el-button :disabled="preview.categorical" @click="resetRange">恢复默认</el-button>
        <el-button :disabled="!preview.validCount || preview.categorical" @click="useDataRange">按数据范围</el-button>
        <el-button :disabled="preview.categorical" @click="applyGlobal">保存并应用为全局 {{ fig.dataType }} 范围</el-button>
        <el-button v-if="globalRange" @click="setRange(globalRange)">装配全局范围</el-button>
        <el-button v-if="editableRange && !preview.categorical" @click="applyToDrawing">用于本图正式绘制</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存当前预览到结果文件夹</el-button>
        <el-button @click="download">下载当前预览</el-button>
        <el-button v-if="preview.indoor" :loading="exportingCoverage" @click="exportCoverage()">下载当前色标的覆盖层 PNG</el-button>
        <template v-if="preview.indoor">
          <input ref="dasPicker" type="file" accept=".das" hidden @change="exportDasCoverage" />
          <el-button :loading="exportingCoverage" @click="dasPicker.click()">选择 DAS 并下载匹配的 PNG</el-button>
          <el-button v-if="coverageIndex" @click="downloadCoverageFile(coverageIndex)">下载 index.txt</el-button>
        </template>
      </div>
      <el-slider v-if="!compact && !preview.geometryOnly && !preview.categorical" v-model="range" range :min="sliderMin" :max="sliderMax" :step="0.5"
        style="width: calc(100% - 32px); margin: 12px 16px 22px" @input="onSlider" />
      <div v-if="!compact && !preview.geometryOnly" class="muted" style="margin: 8px 0; line-height: 1.8">
        {{ preview.categorical ? '小区编号为类别数据,不提供连续色标调节。' : '拖动只改变颜色映射,无需重新调用 MATLAB；超出范围的数据使用端点颜色,无效值保持透明。' }}
        原始栅格 {{ preview.original.width }} × {{ preview.original.height }}；
        <span v-if="preview.sampled">预览采样为 {{ preview.width }} × {{ preview.height }}，保存的是当前预览分辨率。</span>
        <span v-else>预览使用完整栅格。</span>
        有效数据范围 {{ preview.min ?? '无' }} ～ {{ preview.max ?? '无' }} {{ preview.unit }}。
      </div>
      <div v-if="!compact && preview.geometryOnly" class="range-controls">
        <el-button type="primary" :loading="saving" @click="save">保存楼宇预览到结果文件夹</el-button>
        <el-button @click="download">下载楼宇预览 PNG</el-button>
      </div>
      <div class="canvas-wrap"><canvas ref="canvas" width="1200" height="820" /></div>
      <div v-if="!compact" class="muted" style="margin-top: 8px">
        「开始绘图」使用 MATLAB 生成正式图片。全局色标和已应用的本图色标用于正式绘制。
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { loadRasterPreview, saveRasterPreview } from '../api';
import { createRasterPainter, downloadCoverageFile, downloadCoveragePng, drawPreview, readDasBounds } from '../rasterRenderer';
import { activeColorRange, saveColorRange } from '../colorRanges';
const props = defineProps({ fig: { type: Object, required: true }, compact: Boolean, editableRange: Boolean });
const emit = defineEmits(['draw-range']);
const globalRange = computed(() => activeColorRange(props.fig.dataType));
async function applyGlobal() {
  try { await saveColorRange(props.fig.dataType, range.value); if (props.editableRange) emit('draw-range', null); ElMessage.success(`已保存 ${props.fig.dataType} 全局色标`); }
  catch (e) { ElMessage.error(e.message); }
}
const drawingRange = computed(() => props.fig.colorRange || globalRange.value || preview.value?.defaultRange);
function applyToDrawing() {
  emit('draw-range', [...range.value]);
  ElMessage.success('点击「开始绘图」即可使用本图色标生成正式图片');
}
watch(() => [props.fig.coordMode, props.fig.xlim, props.fig.ylim, props.fig.coordBounds], () => {
  resizeCanvas(); schedule();
}, { deep: true, flush: 'post' });
const preview = ref(null), canvas = ref(null), loading = ref(true), saving = ref(false), error = ref('');
const exportingCoverage = ref(false);
const coverageIndex = ref(null);
const dasPicker = ref(null);
const range = ref([0, 1]), lower = ref(0), upper = ref(1);
watch(() => drawingRange.value?.join(','), () => { if (preview.value && drawingRange.value) setRange(drawingRange.value); });
let painter = null, frame = null, disposed = false;
const sliderMin = computed(() => Math.floor(Math.min(preview.value?.defaultRange?.[0] ?? 0, preview.value?.min ?? 0, range.value[0]) - 5));
const sliderMax = computed(() => Math.ceil(Math.max(preview.value?.defaultRange?.[1] ?? 1, preview.value?.max ?? 1, range.value[1]) + 5));
function redraw() {
  if (!canvas.value || !preview.value || (!preview.value.geometryOnly && !painter) || disposed) return;
  try { drawPreview(canvas.value, painter, preview.value, props.fig, range.value); }
  catch (e) { error.value = e.message; }
}
function resizeCanvas() {
  if (!canvas.value || !preview.value) return;
  const b = preview.value.bounds;
  const [left, right] = props.fig.xlim || [b.left, b.right];
  const [bottom, top] = props.fig.ylim || [b.bottom, b.top];
  canvas.value.height = Math.round(Math.max(360, Math.min(1000, 190 + 950 * (top - bottom) / (right - left))));
}
function schedule() {
  if (frame) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => { frame = null; redraw(); });
}
function onSlider(value) { lower.value = value[0]; upper.value = value[1]; schedule(); }
function commitRange() {
  if (!Number.isFinite(lower.value) || !Number.isFinite(upper.value) || lower.value >= upper.value) {
    ElMessage.warning('色标下限必须小于上限');
    [lower.value, upper.value] = range.value;
    return;
  }
  range.value = [lower.value, upper.value]; schedule();
}
function setRange(value) { range.value = [...value]; [lower.value, upper.value] = value; schedule(); }
function resetRange() { setRange(preview.value.defaultRange); }
function useDataRange() {
  const { min, max } = preview.value;
  setRange(min === max ? [min - 0.5, max + 0.5] : [min, max]);
}
function image() { redraw(); if (error.value) throw new Error(error.value); return canvas.value.toDataURL('image/png'); }
function fileName() {
  const suffix = preview.value.geometryOnly ? '' : `_色标${range.value[0]}至${range.value[1]}`;
  return `${props.fig.sourceName}_${props.fig.taskName}_${props.fig.dataTypeLabel}_${props.fig.layerLabel}_交互预览${suffix}.png`.replace(/[<>:"/\\|?*]/g, '_');
}
async function save() {
  saving.value = true;
  try {
    const r = await saveRasterPreview(props.fig, { range: preview.value.geometryOnly ? null : range.value, png: image(), sampled: preview.value.sampled, coordMode: props.fig.coordMode || 'abs' });
    ElMessage.success({ message: `已保存: ${r.path}`, duration: 6000 });
  } catch (e) { ElMessage.error(e.message); }
  finally { saving.value = false; }
}
function exportDasCoverage(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) exportCoverage(file);
}
async function exportCoverage(dasFile) {
  exportingCoverage.value = true;
  const limits = [...range.value];
  const figure = props.fig;
  try {
    const dasBounds = dasFile ? readDasBounds(await dasFile.text(), figure.layer) : null;
    const raster = await loadRasterPreview(figure, true);
    coverageIndex.value = await downloadCoveragePng(figure, raster, limits, dasBounds);
  } catch (error) {
    ElMessage.error(error.message);
  } finally {
    exportingCoverage.value = false;
  }
}
function download() {
  try { const a = document.createElement('a'); a.href = image(); a.download = fileName(); a.click(); ElMessage.info('已发起预览 PNG 下载，请查看浏览器下载记录'); }
  catch (e) { ElMessage.error(e.message); }
}
onMounted(async () => {
  try {
    const result = await loadRasterPreview(props.fig);
    if (disposed) return;
    preview.value = result;
    if (drawingRange.value) setRange(drawingRange.value);
    await nextTick();
    if (disposed) return;
    resizeCanvas();
    if (!result.geometryOnly) painter = createRasterPainter(result, !props.compact);
    redraw();
  } catch (e) { if (!disposed) error.value = e.message; }
  finally { loading.value = false; }
});
onUnmounted(() => { disposed = true; if (frame) cancelAnimationFrame(frame); painter?.dispose(); });
</script>

<style scoped>
.range-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.canvas-wrap { background: #fff; border: 1px solid #e4e7ed; overflow: auto; }
canvas { width: 100%; height: auto; display: block; }
</style>
