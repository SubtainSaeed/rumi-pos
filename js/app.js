// App shell: login, navigation, clock, service worker.
import { S, isAdmin, reloadConfig, checkPin } from './ctx.js';
import { ensureSeed, getStaff, saveStaff, protectStorage, lastBackupAt, allOrders, onChange } from './store.js';
import { esc, hashPin, ROLE_LABEL } from './util.js';
import { $, h, toast, pinPrompt, openModal, formDialog } from './ui.js';
import { renderSell } from './sell.js';
import { renderOrders, renderKitchen } from './orders.js';
import { renderShift, loadShift, openShiftDialog } from './shift.js';
import { renderReports } from './reports.js';
import { renderPurchases } from './purchases.js';
import { startSync, isConfigured, connect, syncState } from './sync.js';
import { drawOnlineBadge, showOnlineOrders } from './online.js';
import { renderMenu, renderSettings, newPinDialog } from './admin.js';
import { renderActivity } from './activity.js';

const VIEWS = {
  sell: { label: 'Sell', icon: '🧾', render: renderSell },
  orders: { label: 'Orders', icon: '📋', render: renderOrders },
  kitchen: { label: 'Kitchen', icon: '👨‍🍳', render: renderKitchen },
  shift: { label: 'Shift', icon: '💰', render: renderShift },
  purchases: { label: 'Purchases', icon: '🛒', render: renderPurchases },
  reports: { label: 'Reports', icon: '📊', render: renderReports },
  menu: { label: 'Menu', icon: '🍔', render: renderMenu, admin: true },
  activity: { label: 'Activity', icon: '🕘', render: renderActivity, admin: true },
  settings: { label: 'Settings', icon: '⚙️', render: renderSettings, admin: true },
};
const app = document.getElementById('app');

async function start() {
  await ensureSeed();
  reloadConfig();
  const sid = sessionStorage.getItem('rumi.session');
  const st = sid && getStaff().find(x => x.id === sid && !x.mustChange);
  if (st) { S.user = st; await enter(); } else showLogin();
  // a connected device keeps its staff and menu up to date even before anyone logs in
  if (isConfigured() && !syncStarted) { syncStarted = true; startSync(); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

function showLogin() {
  S.user = null; sessionStorage.removeItem('rumi.session');
  const staff = getStaff();
  app.innerHTML = `<main class="login">
    <div class="login-card">
      <img src="assets/logo-white.png" alt="RUMI Café" class="login-logo">
      <p class="login-sub">Point of Sale</p>
      <h1>Who is working?</h1>
      <div class="staff-list">${staff.map(st => `<button class="staff-tile" data-id="${st.id}"><span class="avatar" aria-hidden="true">${esc(st.name[0] || '?').toUpperCase()}</span><span>${esc(st.name)}</span><small>${ROLE_LABEL[st.role] || 'Cashier'}</small></button>`).join('')}</div>
      ${staff.some(s => s.mustChange && s.id === 'admin') ? '<p class="hint">First time? Tap <b>Admin</b> and use PIN <b>1234</b>. You will choose a new PIN straight away.</p>' : ''}
      ${isConfigured() ? '' : '<button class="btn ghost small login-join" id="join-cafe">Café already set up on another device? Connect this device</button>'}
    </div></main>`;
  app.querySelector('#join-cafe')?.addEventListener('click', joinCafe);
  app.querySelector('.staff-list').onclick = async e => {
    const id = e.target.closest('[data-id]')?.dataset.id; if (!id) return;
    const st = getStaff().find(x => x.id === id);
    const pin = await pinPrompt(`Hello, ${st.name}`, 'Enter your PIN');
    if (!pin) return;
    if (!(await checkPin(st, pin))) return;
    if (st.mustChange) {
      const np = await newPinDialog('Choose your new PIN');
      if (!np) { toast('You need a new PIN to continue', 'err'); return; }
      const all = getStaff(), me = all.find(x => x.id === st.id);
      me.pinHash = await hashPin(np); me.mustChange = false; saveStaff(all);
      toast('New PIN saved');
    }
    S.user = getStaff().find(x => x.id === st.id);
    sessionStorage.setItem('rumi.session', S.user.id);
    await enter();
    if (!S.shift && !isAdmin()) openShiftDialog(); // admins only look in; the cashier opens the shift with the real cash float
  };
}

/** A new phone / tablet joins the café: sign in with the till account; staff, menu and sales then come from the cloud. */
async function joinCafe() {
  const cfg = self.RUMI_CLOUD || {};
  const r = await formDialog('Connect this device', [
    { name: 'email', label: 'Till account email', type: 'email', required: true },
    { name: 'password', label: 'Till account password', type: 'password', required: true },
  ], 'Connect', async x => { try { await connect(cfg.url, cfg.anonKey, x.email, x.password); return syncState.error || null; } catch (e) { return e.message; } });
  if (!r) return;
  if (!syncStarted) { syncStarted = true; startSync(); }
  toast('Connected — staff and sales are coming from the café');
  showLogin();
}

let syncStarted = false;

// staff / menu / settings changed on another device and downloaded: show them here
onChange(k => { if (k === 'config-cloud') { reloadConfig(); showCloudConfig(); } });
function showCloudConfig() {
  if (document.querySelector('.modal-back')) { setTimeout(showCloudConfig, 1500); return; } // never redraw under an open dialog
  if (!S.user) { if (document.querySelector('main.login')) showLogin(); return; }
  const me = getStaff().find(x => x.id === S.user.id);
  if (!me) { toast('Your account was removed on another device', 'err'); showLogin(); return; }
  S.user = me;
  if (['sell', 'menu'].includes(S.view)) go(S.view);
}
async function enter() {
  await loadShift();
  if (!syncStarted) { syncStarted = true; startSync(); }
  app.innerHTML = `<header class="topbar">
      <img src="assets/logo-white.png" alt="RUMI Café" class="top-logo">
      <nav class="nav" aria-label="Main"></nav>
      <div class="top-right">
        <button class="online-btn" id="online-btn" hidden aria-label="QR orders waiting">🛎 <b>0</b></button>
        <span class="shift-pill" id="shift-pill"></span>
        <span class="clock" id="clock"></span>
        <button class="user-chip" id="user-chip" aria-label="Account menu"><span class="avatar sm">${esc(S.user.name[0]).toUpperCase()}</span><span class="uname">${esc(S.user.name)}</span></button>
      </div>
    </header>
    <main id="view" class="view"></main>
    <div id="offline" hidden>Offline — everything still works and is saved on this tablet.</div>`;
  drawNav(); drawShiftPill(); tickClock();
  $('#user-chip').onclick = userMenu;
  $('#online-btn').onclick = showOnlineOrders; drawOnlineBadge();
  go(S.view in VIEWS && canSee(S.view) ? S.view : S.user.role === 'kitchen' ? 'kitchen' : 'sell');
  protectStorage();
  backupReminder();
}

/** Remind admins when the last backup is more than a day old and there are sales to lose. */
async function backupReminder() {
  if (!isAdmin() || Date.now() - lastBackupAt() < 24 * 3600e3) return;
  if (!(await allOrders()).some(o => o.status === 'paid')) return;
  const days = lastBackupAt() ? Math.floor((Date.now() - lastBackupAt()) / 864e5) : null;
  setTimeout(() => toast(days ? `Last backup was ${days} day${days > 1 ? 's' : ''} ago. Settings → Download backup` : 'No backup yet. Settings → Download backup', 'err'), 1200);
}

function drawNav() {
  const nav = $('.nav');
  nav.innerHTML = Object.entries(VIEWS).filter(([k]) => canSee(k))
    .map(([k, v]) => `<button data-v="${k}" class="${S.view === k ? 'on' : ''}" ${S.view === k ? 'aria-current="page"' : ''}><span aria-hidden="true">${v.icon}</span><span class="nl">${v.label}</span></button>`).join('');
  nav.onclick = e => { const v = e.target.closest('[data-v]')?.dataset.v; if (v) go(v); };
}

// kitchen staff only see the kitchen screen; admin screens need the admin role
const canSee = k => S.user?.role === 'kitchen' ? k === 'kitchen' : (!VIEWS[k].admin || isAdmin());
function go(view) {
  if (!canSee(view)) view = S.user?.role === 'kitchen' ? 'kitchen' : 'sell';
  S.view = view; drawNav();
  const root = $('#view'); root.className = 'view v-' + view;
  VIEWS[view].render(root);
}
document.addEventListener('nav', e => go(e.detail));
document.addEventListener('shift', drawShiftPill);

async function drawShiftPill() {
  const el = $('#shift-pill'); if (!el) return;
  await loadShift();
  el.textContent = S.shift ? 'Shift open' : 'No shift';
  el.className = 'shift-pill ' + (S.shift ? 'open' : 'closed');
  el.onclick = () => go('shift');
}

function tickClock() {
  const el = $('#clock'); if (!el) return;
  el.textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
setInterval(tickClock, 10000);

function userMenu() {
  const body = h(`<div class="menu-list">
    <button data-a="pin">🔑 Change my PIN</button>
    <button data-a="lock">🔒 Lock / switch user</button>
  </div>`);
  const mm = openModal({ title: `${S.user.name} · ${ROLE_LABEL[S.user.role] || 'Cashier'}`, body });
  body.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    mm.close();
    if (a === 'lock') showLogin();
    if (a === 'pin') {
      const cur = await pinPrompt('Current PIN');
      if (!cur) return;
      if (!(await checkPin(S.user, cur))) return;
      const np = await newPinDialog('Choose your new PIN');
      if (!np) return;
      const all = getStaff(), me = all.find(x => x.id === S.user.id);
      me.pinHash = await hashPin(np); saveStaff(all); S.user = me; toast('PIN changed');
    }
  };
}

// Auto-lock an unattended till after 10 minutes (the kitchen screen stays open).
let lastActivity = Date.now();
['pointerdown', 'keydown'].forEach(ev => addEventListener(ev, () => { lastActivity = Date.now(); }, { capture: true, passive: true }));
setInterval(() => {
  if (S.user && S.view !== 'kitchen' && Date.now() - lastActivity > 10 * 60e3) {
    document.querySelectorAll('.modal-back').forEach(m => m.remove());
    showLogin();
  }
}, 30e3);

const online = () => { const o = $('#offline'); if (o) o.hidden = navigator.onLine; };
addEventListener('online', online); addEventListener('offline', online);

start();
