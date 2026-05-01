const API_BASE = `${window.location.origin}/api`;
const PORTAL_TOKEN_KEY = 'seedance_portal_token';

let authMode = 'login';
let sendCodeTimer = null;
let sendCodeRemain = 0;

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

function formatErrorMessage(detail) {
  if (!detail) return '未知错误';
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'object') return detail.message || detail.detail || JSON.stringify(detail, null, 2);
  return String(detail);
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

function setAuthMessage(text, isError = false) {
  const box = $('authMessage');
  box.textContent = text;
  box.style.color = isError ? '#ff8ca5' : '';
}

function updateSendCodeButton() {
  const btn = $('sendCodeBtn');
  if (!btn) return;
  if (sendCodeRemain > 0) {
    btn.disabled = true;
    btn.textContent = `${sendCodeRemain}s 后重发`;
    return;
  }
  btn.disabled = false;
  btn.textContent = '发送验证码';
}

function startSendCodeCooldown(seconds = 90) {
  sendCodeRemain = Math.max(0, Number(seconds || 0));
  updateSendCodeButton();
  if (sendCodeTimer) clearInterval(sendCodeTimer);
  if (!sendCodeRemain) return;
  sendCodeTimer = setInterval(() => {
    sendCodeRemain -= 1;
    if (sendCodeRemain <= 0) {
      sendCodeRemain = 0;
      clearInterval(sendCodeTimer);
      sendCodeTimer = null;
    }
    updateSendCodeButton();
  }, 1000);
}

function setAuthMode(mode) {
  authMode = mode === 'register' ? 'register' : 'login';
  $('loginTab').classList.toggle('active', authMode === 'login');
  $('registerTab').classList.toggle('active', authMode === 'register');
  $('registerNameWrap').classList.toggle('hidden', authMode !== 'register');
  $('registerEmailWrap').classList.toggle('hidden', authMode !== 'register');
  $('registerCodeWrap').classList.toggle('hidden', authMode !== 'register');
  $('registerPasswordConfirmWrap').classList.toggle('hidden', authMode !== 'register');
  $('authAccountWrap').classList.toggle('hidden', authMode !== 'login');
  $('authAccountLabel').textContent = '用户名或邮箱';
  $('authAccount').placeholder = '输入用户名或邮箱';
  $('authSubmitBtn').textContent = authMode === 'login' ? '密码登录' : '注册并进入';
  $('authCardTitle').textContent = authMode === 'login' ? '登录' : '注册';
  $('authCopy').textContent = authMode === 'login'
    ? '输入用户名或邮箱和密码，验证成功后直接进入视频创作台。'
    : '设置用户名、邮箱和密码，先完成邮箱验证，再进入视频创作台。';
  setAuthMessage('');
}

function nextPage() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next') || './create.html';
  if (!next.startsWith('./')) return './create.html';
  return next;
}

async function sendEmailCode() {
  const email = $('authEmail').value.trim();
  if (!email) {
    setAuthMessage('请先输入注册邮箱。', true);
    return;
  }
  try {
    const data = await portalApi('/portal/email-code/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose: 'register' })
    });
    setAuthMessage(data.message || '验证码已提交发送，请检查邮箱。');
    startSendCodeCooldown(data.cooldown_seconds || 90);
  } catch (error) {
    setAuthMessage(error.message, true);
  }
}

async function handleAuth() {
  const account = $('authAccount').value.trim();
  const email = $('authEmail')?.value.trim() || '';
  const code = $('authCode')?.value.trim() || '';
  const password = $('authPassword').value;
  const confirmPassword = $('authPasswordConfirm')?.value || '';
  const name = $('authName').value.trim();

  if (authMode === 'register' && password !== confirmPassword) {
    setAuthMessage('两次输入的密码不一致。', true);
    return;
  }

  try {
    const data = authMode === 'login'
      ? await portalApi('/portal/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account, password })
        })
      : await portalApi('/portal/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, code, password })
        });
    setToken(data.token);
    window.location.href = nextPage();
  } catch (error) {
    setAuthMessage(error.message, true);
  }
}

$('loginTab').addEventListener('click', () => setAuthMode('login'));
$('registerTab').addEventListener('click', () => setAuthMode('register'));
$('sendCodeBtn').addEventListener('click', sendEmailCode);
$('authSubmitBtn').addEventListener('click', handleAuth);

['authName', 'authAccount', 'authEmail', 'authCode', 'authPassword', 'authPasswordConfirm'].forEach(id => {
  const node = $(id);
  if (!node) return;
  node.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAuth();
    }
  });
});

const queryMode = new URLSearchParams(window.location.search).get('mode');
setAuthMode(queryMode === 'register' ? 'register' : 'login');
updateSendCodeButton();
