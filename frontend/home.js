const HOME_API_BASE = `${window.location.origin}/api`;
const HOME_PORTAL_TOKEN_KEY = 'seedance_portal_token';

function $(id) {
  return document.getElementById(id);
}

function getToken() {
  return localStorage.getItem(HOME_PORTAL_TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) {
    localStorage.setItem(HOME_PORTAL_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(HOME_PORTAL_TOKEN_KEY);
  }
}

async function fetchMe() {
  const token = getToken();
  if (!token) return null;
  const resp = await fetch(`${HOME_API_BASE}/portal/me`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resp.ok) {
    setToken('');
    return null;
  }
  return resp.json();
}

function setLoggedOut() {
  $('homeLoginLink')?.classList.remove('hidden');
  $('homeRegisterLink')?.classList.remove('hidden');
  $('homeUserChip')?.classList.add('hidden');
  $('homeLogoutBtn')?.classList.add('hidden');
}

function setLoggedIn(user) {
  $('homeLoginLink')?.classList.add('hidden');
  $('homeRegisterLink')?.classList.add('hidden');
  $('homeUserChip')?.classList.remove('hidden');
  $('homeLogoutBtn')?.classList.remove('hidden');
  $('homeUserName').textContent = user.name || 'Seedance';
  $('homeUserAvatar').textContent = (user.name || 'S').trim().slice(0, 1).toUpperCase();
}

const startCreateBtn = $('startCreateBtn');
if (startCreateBtn) {
  startCreateBtn.addEventListener('click', () => {
    window.location.href = './create.html';
  });
}

const homeLogoutBtn = $('homeLogoutBtn');
if (homeLogoutBtn) {
  homeLogoutBtn.addEventListener('click', () => {
    setToken('');
    setLoggedOut();
  });
}

(async () => {
  const user = await fetchMe().catch(() => null);
  if (!user) {
    setLoggedOut();
    return;
  }
  setLoggedIn(user);
})();
