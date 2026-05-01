const API_BASE = `${window.location.origin}/api`;
const PORTAL_TOKEN_KEY = 'seedance_portal_token';
let latestFullApiKey = '';

function $(id) { return document.getElementById(id); }

function getToken() {
  return localStorage.getItem(PORTAL_TOKEN_KEY) || '';
}

function logout() {
  localStorage.removeItem(PORTAL_TOKEN_KEY);
  window.location.href = './index.html';
}

async function portalApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (!token) {
    throw new Error('请先登录。');
  }
  headers.Authorization = `Bearer ${token}`;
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
    throw new Error(data.detail || data.message || `HTTP ${resp.status}`);
  }
  return data;
}

function setMessage(text, isError = false) {
  const box = $('consoleMessage');
  box.textContent = text;
  box.style.color = isError ? '#d94b4b' : '#1967d2';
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

  const primaryKey = latestFullApiKey || items[0].api_key || items[0].api_key_preview;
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
  const data = await portalApi('/portal/api-keys');
  renderKeys(data.items || []);
}

async function createKey() {
  const name = $('apiKeyName').value.trim();
  if (!name) {
    setMessage('请输入 API Key 名称。', true);
    return;
  }
  try {
    const data = await portalApi('/portal/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    latestFullApiKey = data.item.api_key || '';
    $('apiKeyName').value = '';
    setMessage(`API Key "${data.item.name}" 已创建：${latestFullApiKey || data.item.api_key_preview}`);
    await refreshKeys();
  } catch (error) {
    setMessage(error.message, true);
  }
}

$('createApiKeyBtn').addEventListener('click', createKey);
$('consoleLogoutBtn').addEventListener('click', logout);
$('apiKeyList').addEventListener('click', async event => {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const viewId = target.dataset.view;
  if (viewId) {
    try {
      const data = await portalApi(`/portal/api-keys/${viewId}`);
      latestFullApiKey = data.item.api_key || '';
      setMessage(`完整 API Key：${latestFullApiKey || data.item.api_key_preview}`);
      await refreshKeys();
    } catch (error) {
      setMessage(error.message, true);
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
        body: JSON.stringify({ name: nextName }),
      });
      setMessage('API Key 已重命名。');
      await refreshKeys();
    } catch (error) {
      setMessage(error.message, true);
    }
    return;
  }
  const keyId = target.dataset.delete;
  if (!keyId) return;
  try {
    await portalApi(`/portal/api-keys/${keyId}`, { method: 'DELETE' });
    setMessage('API Key 已删除。');
    await refreshKeys();
  } catch (error) {
    setMessage(error.message, true);
  }
});

(async () => {
  if (!getToken()) {
    logout();
    return;
  }
  $('consoleBaseUrl').textContent = `${window.location.origin}/api/v3`;
  try {
    await refreshKeys();
  } catch (error) {
    setMessage(error.message, true);
  }
})();
