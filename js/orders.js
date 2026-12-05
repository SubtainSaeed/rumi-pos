// Orders list (today / past) and the kitchen display.
import { S, requireAdmin } from './ctx.js';
import { fmt, esc, bizDay, fmtTime, fmtDateTime, PAY_LABEL } from './util.js';
import { allOrders, ordersBetween, getOrder, putOrder, onChange } from './store.js';
import { $, $$, h, openModal, toast, formDialog } from './ui.js';
import { receiptHtml, kitchenHtml, printHtml } from './print.js';
import { recallOrder } from './sell.js';

const STATUS = { paid: 'Paid', held: 'Held', void: 'Void', refunded: 'Refunded' };
const typeText = o => o.customer?.carPlate ? `🚗 ${esc(o.customer.carPlate)}${o.status === 'held' ? ' · not paid' : ''}` : o.type === 'dine' ? `Dine-in T${esc(o.table)}` : o.type === 'delivery' ? 'Delivery' : 'Takeaway';
let filter = { day: bizDay(), status: 'all', q: '' };

export async function renderOrders(root) {
  root.innerHTML = `<div class="page"><div class="page-head"><h1>Orders</h1>
    <div class="filters">
      <input type="date" id="o-day" value="${filter.day}" aria-label="Day">
      <button class="btn small ghost" id="o-today">Today</button>
      <select id="o-status" aria-label="Status">${['all', 'paid', 'held', 'void', 'refunded'].map(s => `<option value="${s}" ${filter.status === s ? 'selected' : ''}>${s === 'all' ? 'All statuses' : STATUS[s]}</option>`).join('')}</select>
      <input type="search" id="o-q" placeholder="Order no. or name" value="${esc(filter.q)}" aria-label="Search orders">
    </div></div>
    <div class="card"><div id="o-list"></div></div></div>`;
  $('#o-day', root).onchange = e => { filter.day = e.target.value || bizDay(); draw(); };
  $('#o-today', root).onclick = () => { filter.day = bizDay(); $('#o-day', root).value = filter.day; draw(); };
  $('#o-status', root).onchange = e => { filter.status = e.target.value; draw(); };
  $('#o-q', root).oninput = e => { filter.q = e.target.value.trim().toLowerCase(); draw(); };
  const draw = async () => {
    let list = await ordersBetween(filter.day, filter.day);
    // held orders from earlier days still matter today
    if (filter.day === bizDay()) list = list.concat((await allOrders()).filter(o => o.status === 'held' && o.day < filter.day));
    list = list.filter(o => (filter.status === 'all' || o.status === filter.status) &&
      (!filter.q || String(o.no) === filter.q.replace('#', '') || (o.customer?.name || '').toLowerCase().includes(filter.q)))
      .sort((a, b) => b.createdAt - a.createdAt);
    $('#o-list', root).innerHTML = list.length ? `<table class="table click"><thead><tr><th>#</th><th>Time</th><th>Type</th><th class="num">Items</th><th class="num">Total</th><th>Payment</th><th>Status</th><th>Staff</th></tr></thead><tbody>
      ${list.map(o => `<tr data-id="${o.id}"><td><b>${o.no}</b></td><td>${fmtTime(o.paidAt || o.createdAt)}</td><td>${typeText(o)}</td><td class="num">${o.lines.reduce((s, l) => s + l.qty, 0)}</td>
        <td class="num">${fmt(o.total)}</td><td>${(o.payments || []).map(p => PAY_LABEL[p.method] || p.method).join(' + ') || '—'}</td>
        <td><span class="status s-${o.status}">${STATUS[o.status]}</span></td><td>${esc(o.staffName)}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">No orders for this day.</p>';
  };
  $('#o-list', root).onclick = e => { const id = e.target.closest('tr[data-id]')?.dataset.id; if (id) orderDetail(id, draw); };
  draw();
}

async function orderDetail(id, after) {
  const o = await getOrder(id);
  const body = h(`<div class="detail">
    <div class="receipt-preview">${receiptHtml(o, S.settings)}</div>
    ${o.voidReason ? `<p class="note-box"><b>${STATUS[o.status]}</b> by ${esc(o.voidBy)} at ${fmtDateTime(o.voidAt)}: ${esc(o.voidReason)}</p>` : ''}
  </div>`);
  const actions = [];
  if (o.status === 'held') actions.push({ label: 'Recall to till', cls: 'primary', onClick: () => recallOrder(o.id) });
  if (o.status === 'paid') {
    actions.push({ label: 'Refund', cls: 'ghost danger', onClick: () => voidOrRefund(o, 'refunded', after) });
    actions.push({ label: 'Void', cls: 'ghost danger', onClick: () => voidOrRefund(o, 'void', after) });
  }
  if (o.status === 'held') actions.push({ label: 'Void', cls: 'ghost danger', onClick: () => voidOrRefund(o, 'void', after) });
  actions.push({ label: 'Kitchen ticket', cls: 'ghost', onClick: () => { printHtml(kitchenHtml(o)); return false; } });
  actions.push({ label: 'Reprint receipt', cls: o.status === 'held' ? 'ghost' : 'primary', onClick: () => { printHtml(receiptHtml(o, S.settings)); return false; } });
  openModal({ title: `Order #${o.no} · ${STATUS[o.status]}`, body, actions, wide: true, cls: 'detail-modal' });
}

async function voidOrRefund(o, status, after) {
  const word = status === 'void' ? 'Void' : 'Refund';
  const approver = await requireAdmin(`${word} order #${o.no} needs an admin PIN`);
  if (!approver) return;
  const v = await formDialog(`${word} order #${o.no}`, [
    { name: 'reason', label: 'Reason', type: 'textarea', rows: 2, required: true, placeholder: status === 'void' ? 'e.g. entered by mistake' : 'e.g. customer complaint — cold food' },
  ], `${word} ${fmt(o.total)}`);
  if (!v) return;
  Object.assign(o, { status, voidReason: v.reason, voidBy: approver.name, voidAt: Date.now() });
  await putOrder(o);
  toast(`Order #${o.no} ${status === 'void' ? 'voided' : 'refunded'}${o.payments?.some(p => p.method === 'cash') ? ' — return the cash to the customer' : ''}`);
  after?.();
}

// ---------------- kitchen display ----------------
const FLOW = ['new', 'preparing', 'ready', 'served'];
const NEXT_LABEL = { new: 'Start preparing', preparing: 'Mark ready', ready: 'Served' };
let timer;

export async function renderKitchen(root) {
  root.innerHTML = `<div class="kitchen-page">
    <div class="page-head"><h1>Kitchen</h1><div class="filters"><span class="muted" id="k-count"></span><button class="btn small ghost" id="k-full">Full screen</button></div></div>
    <div class="kds">${FLOW.slice(0, 3).map(s => `<section class="kcol" data-s="${s}"><h2>${s[0].toUpperCase() + s.slice(1)} <span class="badge" data-c="${s}">0</span></h2><div class="kcards"></div></section>`).join('')}</div></div>`;
  $('#k-full', root).onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  root.querySelector('.kds').onclick = async e => {
    const b = e.target.closest('[data-adv],[data-back]'); if (!b) return;
    const o = await getOrder(b.closest('.kcard').dataset.id);
    const i = FLOW.indexOf(o.kitchenStatus || 'new');
    o.kitchenStatus = FLOW[Math.max(0, Math.min(FLOW.length - 1, i + (b.dataset.adv ? 1 : -1)))];
    o.kitchenAt = { ...(o.kitchenAt || {}), [o.kitchenStatus]: Date.now() };
    await putOrder(o);
  };
  await drawKitchen();
  clearInterval(timer);
  timer = setInterval(tickTimers, 1000);
}

async function drawKitchen() {
  const kds = $('.kds'); if (!kds) return;
  const list = (await allOrders()).filter(o => !o.fromCloud && ['paid', 'held'].includes(o.status) && o.kitchenStatus && o.kitchenStatus !== 'served' && o.day >= bizDay(Date.now() - 864e5))
    .sort((a, b) => (a.paidAt || a.createdAt) - (b.paidAt || b.createdAt));
  for (const s of FLOW.slice(0, 3)) {
    const mine = list.filter(o => (o.kitchenStatus || 'new') === s);
    $(`[data-c="${s}"]`).textContent = mine.length;
    $(`.kcol[data-s="${s}"] .kcards`).innerHTML = mine.map(o => `<article class="kcard k-${s}" data-id="${o.id}" data-t="${o.paidAt || o.createdAt}">
      <header><b class="kno">#${o.no}</b><span class="ktype">${typeText(o)}</span><span class="ktimer">0:00</span></header>
      ${o.customer?.name ? `<div class="kcust">${esc(o.customer.name)}</div>` : ''}
      <ul>${o.lines.map(l => `<li><b>${l.qty}×</b> ${esc(l.name)}${l.mods.map(m => `<div class="kmod">+ ${esc(m.name)}</div>`).join('')}${l.note ? `<div class="knote">⚠ ${esc(l.note)}</div>` : ''}</li>`).join('')}</ul>
      <footer>${s !== 'new' ? '<button class="btn small ghost" data-back="1" aria-label="Move back">↩</button>' : ''}<button class="btn small ${s === 'ready' ? 'primary' : 'gold'}" data-adv="1">${NEXT_LABEL[s]}</button></footer>
    </article>`).join('') || '<p class="empty">—</p>';
  }
  $('#k-count').textContent = `${list.length} open ticket${list.length === 1 ? '' : 's'}`;
  tickTimers();
}

function tickTimers() {
  if (!$('.kds')) { clearInterval(timer); return; }
  $$('.kcard').forEach(c => {
    const sec = Math.max(0, Math.floor((Date.now() - Number(c.dataset.t)) / 1000));
    $('.ktimer', c).textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    c.classList.toggle('late', sec >= 15 * 60);
    c.classList.toggle('warn', sec >= 10 * 60 && sec < 15 * 60);
  });
}

onChange(kind => { if (kind === 'orders' && S.view === 'kitchen') drawKitchen(); });
