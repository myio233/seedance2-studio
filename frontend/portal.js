const API_BASE = `${window.location.origin}/api`;
const PORTAL_TOKEN_KEY = 'seedance_portal_token';
const CONTACT_NOTICE = '如果有需求，请加我的微信myio2333，绝对官方原价单层api，可以提供上游证明。';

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
  referenceImages: { label: '图', type: 'image', containerId: 'referenceImagesPreview' },
  referenceVideos: { label: '视频', type: 'video', containerId: 'referenceVideosPreview' },
  referenceAudios: { label: '音频', type: 'audio', containerId: 'referenceAudiosPreview' }
};

const routeMeta = {
  landing: {
    kicker: 'Seedance Portal',
    title: '统一工作台',
    subtitle: '把视频生成、历史、计费和 API 接入收进同一个前端应用。'
  },
  workspace: {
    kicker: 'Workspace',
    title: '生成视频，而不是切换页面',
    subtitle: '左侧固定导航，中间编辑内容，右侧持续展示任务状态与结果预览。'
  },
  history: {
    kicker: 'History',
    title: '统一查看任务历史',
    subtitle: '任务状态、扣费状态、模型和结果入口放在一个视图里管理。'
  },
  billing: {
    kicker: 'Billing',
    title: '充值、订单与积分余额',
    subtitle: '支付回流和钱包状态统一纳入主壳层，不再跳转独立页面。'
  },
  settings: {
    kicker: 'Settings',
    title: '账户配置与 API Key',
    subtitle: '把 API 接入、账户信息和可复制示例收进更正式的设置中心。'
  },
  docs: {
    kicker: 'Developer Docs',
    title: '开发文档中心',
    subtitle: '统一承载 Base URL、鉴权方式、示例调用和帮助说明。'
  },
  auth: {
    kicker: 'Access',
    title: '登录 / 注册',
    subtitle: '邮箱验证码登录，成功后直接进入统一壳层应用。'
  }
};

const state = {
  currentTaskId: null,
  timer: null,
  currentUser: null,
  latestFullApiKey: '',
  sendCodeTimer: null,
  sendCodeRemain: 0,
  authMode: 'login',
  routeView: 'landing'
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

function clearPolling() {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

function formatErrorMessage(detail) {
  if (!detail) return '未知错误';
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'object') return detail.message || detail.detail || JSON.stringify(detail, null, 2);
  return String(detail);
}

function normalizePath(pathname, searchParams = new URLSearchParams()) {
  const aliases = {
    '/index.html': '/',
    '/create.html': '/workspace',
    '/create': '/workspace',
    '/wallet.html': '/billing',
    '/wallet': '/billing',
    '/console.html': '/settings',
    '/console': '/settings',
    '/docs.html': '/docs',
    '/auth.html': searchParams.get('mode') === 'register' ? '/register' : '/login'
  };

  const raw = pathname || '/';
  const trimmed = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  return aliases[trimmed] || trimmed;
}

function getRouteState() {
  const url = new URL(window.location.href);
  const path = normalizePath(url.pathname, url.searchParams);
  const mapping = {
    '/': { view: 'landing' },
    '/workspace': { view: 'workspace' },
    '/history': { view: 'history' },
    '/billing': { view: 'billing' },
    '/settings': { view: 'settings' },
    '/docs': { view: 'docs' },
    '/login': { view: 'auth', authMode: 'login' },
    '/register': { view: 'auth', authMode: 'register' }
  };
  return mapping[path] ? { path, ...mapping[path] } : { path: '/', view: 'landing' };
}

function navigate(target, options = {}) {
  const url = new URL(target, window.location.origin);
  const path = normalizePath(url.pathname, url.searchParams);
  const finalUrl = `${path}${url.search}${url.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (finalUrl === currentUrl && !options.force) return;
  const method = options.replace ? 'replaceState' : 'pushState';
  window.history[method]({}, '', finalUrl);
  renderRoute();
}

function mediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${window.location.origin}${url}`;
}

function formatFileSize(file) {
  return `${(file.size / 1024 / 1024).toFixed(2)} MB`;
}

function renderAuthGate(nextPath) {
  const path = nextPath || '/workspace';
  return `
    <div class="hub-auth-gate">
      <strong>当前功能需要登录后使用</strong>
      <p>统一前端壳已经就绪，但钱包、历史和 API Key 仍然绑定账户体系。登录后即可直接继续当前路由。</p>
      <a class="landing-pill landing-pill-strong" href="/login?next=${encodeURIComponent(path)}" data-route>登录后继续</a>
    </div>
  `;
}

function setPageMeta(view) {
  const meta = routeMeta[view] || routeMeta.landing;
  $('pageKicker').textContent = meta.kicker;
  $('pageTitle').textContent = meta.title;
  $('pageSubtitle').textContent = meta.subtitle;
  document.title = `Seedance Studio | ${meta.title}`;
}

function getDisplayName(user) {
  if (!user) return 'Seedance User';
  if (user.name) return user.name;
  if (user.email) return user.email.split('@')[0] || user.email;
  return 'Seedance User';
}

function getAvatarLabel(user) {
  const source = getDisplayName(user).trim();
  const char = source.charAt(0).toUpperCase();
  return char || 'S';
}

function updateChrome() {
  const loggedIn = Boolean(state.currentUser);
  $('globalLoginBtn').classList.toggle('hidden', loggedIn);
  $('globalRegisterBtn').classList.toggle('hidden', loggedIn);
  $('globalLogoutBtn').classList.toggle('hidden', !loggedIn);
  $('headerUserChip').classList.toggle('hidden', !loggedIn);

  const displayName = loggedIn ? getDisplayName(state.currentUser) : '未登录';
  const points = loggedIn ? Number(state.currentUser.balance_points || 0) : 0;

  $('landingStartBtn').setAttribute(
    'href',
    loggedIn ? '/workspace' : '/login?next=%2Fworkspace'
  );

  $('sidebarIdentity').textContent = loggedIn ? displayName : '访客模式';
  $('sidebarPoints').textContent = String(points);
  $('headerAvatar').textContent = getAvatarLabel(state.currentUser);
  $('headerName').textContent = displayName;
  $('headerPoints').textContent = `${points} 积分`;
  $('settingsEmail').textContent = loggedIn ? (state.currentUser.email || displayName) : '未登录';
  $('settingsPoints').textContent = String(points);
}

function setPortalMessage(text, isError = false) {
  const box = $('portalMessage');
  box.textContent = text;
  box.style.color = isError ? '#d14343' : '';
}

function setAuthMessage(text, isError = false) {
  const box = $('authMessage');
  box.textContent = text;
  box.style.color = isError ? '#ff8ca5' : '';
}

function setHistoryMessage(text, isError = false) {
  const box = $('historyMessage');
  box.textContent = text;
  box.style.color = isError ? '#d94b4b' : '#1967d2';
}

function setWalletMessage(text, isError = false) {
  const box = $('walletMessage');
  box.textContent = text;
  box.style.color = isError ? '#d94b4b' : '#1967d2';
}

function setConsoleMessage(text, isError = false) {
  const box = $('consoleMessage');
  box.textContent = text;
  box.style.color = isError ? '#d94b4b' : '#1967d2';
}

function setStatus(text) {
  $('statusText').textContent = text;
}

function appendLog(text) {
  const box = $('logBox');
  box.textContent = `${box.textContent}${text}\n`;
  box.scrollTop = box.scrollHeight;
}

function expectedPoints() {
  const duration = Number($('duration').value || 0);
  return duration > 0 ? duration * 10 : 0;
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

function updateCostEstimate() {
  const duration = Number($('duration').value || 0);
  $('costEstimate').textContent = duration > 0
    ? `预计成功后扣除 ${duration * 10} 积分`
    : '请填写明确秒数';
  syncPointsState();
}

function updateWorkspaceIdentity() {
  const loggedIn = Boolean(state.currentUser);
  const displayName = loggedIn ? getDisplayName(state.currentUser) : '未登录';
  const points = loggedIn ? Number(state.currentUser.balance_points || 0) : 0;
  $('pointsHint').classList.remove('is-error', 'is-ok');
  $('headerPoints').textContent = `${points} 积分`;
  $('sidebarPoints').textContent = String(points);
  $('headerName').textContent = displayName;
}

function syncPointsState() {
  const required = expectedPoints();
  const submitBtn = $('submitBtn');
  const hint = $('pointsHint');

  if (!state.currentUser) {
    submitBtn.disabled = true;
    submitBtn.textContent = '请先登录';
    hint.textContent = '登录后即可提交任务并按积分创建。';
    hint.classList.remove('is-error', 'is-ok');
    return;
  }

  const balance = Number(state.currentUser.balance_points || 0);
  if (required <= 0) {
    submitBtn.disabled = true;
    submitBtn.textContent = '填写秒数';
    hint.textContent = `当前积分 ${balance}，请先填写有效时长。`;
    hint.classList.remove('is-error', 'is-ok');
    return;
  }

  if (balance < required) {
    submitBtn.disabled = true;
    submitBtn.textContent = '积分不足';
    hint.textContent = `当前积分 ${balance}，还差 ${required - balance} 积分。`;
    hint.classList.add('is-error');
    hint.classList.remove('is-ok');
    return;
  }

  submitBtn.disabled = false;
  submitBtn.textContent = '开始生成';
  hint.textContent = `当前积分 ${balance}，任务成功后将扣除 ${required} 积分。`;
  hint.classList.add('is-ok');
  hint.classList.remove('is-error');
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

function renderSinglePreview(inputId, previewId, labelText) {
  const input = $(inputId);
  const container = $(previewId);
  container.innerHTML = '';
  const file = input.files[0];
  if (!file) return;

  const item = document.createElement('div');
  item.className = 'preview-card';

  const badge = document.createElement('div');
  badge.className = 'preview-badge';
  badge.textContent = labelText;
  item.appendChild(badge);

  const img = document.createElement('img');
  img.src = URL.createObjectURL(file);
  item.appendChild(img);
  container.appendChild(item);
}

function buildAssetRow(key, file, index) {
  const { label, type } = assetConfig[key];
  const row = document.createElement('div');
  row.className = 'asset-row';

  const left = document.createElement('div');
  left.className = 'asset-index';
  left.textContent = `${label}${index + 1}`;
  row.appendChild(left);

  const body = document.createElement('div');
  body.className = 'asset-body';

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'asset-remove';
  removeBtn.textContent = '×';
  removeBtn.addEventListener('click', () => removeAsset(key, index));
  body.appendChild(removeBtn);

  if (type === 'image') {
    const thumb = document.createElement('img');
    thumb.className = 'asset-thumb';
    thumb.src = URL.createObjectURL(file);
    body.appendChild(thumb);
  }

  const meta = document.createElement('div');
  meta.className = 'asset-meta';
  meta.innerHTML = `
    <div class="asset-name">${file.name}</div>
    <div class="asset-desc">${label}${index + 1} · ${formatFileSize(file)}</div>
  `;
  body.appendChild(meta);
  row.appendChild(body);
  return row;
}

function renderAssetGroup(key) {
  const container = $(assetConfig[key].containerId);
  container.innerHTML = '';
  const files = assetState[key];
  if (!files.length) {
    const empty = document.createElement('div');
    empty.className = 'asset-empty';
    empty.textContent = '还没有素材';
    container.appendChild(empty);
    return;
  }
  files.forEach((file, index) => container.appendChild(buildAssetRow(key, file, index)));
}

function appendAssets(key, fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  assetState[key].push(...files);
  renderAssetGroup(key);
}

function removeAsset(key, index) {
  assetState[key].splice(index, 1);
  renderAssetGroup(key);
}

function clearAssetGroup(key) {
  assetState[key] = [];
  renderAssetGroup(key);
}

function clearInput(id, previewId = `${id}Preview`) {
  $(id).value = '';
  $(previewId).innerHTML = '';
}

function bindAssetInput(inputId, key) {
  $(inputId).addEventListener('change', event => {
    appendAssets(key, event.target.files);
    event.target.value = '';
  });
}

function requestUploadTicket(file, purpose) {
  return portalApi('/portal/uploads/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, purpose })
  });
}

async function uploadFileDirect(file, purpose, label) {
  appendLog(`正在直传${label}...`);
  const ticket = await requestUploadTicket(file, purpose);
  const resp = await fetch(ticket.upload_url, {
    method: 'PUT',
    body: file
  });
  if (!resp.ok) {
    const raw = await resp.text();
    throw new Error(`${label}直传失败：${raw || `HTTP ${resp.status}`}`);
  }
  appendLog(`${label}直传完成`);
  return ticket.file_url;
}

function uploadFilesDirect(files, purpose, label) {
  return Promise.all((files || []).map((file, index) => uploadFileDirect(file, purpose, `${label}${index + 1}`)));
}

function buildTaskCard(task, viewMode) {
  const div = document.createElement('div');
  div.className = 'task-item';
  div.innerHTML = `
    <strong>${task.task_id}</strong>
    <div class="meta">状态：${task.status}<br>扣费：${billingStatusLabel(task.billing_status)}<br>模型：${task.model}<br>积分：${task.charge_points}<br>创建：${new Date(task.created_at * 1000).toLocaleString()}</div>
    <div class="task-actions"></div>
  `;
  const actions = div.querySelector('.task-actions');
  const btn = document.createElement('button');
  btn.textContent = viewMode === 'history' ? '打开任务' : '查看';
  btn.addEventListener('click', async () => {
    state.currentTaskId = task.task_id;
    await fetchCurrentTask();
    if (viewMode === 'history') {
      navigate('/workspace');
    }
  });
  actions.appendChild(btn);
  return div;
}

function renderTaskCollections(items) {
  const latestWrap = $('taskList');
  const historyWrap = $('historyTaskList');
  latestWrap.innerHTML = '';
  historyWrap.innerHTML = '';

  if (!items.length) {
    latestWrap.innerHTML = '<div class="asset-empty">还没有任务</div>';
    historyWrap.innerHTML = '<div class="asset-empty">还没有任务</div>';
    return;
  }

  items.slice(0, 6).forEach(item => latestWrap.appendChild(buildTaskCard(item, 'workspace')));
  items.forEach(item => historyWrap.appendChild(buildTaskCard(item, 'history')));
}

async function refreshTasks() {
  if (!getToken()) {
    $('taskList').innerHTML = renderAuthGate('/history');
    $('historyTaskList').innerHTML = renderAuthGate('/history');
    return;
  }
  const data = await portalApi('/portal/tasks');
  const items = [...(data.items || [])].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  renderTaskCollections(items);
}

function renderHistorySelection(data) {
  const box = $('historySelection');
  if (!data) {
    box.innerHTML = '<div class="hub-empty-state">从列表里选择一个任务，即可在右侧查看状态与结果。</div>';
    return;
  }
  const videoUrl = mediaUrl(data.video_url || data.local_video_url);
  const lastFrameUrl = mediaUrl(data.last_frame_url || data.local_last_frame_url);
  box.innerHTML = `
    <div class="hub-rail-card">
      <div class="hub-rail-kicker">Task</div>
      <h3>${data.task_id}</h3>
      <p>状态：${data.status || 'unknown'} · ${billingStatusLabel(data.billing_status)}</p>
      <p>视频：${videoUrl ? '已生成' : '暂无'}，尾帧：${lastFrameUrl ? '已返回' : '暂无'}</p>
    </div>
  `;
}

async function fetchCurrentTask() {
  if (!state.currentTaskId || !getToken()) {
    renderHistorySelection(null);
    return;
  }
  const data = await portalApi(`/portal/tasks/${state.currentTaskId}`);
  $('logBox').textContent = (data.logs || []).join('\n');
  if ($('logBox').textContent) $('logBox').textContent += '\n';

  const billingText = data.billing_status ? ` · ${billingStatusLabel(data.billing_status)}` : '';
  setStatus(`${data.status || 'unknown'}${billingText}`);

  const videoUrl = mediaUrl(data.video_url || data.local_video_url);
  const lastFrameUrl = mediaUrl(data.last_frame_url || data.local_last_frame_url);

  if (videoUrl) {
    $('videoPlayer').src = videoUrl;
    $('videoLink').href = videoUrl;
    $('videoLink').textContent = data.video_url ? '下载视频（直链）' : '下载视频（本地缓存）';
  } else {
    $('videoPlayer').removeAttribute('src');
    $('videoPlayer').load();
    $('videoLink').removeAttribute('href');
    $('videoLink').textContent = '下载视频';
  }

  if (lastFrameUrl) {
    $('lastFrameImage').src = lastFrameUrl;
  } else {
    $('lastFrameImage').removeAttribute('src');
  }

  renderHistorySelection(data);

  if (['succeeded', 'failed', 'expired', 'cancelled'].includes(data.status)) {
    clearPolling();
    await refreshTasks().catch(() => {});
    await refreshMe().catch(() => {});
  }
}

async function submitTask() {
  const duration = Number($('duration').value || 0);
  if (duration <= 0) {
    setPortalMessage('请填写明确的视频秒数。', true);
    return;
  }
  if (!state.currentUser) {
    setPortalMessage('请先登录后再开始创作。', true);
    navigate(`/login?next=${encodeURIComponent('/workspace')}`);
    return;
  }
  if (Number(state.currentUser.balance_points || 0) < expectedPoints()) {
    setPortalMessage(`积分不足，当前仅剩 ${state.currentUser.balance_points} 积分。`, true);
    syncPointsState();
    return;
  }

  const form = new FormData();
  form.append('model', $('model').value);
  form.append('prompt', $('prompt').value);
  form.append('ratio', $('ratio').value);
  form.append('duration', String(duration));
  form.append('resolution', $('resolution').value);
  form.append('seed', $('seed').value);
  form.append('generate_audio', $('generateAudio').checked);
  form.append('watermark', $('watermark').checked);
  form.append('camera_fixed', false);
  form.append('return_last_frame', $('returnLastFrame').checked);
  form.append('execution_expires_after', '172800');
  form.append('audio_as_base64', $('audioAsBase64').checked);
  form.append('poll_interval', $('pollInterval').value);

  const firstFrame = $('firstFrame').files[0];
  const lastFrame = $('lastFrame').files[0];

  setPortalMessage('');
  setStatus('提交中');
  $('logBox').textContent = '';
  appendLog('正在提交任务...');

  try {
    const uploadResults = await Promise.all([
      firstFrame ? uploadFileDirect(firstFrame, 'first_frame', '首帧') : Promise.resolve(''),
      lastFrame ? uploadFileDirect(lastFrame, 'last_frame', '尾帧') : Promise.resolve(''),
      uploadFilesDirect(assetState.referenceImages, 'reference_image', '参考图'),
      uploadFilesDirect(assetState.referenceVideos, 'reference_video', '参考视频'),
      uploadFilesDirect(assetState.referenceAudios, 'reference_audio', '参考音频')
    ]);

    const [firstFrameUrl, lastFrameUrl, referenceImageUrls, referenceVideoUrls, referenceAudioUrls] = uploadResults;
    if (firstFrameUrl) form.append('first_frame_url', firstFrameUrl);
    if (lastFrameUrl) form.append('last_frame_url', lastFrameUrl);
    referenceImageUrls.forEach(url => form.append('reference_image_urls', url));
    referenceVideoUrls.forEach(url => form.append('reference_video_urls', url));
    referenceAudioUrls.forEach(url => form.append('reference_audio_urls', url));

    appendLog('素材已直传完成，正在创建任务...');
    const data = await portalApi('/portal/start', { method: 'POST', body: form });
    state.currentTaskId = data.task_id;
    state.currentUser.balance_points = data.balance_points;
    updateChrome();
    updateWorkspaceIdentity();
    setPortalMessage(`任务已创建。若任务成功，将扣除 ${data.charge_points} 积分；失败不扣费。`);
    syncPointsState();

    clearPolling();
    const pollMs = Math.max(1000, Number($('pollInterval').value || 5) * 1000);
    state.timer = setInterval(() => {
      fetchCurrentTask().catch(error => {
        appendLog(`错误：${error.message}`);
        setPortalMessage(error.message, true);
        clearPolling();
      });
    }, pollMs);
    await fetchCurrentTask();
    await refreshTasks();
  } catch (error) {
    setStatus('提交失败');
    appendLog(`错误：${error.message}`);
    setPortalMessage(error.message, true);
  }
}

function buildCurlExample(apiKey = 'sd2_your_api_key') {
  return `curl https://example.com/api/v3/contents/generations/tasks \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKey}" \\
  -d '{
    "model": "doubao-seedance-2-0-260128",
    "content": [
      {
        "type": "text",
        "text": "第一视角果茶宣传广告，画面高级，镜头节奏清晰。"
      },
      {
        "type": "image_url",
        "image_url": {
          "url": "https://example.com/reference-image.jpg"
        },
        "role": "reference_image"
      }
    ],
    "generate_audio": true,
    "ratio": "16:9",
    "duration": 8,
    "watermark": false
  }'`;
}

function renderKeys(items) {
  const wrap = $('apiKeyList');
  wrap.innerHTML = '';
  if (!items.length) {
    $('curlExample').textContent = buildCurlExample();
    wrap.innerHTML = '<div class="empty-card">还没有 API Key，请先创建一个。</div>';
    return;
  }

  const primaryKey = state.latestFullApiKey || items[0].api_key || items[0].api_key_preview;
  $('curlExample').textContent = buildCurlExample(primaryKey);

  items.forEach(item => {
    const div = document.createElement('div');
    div.className = 'api-key-card';
    div.innerHTML = `
      <div>
        <strong>${item.name}</strong>
        <div class="api-key-preview">${item.api_key || item.api_key_preview}</div>
        <div class="api-key-meta">创建时间：${new Date(item.created_at * 1000).toLocaleString()}</div>
      </div>
      <div class="api-key-actions">
        <button class="ghost" data-view="${item.key_id}">查看</button>
        <button class="ghost" data-rename="${item.key_id}">重命名</button>
        <button class="ghost" data-delete="${item.key_id}">删除</button>
      </div>
    `;
    wrap.appendChild(div);
  });
}

async function refreshKeys() {
  if (!getToken()) {
    $('apiKeyList').innerHTML = renderAuthGate('/settings');
    $('curlExample').textContent = buildCurlExample();
    return;
  }
  const data = await portalApi('/portal/api-keys');
  renderKeys(data.items || []);
}

async function createKey() {
  const name = $('apiKeyName').value.trim();
  if (!name) {
    setConsoleMessage('请输入 API Key 名称。', true);
    return;
  }
  try {
    const data = await portalApi('/portal/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    state.latestFullApiKey = data.item.api_key || '';
    $('apiKeyName').value = '';
    setConsoleMessage(`API Key "${data.item.name}" 已创建：${state.latestFullApiKey || data.item.api_key_preview}`);
    await refreshKeys();
  } catch (error) {
    setConsoleMessage(error.message, true);
  }
}

function renderOrders(items) {
  const wrap = $('walletOrders');
  wrap.innerHTML = '';
  if (!items.length) {
    wrap.innerHTML = '<div class="empty-card">还没有充值订单</div>';
    return;
  }
  items.forEach(item => {
    const div = document.createElement('div');
    div.className = 'wallet-order-card';
    div.innerHTML = `
      <strong>${item.amount_yuan} 元</strong>
      <div class="wallet-order-meta">到账 ${item.points} 积分</div>
      <div class="wallet-order-meta">状态：${item.status}</div>
      <div class="wallet-order-meta">${new Date(item.created_at * 1000).toLocaleString()}</div>
    `;
    wrap.appendChild(div);
  });
}

function renderPresets(presets, pointsPerCny) {
  $('walletHint').textContent = `现在充值页面不可用。${CONTACT_NOTICE}`;
  const wrap = $('walletPresets');
  wrap.innerHTML = '';
  presets.forEach(amount => {
    const btn = document.createElement('button');
    btn.className = 'wallet-preset';
    btn.textContent = `${amount} 元`;
    wrap.appendChild(btn);
  });
}

async function refreshWallet() {
  if (!getToken()) {
    $('walletPresets').innerHTML = renderAuthGate('/billing');
    $('walletOrders').innerHTML = renderAuthGate('/billing');
    $('walletPoints').textContent = '0';
    $('walletEmail').textContent = '未登录';
    return;
  }
  const data = await portalApi('/portal/wallet');
  state.currentUser = data.client;
  updateChrome();
  updateWorkspaceIdentity();
  $('walletPoints').textContent = String(data.client.balance_points);
  $('walletEmail').textContent = data.client.email || data.client.name;
  renderPresets(data.presets, data.points_per_cny);
  renderOrders(data.recent_orders || []);
}

async function submitRecharge(amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    setWalletMessage('充值金额必须大于 0。', true);
    return;
  }
  setWalletMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
}

function updateSendCodeButton() {
  const btn = $('sendCodeBtn');
  if (state.sendCodeRemain > 0) {
    btn.disabled = true;
    btn.textContent = `${state.sendCodeRemain}s 后重发`;
    return;
  }
  btn.disabled = false;
  btn.textContent = '发送验证码';
}

function startSendCodeCooldown(seconds = 90) {
  state.sendCodeRemain = Math.max(0, Number(seconds || 0));
  updateSendCodeButton();
  if (state.sendCodeTimer) clearInterval(state.sendCodeTimer);
  if (!state.sendCodeRemain) return;
  state.sendCodeTimer = setInterval(() => {
    state.sendCodeRemain -= 1;
    if (state.sendCodeRemain <= 0) {
      state.sendCodeRemain = 0;
      clearInterval(state.sendCodeTimer);
      state.sendCodeTimer = null;
    }
    updateSendCodeButton();
  }, 1000);
}

function sanitizeNextPath(raw) {
  if (!raw) return '/workspace';
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return '/workspace';
    const path = normalizePath(url.pathname, url.searchParams);
    return `${path}${url.search}`;
  } catch {
    return '/workspace';
  }
}

function setAuthMode(mode) {
  state.authMode = mode === 'register' ? 'register' : 'login';
  const register = state.authMode === 'register';
  $('loginTab').classList.toggle('active', !register);
  $('registerTab').classList.toggle('active', register);
  $('registerNameWrap').classList.toggle('hidden', !register);
  $('authSubmitBtn').textContent = register ? '注册并进入' : '验证码登录';
  $('authCardTitle').textContent = register ? '注册' : '登录';
  $('authCopy').textContent = register
    ? '填写昵称和邮箱验证码，注册成功后直接进入视频创作台。'
    : '输入邮箱验证码，验证成功后直接进入视频创作台。';
  setAuthMessage('');
}

async function sendEmailCode() {
  const email = $('authEmail').value.trim();
  const purpose = state.authMode === 'login' ? 'login' : 'register';
  if (!email) {
    setAuthMessage('请先输入邮箱。', true);
    return;
  }

  try {
    const data = await portalApi('/portal/email-code/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose })
    });
    setAuthMessage(data.message || '验证码已提交发送，请检查邮箱。');
    startSendCodeCooldown(data.cooldown_seconds || 90);
  } catch (error) {
    setAuthMessage(error.message, true);
  }
}

async function handleAuth() {
  const email = $('authEmail').value.trim();
  const code = $('authCode').value.trim();
  const name = $('authName').value.trim();
  const endpoint = state.authMode === 'login' ? '/portal/code-login' : '/portal/code-register';
  const payload = state.authMode === 'login' ? { email, code } : { name, email, code };

  try {
    const data = await portalApi(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    setToken(data.token);
    await refreshMe().catch(() => {});
    navigate(sanitizeNextPath(new URLSearchParams(window.location.search).get('next')), { replace: true });
  } catch (error) {
    setAuthMessage(error.message, true);
  }
}

function setLoggedOut() {
  clearPolling();
  state.currentUser = null;
  state.currentTaskId = null;
  state.latestFullApiKey = '';
  setToken('');
  updateChrome();
  updateWorkspaceIdentity();
  $('taskList').innerHTML = renderAuthGate('/history');
  $('historyTaskList').innerHTML = renderAuthGate('/history');
  $('logBox').textContent = '';
  $('videoPlayer').removeAttribute('src');
  $('videoPlayer').load();
  $('videoLink').removeAttribute('href');
  $('videoLink').textContent = '下载视频';
  $('lastFrameImage').removeAttribute('src');
  $('walletPresets').innerHTML = renderAuthGate('/billing');
  $('walletOrders').innerHTML = renderAuthGate('/billing');
  $('apiKeyList').innerHTML = renderAuthGate('/settings');
  $('curlExample').textContent = buildCurlExample();
  setPortalMessage('');
  setWalletMessage('');
  setConsoleMessage('');
  setHistoryMessage('');
  setStatus('等待开始');
  renderHistorySelection(null);
  syncPointsState();
}

function setAuthenticated(client) {
  state.currentUser = client;
  updateChrome();
  updateWorkspaceIdentity();
  syncPointsState();
}

async function refreshMe() {
  if (!getToken()) {
    setLoggedOut();
    return null;
  }
  const data = await portalApi('/portal/me');
  setAuthenticated(data);
  return data;
}

async function loadWorkspaceView() {
  syncPointsState();
  if (getToken()) {
    await refreshTasks();
    if (state.currentTaskId) {
      await fetchCurrentTask();
    }
  }
}

async function loadHistoryView() {
  setHistoryMessage('');
  if (!getToken()) {
    $('historyTaskList').innerHTML = renderAuthGate('/history');
    renderHistorySelection(null);
    return;
  }
  try {
    await refreshTasks();
    if (state.currentTaskId) {
      await fetchCurrentTask();
    }
  } catch (error) {
    setHistoryMessage(error.message, true);
  }
}

async function loadBillingView() {
  const paymentState = new URLSearchParams(window.location.search).get('payment');
  if (paymentState === 'success') {
    setWalletMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
  } else if (paymentState === 'return') {
    setWalletMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
  } else {
    setWalletMessage('');
  }
  try {
    await refreshWallet();
  } catch (error) {
    setWalletMessage(error.message, true);
  }
}

async function loadSettingsView() {
  $('settingsBaseUrl').textContent = `${window.location.origin}/api/v3`;
  $('consoleBaseUrl').textContent = `${window.location.origin}/api/v3`;
  if (!getToken()) {
    $('apiKeyList').innerHTML = renderAuthGate('/settings');
    $('curlExample').textContent = buildCurlExample();
    return;
  }
  try {
    await refreshKeys();
  } catch (error) {
    setConsoleMessage(error.message, true);
  }
}

function showView(view) {
  document.querySelectorAll('[data-view]').forEach(node => {
    node.classList.toggle('hidden', node.dataset.view !== view);
  });
  document.querySelectorAll('[data-rail]').forEach(node => {
    node.classList.toggle('hidden', node.dataset.rail !== view);
  });
  document.querySelectorAll('[data-route-target]').forEach(node => {
    node.classList.toggle('is-active', node.dataset.routeTarget === window.location.pathname);
  });
}

function scrollToHash() {
  if (!window.location.hash) {
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }
  const target = document.getElementById(window.location.hash.slice(1));
  if (target) {
    window.setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  }
}

async function renderRoute() {
  const route = getRouteState();
  const canonicalUrl = `${route.path}${window.location.search}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (canonicalUrl !== currentUrl) {
    window.history.replaceState({}, '', canonicalUrl);
  }

  state.routeView = route.view;
  document.body.classList.toggle('route-landing', route.view === 'landing');
  document.body.classList.toggle('route-auth', route.view === 'auth');
  showView(route.view);
  setPageMeta(route.view);

  if (route.view === 'auth') {
    setAuthMode(route.authMode);
  }

  if (route.view === 'landing') {
    scrollToHash();
    return;
  }
  if (route.view === 'workspace') {
    try {
      await loadWorkspaceView();
    } catch (error) {
      setPortalMessage(error.message, true);
    }
    scrollToHash();
    return;
  }
  if (route.view === 'history') {
    await loadHistoryView();
    scrollToHash();
    return;
  }
  if (route.view === 'billing') {
    await loadBillingView();
    scrollToHash();
    return;
  }
  if (route.view === 'settings') {
    await loadSettingsView();
    scrollToHash();
    return;
  }
  scrollToHash();
}

function bindEvents() {
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-route]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href) return;
    event.preventDefault();
    navigate(href);
  });

  window.addEventListener('popstate', () => {
    renderRoute();
  });

  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      $('prompt').value = `${promptPresets[btn.dataset.preset]}\n${$('prompt').value}`.trim();
    });
  });

  document.querySelectorAll('[data-clear]').forEach(btn => {
    btn.addEventListener('click', () => clearInput(btn.dataset.clear));
  });

  document.querySelectorAll('[data-clear-assets]').forEach(btn => {
    btn.addEventListener('click', () => clearAssetGroup(btn.dataset.clearAssets));
  });

  $('submitBtn').addEventListener('click', submitTask);
  $('duration').addEventListener('input', updateCostEstimate);
  $('refreshHistoryBtn').addEventListener('click', loadHistoryView);
  $('globalLogoutBtn').addEventListener('click', () => {
    setLoggedOut();
    renderRoute();
  });

  $('firstFrame').addEventListener('change', () => renderSinglePreview('firstFrame', 'firstFramePreview', '首帧'));
  $('lastFrame').addEventListener('change', () => renderSinglePreview('lastFrame', 'lastFramePreview', '尾帧'));

  bindAssetInput('referenceImagesSingle', 'referenceImages');
  bindAssetInput('referenceImagesBulk', 'referenceImages');
  bindAssetInput('referenceVideosSingle', 'referenceVideos');
  bindAssetInput('referenceVideosBulk', 'referenceVideos');
  bindAssetInput('referenceAudiosSingle', 'referenceAudios');
  bindAssetInput('referenceAudiosBulk', 'referenceAudios');

  $('customRechargeBtn').addEventListener('click', () => {
    submitRecharge(Number($('customAmount').value || 0));
  });

  $('walletPresets').addEventListener('click', event => {
    const button = event.target.closest('button.wallet-preset');
    if (!button) return;
    const amount = Number(button.textContent.replace(/\D/g, ''));
    if (amount > 0) submitRecharge(amount);
  });

  $('createApiKeyBtn').addEventListener('click', createKey);
  $('apiKeyList').addEventListener('click', async event => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const viewId = target.dataset.view;
    if (viewId) {
      try {
        const data = await portalApi(`/portal/api-keys/${viewId}`);
        state.latestFullApiKey = data.item.api_key || '';
        setConsoleMessage(`完整 API Key：${state.latestFullApiKey || data.item.api_key_preview}`);
        await refreshKeys();
      } catch (error) {
        setConsoleMessage(error.message, true);
      }
      return;
    }
    const renameId = target.dataset.rename;
    if (renameId) {
      const nextName = window.prompt('请输入新的 API Key 名称');
      if (!nextName) return;
      try {
        await portalApi(`/portal/api-keys/${renameId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nextName })
        });
        setConsoleMessage('API Key 已重命名。');
        await refreshKeys();
      } catch (error) {
        setConsoleMessage(error.message, true);
      }
      return;
    }
    const keyId = target.dataset.delete;
    if (!keyId) return;
    try {
      await portalApi(`/portal/api-keys/${keyId}`, { method: 'DELETE' });
      setConsoleMessage('API Key 已删除。');
      await refreshKeys();
    } catch (error) {
      setConsoleMessage(error.message, true);
    }
  });

  $('loginTab').addEventListener('click', () => {
    navigate(`/login${window.location.search}`);
  });
  $('registerTab').addEventListener('click', () => {
    navigate(`/register${window.location.search}`);
  });
  $('sendCodeBtn').addEventListener('click', sendEmailCode);
  $('authSubmitBtn').addEventListener('click', handleAuth);

  ['authName', 'authEmail', 'authCode'].forEach(id => {
    $(id).addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleAuth();
      }
    });
  });
}

async function bootstrap() {
  bindEvents();
  renderAssetGroup('referenceImages');
  renderAssetGroup('referenceVideos');
  renderAssetGroup('referenceAudios');
  updateChrome();
  updateWorkspaceIdentity();
  updateCostEstimate();
  updateSendCodeButton();
  setStatus('等待开始');
  $('curlExample').textContent = buildCurlExample();

  if (getToken()) {
    try {
      await refreshMe();
    } catch {
      setLoggedOut();
    }
  } else {
    setLoggedOut();
  }

  await renderRoute();
}

bootstrap();
