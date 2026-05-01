const ADMIN_API_BASE = `${window.location.origin}/api/reseller/admin`;
const ADMIN_TOKEN_KEY = 'seedance_admin_token';

let currentAdminToken = '';

function $(id) { return document.getElementById(id); }

function getStoredAdminToken() {
  return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
}

function setStoredAdminToken(token) {
  if (token) {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  }
}

function adminToken() {
  return currentAdminToken || $('adminToken').value.trim();
}

function setMessage(text, isError = false) {
  const box = $('adminMessage');
  box.textContent = text;
  box.style.color = isError ? '#ff9ab3' : '';
}

function formatPoints(points) {
  return `${Number(points || 0)} 积分`;
}

function formatPointDelta(points) {
  const value = Number(points || 0);
  return `${value > 0 ? '+' : ''}${value} 积分`;
}

function formatTime(ts) {
  return new Date(ts * 1000).toLocaleString();
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}), 'X-Admin-Token': adminToken() };
  const resp = await fetch(`${ADMIN_API_BASE}${path}`, { ...options, headers });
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

function setAuthenticated(token) {
  currentAdminToken = token;
  setStoredAdminToken(token);
  $('adminToken').value = token;
  $('adminAuthPanel').classList.add('hidden');
  $('adminDashboard').classList.remove('hidden');
  $('logoutAdminBtn').classList.remove('hidden');
}

function setLoggedOut() {
  currentAdminToken = '';
  setStoredAdminToken('');
  $('adminToken').value = '';
  $('adminAuthPanel').classList.remove('hidden');
  $('adminDashboard').classList.add('hidden');
  $('logoutAdminBtn').classList.add('hidden');
  $('clientList').innerHTML = '';
  $('ledgerList').innerHTML = '';
  $('clientCount').textContent = '0';
  $('ledgerCount').textContent = '0 条积分流水';
}

async function verifyAdmin(token) {
  currentAdminToken = token;
  return api('/verify');
}

function clientCard(item) {
  const wrap = document.createElement('div');
  wrap.className = 'admin-card';

  const statusClass = item.enabled ? 'status-ok' : 'status-stop';
  wrap.innerHTML = `
    <div class="admin-card-head">
      <div>
        <strong>${item.name}</strong>
        <div class="muted-text">${item.email || '未绑定邮箱'}</div>
        <div class="mono muted-text">${item.client_id}</div>
      </div>
      <div class="client-status ${statusClass}">${item.enabled ? '启用中' : '已禁用'}</div>
    </div>
    <div class="admin-meta">
      <div>当前积分：${formatPoints(item.balance_points)}</div>
      <div>备注：${item.note || 'portal-user'}</div>
      <div>更新时间：${formatTime(item.updated_at)}</div>
    </div>
    <div class="admin-actions"></div>
  `;

  const actions = wrap.querySelector('.admin-actions');

  const topupBtn = document.createElement('button');
  topupBtn.className = 'ghost';
  topupBtn.textContent = '充值积分';
  topupBtn.onclick = async () => {
    const raw = window.prompt(`给 ${item.name} 充值多少积分？`, '100');
    if (!raw) return;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage('充值积分必须大于 0。', true);
      return;
    }
    try {
      await api(`/clients/${item.client_id}/topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_cents: amount, note: '管理员后台充值积分' })
      });
      setMessage(`已给 ${item.email || item.name} 充值 ${amount} 积分。`);
      await refreshAll();
    } catch (error) {
      setMessage(error.message, true);
    }
  };
  actions.appendChild(topupBtn);

  const toggleBtn = document.createElement('button');
  toggleBtn.className = 'ghost';
  toggleBtn.textContent = item.enabled ? '禁用账号' : '启用账号';
  toggleBtn.onclick = async () => {
    try {
      await api(`/clients/${item.client_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !item.enabled })
      });
      setMessage(`${item.email || item.name} 已${item.enabled ? '禁用' : '启用'}。`);
      await refreshAll();
    } catch (error) {
      setMessage(error.message, true);
    }
  };
  actions.appendChild(toggleBtn);

  return wrap;
}

function ledgerItem(entry) {
  const div = document.createElement('div');
  div.className = 'ledger-item';
  div.innerHTML = `
    <div class="ledger-line">
      <strong>${entry.kind}</strong>
      <span>${formatPointDelta(entry.amount_points)}</span>
    </div>
    <div class="admin-meta">
      <div>客户：${entry.client_id}</div>
      <div>任务：${entry.task_id || '无'}</div>
      <div>变更后积分：${formatPoints(entry.balance_after_points)}</div>
      <div>说明：${entry.description || '无'}</div>
      <div>时间：${formatTime(entry.created_at)}</div>
    </div>
  `;
  return div;
}

async function refreshClients() {
  const data = await api('/clients?portal_only=true');
  $('clientCount').textContent = String(data.total);
  const list = $('clientList');
  list.innerHTML = '';
  if (!data.items.length) {
    list.innerHTML = '<div class="asset-empty">还没有注册客户</div>';
    return;
  }
  data.items.forEach(item => list.appendChild(clientCard(item)));
}

async function refreshLedger() {
  const data = await api('/ledger?portal_only=true');
  $('ledgerCount').textContent = `${data.total} 条积分流水`;
  const list = $('ledgerList');
  list.innerHTML = '';
  if (!data.items.length) {
    list.innerHTML = '<div class="asset-empty">还没有积分流水</div>';
    return;
  }
  data.items.forEach(item => list.appendChild(ledgerItem(item)));
}

async function refreshAll() {
  try {
    await Promise.all([refreshClients(), refreshLedger()]);
  } catch (error) {
    if (/401/.test(error.message) || error.message.includes('鉴权')) {
      setLoggedOut();
    }
    setMessage(error.message, true);
  }
}

async function loginAdmin() {
  const token = $('adminToken').value.trim();
  if (!token) {
    setMessage('请先输入 ADMIN_TOKEN。', true);
    return;
  }
  try {
    await verifyAdmin(token);
    setAuthenticated(token);
    setMessage('');
    await refreshAll();
  } catch (error) {
    currentAdminToken = '';
    setMessage(error.message, true);
  }
}

$('loginAdminBtn').addEventListener('click', loginAdmin);
$('refreshAdmin').addEventListener('click', refreshAll);
$('logoutAdminBtn').addEventListener('click', () => {
  setLoggedOut();
  setMessage('');
});
$('adminToken').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    loginAdmin();
  }
});

(async () => {
  const token = getStoredAdminToken();
  if (!token) return;
  $('adminToken').value = token;
  try {
    await verifyAdmin(token);
    setAuthenticated(token);
    await refreshAll();
  } catch {
    setLoggedOut();
  }
})();
