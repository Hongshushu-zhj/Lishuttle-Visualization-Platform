<template>
  <el-card shadow="never" class="src-section">
    <template #header>
      <div class="sec-head">
        <div>
          <div class="sec-head__title">
            <el-icon color="#1f6feb"><Folder /></el-icon>
            <span>{{ source.name }} · 任务 {{ source.taskName }}</span>
            <el-tag v-if="source.indoor" size="small" type="warning" effect="plain">室内</el-tag>
            <el-tag v-if="source.offline" type="danger" size="small">目录已丢失</el-tag>
            <el-tag v-else size="small" type="success" effect="plain">
              自动识别到 {{ knownTypes.length }} 种可绘图数据
            </el-tag>
          </div>
          <div class="muted mono" style="margin-top: 3px">{{ source.path }}</div>
          <div v-if="source.resultsDir" class="muted mono" style="margin-top: 3px">结果图目录: {{ source.resultsDir }}</div>
          <div v-if="source.indoor && !building" class="muted" style="margin-top: 3px">未识别到楼宇文件</div>
        </div>
        <div class="sec-head__ops">
          <el-button :icon="FolderOpened" :loading="openingFolder" :disabled="source.offline" @click="openFolder()">
            打开结果文件夹
          </el-button>
          <el-button
            type="primary"
            :icon="MagicStick"
            :loading="plotting && !plottingAll"
            :disabled="source.offline || plotting || !requests.length"
            @click="startPlot(false)"
          >
            开始绘图
          </el-button>
          <el-button :icon="MagicStick" :loading="plottingAll" :disabled="source.offline || plotting || !allRequests.length" @click="startPlot(true)">
            绘制全部
          </el-button>
          <el-button :icon="Download" :loading="exporting" :disabled="source.offline || plotting || !allRequests.length" @click="exportAll">
            导出任务图片
          </el-button>
        </div>
      </div>
    </template>

    <el-alert
      v-if="knownTypes.length === 0"
      type="warning"
      :closable="false"
      show-icon
      title="该文件夹中没有找到可绘图的数据"
      description="请确认这是跑完仿真后的结果文件夹(内部含 pred\任务名\index.txt 与 .dem 文件)。"
    />

    <template v-else>
      <fieldset :disabled="plotting" class="plot-selection">
        <div v-for="type in rasterTypes" :key="type.key" class="row">
          <div class="row__label" :title="type.desc">{{ type.label }}</div>
          <div class="row__body">
            <el-checkbox-group v-model="selectedLayers[type.key]" :disabled="plotting">
              <el-checkbox-button v-for="layer in type.layers" :key="layer.key" :value="layer.key">
                {{ layer.label }}
              </el-checkbox-button>
            </el-checkbox-group>
            <el-button link size="small" :disabled="plotting" @click="selectAllLayers(type)">全选</el-button>
            <el-button link size="small" :disabled="plotting" @click="selectedLayers[type.key] = []">清空</el-button>
          </div>
        </div>
        <div v-if="building" class="row">
          <div class="row__label">楼宇文件</div>
          <div class="row__body">
            <el-checkbox v-model="includeBuilding" :disabled="plotting">绘制楼宇轮廓</el-checkbox>
            <span class="muted mono">{{ building.file }}</span>
            <el-button link type="primary" :href="buildingFileUrl" tag="a" :icon="Download">下载 TXT</el-button>
          </div>
        </div>
      </fieldset>

      <!-- 进度 -->
      <JobStatus :job="currentJob" @update="currentJob = $event" @retry="resumeJob" />
      <el-progress
        v-if="!currentJob && (plotting || justFinished)"
        :percentage="percent"
        :status="progressStatus"
        :stroke-width="14"
        style="margin: 6px 0 14px"
      />
      <div v-if="plotting" class="muted" style="margin: -8px 0 12px">
        <el-icon class="is-loading"><Loading /></el-icon>
        {{ progressText }}
        <span v-if="elapsed">· 已用 {{ elapsed }} 秒 · MATLAB 启动约需 10~30 秒,请稍候</span>
      </div>
      <el-alert
        v-if="jobError"
        type="error"
        :closable="true"
        show-icon
        style="margin-bottom: 12px"
        title="绘图任务失败"
        :description="jobError"
        @close="jobError = ''"
      />

      <!-- 图片网格 -->
      <div v-if="figures.length" class="figure-grid">
        <FigureCard v-for="f in figures" :key="f.key" :fig="f" :version="version" :editable-range="!plotting" @draw-range="setDrawRange(f, $event)" />
      </div>
      <el-empty
        v-else
        :image-size="90"
        :description="requests.length ? '点击「开始绘图」生成图片' : '请选择要绘制的项目，或点击「绘制全部」'"
      />
    </template>
  </el-card>
</template>

<script setup>
import { computed, onActivated, onUnmounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Folder,
  FolderOpened,
  MagicStick,
  Download,
  Loading,
} from '@element-plus/icons-vue';
import * as api from '../api';
import FigureCard from './FigureCard.vue';
import { ensurePlotReady } from '../desktopState';
import JobStatus from './JobStatus.vue';
import { terminalJobStates } from '../jobModel.mjs';
import { activeColorRange } from '../colorRanges';

const props = defineProps({
  source: { type: Object, required: true },
  coordMode: { type: String, default: 'abs' },
});

const allTypes = computed(() => {
  const order = ['RSRP', 'SCR', 'ECHORP', 'DLRSSINR', 'BESTSERVER'];
  const list = Object.values(props.source.types || {});
  return list.sort((a, b) => {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
});
const knownTypes = computed(() => allTypes.value.filter((t) => t.known));

const rasterTypes = computed(() => knownTypes.value.filter(type => type.key !== 'BUILDING'));
const building = computed(() => props.source.types?.BUILDING);
const buildingFileUrl = computed(() => api.buildingFileUrl(props.source.id, props.source.taskId));
const selectedLayers = ref({});
const includeBuilding = ref(true);
const drawingRanges = ref({});
const figures = ref([]);
const version = ref(0);
const plotting = ref(false);
const plottingAll = ref(false);
const exporting = ref(false);
const openingFolder = ref(false);
const justFinished = ref(false);
const jobError = ref('');
const progress = ref({ done: 0, total: 0, status: '' });
const currentJob = ref(null);
const startedAt = ref(0);
const elapsed = ref(0);
let timer = null;
let elapsedTimer = null;
let cacheRequest = 0;
let retryBase = [];
function mergeRetry(figures) { const byKey = new Map(figures.map(f => [f.key, f])); return [...retryBase.map(f => byKey.get(f.key) || f), ...figures.filter(f => !retryBase.some(old => old.key === f.key))]; }

const allRequests = computed(() => knownTypes.value.map(type => ({
  sourceId: props.source.id,
  taskId: props.source.taskId,
  dataType: type.key,
  layers: type.layers.map(layer => layer.key),
  colorRanges: drawingRanges.value[type.key],
})).filter(entry => entry.layers.length));
const requests = computed(() => allRequests.value.map(entry => ({
  ...entry,
  layers: entry.dataType === 'BUILDING'
    ? (includeBuilding.value ? entry.layers : [])
    : selectedLayers.value[entry.dataType] || [],
})).filter(entry => entry.layers.length));
const activeRanges = computed(() => rasterTypes.value.map(type => activeColorRange(type.key)));
const percent = computed(() => {
  const { done, total } = progress.value;
  if (!total) return justFinished.value ? 100 : 0;
  return Math.min(100, Math.round((done / total) * 100));
});
const progressStatus = computed(() => {
  if (jobError.value) return 'exception';
  if (!plotting.value && justFinished.value) return 'success';
  return '';
});
const progressText = computed(() => {
  const { done, total, status } = progress.value;
  if (status === 'queued') return '任务已排队,等待上一个绘图任务完成';
  return `正在绘图 ${done} / ${total} 张`;
});

async function openFolder(type = '') {
  openingFolder.value = true;
  try {
    await api.openResultsFolder(props.source.id, type, props.source.taskId);
    ElMessage.success(type ? `已打开 ${type} 结果文件夹` : '已打开结果文件夹');
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    openingFolder.value = false;
  }
}

function selectAllLayers(type) {
  selectedLayers.value[type.key] = type.layers.map(layer => layer.key);
}

function setDrawRange(figure, range) {
  const ranges = { ...drawingRanges.value[figure.dataType] };
  if (range) ranges[figure.layer] = range;
  else delete ranges[figure.layer];
  drawingRanges.value = { ...drawingRanges.value, [figure.dataType]: ranges };
}

// 查询当前勾选项的已生成图片。
async function loadCached() {
  if (plotting.value) return;
  const request = ++cacheRequest;
  if (!requests.value.length || props.source.offline) {
    figures.value = [];
    return;
  }
  try {
    const r = await api.plot(
      requests.value,
      true,
      { coordMode: props.coordMode, independentTypes: true }
    );
    if (request === cacheRequest && !plotting.value) figures.value = r.figures;
  } catch (e) {
    if (request === cacheRequest && !plotting.value) figures.value = [];
  }
}

async function startPlot(all) {
  const batch = all ? allRequests.value : requests.value;
  if (plotting.value || !batch.length || !ensurePlotReady()) return;
  plotting.value = true;
  plottingAll.value = all;
  if (all) {
    for (const type of rasterTypes.value) selectAllLayers(type);
    includeBuilding.value = true;
  }
  currentJob.value = null;
  retryBase = [];
  jobError.value = '';
  justFinished.value = false;
  cacheRequest++;
  startedAt.value = Date.now();
  elapsed.value = 0;
  progress.value = { done: 0, total: batch.reduce((total, entry) => total + entry.layers.length, 0), status: 'running' };
  elapsedTimer = setInterval(() => {
    elapsed.value = Math.round((Date.now() - startedAt.value) / 1000);
  }, 1000);
  try {
    const r = await api.plot(
      batch,
      false,
      { coordMode: props.coordMode, independentTypes: true }
    );
    figures.value = r.figures;
    if (!r.jobId) {
      // 全部命中缓存
      progress.value = { done: r.figures.length, total: r.figures.length, status: 'done' };
      finishSuccess(true);
      return;
    }
    await pollJob(r.jobId);
  } catch (e) {
    jobError.value = e.message;
    plotting.value = false;
    clearTimers();
  } finally {
    plottingAll.value = false;
  }
}

function pollJob(jobId) {
  return new Promise((resolve) => {
    timer = setInterval(async () => {
      try {
        const st = await api.getJob(jobId);
        currentJob.value = st;
        progress.value = { done: st.done, total: st.total, status: st.status };
        figures.value = mergeRetry(st.figures);
        if (terminalJobStates.has(st.status)) {
          clearInterval(timer);
          timer = null;
          if (st.status !== 'done') {
            jobError.value = st.error || 'MATLAB 绘图失败';
          }
          version.value = Date.now(); // 刷新浏览器图片缓存
          if (st.status === 'done') {
            finishSuccess(false);
          } else {
            plotting.value = false;
            clearTimers();
          }
          resolve();
        }
      } catch (e) {
        clearInterval(timer);
        timer = null;
        jobError.value = e.message;
        plotting.value = false;
        clearTimers();
        resolve();
      }
    }, 1500);
  });
}

async function resumeJob(job) {
  clearTimers(); retryBase = figures.value; currentJob.value = job; figures.value = mergeRetry(job.figures); plotting.value = true; jobError.value = '';
  await pollJob(job.id);
}

function finishSuccess(allCached) {
  plotting.value = false;
  justFinished.value = true;
  clearTimers();
  const failed = figures.value.filter((f) => f.status === 'failed').length;
  if (failed) {
    ElMessage.warning(`绘图完成,其中 ${failed} 张失败`);
  } else {
    ElMessage.success(allCached ? '图片已命中缓存,直接从本地展示' : `已完成 ${figures.value.length} 张图`);
  }
  setTimeout(() => (justFinished.value = false), 3000);
}

function clearTimers() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

async function exportAll() {
  exporting.value = true;
  try {
    const r = await api.exportZip(
      allRequests.value,
      { coordMode: props.coordMode, independentTypes: true }
    );
    if (r.count < r.requested) {
      ElMessage.warning(`已准备 ${r.count} 张，等待保存确认（${r.requested - r.count} 张暂无可导出的结果）`);
    } else {
      ElMessage.info(`已准备 ${r.count} 张图片，请选择 ZIP 保存位置`);
    }
    triggerDownload(r.url);
  } catch (e) {
    ElMessageBox.alert(e.message, '导出任务图片', { type: 'info' });
  } finally {
    exporting.value = false;
  }
}

function triggerDownload(url) {
  const a = document.createElement('a');
  a.href = url;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

for (const type of rasterTypes.value) selectAllLayers(type);
watch([requests, activeRanges, () => props.coordMode], loadCached, { deep: true, immediate: true });
onActivated(loadCached);
onUnmounted(() => {
  cacheRequest++;
  clearTimers();
});
</script>

<style scoped>
.src-section {
  border-left: 4px solid var(--brand);
}

.sec-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.sec-head__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
}

.sec-head__ops {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.sec-head__ops .el-button + .el-button { margin-left: 0; }

.plot-selection { padding: 0; margin: 0; border: 0; min-width: 0; }

.row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 12px;
}

.row__label {
  width: 78px;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  color: #4b5563;
  padding-top: 6px;
}

.row__body {
  flex: 1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
