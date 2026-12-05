// Activity log: who added, changed or removed what, and when.
// Menu / staff / settings changes come from the activity store (js/audit.js diffs); money events
// (purchases, Talabat, deposits, voids, refunds, discounts, shifts) come from the records themselves.
import { fmt, esc, fmtDateTime, dayKey, ROLE_LABEL } from './util.js';
import { S } from './ctx.js';
import { activityBetween, allOrders, allPurchases, allLedger, allShifts, onChange } from './store.js';
import { $ } from './ui.js';

const ENTITY = { item: 'Menu item', category: 'Category', 'modifier group': 'Modifier group', staff: 'Staff', settings: 'Settings',
  'purchase head': 'Purchase head', supplier: 'Supplier', backup: 'Backup' };
const GROUP = { item: 'menu', category: 'menu', 'modifier group': 'menu', staff: 'staff' };
const ACTION = { add: 'Added', change: 'Changed', remove: 'Removed', restore: 'Restored', void: 'Voided', refunded: 'Refunded',
  open: 'Opened', close: 'Closed', discount: 'Discount' };
const LEDGER = { talabat_sale: 'Talabat sales', talabat_settle: 'Talabat payout', deposit: 'Deposit to bank', cash_out: 'Cash taken out', bank_out: 'Bank withdrawal' };
const FIELD = { catId: 'Category', soldOut: 'Sold out', nameAr: 'Arabic name', desc: 'Description', descAr: 'Arabic description', modGroups: 'Modifiers',
  vatRate: 'VAT rate', vatEnabled: 'VAT on', vatInclusive: 'Prices include VAT', bankOpening: 'Bank balance', bankFrom: 'Bank balance date', isDefault: 'Default' };
const MONEY = new Set(['price', 'bankOpening']);
const label = f => FIELD[f] || (f[0].toUpperCase() + f.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase());
const blank = v => v === undefined || v === null || v === '' || v === false || v === '[]';
const named = (list, id) => list?.find(x => x.id === id)?.name || id;
function val(f, v) {
  if (v === undefined || v === null || v === '' || v === '[]') return '—';
  if (MONEY.has(f) && typeof v === 'number') return fmt(v);
  if (f === 'role') return ROLE_LABEL[v] || v;
  if (f === 'catId') return named(S.menu.categories, v);
  if (f === 'modGroups') { try { return JSON.parse(v).map(id => named(S.menu.modGroups, id)).join(', ') || '—'; } catch { return v; } }
  return v === true ? 'yes' : v === false ? 'no' : String(v);
}

function changeText(a) {
  const shows = a.action === 'add' || a.action === 'restore'; // a restore's details are plain facts (counts), like an add
  const ch = (a.changes || []).filter(c => a.action === 'change' || !blank(shows ? c.to : c.from));
  const parts = ch.map(c => shows ? `${label(c.f)}: ${val(c.f, c.to)}` : a.action === 'remove' ? `${label(c.f)}: ${val(c.f, c.from)}`
    : c.f === 'PIN' ? 'PIN changed' : `${label(c.f)}: ${val(c.f, c.from)} → ${val(c.f, c.to)}`);
  return parts.length > 6 ? parts.slice(0, 6).join(' · ') + ` · +${parts.length - 6} more` : parts.join(' · ');
}

/** All activity between two timestamps as uniform rows, newest first. */
async function rows(from, to) {
  const out = [], inRange = t => t >= from && t <= to;
  for (const a of await activityBetween(from, to))
    out.push({ at: a.at, who: a.staff, action: a.action, what: `${ENTITY[a.entity] || a.entity} “${a.name}”`, detail: changeText(a), group: GROUP[a.entity] || 'settings' });
  for (const p of await allPurchases()) {
    if (inRange(p.createdAt)) out.push({ at: p.createdAt, who: p.staffName, action: 'add', what: `Purchase “${p.description || ''}”`, detail: fmt(p.amount), group: 'money' });
    if (p.voidAt && inRange(p.voidAt)) out.push({ at: p.voidAt, who: p.voidBy, action: 'void', what: `Purchase “${p.description || ''}”`, detail: `${fmt(p.amount)} — ${p.voidReason || ''}`, group: 'money' });
  }
  for (const x of await allLedger()) {
    const what = LEDGER[x.kind] || x.kind, amt = fmt(x.amount) + (x.fee ? ` (fee ${fmt(x.fee)})` : '') + (x.note ? ` — ${x.note}` : '');
    if (inRange(x.createdAt)) out.push({ at: x.createdAt, who: x.staffName, action: 'add', what, detail: amt, group: 'money' });
    if (x.voidAt && inRange(x.voidAt)) out.push({ at: x.voidAt, who: x.voidBy, action: 'void', what, detail: `${fmt(x.amount)} — ${x.voidReason || ''}`, group: 'money' });
  }
  for (const o of await allOrders()) {
    if (o.voidAt && inRange(o.voidAt)) out.push({ at: o.voidAt, who: o.voidBy, action: o.status === 'refunded' ? 'refunded' : 'void', what: `Order #${o.no}`, detail: `${fmt(o.total)} — ${o.voidReason || ''}`, group: 'money' });
    const t = o.paidAt || o.createdAt;
    if (o.discount?.by && o.discountAmt && inRange(t)) out.push({ at: t, who: o.discount.by, action: 'discount', what: `Order #${o.no}`, detail: fmt(o.discountAmt), group: 'money' });
  }
  for (const s of await allShifts()) {
    if (inRange(s.openedAt)) out.push({ at: s.openedAt, who: s.openedBy, action: 'open', what: 'Shift', detail: `Float ${fmt(s.float || 0)}`, group: 'money' });
    if (s.closedAt && inRange(s.closedAt)) out.push({ at: s.closedAt, who: s.closedBy, action: 'close', what: 'Shift', detail: `Counted ${fmt(s.counted || 0)}, expected ${fmt(s.expected || 0)}`, group: 'money' });
  }
  return out.sort((a, b) => b.at - a.at);
}

let f = { from: '', to: '', who: '', group: '', picked: false }, redraw = null;
onChange(k => { if (redraw && ['activity', 'orders', 'purchases', 'ledger', 'shifts', 'config'].includes(k)) redraw(); });

export function renderActivity(root) {
  // calendar days (the filter compares real times): the last 7 days unless dates were picked
  if (!f.picked) { f.to = dayKey(); f.from = dayKey(new Date(Date.now() - 6 * 864e5)); }
  root.innerHTML = `<div class="page"><div class="page-head"><h1>Activity</h1>
    <div class="filters">
      <input type="date" id="a-from" value="${f.from}" aria-label="From"> – <input type="date" id="a-to" value="${f.to}" aria-label="To">
      <select id="a-who" aria-label="Person"></select>
      <select id="a-group" aria-label="Type">${[['', 'Everything'], ['menu', 'Menu'], ['staff', 'Staff'], ['settings', 'Settings'], ['money', 'Money']]
        .map(([v, l]) => `<option value="${v}" ${f.group === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div></div>
    <div class="card"><div id="a-list"></div>
    <p class="muted small">Who added, changed or removed what. Kept on this device and, when connected, in the cloud log, where nobody can edit or delete it.</p></div></div>`;
  $('#a-from', root).onchange = e => { f.from = e.target.value || f.from; f.picked = true; draw(); };
  $('#a-to', root).onchange = e => { f.to = e.target.value || f.to; f.picked = true; draw(); };
  $('#a-who', root).onchange = e => { f.who = e.target.value; draw(); };
  $('#a-group', root).onchange = e => { f.group = e.target.value; draw(); };
  let pending = null;
  const draw = async () => {
    const list = $('#a-list', root); if (!list?.isConnected) { redraw = null; return; }
    const all = await rows(new Date(f.from + 'T00:00').getTime(), new Date(f.to + 'T23:59:59.999').getTime());
    const people = [...new Set(all.map(r => r.who).filter(Boolean))].sort();
    $('#a-who', root).innerHTML = `<option value="">Everyone</option>` + people.map(p => `<option ${p === f.who ? 'selected' : ''}>${esc(p)}</option>`).join('');
    const shown = all.filter(r => (!f.who || r.who === f.who) && (!f.group || r.group === f.group));
    list.innerHTML = shown.length ? `<table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What</th><th>Details</th></tr></thead><tbody>
      ${shown.slice(0, 500).map(r => `<tr><td class="nowrap">${fmtDateTime(r.at)}</td><td><b>${esc(r.who || '—')}</b></td>
        <td><span class="status a-${r.action}">${ACTION[r.action] || esc(r.action)}</span></td><td>${esc(r.what)}</td><td class="small">${esc(r.detail)}</td></tr>`).join('')}</tbody></table>
      ${shown.length > 500 ? `<p class="muted small">Showing the newest 500 of ${shown.length}. Narrow the dates to see more.</p>` : ''}`
      : '<p class="empty">Nothing recorded for these dates.</p>';
  };
  redraw = () => { clearTimeout(pending); pending = setTimeout(draw, 250); };
  draw();
}
