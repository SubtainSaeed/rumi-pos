// Remote owner dashboard: sales, expenses, cash flow, profit, shift differences, backup status.
// Owner sign-in needs password + authenticator code (TOTP MFA); the database refuses owner data without it (aal2).
import { session, loginForm, fmt, esc, configured } from './remote.js';
import { renderImport } from './import.js';

const app = document.getElementById('app');
const s = session(sessionStorage); // owner session ends when the browser tab closes
const day = d => d.toISOString().slice(0, 10);
let range = 'today';

function rangeDates(r) {
  const to = new Date(), from = new Date();
  if (r === 'week') from.setDate(to.getDate() - 6);
  if (r === 'month') from.setDate(1);
  if (r === 'year') from.setMonth(0, 1);
  return { from: day(from), to: day(to) };
}

async function start() {
  if (!s.signedIn()) await loginForm(app, 'Owner dashboard', s);
  try {
    if (s.aal() !== 'aal2') await mfa();
    await draw();
  } catch (e) {
    if (/signed out|JWT|expired/i.test(e.message)) { s.signOut(); return start(); }
    app.innerHTML = `<div class="page"><p class="danger-text">${esc(e.message)}</p><button class="btn" id="out">Sign out</button></div>`;
    app.querySelector('#out').onclick = () => { s.signOut(); start(); };
  }
}

async function mfa() {
  const st = await s.mfaState();
  await new Promise(res => {
    app.innerHTML = `<div class="login remote-login"><form class="card form" id="mf"><h2>Two-step check</h2>
      ${st.enroll ? `<p>First time: scan this with Google Authenticator or Microsoft Authenticator, then type the 6-digit code.</p>
        <img src="${esc(st.enroll.qr)}" alt="Authenticator QR code" class="mfa-qr"><p class="muted small">Key: <code>${esc(st.enroll.secret)}</code></p>`
        : '<p>Type the 6-digit code from your authenticator app.</p>'}
      <label class="field"><span>Code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="form-error" hidden></p><button class="btn primary block">Verify</button></form></div>`;
    app.querySelector('#mf').onsubmit = async e => {
      e.preventDefault(); const err = app.querySelector('.form-error');
      try { await s.mfaVerify(st.enroll ? st.enroll.id : st.factorId, e.target.elements.code.value.trim()); res(); }
      catch (x) { err.hidden = false; err.textContent = x.message; }
    };
  });
}

async function draw() {
  const { from, to } = rangeDates(range);
  const d = await s.rpc('dash_summary', { p_from: from, p_to: to });
  // Talabat: only the money Talabat actually paid in is entered on the till
  const tal = await s.get(`ledger?select=amount&kind=eq.talabat_settle&status=eq.active&day=gte.${from}&day=lte.${to}`).catch(() => []);
  const talabatIn = (tal || []).reduce((t, x) => t + Number(x.amount), 0);
  const profit = d.sales + talabatIn - d.expenses, cashFlow = d.cash_in + d.card_in + (d.transfer_in || 0) + talabatIn - d.expenses;
  const lb = d.last_backup, ageH = lb ? (Date.now() - new Date(lb.at)) / 36e5 : null;
  const backupOk = lb && lb.ok && ageH < 7;
  const max = Math.max(1, ...(d.by_day || []).map(x => Math.max(x.sales, x.expenses)));
  app.innerHTML = `<header class="topbar"><img src="assets/logo-white.png" alt="RUMI Café" class="top-logo"><span class="top-title">Owner dashboard</span>
      <div class="top-right"><button class="btn small ghost" id="imp">Import history</button><button class="btn small ghost" id="out">Sign out</button></div></header>
    <main class="view"><div class="page">
      <div class="page-head"><h1>${from === to ? from : `${from} → ${to}`}</h1>
        <div class="seg small">${[['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['year', 'This year']].map(([v, l]) => `<button data-r="${v}" class="${range === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="kpis big">
        <div class="kpi accent"><span>Net sales</span><b id="o-sales">${fmt(d.sales)}</b></div>
        <div class="kpi"><span>Orders</span><b>${d.orders}</b></div>
        <div class="kpi"><span>Expenses</span><b id="o-exp">${fmt(d.expenses)}</b></div>
        <div class="kpi ${profit < 0 ? 'bad' : 'good'}"><span>Profit (sales + Talabat received − expenses)</span><b id="o-profit">${fmt(profit)}</b></div>
        <div class="kpi"><span>Cash in</span><b>${fmt(d.cash_in)}</b></div>
        <div class="kpi"><span>Card in</span><b>${fmt(d.card_in)}</b></div>
        <div class="kpi"><span>Transfer in</span><b id="o-transfer">${fmt(d.transfer_in || 0)}</b></div>
        <div class="kpi"><span>Talabat received</span><b id="o-talabat">${fmt(talabatIn)}</b></div>
        <div class="kpi ${d.bank < 0 ? 'bad' : ''}"><span>Bank (calculated)</span><b id="o-bank">${fmt(d.bank || 0)}</b></div>
        <div class="kpi ${cashFlow < 0 ? 'bad' : ''}"><span>Net cash flow</span><b id="o-flow">${fmt(cashFlow)}</b></div>
        <div class="kpi"><span>Refunds / voids</span><b>${fmt(d.refunds)} / ${fmt(d.voids)}</b></div>
        <div class="kpi"><span>Discounts</span><b>${fmt(d.discounts)}</b></div>
        <div class="kpi ${d.online_pending ? 'accent' : ''}"><span>QR orders waiting</span><b>${d.online_pending}</b></div>
        <div class="kpi ${backupOk ? 'good' : 'bad'}"><span>Laptop backup</span><b id="o-backup">${lb ? `${lb.ok ? 'OK' : 'FAILED'} · ${Math.round(ageH)} h ago` : 'never'}</b></div>
      </div>
      <div class="report-grid">
        <div class="card span2"><h2>Sales vs expenses by day</h2>
          <div class="bars">${(d.by_day || []).slice(-31).map(x => `<div class="bar-row"><span class="bl">${x.day.slice(5)}</span>
            <span class="bt"><span style="width:${x.sales * 100 / max}%"></span></span><span class="bv">${fmt(x.sales)}</span></div>
            <div class="bar-row exp"><span class="bl"></span><span class="bt"><span style="width:${x.expenses * 100 / max}%"></span></span><span class="bv">−${fmt(x.expenses)}</span></div>`).join('')}</div></div>
        <div class="card"><h2>Expenses by head</h2>${(d.expenses_by_head || []).length ? `<table class="table"><tbody>${d.expenses_by_head.map(x => `<tr><td>${esc(x.head)}</td><td class="num">${fmt(x.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No expenses.</p>'}</div>
        <div class="card"><h2>Shift cash differences</h2>${(d.shift_diffs || []).length ? `<table class="table"><tbody>${d.shift_diffs.map(x => `<tr><td>${new Date(x.closed_at).toLocaleString()}</td><td>${esc(x.by)}</td><td class="num ${x.diff < 0 ? 'neg' : x.diff > 0 ? 'pos' : ''}">${fmt(x.diff)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No closed shifts.</p>'}</div>
      </div>
      <p class="muted small">Figures come from the cloud copy. A till that is offline sends its sales when it reconnects. Backup detail: ${esc(lb?.detail || '—')}</p>
    </div></main>`;
  app.querySelector('.seg').onclick = e => { const r = e.target.closest('[data-r]')?.dataset.r; if (r) { range = r; draw().catch(err => alert(err.message)); } };
  app.querySelector('#out').onclick = () => { s.signOut(); start(); };
  app.querySelector('#imp').onclick = () => { app.querySelector('.page').innerHTML = '<button class="btn small ghost" id="back">← Dashboard</button><div id="imp-root"></div>';
    app.querySelector('#back').onclick = () => draw(); renderImport(app.querySelector('#imp-root'), s); };
}

if (!configured) app.innerHTML = '<div class="page"><p>Cloud is not connected yet. Fill in menu/js/config.js after creating the Supabase project.</p></div>';
else start();
setInterval(() => { if (s.signedIn() && s.aal() === 'aal2' && document.visibilityState === 'visible') draw().catch(() => {}); }, 60000);
