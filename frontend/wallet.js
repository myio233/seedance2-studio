const API_BASE = `${window.location.origin}/api`;
const PORTAL_TOKEN_KEY = 'seedance_portal_token';
const CONTACT_NOTICE = '如果有需求，请加我的微信myio2333，绝对官方原价单层api，可以提供上游证明。';

let selectedAmount = 0;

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
  const box = $('walletMessage');
  box.textContent = text;
  box.style.color = isError ? '#d94b4b' : '#1967d2';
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
    btn.addEventListener('click', () => {
      selectedAmount = amount;
      document.querySelectorAll('.wallet-preset').forEach(node => node.classList.remove('active'));
      btn.classList.add('active');
    });
    wrap.appendChild(btn);
  });
}

async function refreshWallet() {
  const data = await portalApi('/portal/wallet');
  $('walletPoints').textContent = String(data.client.balance_points);
  $('walletEmail').textContent = data.client.email || data.client.name;
  renderPresets(data.presets, data.points_per_cny);
  renderOrders(data.recent_orders || []);
}

async function submitRecharge(amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    setMessage('充值金额必须大于 0。', true);
    return;
  }
  setMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
}

$('customRechargeBtn').addEventListener('click', () => {
  const amount = Number($('customAmount').value || 0);
  submitRecharge(amount);
});

$('walletPresets').addEventListener('click', event => {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const amount = Number(target.textContent.replace(/\D/g, ''));
  if (amount > 0) submitRecharge(amount);
});

$('walletLogoutBtn').addEventListener('click', logout);

(async () => {
  if (!getToken()) {
    logout();
    return;
  }
  const paymentState = new URLSearchParams(window.location.search).get('payment');
  if (paymentState === 'success') {
    setMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
  } else if (paymentState === 'return') {
    setMessage(`现在充值页面不可用。${CONTACT_NOTICE}`, true);
  }
  try {
    await refreshWallet();
  } catch (error) {
    setMessage(error.message, true);
  }
})();
