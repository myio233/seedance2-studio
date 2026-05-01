const API_BASE = `${window.location.origin}/api`;
const PORTAL_TOKEN_KEY = 'seedance_portal_token';
const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'expired', 'cancelled']);

const promptPresets = {
  cinematic: '电影感镜头，光影层次丰富，主体动作自然，运镜克制，细节真实，氛围高级。',
  anime: '高质量日系动画风格，线条干净，光影柔和，动作流畅，画面有轻微电影颗粒感。',
  product: '商业广告风格，主体突出，节奏干脆，质感高级，配合清晰产品特写和品牌化镜头语言。',
  vlog: '轻松自然的第一人称 vlog 风格，镜头真实，动作连贯，环境氛围鲜活。'
};

const assetState = {
  referenceImages: [],
  referenceVideos: [],
  referenceAudios: []
};

const assetConfig = {
  referenceImages: { label: '参考图', type: 'image', containerId: 'referenceImagesPreview' },
  referenceVideos: { label: '参考视频', type: 'video', containerId: 'referenceVideosPreview' },
  referenceAudios: { label: '参考音频', type: 'audio', containerId: 'referenceAudiosPreview' }
};

const state = {
  currentUser: null,
  tasks: [],
  pollTimer: null,
  historyOpen: false,
  assetSheetOpen: false,
  advancedOpen: false,
  modalTaskId: null
};

function $(id) {
  return document.getElementById(id);
}

function getToken() {
  return localStorage.getItem(PORTAL_TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) {
    localStorage.setItem(PORTAL_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(PORTAL_TOKEN_KEY);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nl2br(value) {
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function mediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${window.location.origin}${url}`;
}

function formatErrorMessage(detail) {
  if (!detail) return '未知错误';
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'object') return detail.message || detail.detail || JSON.stringify(detail, null, 2);
  return String(detail);
}

function formatFileSize(file) {
  return `${(file.size / 1024 / 1024).toFixed(2)} MB`;
}

function formatTime(timestamp) {
  if (!timestamp) return '';
  return new Date(timestamp * 1000).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDay(timestamp) {
  if (!timestamp) return '';
  const current = new Date(timestamp * 1000);
  const today = new Date();
  const currentKey = `${current.getFullYear()}-${current.getMonth()}-${current.getDate()}`;
  const todayKey = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;

  if (currentKey === todayKey) return '今天';
  if (currentKey === yesterdayKey) return '昨天';

  return current.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

function taskDomId(taskId, prefix = 'task') {
  return `${prefix}-${String(taskId).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(String(status || '').toLowerCase());
}

function humanStatusLabel(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'creating' || normalized === 'uploading') return '准备中';
  if (normalized === 'submitted' || normalized === 'queued' || normalized === 'pending') return '排队中';
  if (normalized === 'processing' || normalized === 'running' || normalized === 'in_progress') return '生成中';
  if (normalized === 'succeeded') return '已完成';
  if (normalized === 'failed') return '生成失败';
  if (normalized === 'expired') return '已过期';
  if (normalized === 'cancelled') return '已取消';
  return status || '处理中';
}

function humanStatusTone(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'succeeded') return 'success';
  if (normalized === 'failed' || normalized === 'expired' || normalized === 'cancelled') return 'error';
  if (normalized === 'processing' || normalized === 'running' || normalized === 'in_progress') return 'running';
  return 'waiting';
}

function humanStatusDescription(task) {
  const normalized = String(task.status || '').toLowerCase();
  if (normalized === 'creating') return '正在创建任务，并准备上传素材。';
  if (normalized === 'uploading') return '素材上传中，任务即将进入生成队列。';
  if (normalized === 'submitted' || normalized === 'queued' || normalized === 'pending') return '任务已创建，正在等待调度。';
  if (normalized === 'processing' || normalized === 'running' || normalized === 'in_progress') return '正在生成视频，结果会直接更新在这条消息里。';
  if (normalized === 'succeeded') return '视频已经生成完成，可以直接预览或下载。';
  if (normalized === 'failed') return task.error_message || '生成失败，请调整提示词或素材后重试。';
  if (normalized === 'expired') return '任务已过期。';
  if (normalized === 'cancelled') return '任务已取消。';
  return '任务状态更新中。';
}

function statusStageIndex(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'creating' || normalized === 'uploading') return 0;
  if (normalized === 'submitted' || normalized === 'queued' || normalized === 'pending') return 1;
  if (normalized === 'processing' || normalized === 'running' || normalized === 'in_progress') return 2;
  if (normalized === 'succeeded') return 3;
  return -1;
}

function billingStatusLabel(status) {
  const mapping = {
    pending: '成功后扣费',
    charged: '已扣费',
    not_charged: '未扣费',
    charge_failed: '扣费异常',
    not_applicable: '不涉及扣费'
  };
  return mapping[status] || status || '未知';
}

function modelLabelFromValue(value) {
  const option = $('model')?.querySelector(`option[value="${value}"]`);
  return option ? option.textContent.trim() : value || '未指定模型';
}

function mergeLogs(existing, incoming) {
  const merged = [];
  [...safeArray(existing), ...safeArray(incoming)].forEach(item => {
    if (!item) return;
    const text = String(item);
    if (!merged.includes(text)) merged.push(text);
  });
  return merged;
}

function normalizeTask(task) {
  return {
    ...task,
    created_at: Number(task.created_at || Date.now() / 1000),
    duration: Number(task.duration || 0),
    charge_points: Number(task.charge_points || 0),
    logs: safeArray(task.logs),
    _detailsOpen: Boolean(task._detailsOpen),
    _detailLoaded: Boolean(task._detailLoaded),
    _draft: task._draft || null,
    _local: Boolean(task._local)
  };
}

function findTask(taskId) {
  return state.tasks.find(item => item.task_id === taskId) || null;
}

function sortTasks() {
  state.tasks.sort((a, b) => {
    if ((a.created_at || 0) !== (b.created_at || 0)) {
      return (a.created_at || 0) - (b.created_at || 0);
    }
    return String(a.task_id).localeCompare(String(b.task_id));
  });
}

function upsertTask(task) {
  const next = normalizeTask(task);
  const index = state.tasks.findIndex(item => item.task_id === next.task_id);

  if (index === -1) {
    state.tasks.push(next);
    sortTasks();
    return next;
  }

  const current = state.tasks[index];
  state.tasks[index] = {
    ...current,
    ...next,
    logs: mergeLogs(current.logs, next.logs),
    _draft: next._draft || current._draft || null,
    _detailsOpen: next._detailsOpen ?? current._detailsOpen,
    _detailLoaded: next._detailLoaded || current._detailLoaded,
    _local: next._local || current._local
  };
  sortTasks();
  return state.tasks[index];
}

function replaceTaskId(tempId, nextPayload) {
  const index = state.tasks.findIndex(item => item.task_id === tempId);
  if (index === -1) {
    return upsertTask(nextPayload);
  }

  const current = state.tasks[index];
  state.tasks[index] = normalizeTask({
    ...current,
    ...nextPayload,
    logs: mergeLogs(current.logs, nextPayload.logs),
    _draft: current._draft || nextPayload._draft || null,
    _local: false
  });
  sortTasks();
  return state.tasks[index];
}

function deriveVideoUrl(task) {
  return mediaUrl(task.video_url || task.local_video_url);
}

function derivePosterUrl(task) {
  return mediaUrl(task.last_frame_url || task.local_last_frame_url);
}

function taskPrompt(task) {
  const prompt = String(task.prompt || task._draft?.prompt || '').trim();
  return prompt || '使用素材发起视频创作';
}

function taskSummary(task) {
  const draft = task._draft || {};
  const generationType = draft.generationType || 'video';
  const modeLabel = generationType === 'image'
    ? '图片生成'
    : (draft.modeLabel || '视频生成');

  return {
    modelLabel: draft.modelLabel || modelLabelFromValue(task.model),
    ratio: task.ratio || draft.ratio || 'adaptive',
    duration: Number(task.duration || draft.duration || 0),
    modeLabel,
    assetLabel: draft.assetLabel || ''
  };
}

function totalAssetCount() {
  return ($('firstFrame')?.files?.length || 0)
    + ($('lastFrame')?.files?.length || 0)
    + assetState.referenceImages.length
    + assetState.referenceVideos.length
    + assetState.referenceAudios.length;
}

function currentAssetLabel() {
  const generationType = $('generationType').value;
  const creationMode = $('creationMode').value;

  if (generationType === 'image') {
    const count = totalAssetCount();
    return count ? `${count} 个素材` : '未添加';
  }

  if (creationMode === 'frames') {
    const labels = [];
    if ($('firstFrame')?.files?.length) labels.push('首帧');
    if ($('lastFrame')?.files?.length) labels.push('尾帧');
    return labels.length ? labels.join(' / ') : '未添加';
  }

  const labels = [];
  if (assetState.referenceImages.length) labels.push(`${assetState.referenceImages.length} 图`);
  if (assetState.referenceVideos.length) labels.push(`${assetState.referenceVideos.length} 视频`);
  if (assetState.referenceAudios.length) labels.push(`${assetState.referenceAudios.length} 音频`);
  return labels.length ? labels.join(' / ') : '未添加';
}

function buildDraftPayload() {
  const generationType = $('generationType').value;
  const creationMode = $('creationMode').value;
  const modeLabel = generationType === 'image'
    ? '图片生成'
    : $('creationMode').selectedOptions[0]?.textContent?.trim() || '视频生成';

  return {
    prompt: $('prompt').value.trim(),
    generationType,
    creationMode,
    modelValue: $('model').value,
    modelLabel: $('model').selectedOptions[0]?.textContent?.trim() || modelLabelFromValue($('model').value),
    ratio: $('ratio').value,
    duration: Number($('duration').value || 0),
    modeLabel,
    assetLabel: currentAssetLabel(),
    seed: $('seed').value,
    pollInterval: $('pollInterval').value,
    generateAudio: $('generateAudio').checked,
    watermark: $('watermark').checked,
    returnLastFrame: $('returnLastFrame').checked,
    audioAsBase64: $('audioAsBase64').checked
  };
}

function setComposerMessage(text, isError = false) {
  const box = $('portalMessage');
  box.textContent = text;
  box.classList.toggle('is-error', Boolean(isError));
  box.classList.toggle('is-ok', Boolean(text) && !isError);
}

function updateUserUI() {
  const loggedIn = Boolean(state.currentUser);
  $('loginEntry').classList.toggle('hidden', loggedIn);
  $('logoutBtn').classList.toggle('hidden', !loggedIn);

  if (!loggedIn) {
    $('userEmail').textContent = '未登录';
    $('userPoints').textContent = '0 积分';
    $('navPoints').textContent = '0';
    return;
  }

  $('userEmail').textContent = state.currentUser.email || '已登录';
  $('userPoints').textContent = `${state.currentUser.balance_points} 积分`;
  $('navPoints').textContent = `${state.currentUser.balance_points}`;
}

function syncSheetsUI() {
  $('historyDrawer').classList.toggle('hidden', !state.historyOpen);
  $('assetSheet').classList.toggle('hidden', !state.assetSheetOpen);
  $('advancedSheet').classList.toggle('hidden', !state.advancedOpen);
}

function syncModeUI() {
  const generationType = $('generationType').value;
  const creationMode = $('creationMode').value;
  const isVideo = generationType === 'video';

  $('modeWrap').classList.toggle('hidden', !isVideo);
  $('framesPanel').classList.toggle('hidden', !(isVideo && creationMode === 'frames'));
  $('referencePanel').classList.toggle('hidden', !(isVideo && creationMode === 'reference'));
}

function expectedPoints() {
  if ($('generationType').value === 'image') return 0;
  const duration = Number($('duration').value || 0);
  return duration > 0 ? duration * 10 : 0;
}

function syncChoiceGroup(groupId, value) {
  document.querySelectorAll(`[data-chip-group="${groupId}"] .sg-choice-chip`).forEach(button => {
    button.classList.toggle('is-active', button.dataset.value === value);
  });
}

function syncChoiceGroups() {
  syncChoiceGroup('model', $('model').value);
  syncChoiceGroup('creationMode', $('creationMode').value);
  syncChoiceGroup('ratio', $('ratio').value);
}

function syncComposerState() {
  const submitBtn = $('submitBtn');
  const hint = $('pointsHint');
  const generationType = $('generationType').value;
  const duration = Number($('duration').value || 0);

  $('assetToggleText').textContent = currentAssetLabel();
  syncModeUI();
  syncChoiceGroups();

  if (generationType === 'image') {
    $('generationTypeNote').textContent = '图片生成功能入口已预留，但当前后端还未接入，所以会先禁用提交。';
    $('costEstimate').textContent = '图片生成暂未接入当前后端';
    submitBtn.disabled = true;
    submitBtn.textContent = '图片生成待接入';
    hint.textContent = '当前后端仅支持视频生成。';
    hint.classList.remove('is-error', 'is-ok');
    return;
  }

  if ($('creationMode').value === 'reference') {
    $('generationTypeNote').textContent = '参考模式会上传参考图片、视频、音频素材；结果仍会回到聊天流。';
  } else {
    $('generationTypeNote').textContent = '首尾帧模式会使用首帧和尾帧图片；结果仍会回到聊天流。';
  }

  $('costEstimate').textContent = duration > 0
    ? `预计成功后扣除 ${duration * 10} 积分`
    : '请填写明确秒数';

  if (!state.currentUser) {
    submitBtn.disabled = false;
    submitBtn.textContent = '登录后开始';
    hint.textContent = '未登录时点击发送会跳转到登录页。';
    hint.classList.remove('is-error', 'is-ok');
    return;
  }

  const balance = Number(state.currentUser.balance_points || 0);
  if (duration <= 0) {
    submitBtn.disabled = true;
    submitBtn.textContent = '填写时长';
    hint.textContent = `当前积分 ${balance}，请先填写有效时长。`;
    hint.classList.remove('is-error', 'is-ok');
    return;
  }

  const required = expectedPoints();
  if (balance < required) {
    submitBtn.disabled = true;
    submitBtn.textContent = '积分不足';
    hint.textContent = `当前积分 ${balance}，还差 ${required - balance} 积分。`;
    hint.classList.add('is-error');
    hint.classList.remove('is-ok');
    return;
  }

  submitBtn.disabled = false;
  submitBtn.textContent = '发送';
  hint.textContent = `当前积分 ${balance}，任务成功后将扣除 ${required} 积分。`;
  hint.classList.add('is-ok');
  hint.classList.remove('is-error');
}

function renderSinglePreview(inputId, previewId, labelText) {
  const input = $(inputId);
  const container = $(previewId);
  if (!container) return;

  container.innerHTML = '';
  const file = input.files[0];
  if (!file) {
    container.innerHTML = '<div class="sg-asset-empty">还没有素材</div>';
    return;
  }

  container.innerHTML = `
    <div class="sg-preview-item">
      <div class="sg-preview-badge">${escapeHtml(labelText)}</div>
      <img src="${URL.createObjectURL(file)}" alt="${escapeHtml(file.name)}" />
    </div>
  `;
}

function buildAssetItem(key, file, index) {
  const config = assetConfig[key];
  const thumb = config.type === 'image'
    ? `<img class="sg-asset-thumb" src="${URL.createObjectURL(file)}" alt="${escapeHtml(file.name)}" />`
    : `<div class="sg-asset-thumb" style="display:grid;place-items:center;background:#edf3ff;font-size:12px;font-weight:800;color:#4c5a70;">${escapeHtml(config.label)}</div>`;

  return `
    <div class="sg-asset-item">
      ${thumb}
      <div class="sg-asset-content">
        <div class="sg-asset-title">${escapeHtml(file.name)}</div>
        <div class="sg-asset-subtitle">${escapeHtml(config.label)} ${index + 1} · ${escapeHtml(formatFileSize(file))}</div>
      </div>
    </div>
  `;
}

function renderAssetGroup(key) {
  const container = $(assetConfig[key].containerId);
  if (!container) return;

  const files = assetState[key];
  if (!files.length) {
    container.innerHTML = '<div class="sg-asset-empty">还没有素材</div>';
    return;
  }
  container.innerHTML = files.map((file, index) => buildAssetItem(key, file, index)).join('');
}

function appendAssets(key, fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  assetState[key].push(...files);
  renderAssetGroup(key);
  syncComposerState();
}

function clearAssetGroup(key) {
  assetState[key] = [];
  renderAssetGroup(key);
  syncComposerState();
}

function clearInput(id, previewId = `${id}Preview`) {
  if ($(id)) $(id).value = '';
  if ($(previewId)) $(previewId).innerHTML = '<div class="sg-asset-empty">还没有素材</div>';
  syncComposerState();
}

function clearAllAssets() {
  clearInput('firstFrame');
  clearInput('lastFrame');
  Object.keys(assetState).forEach(key => {
    assetState[key] = [];
    renderAssetGroup(key);
  });
}

function bindAssetInput(inputId, key) {
  $(inputId).addEventListener('change', event => {
    appendAssets(key, event.target.files);
    event.target.value = '';
  });
}

function renderConversationList() {
  const list = $('conversationList');
  if (!state.tasks.length) {
    list.innerHTML = '<div class="sg-asset-empty">还没有历史对话。发送第一条提示词后，这里会自动沉淀最近记录。</div>';
    return;
  }

  const items = [...state.tasks]
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 24)
    .map(task => {
      const subtitle = `${humanStatusLabel(task.status)} · ${formatTime(task.created_at)}`;
      return `
        <button class="sg-history-item" type="button" data-action="scroll-task" data-task-id="${escapeHtml(task.task_id)}">
          <strong>${escapeHtml(taskPrompt(task).slice(0, 46) || '未命名创作')}</strong>
          <span>${escapeHtml(subtitle)}</span>
        </button>
      `;
    })
    .join('');

  list.innerHTML = items;
}

function renderMetaChips(task) {
  const summary = taskSummary(task);
  const chips = [];

  if (summary.modelLabel) chips.push(`<span class="sg-meta-chip">${escapeHtml(summary.modelLabel)}</span>`);
  if (summary.ratio) chips.push(`<span class="sg-meta-chip">${escapeHtml(summary.ratio)}</span>`);
  if (summary.duration) chips.push(`<span class="sg-meta-chip">${escapeHtml(summary.duration)} 秒</span>`);
  if (summary.modeLabel) chips.push(`<span class="sg-meta-chip">${escapeHtml(summary.modeLabel)}</span>`);
  if (summary.assetLabel) chips.push(`<span class="sg-meta-chip">${escapeHtml(summary.assetLabel)}</span>`);

  return chips.join('');
}

function renderDetails(task) {
  const detailsBody = [];
  const summary = taskSummary(task);

  detailsBody.push(`<div class="sg-log-item">模型：${escapeHtml(summary.modelLabel || '未指定')} · 比例：${escapeHtml(summary.ratio || 'adaptive')} · 时长：${escapeHtml(summary.duration || 0)} 秒 · 扣费：${escapeHtml(billingStatusLabel(task.billing_status))}</div>`);

  if (task.error_message) {
    detailsBody.push(`<div class="sg-log-item sg-error-copy">${escapeHtml(task.error_message)}</div>`);
  }

  if (task.logs?.length) {
    task.logs.forEach(item => {
      detailsBody.push(`<div class="sg-log-item">${escapeHtml(item)}</div>`);
    });
  } else {
    detailsBody.push('<div class="sg-log-empty">展开后会加载这条任务的详细状态和日志。</div>');
  }

  return `
    <details class="sg-msg-details" data-task-id="${escapeHtml(task.task_id)}" ${task._detailsOpen ? 'open' : ''}>
      <summary>参数与日志</summary>
      <div class="sg-msg-details-body">${detailsBody.join('')}</div>
    </details>
  `;
}

function renderUserMessage(task) {
  return `
    <div class="sg-msg-row sg-msg-user" id="${taskDomId(task.task_id, 'user')}">
      <div class="sg-msg-body">
        <div class="sg-user-bubble">
          <div class="sg-user-head">
            <span class="sg-user-name">你</span>
            <span class="sg-status-time">${escapeHtml(formatTime(task.created_at))}</span>
          </div>
          <div class="sg-user-text">${nl2br(taskPrompt(task))}</div>
          <div class="sg-user-meta">${renderMetaChips(task)}</div>
        </div>
      </div>
    </div>
  `;
}

function renderAssistantStatus(task) {
  const canRetry = String(task.status || '').toLowerCase() === 'failed';
  const stageIndex = statusStageIndex(task.status);
  return `
    <div class="sg-msg-row sg-msg-assistant" id="${taskDomId(task.task_id, 'assistant')}">
      <div class="sg-msg-avatar">S</div>
      <div class="sg-msg-body">
        <div class="sg-assistant-card">
          <div class="sg-assistant-head">
            <div class="sg-assistant-title-row">
              <span class="sg-assistant-title">Seedance</span>
              <span class="sg-status-pill is-${humanStatusTone(task.status)}">${escapeHtml(humanStatusLabel(task.status))}</span>
            </div>
            <span class="sg-status-time">${escapeHtml(formatTime(task.created_at))}</span>
          </div>
          <div class="sg-status-track" aria-hidden="true">
            <span class="sg-status-step ${stageIndex >= 0 ? 'is-done' : ''} ${stageIndex === 0 ? 'is-live' : ''}"></span>
            <span class="sg-status-step ${stageIndex >= 1 ? 'is-done' : ''} ${stageIndex === 1 ? 'is-live' : ''}"></span>
            <span class="sg-status-step ${stageIndex >= 2 ? 'is-done' : ''} ${stageIndex === 2 ? 'is-live' : ''}"></span>
            <span class="sg-status-step ${stageIndex >= 3 ? 'is-done' : ''} ${stageIndex === 3 ? 'is-live' : ''}"></span>
          </div>
          <div class="sg-assistant-copy">${escapeHtml(humanStatusDescription(task))}</div>
          ${canRetry ? '<button class="sg-retry-btn" type="button" data-action="reuse-task" data-task-id="' + escapeHtml(task.task_id) + '">重试这个提示词</button>' : ''}
          ${renderDetails(task)}
        </div>
      </div>
    </div>
  `;
}

function renderAssistantVideo(task) {
  const videoUrl = deriveVideoUrl(task);
  const posterUrl = derivePosterUrl(task);
  const createdText = formatTime(task.created_at);
  const prompt = taskPrompt(task);

  return `
    <div class="sg-msg-row sg-msg-assistant" id="${taskDomId(task.task_id, 'assistant')}">
      <div class="sg-msg-avatar">S</div>
      <div class="sg-msg-body">
        <div class="sg-video-card">
          <button class="sg-video-cover" type="button" data-action="open-modal" data-task-id="${escapeHtml(task.task_id)}">
            ${posterUrl ? `<img src="${escapeHtml(posterUrl)}" alt="视频封面" />` : ''}
            <div class="sg-video-overlay">
              <span class="sg-status-pill is-success">已完成</span>
              <span class="sg-video-hover-hint">点击放大预览</span>
              <span class="sg-video-play">▶</span>
            </div>
          </button>

          <div class="sg-video-body">
            <div class="sg-video-head">
              <div>
                <div class="sg-video-title">视频已生成</div>
                <div class="sg-video-subtitle">${escapeHtml(createdText)} · ${escapeHtml(billingStatusLabel(task.billing_status))} · 结果已直接回到这条对话里</div>
              </div>
            </div>

            <div class="sg-video-meta">${renderMetaChips(task)}</div>

            <div class="sg-video-actions">
              <button class="sg-video-action" type="button" data-action="open-modal" data-task-id="${escapeHtml(task.task_id)}">播放预览</button>
              <a class="sg-video-action" href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener">下载视频</a>
              <button class="sg-video-action" type="button" data-action="reuse-task" data-task-id="${escapeHtml(task.task_id)}">再次生成</button>
            </div>

            ${posterUrl ? `
              <div class="sg-video-extra">
                <img src="${escapeHtml(posterUrl)}" alt="尾帧图" />
                <div class="sg-video-extra-copy">
                  <strong>本次创作摘要</strong><br />
                  ${escapeHtml(prompt.slice(0, 120) || '使用素材发起的视频创作')}<br />
                  这条消息已经替代了原来的状态消息。你可以直接在这里预览、下载，或者点开更大的视频预览层。
                </div>
              </div>
            ` : `
              <div class="sg-video-extra">
                <div class="sg-video-extra-copy" style="grid-column: 1 / -1;">
                  <strong>本次创作摘要</strong><br />
                  ${escapeHtml(prompt.slice(0, 120) || '使用素材发起的视频创作')}
                </div>
              </div>
            `}

            ${renderDetails(task)}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderThread() {
  const thread = $('chatThread');
  if (!state.tasks.length) {
    thread.innerHTML = '';
    $('welcomeState').classList.remove('hidden');
    renderConversationList();
    return;
  }

  $('welcomeState').classList.add('hidden');
  const sorted = [...state.tasks].sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
  let prevDay = '';
  const html = [];

  sorted.forEach(task => {
    const currentDay = formatDay(task.created_at);
    if (currentDay && currentDay !== prevDay) {
      html.push(`<div class="sg-date-divider"><span>${escapeHtml(currentDay)}</span></div>`);
      prevDay = currentDay;
    }
    html.push(renderUserMessage(task));
    html.push(isTerminalStatus(task.status) && deriveVideoUrl(task) ? renderAssistantVideo(task) : renderAssistantStatus(task));
  });

  thread.innerHTML = html.join('');
  renderConversationList();
}

function scrollThreadToBottom(behavior = 'smooth') {
  $('threadBottomAnchor').scrollIntoView({ behavior, block: 'end' });
}

function scrollToTask(taskId) {
  const element = document.getElementById(taskDomId(taskId, 'assistant'));
  if (element) element.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function openVideoModal(taskId) {
  const task = findTask(taskId);
  if (!task) return;

  const videoUrl = deriveVideoUrl(task);
  if (!videoUrl) return;

  state.modalTaskId = taskId;
  $('videoModal').classList.remove('hidden');
  $('modalVideo').src = videoUrl;
  $('modalVideo').poster = derivePosterUrl(task);
  $('modalDownloadBtn').href = videoUrl;
  $('modalStatusPill').textContent = humanStatusLabel(task.status);
  $('modalSummary').innerHTML = `
    ${renderMetaChips(task)}
    <span class="sg-meta-chip">${escapeHtml(taskPrompt(task).slice(0, 80))}</span>
  `;
}

function closeVideoModal() {
  state.modalTaskId = null;
  $('videoModal').classList.add('hidden');
  $('modalVideo').pause();
  $('modalVideo').removeAttribute('src');
  $('modalVideo').load();
  $('modalDownloadBtn').removeAttribute('href');
  $('modalSummary').innerHTML = '';
}

async function portalApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const raw = await resp.text();
  let data = {};

  if (raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = { detail: raw };
    }
  }

  if (!resp.ok) {
    const hasPayload = typeof data === 'object' && data !== null ? Object.keys(data).length > 0 : Boolean(data);
    throw new Error(formatErrorMessage(data.detail || data.error || (hasPayload ? data : `HTTP ${resp.status}`)));
  }
  return data;
}

async function requestUploadTicket(file, purpose) {
  return portalApi('/portal/uploads/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, purpose })
  });
}

function appendTaskLog(taskId, text, rerender = true) {
  const task = findTask(taskId);
  if (!task) return;
  task.logs = mergeLogs(task.logs, [text]);
  if (rerender) renderThread();
}

async function uploadFileDirect(file, purpose, label, taskId) {
  appendTaskLog(taskId, `正在直传${label}...`);
  const ticket = await requestUploadTicket(file, purpose);
  const resp = await fetch(ticket.upload_url, { method: 'PUT', body: file });
  if (!resp.ok) {
    const raw = await resp.text();
    throw new Error(`${label}直传失败：${raw || `HTTP ${resp.status}`}`);
  }
  appendTaskLog(taskId, `${label}直传完成`);
  return ticket.file_url;
}

async function uploadFilesDirect(files, purpose, label, taskId) {
  return Promise.all((files || []).map((file, index) => uploadFileDirect(file, purpose, `${label}${index + 1}`, taskId)));
}

function shouldPoll(task) {
  return Boolean(task?.task_id) && !String(task.task_id).startsWith('local-') && !isTerminalStatus(task.status);
}

function schedulePolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  const pending = state.tasks.filter(shouldPoll);
  if (!pending.length) {
    state.pollTimer = null;
    return;
  }

  const intervalMs = Math.max(1000, Number($('pollInterval').value || 5) * 1000);
  state.pollTimer = setTimeout(pollPendingTasks, intervalMs);
}

async function pollPendingTasks() {
  const pending = state.tasks.filter(shouldPoll);
  if (!pending.length) {
    schedulePolling();
    return;
  }

  const results = await Promise.allSettled(
    pending.map(task => portalApi(`/portal/tasks/${task.task_id}`))
  );

  let needsBalanceRefresh = false;

  results.forEach((result, index) => {
    const currentTask = pending[index];
    if (result.status === 'fulfilled') {
      const updated = upsertTask({
        ...result.value,
        _detailLoaded: true,
        _detailsOpen: currentTask._detailsOpen,
        _draft: currentTask._draft
      });
      if (isTerminalStatus(updated.status)) needsBalanceRefresh = true;
    } else {
      appendTaskLog(currentTask.task_id, `轮询失败：${result.reason?.message || '未知错误'}`, false);
    }
  });

  renderThread();
  if (needsBalanceRefresh) {
    await refreshMe().catch(() => {});
  }
  schedulePolling();
}

function createLocalTask(draft) {
  const task = normalizeTask({
    task_id: `local-${Date.now()}`,
    status: 'creating',
    created_at: Date.now() / 1000,
    model: draft.modelValue,
    prompt: draft.prompt,
    ratio: draft.ratio,
    duration: draft.duration,
    charge_points: expectedPoints(),
    billing_status: 'pending',
    logs: ['已收到创作请求。'],
    _draft: draft,
    _local: true,
    _detailLoaded: true
  });
  state.tasks.push(task);
  sortTasks();
  return task;
}

function resetComposerAfterSend() {
  $('prompt').value = '';
  clearAllAssets();
  state.assetSheetOpen = false;
  syncSheetsUI();
  syncComposerState();
}

function hasAnyAssetsSelected() {
  return Boolean(
    $('firstFrame')?.files?.length
    || $('lastFrame')?.files?.length
    || assetState.referenceImages.length
    || assetState.referenceVideos.length
    || assetState.referenceAudios.length
  );
}

async function submitTask() {
  const draft = buildDraftPayload();

  if (!state.currentUser) {
    window.location.href = './auth.html?mode=login&next=./create.html';
    return;
  }

  if (draft.generationType === 'image') {
    setComposerMessage('图片生成功能还未接入当前后端，请先使用视频生成。', true);
    return;
  }

  if (draft.duration <= 0) {
    setComposerMessage('请填写明确的视频秒数。', true);
    return;
  }

  if (!draft.prompt && !hasAnyAssetsSelected()) {
    setComposerMessage('请至少输入提示词或上传素材。', true);
    return;
  }

  if (Number(state.currentUser.balance_points || 0) < expectedPoints()) {
    setComposerMessage(`积分不足，当前仅剩 ${state.currentUser.balance_points} 积分。`, true);
    syncComposerState();
    return;
  }

  const localTask = createLocalTask(draft);
  const firstFrame = draft.creationMode === 'frames' ? $('firstFrame').files[0] : null;
  const lastFrame = draft.creationMode === 'frames' ? $('lastFrame').files[0] : null;
  const referenceImages = draft.creationMode === 'reference' ? [...assetState.referenceImages] : [];
  const referenceVideos = draft.creationMode === 'reference' ? [...assetState.referenceVideos] : [];
  const referenceAudios = draft.creationMode === 'reference' ? [...assetState.referenceAudios] : [];
  renderThread();
  scrollThreadToBottom();
  resetComposerAfterSend();
  setComposerMessage('');

  const form = new FormData();
  form.append('model', draft.modelValue);
  form.append('prompt', draft.prompt);
  form.append('ratio', draft.ratio);
  form.append('duration', String(draft.duration));
  form.append('resolution', $('resolution').value);
  form.append('seed', draft.seed);
  form.append('generate_audio', draft.generateAudio);
  form.append('watermark', draft.watermark);
  form.append('camera_fixed', false);
  form.append('return_last_frame', draft.returnLastFrame);
  form.append('execution_expires_after', '172800');
  form.append('audio_as_base64', draft.audioAsBase64);
  form.append('poll_interval', draft.pollInterval);

  try {
    localTask.status = 'uploading';
    appendTaskLog(localTask.task_id, '正在准备素材上传。');
    renderThread();

    const uploadResults = await Promise.all([
      firstFrame ? uploadFileDirect(firstFrame, 'first_frame', '首帧', localTask.task_id) : Promise.resolve(''),
      lastFrame ? uploadFileDirect(lastFrame, 'last_frame', '尾帧', localTask.task_id) : Promise.resolve(''),
      uploadFilesDirect(referenceImages, 'reference_image', '参考图', localTask.task_id),
      uploadFilesDirect(referenceVideos, 'reference_video', '参考视频', localTask.task_id),
      uploadFilesDirect(referenceAudios, 'reference_audio', '参考音频', localTask.task_id)
    ]);

    const [firstFrameUrl, lastFrameUrl, referenceImageUrls, referenceVideoUrls, referenceAudioUrls] = uploadResults;
    if (firstFrameUrl) form.append('first_frame_url', firstFrameUrl);
    if (lastFrameUrl) form.append('last_frame_url', lastFrameUrl);
    referenceImageUrls.forEach(url => form.append('reference_image_urls', url));
    referenceVideoUrls.forEach(url => form.append('reference_video_urls', url));
    referenceAudioUrls.forEach(url => form.append('reference_audio_urls', url));

    appendTaskLog(localTask.task_id, '素材已直传完成，正在创建任务...');
    const data = await portalApi('/portal/start', { method: 'POST', body: form });

    replaceTaskId(localTask.task_id, {
      task_id: data.task_id,
      status: 'queued',
      charge_points: data.charge_points,
      billing_status: 'pending',
      logs: mergeLogs(localTask.logs, ['任务已创建，正在进入生成队列。']),
      _draft: draft,
      _detailLoaded: true
    });

    state.currentUser.balance_points = data.balance_points;
    updateUserUI();
    syncComposerState();
    renderThread();
    scrollThreadToBottom();
    schedulePolling();
    await refreshTasks();
  } catch (error) {
    localTask.status = 'failed';
    localTask.error_message = error.message;
    localTask.logs = mergeLogs(localTask.logs, [`错误：${error.message}`]);
    renderThread();
    setComposerMessage(error.message, true);
  }
}

function prefillComposerFromTask(taskId) {
  const task = findTask(taskId);
  if (!task) return;
  const draft = task._draft || {};

  $('prompt').value = task.prompt || draft.prompt || '';
  $('generationType').value = draft.generationType || 'video';
  $('model').value = task.model || draft.modelValue || $('model').value;
  $('creationMode').value = draft.creationMode || 'frames';
  $('ratio').value = task.ratio || draft.ratio || $('ratio').value;
  $('duration').value = task.duration || draft.duration || $('duration').value;
  $('seed').value = draft.seed || '-1';
  $('pollInterval').value = draft.pollInterval || '5';
  $('generateAudio').checked = draft.generateAudio ?? true;
  $('watermark').checked = draft.watermark ?? false;
  $('returnLastFrame').checked = draft.returnLastFrame ?? true;
  $('audioAsBase64').checked = draft.audioAsBase64 ?? false;

  syncComposerState();
  $('prompt').focus();
}

async function fetchTaskDetail(taskId) {
  const task = findTask(taskId);
  if (!task || task._detailLoaded || String(task.task_id).startsWith('local-')) return;

  try {
    const detail = await portalApi(`/portal/tasks/${task.task_id}`);
    upsertTask({
      ...detail,
      _detailLoaded: true,
      _detailsOpen: true,
      _draft: task._draft
    });
    renderThread();
  } catch (error) {
    appendTaskLog(task.task_id, `详情加载失败：${error.message}`);
  }
}

async function refreshMe() {
  const data = await portalApi('/portal/me');
  state.currentUser = data;
  updateUserUI();
  syncComposerState();
  return data;
}

async function refreshTasks() {
  if (!getToken()) {
    state.tasks = [];
    renderThread();
    return;
  }

  const data = await portalApi('/portal/tasks');
  safeArray(data.items).forEach(item => {
    upsertTask({
      ...item,
      _draft: findTask(item.task_id)?._draft || null
    });
  });
  renderThread();
  schedulePolling();
}

function setLoggedOut() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  closeVideoModal();
  setToken('');
  state.currentUser = null;
  state.tasks = [];
  state.historyOpen = false;
  updateUserUI();
  syncSheetsUI();
  syncComposerState();
  renderThread();
}

document.querySelectorAll('[data-preset]').forEach(button => {
  button.addEventListener('click', () => {
    const preset = promptPresets[button.dataset.preset];
    $('prompt').value = `${preset}\n${$('prompt').value}`.trim();
    $('prompt').focus();
  });
});

document.querySelectorAll('[data-clear]').forEach(button => {
  button.addEventListener('click', () => clearInput(button.dataset.clear));
});

document.querySelectorAll('[data-clear-assets]').forEach(button => {
  button.addEventListener('click', () => clearAssetGroup(button.dataset.clearAssets));
});

document.querySelectorAll('[data-chip-group]').forEach(group => {
  group.addEventListener('click', event => {
    const button = event.target.closest('.sg-choice-chip');
    if (!button) return;

    const groupId = group.dataset.chipGroup;
    const control = $(groupId);
    if (!control) return;

    control.value = button.dataset.value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
});

$('firstFrame').addEventListener('change', () => {
  renderSinglePreview('firstFrame', 'firstFramePreview', '首帧');
  syncComposerState();
});

$('lastFrame').addEventListener('change', () => {
  renderSinglePreview('lastFrame', 'lastFramePreview', '尾帧');
  syncComposerState();
});

bindAssetInput('referenceImagesSingle', 'referenceImages');
bindAssetInput('referenceImagesBulk', 'referenceImages');
bindAssetInput('referenceVideosSingle', 'referenceVideos');
bindAssetInput('referenceVideosBulk', 'referenceVideos');
bindAssetInput('referenceAudiosSingle', 'referenceAudios');
bindAssetInput('referenceAudiosBulk', 'referenceAudios');

$('submitBtn').addEventListener('click', submitTask);
$('logoutBtn').addEventListener('click', setLoggedOut);

$('newChatBtn').addEventListener('click', () => {
  $('prompt').value = '';
  setComposerMessage('');
  state.historyOpen = false;
  state.assetSheetOpen = false;
  state.advancedOpen = false;
  syncSheetsUI();
  $('prompt').focus();
  scrollThreadToBottom();
});

$('historyToggleBtn').addEventListener('click', () => {
  state.historyOpen = !state.historyOpen;
  syncSheetsUI();
});

$('historyCloseBtn').addEventListener('click', () => {
  state.historyOpen = false;
  syncSheetsUI();
});

$('assetToggleBtn').addEventListener('click', () => {
  state.assetSheetOpen = !state.assetSheetOpen;
  if (state.assetSheetOpen) state.advancedOpen = false;
  syncSheetsUI();
});

$('advancedToggleBtn').addEventListener('click', () => {
  state.advancedOpen = !state.advancedOpen;
  if (state.advancedOpen) state.assetSheetOpen = false;
  syncSheetsUI();
});

$('generationType').addEventListener('change', syncComposerState);
$('creationMode').addEventListener('change', syncComposerState);
$('model').addEventListener('change', syncComposerState);
$('ratio').addEventListener('change', syncComposerState);
$('duration').addEventListener('input', syncComposerState);
$('seed').addEventListener('input', syncComposerState);
$('pollInterval').addEventListener('input', syncComposerState);
$('generateAudio').addEventListener('change', syncComposerState);
$('watermark').addEventListener('change', syncComposerState);
$('returnLastFrame').addEventListener('change', syncComposerState);
$('audioAsBase64').addEventListener('change', syncComposerState);

$('prompt').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submitTask();
  }
});

$('chatThread').addEventListener('click', event => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;

  const action = trigger.dataset.action;
  const taskId = trigger.dataset.taskId;

  if (action === 'open-modal' && taskId) {
    openVideoModal(taskId);
    return;
  }

  if (action === 'reuse-task' && taskId) {
    prefillComposerFromTask(taskId);
  }
});

$('conversationList').addEventListener('click', event => {
  const trigger = event.target.closest('[data-action="scroll-task"]');
  if (!trigger) return;
  state.historyOpen = false;
  syncSheetsUI();
  scrollToTask(trigger.dataset.taskId);
});

$('chatThread').addEventListener('toggle', event => {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement)) return;
  const taskId = details.dataset.taskId;
  if (!taskId) return;

  const task = findTask(taskId);
  if (!task) return;
  task._detailsOpen = details.open;

  if (details.open) {
    fetchTaskDetail(taskId);
  }
}, true);

$('videoModal').addEventListener('click', event => {
  const trigger = event.target.closest('[data-action="close-modal"]');
  if (trigger) closeVideoModal();
});

$('modalCloseBtn').addEventListener('click', closeVideoModal);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('videoModal').classList.contains('hidden')) {
    closeVideoModal();
  }
});

renderSinglePreview('firstFrame', 'firstFramePreview', '首帧');
renderSinglePreview('lastFrame', 'lastFramePreview', '尾帧');
renderAssetGroup('referenceImages');
renderAssetGroup('referenceVideos');
renderAssetGroup('referenceAudios');
syncSheetsUI();
updateUserUI();
syncComposerState();
renderThread();

(async () => {
  const token = getToken();
  if (!token) {
    setLoggedOut();
    return;
  }

  try {
    await refreshMe();
    await refreshTasks();
    scrollThreadToBottom('auto');
  } catch {
    setLoggedOut();
  }
})();
