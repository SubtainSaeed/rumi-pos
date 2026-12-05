// Reports: totals for a day or range, charts, Z report print and CSV export.
import { S } from './ctx.js';
import { fmt, esc, dayKey, bizDay, toOMRText, fmtDateTime, downloadFile } from './util.js';
import { ordersBetween, purchasesBetween, getHeads } from './store.js';
import { summarize, cashPart, cardPart, transferPart, lineTotal } from './calc.js';
import { $ } from './ui.js';
import { zReportHtml, printHtml } from './print.js';

let range = { from: bizDay(), to: bizDay() };

function preset(p) {
  const d = new Date(bizDay() + 'T12:00'); // business day, so 00:30 still counts as yesterday's service
  if (p === 'today') return { from: dayKey(d), to: dayKey(d) };
  if (p === 'yesterday') { d.setDate(d.getDate() - 1); return { from: dayKey(d), to: dayKey(d) }; }
  if (p === 'week') { const s = new Date(d); s.setDate(d.getDate() - 6); return { from: dayKey(s), to: dayKey(d) }; }
  if (p === 'month') return { from: dayKey(new Date(d.getFullYear(), d.getMonth(), 1)), to: dayKey(d) };
}

export async function renderReports(root) {
  root.innerHTML = `<div class="page"><div class="page-head"><h1>Reports</h1>
    <div class="filters">
      <div class="seg small">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', 'This month']].map(([v, l]) => `<button data-p="${v}">${l}</button>`).join('')}</div>
      <input type="date" id="r-from" value="${range.from}" aria-label="From"> – <input type="date" id="r-to" value="${range.to}" aria-label="To">
      <button class="btn small ghost" id="r-csv">Export CSV</button>
      <button class="btn small primary" id="r-z">Print Z report</button>
    </div></div><div id="r-body"></div></div>`;
  const sync = () => { $('#r-from', root).value = range.from; $('#r-to', root).value = range.to; draw(); };
  root.querySelector('.seg').onclick = e => { const p = e.target.closest('[data-p]')?.dataset.p; if (p) { range = preset(p); sync(); } };
  $('#r-from', root).onchange = e => { range.from = e.target.value || range.from; if (range.to < range.from) range.to = range.from; sync(); };
  $('#r-to', root).onchange = e => { range.to = e.target.value || range.to; if (range.to < range.from) range.from = range.to; sync(); };
  $('#r-z', root).onclick = async () => {
    const sum = summarize(await ordersBetween(range.from, range.to));
    printHtml(zReportHtml(sum, S.settings, range.from === range.to ? 'Z report (end of day)' : 'Sales report', rangeText(), S.user.name));
  };
  $('#r-csv', root).onclick = exportCsv;
  draw();
}

const rangeText = () => range.from === range.to ? range.from : `${range.from} to ${range.to}`;

async function draw() {
  const orders = await ordersBetween(range.from, range.to);
  const s = summarize(orders);
  const buys = (await purchasesBetween(range.from, range.to)).filter(p => p.status === 'active');
  const expenses = buys.reduce((t, p) => t + p.amount, 0), profit = s.total - expenses;
  const byHead = {}; buys.forEach(p => { byHead[p.headId] = (byHead[p.headId] || 0) + p.amount; });
  const heads = getHeads(), hn = id => heads.find(x => x.id === id)?.name || id;
  const maxCat = Math.max(1, ...s.categories.map(c => c.sales));
  const firstH = s.hours.findIndex(v => v > 0), lastH = 23 - [...s.hours].reverse().findIndex(v => v > 0);
  const hours = firstH < 0 ? [] : s.hours.map((v, hr) => ({ hr, v })).slice(Math.max(0, firstH - 1), Math.min(24, lastH + 2));
  const maxH = Math.max(1, ...hours.map(x => x.v));
  const pct = v => s.total ? Math.round(v * 100 / s.total) : 0, cashPct = pct(s.cash), cardPct = pct(s.card), trPct = s.total ? 100 - cashPct - cardPct : 0;
  $('#r-body').innerHTML = `
    <div class="kpis big">
      <div class="kpi accent"><span>Net sales</span><b id="r-total">${fmt(s.total)}</b></div>
      <div class="kpi"><span>Orders</span><b id="r-orders">${s.orders}</b></div>
      <div class="kpi"><span>Average ticket</span><b id="r-avg">${fmt(s.average)}</b></div>
      <div class="kpi"><span>Cash</span><b id="r-cash">${fmt(s.cash)}</b></div>
      <div class="kpi"><span>Card</span><b id="r-card">${fmt(s.card)}</b></div>
      <div class="kpi"><span>Transfer</span><b id="r-transfer">${fmt(s.transfer)}</b></div>
      <div class="kpi"><span>Discounts</span><b>${fmt(s.discounts)}</b></div>
      <div class="kpi"><span>Refunds (${s.refundCount})</span><b id="r-refunds">${fmt(s.refunds)}</b></div>
      <div class="kpi"><span>Voids (${s.voidCount})</span><b>${fmt(s.voids)}</b></div>
      <div class="kpi"><span>Purchases / expenses</span><b id="r-expenses">${fmt(expenses)}</b></div>
      <div class="kpi ${profit < 0 ? 'bad' : 'good'}"><span>Profit (sales − expenses)</span><b id="r-profit">${fmt(profit)}</b></div>
      ${s.tax ? `<div class="kpi"><span>VAT</span><b>${fmt(s.tax)}</b></div>` : ''}
    </div>
    <div class="report-grid">
      <div class="card"><h2>Payment methods</h2>
        ${s.total ? `<div class="split-bar" role="img" aria-label="Cash ${cashPct}%, card ${cardPct}%, transfer ${trPct}%"><span class="cash" style="width:${cashPct}%"></span><span class="cardp" style="width:${cardPct}%"></span><span class="trp" style="width:${trPct}%"></span></div>
        <div class="legend"><span><i class="cash"></i>Cash ${cashPct}% · ${fmt(s.cash)}</span><span><i class="cardp"></i>Card ${cardPct}% · ${fmt(s.card)}</span>${s.transfer ? `<span><i class="trp"></i>Transfer ${trPct}% · ${fmt(s.transfer)}</span>` : ''}</div>` : '<p class="empty">No sales yet.</p>'}
        <h2>Sales by category</h2>
        ${s.categories.length ? `<div class="bars">${s.categories.map(c => `<div class="bar-row"><span class="bl">${esc(c.name)}</span><span class="bt"><span style="width:${c.sales * 100 / maxCat}%"></span></span><span class="bv">${fmt(c.sales)}</span></div>`).join('')}</div><small class="muted">Before order discounts.</small>` : '<p class="empty">—</p>'}
      </div>
      <div class="card"><h2>Top items</h2>
        ${s.topItems.length ? `<table class="table" id="r-top"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Sales</th></tr></thead><tbody>
          ${s.topItems.slice(0, 10).map(i => `<tr><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${fmt(i.sales)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">—</p>'}
      </div>
      <div class="card span2"><h2>Expenses by head</h2>
        ${buys.length ? `<table class="table" id="r-heads"><tbody>${Object.entries(byHead).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(hn(k))}</td><td class="num">${fmt(v)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No purchases recorded.</p>'}
      </div>
      <div class="card span2"><h2>Sales by hour</h2>
        ${hours.length ? `<div class="hours">${hours.map(x => `<div class="hcol" title="${x.hr}:00 · ${fmt(x.v)}"><span class="hv">${x.v ? toOMRText(x.v) : ''}</span><span class="hb" style="height:${x.v * 100 / maxH}%"></span><span class="hl">${String(x.hr).padStart(2, '0')}</span></div>`).join('')}</div>` : '<p class="empty">—</p>'}
      </div>
    </div>`;
}

async function exportCsv() {
  const orders = (await ordersBetween(range.from, range.to)).sort((a, b) => a.createdAt - b.createdAt);
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['order_no', 'date', 'time', 'status', 'type', 'table', 'customer', 'staff', 'item', 'category', 'qty', 'modifiers', 'note', 'line_total_omr', 'order_subtotal_omr', 'order_discount_omr', 'order_vat_omr', 'order_total_omr', 'cash_omr', 'card_omr', 'transfer_omr', 'void_reason']];
  for (const o of orders) {
    const dt = fmtDateTime(o.paidAt || o.createdAt).split(' ');
    o.lines.forEach((l, i) => rows.push([o.no, o.day, dt.at(-1), o.status, o.type, o.table, o.customer?.name, o.staffName, l.name, l.catName, l.qty,
      l.mods.map(m => m.name).join('; '), l.note, toOMRText(lineTotal(l)),
      i === 0 ? toOMRText(o.subtotal) : '', i === 0 ? toOMRText(o.discountAmt) : '', i === 0 ? toOMRText(o.tax) : '', i === 0 ? toOMRText(o.total) : '',
      i === 0 ? toOMRText(cashPart(o)) : '', i === 0 ? toOMRText(cardPart(o)) : '', i === 0 ? toOMRText(transferPart(o)) : '', i === 0 ? o.voidReason : '']));
  }
  downloadFile(`rumi-sales-${range.from}_${range.to}.csv`, '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
}
