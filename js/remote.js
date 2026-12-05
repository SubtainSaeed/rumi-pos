// Shared sign-in for the remote pages (owner dashboard, kitchen screen). Plain fetch to Supabase Auth/PostgREST.
// Project URL + anon key come from menu/js/config.js (window.RUMI_CLOUD) — one place to fill in.
const C = window.RUMI_CLOUD || {};
export const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(C.url || '') && !!C.anonKey;

export function session(store) {
  const KEY = 'rumi.remote';
  const read = () => { try { return JSON.parse(store.getItem(KEY)) || {}; } catch { return {}; } };
  const save = s => store.setItem(KEY, JSON.stringify(s));
  const keep = j => save({ access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 });

  async function auth(path, body, bearer) {
    const r = await fetch(`${C.url}/auth/v1/${path}`, { method: body ? 'POST' : 'GET',
      headers: { apikey: C.anonKey, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Error ${r.status}`);
    return j;
  }
  async function token() {
    const s = read();
    if (!s.refresh) throw new Error('signed out');
    if (Date.now() > s.exp) keep(await auth('token?grant_type=refresh_token', { refresh_token: s.refresh }));
    return read().access;
  }
  const claims = () => { try { return JSON.parse(atob(read().access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; } };

  return {
    signedIn: () => !!read().refresh,
    aal: () => claims().aal,
    async signIn(email, password) { keep(await auth('token?grant_type=password', { email, password })); },
    signOut() { store.removeItem(KEY); },
    /** Returns { enroll: {id, qr} } when no verified TOTP factor exists yet, else { factorId }. */
    async mfaState() {
      const u = await auth('user', null, await token());
      const f = (u.factors || []).find(x => x.factor_type === 'totp' && x.status === 'verified');
      if (f) return { factorId: f.id };
      for (const x of (u.factors || []).filter(x => x.status !== 'verified')) await fetch(`${C.url}/auth/v1/factors/${x.id}`, { method: 'DELETE', headers: { apikey: C.anonKey, Authorization: `Bearer ${await token()}` } });
      const e = await auth('factors', { factor_type: 'totp', friendly_name: 'RUMI owner' }, await token());
      return { enroll: { id: e.id, qr: e.totp.qr_code, secret: e.totp.secret } };
    },
    async mfaVerify(factorId, code) {
      const ch = await auth(`factors/${factorId}/challenge`, {}, await token());
      keep(await auth(`factors/${factorId}/verify`, { challenge_id: ch.id, code }, await token()));
    },
    async rpc(name, args) { return rest(`rpc/${name}`, args); },
    async get(path) { return rest(path); },
  };
  async function rest(path, body) {
    const r = await fetch(`${C.url}/rest/v1/${path}`, { method: body ? 'POST' : 'GET',
      headers: { apikey: C.anonKey, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.message || `Error ${r.status}`);
    return j;
  }
}

export const fmt = b => { const n = Math.round(b || 0), a = Math.abs(n); return `${n < 0 ? '-' : ''}OMR ${Math.floor(a / 1000)}.${String(a % 1000).padStart(3, '0')}`; };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Renders an email/password form into root and resolves once signed in. */
export function loginForm(root, title, s) {
  return new Promise(res => {
    root.innerHTML = `<div class="login remote-login"><img src="assets/logo-white.png" alt="RUMI Café" class="login-logo">
      <form class="card form" id="rl"><h2>${esc(title)}</h2>
        ${configured ? '' : '<p class="danger-text">Cloud is not set up yet (menu/js/config.js).</p>'}
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
        <p class="form-error" hidden></p><button class="btn primary block">Sign in</button></form></div>`;
    root.querySelector('#rl').onsubmit = async e => {
      e.preventDefault(); const f = e.target.elements, err = root.querySelector('.form-error');
      try { await s.signIn(f.email.value.trim(), f.password.value); res(); }
      catch (x) { err.hidden = false; err.textContent = x.message; }
    };
  });
}
