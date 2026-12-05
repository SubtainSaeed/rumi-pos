// Kitchen display for a separate device: signs in with the kitchen account, shows tickets from the cloud,
// and moves them New → Preparing → Ready → Served. No prices or payments are visible here.
import { session, loginForm, esc, configured } from './remote.js';

const app = document.getElementById('app');
const s = session(localStorage); // the kitchen tablet stays signed in
const FLOW = ['new', 'preparing', 'ready', 'served'];
const NEXT = { new: 'Start', preparing: 'Ready', ready: 'Served' };
let tickets = [], err = '';

async function load() {
  try { tickets = await s.get('kitchen_tickets?status=neq.served&order=created_at.asc&select=*'); err = ''; }
  catch (e) { if (/signed out/.test(e.message)) return start(); err = e.message; }
  draw();
}

function draw() {
  if (!app.querySelector('.kds')) {
    app.innerHTML = `<header class="topbar"><img src="assets/logo-white.png" alt="RUMI Café" class="top-logo"><span class="top-title">Kitchen</span>
      <div class="top-right"><span id="k-err" class="danger-text small"></span><button class="btn small ghost" id="k-full">Full screen</button><button class="btn small ghost" id="out">Sign out</button></div></header>
      <main class="view v-kitchen"><div class="kitchen-page"><div class="kds">${FLOW.slice(0, 3).map(st => `<section class="kcol" data-s="${st}"><h2>${st[0].toUpperCase() + st.slice(1)} <span class="badge" data-c="${st}">0</span></h2><div class="kcards"></div></section>`).join('')}</div></div></main>`;
    app.querySelector('#out').onclick = () => { s.signOut(); start(); };
    app.querySelector('#k-full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    app.querySelector('.kds').onclick = async e => {
      const b = e.target.closest('[data-adv]'); if (!b) return;
      const t = tickets.find(x => x.id === b.closest('.kcard').dataset.id);
      const next = FLOW[FLOW.indexOf(t.status) + 1];
      b.disabled = true;
      try { await s.rpc('kitchen_set', { p_id: t.id, p_status: next }); t.status = next; draw(); } catch (x) { err = x.message; draw(); }
    };
  }
  app.querySelector('#k-err').textContent = err ? `Offline: ${err}` : '';
  for (const st of FLOW.slice(0, 3)) {
    const mine = tickets.filter(t => t.status === st);
    app.querySelector(`[data-c="${st}"]`).textContent = mine.length;
    app.querySelector(`.kcol[data-s="${st}"] .kcards`).innerHTML = mine.map(t => `<article class="kcard k-${st}" data-id="${t.id}" data-t="${Date.parse(t.created_at)}">
      <header><b class="kno">#${t.no}</b><span class="ktype">${t.source === 'online' ? '🚗 ' : ''}${esc(t.label)}</span><span class="ktimer">${mins(t.created_at)}</span></header>
      <ul>${t.lines.map(l => `<li><b>${l.qty}×</b> ${esc(l.name)}${(l.mods || []).map(m => `<div class="kmod">+ ${esc(m)}</div>`).join('')}${l.note ? `<div class="knote">⚠ ${esc(l.note)}</div>` : ''}</li>`).join('')}</ul>
      <footer><button class="btn small ${st === 'ready' ? 'primary' : 'gold'}" data-adv="1">${NEXT[st]}</button></footer></article>`).join('') || '<p class="empty">—</p>';
  }
}
const mins = at => { const m = Math.floor((Date.now() - Date.parse(at)) / 60000); return `${m} min`; };

let timer;
async function start() {
  clearInterval(timer);
  if (!s.signedIn()) await loginForm(app, 'Kitchen screen', s);
  app.innerHTML = '';
  await load();
  timer = setInterval(load, 5000);
}

if (!configured) app.innerHTML = '<div class="page"><p>Cloud is not connected yet. Fill in menu/js/config.js after creating the Supabase project.</p></div>';
else start();
