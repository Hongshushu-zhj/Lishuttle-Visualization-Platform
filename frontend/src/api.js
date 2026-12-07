const BASE = '/api';

async function req(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    throw new Error(`服务返回异常(${res.status}),请确认后端已启动`);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `请求失败(${res.status})`), { code:data.details?.code, details:data.details });
  return data;
}

export const health = () => req('/health');
export const getAppInfo = () => req('/app-info');
export const getDiagnostics = () => req('/diagnostics');
export const diagnosticsDownloadUrl = '/api/diagnostics/download';
export const openLogs = () => req('/logs/open', { method: 'POST' });
export const importPreferences = preferences => req('/preferences/import', { method: 'POST', body: JSON.stringify({ preferences }) });
export const cleanupTemporary = () => req('/maintenance/cleanup', { method:'POST' });
export const getSettings = () => req('/settings');
export const patchSettings = patch => req('/settings', { method: 'PATCH', body: JSON.stringify(patch) });
export const getPreferences = () => req('/preferences');
export const patchPreferences = patch => req('/preferences', { method: 'PATCH', body: JSON.stringify(patch) });
export const getEnvironment = () => req('/environment');
export const discoverMatlab = () => req('/environment/candidates');
export const startEnvironmentCheck = executable => req('/environment/check', { method: 'POST', body: JSON.stringify({ executable }) });
export const getEnvironmentCheck = id => req(`/environment/check/${encodeURIComponent(id)}`);
export const cancelEnvironmentCheck = id => req(`/environment/check/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
export const getOnboarding = () => req('/onboarding');
export const completeOnboarding = () => req('/onboarding/complete', { method: 'POST' });
export const addDemoSource = () => req('/onboarding/demo', { method: 'POST' });
export const importLegacy = (directory, preferences) => req('/settings/import', { method: 'POST', body: JSON.stringify({ directory, preferences }) });
export const relocateSource = (id, path) => req(`/sources/${id}/relocate`, { method: 'POST', body: JSON.stringify({ path }) });

export const listSources = () => req('/sources');
export const addSource = (path) => req('/sources', { method: 'POST', body: JSON.stringify({ path }) });
export const deleteSource = (id) => req(`/sources/${id}`, { method: 'DELETE' });
export const refreshSource = (id) => req(`/sources/${id}/refresh`, { method: 'POST' });
export const openResultsFolder = (id, dataType = '', taskId) =>
  req(`/sources/${id}/open-results`, { method: 'POST', body: JSON.stringify({ dataType, taskId }) });

export const buildingFileUrl = (id, taskId) => `/api/sources/${encodeURIComponent(id)}/building-file?taskId=${encodeURIComponent(taskId)}`;

export const listDrives = () => req('/fs/drives');
export const listDir = (path) => req(`/fs/list?path=${encodeURIComponent(path)}`);
export const listMatlabFiles = path => req(`/fs/files?path=${encodeURIComponent(path)}&type=matlab`);

// requests: [{ sourceId, dataType, layers: ['ground','10m'] | ['all'] }]
// options:  { coordMode: 'abs' | 'rel-ll' | 'rel-center' }
export const plot = (requests, dryRun = false, options = {}) =>
  req('/plot', { method: 'POST', body: JSON.stringify({ requests, dryRun, options }) });
export const getJob = (id) => req(`/jobs/${id}`);
export const listJobs = () => req('/jobs');
export const exportJob = id => req(`/jobs/${encodeURIComponent(id)}/export`, { method: 'POST' });
export const openJobResults = (id, key) => req(`/jobs/${encodeURIComponent(id)}/open-results`, { method: 'POST', body: JSON.stringify({ key }) });
export const cancelJob = id => req(`/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
export const retryJob = id => req(`/jobs/${encodeURIComponent(id)}/retry`, { method: 'POST' });
export const analyzeResults = (request) => req('/analysis', { method: 'POST', body: JSON.stringify(request) });
export const loadRasterPreview = (fig, fullCoverage = false) => req('/preview', { method: 'POST', body: JSON.stringify({
  sourceId: fig.sourceId, taskId: fig.taskId, dataType: fig.dataType, layer: fig.layer, fullCoverage,
}) });
export const saveRasterPreview = (fig, options) => req('/preview/save', { method: 'POST', body: JSON.stringify({
  sourceId: fig.sourceId, taskId: fig.taskId, dataType: fig.dataType, layer: fig.layer, ...options,
}) });
export const exportZip = (requests, options = {}) =>
  req('/export', { method: 'POST', body: JSON.stringify({ requests, options }) });

export const imageUrl = (fig, download = false, version = 0) => {
  const params = [];
  if (download) params.push('download=1');
  if (version) params.push(`v=${version}`);
  return fig.url + (params.length ? `${fig.url.includes('?') ? '&' : '?'}${params.join('&')}` : '');
};
