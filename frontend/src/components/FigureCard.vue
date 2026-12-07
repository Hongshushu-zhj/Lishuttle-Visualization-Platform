<template>
  <div ref="card" class="figure-card">
    <div class="figure-card__head">
      <div class="figure-card__title">
        <span class="tag-type">{{ fig.dataTypeLabel }}</span>
        <span style="margin: 0 6px">·</span>
        <span class="tag-layer">{{ fig.layerLabel }}</span>
        <span v-if="showSource" class="muted" style="margin-left: 8px">{{ fig.sourceName }}</span>
      </div>
      <div style="display: flex; align-items: center; gap: 2px; flex-wrap: wrap">
        <el-button link type="primary" @click="interactiveVisible = true">{{ building ? '预览楼宇' : '实时调色' }}</el-button>
        <el-tag v-if="fig.status === 'pending'" size="small" type="info">待绘图</el-tag>
        <el-tag v-else-if="fig.status === 'failed'" size="small" type="danger">失败</el-tag>
        <template v-else-if="hasImage">
          <el-tooltip content="放大查看" placement="top">
            <el-button link :icon="ZoomIn" @click="previewVisible = true" />
          </el-tooltip>
          <el-button v-if="fig.indoor && !building" link type="primary" :loading="exportingCoverage" @click="exportCoverage">下载覆盖层 PNG</el-button>
          <el-button v-if="coverageIndex" link type="primary" @click="downloadCoverageFile(coverageIndex)">下载 index.txt</el-button>
          <el-tooltip content="下载此图" placement="top">
            <el-button link :icon="Download" @click="download" />
          </el-tooltip>
        </template>
      </div>
    </div>

    <div class="figure-card__body">
      <div v-if="globalRange && !hasImage && fig.status === 'pending' && nearViewport" @click="interactiveVisible = true" style="cursor: pointer">
        <InteractiveFigure :key="fig.key + '-global-' + version" :fig="fig" compact />
        <div class="muted" style="padding: 4px 8px">全局色标 {{ globalRange[0] }} ～ {{ globalRange[1] }} · 点击单独调节</div>
      </div>
      <div v-else-if="globalRange && !hasImage && fig.status === 'pending'" class="figure-card__placeholder">全局色标预览将在进入可视区域时加载</div>
      <div v-else-if="fig.status === 'failed'" class="figure-card__error">
        <div style="font-weight: 600; margin-bottom: 6px">绘图失败</div>
        {{ fig.error || '未知错误' }}
      </div>
      <div v-else-if="hasImage" class="figure-card__imgwrap">
        <img :src="displayUrl" :alt="`${fig.dataTypeLabel} ${fig.layerLabel}`" loading="lazy" @click="previewVisible = true" />
      </div>
      <div v-else class="figure-card__placeholder">
        <el-icon size="30"><Picture /></el-icon>
        <div style="margin-top: 8px">尚未生成,点击「开始绘图」</div>
      </div>
    </div>

    <el-dialog v-model="interactiveVisible" :title="`${building ? '楼宇预览' : '实时调色'} · ${fig.dataTypeLabel} · ${fig.layerLabel} · 任务 ${fig.taskName}`"
      width="94%" top="3vh" destroy-on-close>
      <InteractiveFigure v-if="interactiveVisible" :key="fig.key + '-' + version" :fig="fig" :editable-range="editableRange" @draw-range="emit('draw-range', $event)" />
    </el-dialog>

    <el-dialog v-model="previewVisible" :title="`${fig.dataTypeLabel} @ ${fig.layerLabel} · ${fig.sourceName}`" width="92%" top="4vh">
      <img :src="displayUrl" style="width: 100%; display: block" />
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { ElMessage } from 'element-plus';
import { ZoomIn, Download } from '@element-plus/icons-vue';
import { imageUrl, loadRasterPreview } from '../api';
import { downloadCoverageFile, downloadCoveragePng } from '../rasterRenderer';
import InteractiveFigure from './InteractiveFigure.vue';
import { activeColorRange } from '../colorRanges';

const props = defineProps({
  fig: { type: Object, required: true },
  showSource: { type: Boolean, default: false },
  version: { type: Number, default: 0 },
  editableRange: { type: Boolean, default: false },
});

const emit = defineEmits(['draw-range']);
const building = computed(() => props.fig.dataType === 'BUILDING');
const card = ref(null);
const nearViewport = ref(false);
const globalRange = computed(() => activeColorRange(props.fig.dataType) && (props.fig.colorRange || activeColorRange(props.fig.dataType)));
let observer;
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => { nearViewport.value = entry.isIntersecting; }, { rootMargin: '300px' });
  observer.observe(card.value);
});
onUnmounted(() => observer?.disconnect());
const previewVisible = ref(false);
const interactiveVisible = ref(false);
const exportingCoverage = ref(false);
const coverageIndex = ref(null);

const hasImage = computed(() => ['cached', 'done'].includes(props.fig.status) && !!props.fig.url);
const displayUrl = computed(() => imageUrl(props.fig, false, props.version));

async function exportCoverage() {
  exportingCoverage.value = true;
  const figure = props.fig;
  try {
    const raster = await loadRasterPreview(figure, true);
    coverageIndex.value = await downloadCoveragePng(figure, raster, figure.colorRange || globalRange.value || raster.defaultRange);
  } catch (error) {
    ElMessage.error(error.message);
  } finally {
    exportingCoverage.value = false;
  }
}

function download() {
  const a = document.createElement('a');
  a.href = imageUrl(props.fig, true, props.version);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  ElMessage.info('已发起 PNG 下载，请查看浏览器下载记录');
}
</script>

<style scoped>
.figure-card__imgwrap {
  width: 100%;
}
</style>
