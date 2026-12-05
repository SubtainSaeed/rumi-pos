// Shifts: open with a cash float, close with counted cash → expected vs counted.
import { S } from './ctx.js';
import { fmt, esc, uid, parseOMR, fmtDateTime, downloadFile, dayKey } from './util.js';
import { putShift, allShifts, openShift, allOrders, allPurchases, allLedger, exportBackup } from './store.js';
import { summarize, drawerCash } from './calc.js';
import { $, h, formDialog, toast, openModal, confirmDialog } from './ui.js';
import { zReportHtml, printHtml } from './print.js';

export async function loadShift() { S.shift = await openShift(); return S.shift; }

/** Makes sure a shift is open, offering to open one. Returns true when a shift is open. */
export async function ensureShift() {
  if (await loadShift()) return true;
  return openShiftDialog();
}

export async function openShiftDialog() {
  const v = await formDialog('Open shift', [
    { name: 'float', label: 'Opening cash float (OMR)', value: '', inputmode: 'decimal', placeholder: 'e.g. 20.000', help: 'Cash in the drawer before the first sale.' },
  ], 'Open shift', v => isNaN(parseOMR(v.float || '0')) ? 'Enter an amount like 20.000' : null);
  if (!v) return false;
  S.shift = await putShift({ id: uid(), status: 'open', openedAt: Date.now(), openedBy: S.user.name, float: parseOMR(v.float || '0') });
  toast('Shift opened');
  document.dispatchEvent(new CustomEvent('shift'));
  return true;
}

async function shiftFigures(sh) {
  const all = await allOrders(), orders = all.filter(o => o.shiftId === sh.id);
  return { orders, sum: summarize(orders), ...drawerCash(sh, orders, await allPurchases(), await allLedger()) };
}

export async function renderShift(root) {
  await loadShift();
  const history = (await allShifts()).filter(s => s.status === 'closed').sort((a, b) => b.closedAt - a.closedAt).slice(0, 30);
  let current = '';
  if (S.shift) {
    const f = await shiftFigures(S.shift);
    current = `<div class="card shift-card">
      <h2>Current shift</h2>
      <p class="muted">Opened ${fmtDateTime(S.shift.openedAt)} by ${esc(S.shift.openedBy)}</p>
      <div class="kpis">
        <div class="kpi"><span>Opening float</span><b>${fmt(S.shift.float)}</b></div>
        <div class="kpi"><span>Cash sales</span><b>${fmt(f.cashSales)}</b></div>
        <div class="kpi"><span>Paid out (purchases)</span><b id="shift-paidout">${fmt(f.paidOut)}</b></div>
        <div class="kpi"><span>Deposited / taken out</span><b id="shift-moved">${fmt(f.moved)}</b></div>
        <div class="kpi"><span>Card sales</span><b>${fmt(f.sum.card)}</b></div>
        <div class="kpi"><span>Transfer sales</span><b>${fmt(f.sum.transfer)}</b></div>
        <div class="kpi accent"><span>Expected cash in drawer</span><b id="shift-expected">${fmt(f.expected)}</b></div>
        <div class="kpi"><span>Orders</span><b>${f.sum.orders}</b></div>
        <div class="kpi"><span>Net sales</span><b>${fmt(f.sum.total)}</b></div>
      </div>
      <button class="btn primary" id="close-shift">Close shift…</button>
    </div>`;
  } else {
    current = `<div class="card shift-card"><h2>No open shift</h2><p class="muted">Open a shift with the starting cash float before taking payments.</p><button class="btn primary" id="open-shift">Open shift</button></div>`;
  }
  root.innerHTML = `<div class="page"><h1>Shift</h1>${current}
    <div class="card"><h2>Past shifts</h2>
      ${history.length ? `<table class="table"><thead><tr><th>Opened</th><th>Closed</th><th>By</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th><th></th></tr></thead><tbody>
        ${history.map(s => `<tr><td>${fmtDateTime(s.openedAt)}</td><td>${fmtDateTime(s.closedAt)}</td><td>${esc(s.closedBy)}</td><td class="num">${fmt(s.expected)}</td><td class="num">${fmt(s.counted)}</td>
          <td class="num ${s.diff < 0 ? 'neg' : s.diff > 0 ? 'pos' : ''}">${s.diff > 0 ? '+' : ''}${fmt(s.diff)}</td><td><button class="btn small ghost" data-z="${s.id}">Print</button></td></tr>`).join('')}
      </tbody></table>` : '<p class="empty">No closed shifts yet.</p>'}
    </div></div>`;
  $('#open-shift', root)?.addEventListener('click', async () => { if (await openShiftDialog()) renderShift(root); });
  $('#close-shift', root)?.addEventListener('click', () => closeShift(root));
  root.querySelector('table')?.addEventListener('click', async e => {
    const id = e.target.closest('[data-z]')?.dataset.z; if (!id) return;
    const sh = (await allShifts()).find(s => s.id === id);
    printShift(sh, (await shiftFigures(sh)).sum);
  });
}

function printShift(sh, sum) {
  const extra = `<div class="receipt"><hr>
    <div class="r-row"><span>Opening float</span><span>${fmt(sh.float)}</span></div>
    <div class="r-row"><span>Paid out (purchases)</span><span>${fmt(sh.paidOut || 0)}</span></div>
    ${sh.moved ? `<div class="r-row"><span>Deposited / taken out</span><span>${fmt(sh.moved)}</span></div>` : ''}
    <div class="r-row"><span>Expected cash</span><span>${fmt(sh.expected)}</span></div>
    <div class="r-row"><span>Counted cash</span><span>${fmt(sh.counted)}</span></div>
    <div class="r-row r-total"><span>DIFFERENCE</span><span>${sh.diff > 0 ? '+' : ''}${fmt(sh.diff)}</span></div></div>`;
  printHtml(zReportHtml(sum, S.settings, 'Shift report', `${fmtDateTime(sh.openedAt)} – ${fmtDateTime(sh.closedAt)}`, S.user.name) + extra);
}

async function closeShift(root) {
  const f = await shiftFigures(S.shift);
  const held = (await allOrders()).filter(o => o.status === 'held').length;
  if (held && !(await confirmDialog('Held orders open', `There ${held === 1 ? 'is 1 held order' : `are ${held} held orders`} not paid yet. Close the shift anyway?`, 'Continue'))) return;
  const v = await formDialog('Close shift', [
    { name: 'counted', label: 'Counted cash in drawer (OMR)', value: '', inputmode: 'decimal', placeholder: '0.000', help: 'Count all notes and coins, including the float.' },
  ], 'Close shift', v => (v.counted === '' || isNaN(parseOMR(v.counted))) ? 'Enter the counted cash, e.g. 45.300' : null);
  if (!v) return;
  const counted = parseOMR(v.counted);
  const sh = Object.assign(S.shift, { status: 'closed', closedAt: Date.now(), closedBy: S.user.name, counted, expected: f.expected, paidOut: f.paidOut, moved: f.moved, diff: counted - f.expected, summary: f.sum });
  await putShift(sh);
  S.shift = null;
  const body = h(`<div class="kpis">
    <div class="kpi"><span>Expected</span><b>${fmt(sh.expected)}</b></div>
    <div class="kpi"><span>Counted</span><b>${fmt(sh.counted)}</b></div>
    <div class="kpi ${sh.diff < 0 ? 'bad' : sh.diff > 0 ? 'good' : 'accent'}"><span>Difference</span><b id="shift-diff">${sh.diff > 0 ? '+' : ''}${fmt(sh.diff)}</b></div>
  </div><p class="muted">${sh.diff === 0 ? 'Drawer balanced. Well done!' : sh.diff < 0 ? 'Cash is short. Please recount and tell the manager.' : 'Cash is over. Please recount and tell the manager.'}</p>`);
  openModal({ title: 'Shift closed', body, actions: [
    { label: 'Print shift report', cls: 'ghost', onClick: () => { printShift(sh, f.sum); return false; } },
    { label: 'Download backup', cls: 'ghost', onClick: async () => { downloadFile(`rumi-pos-backup-${dayKey()}.json`, await exportBackup()); toast('Backup downloaded — move it to Google Drive'); return false; } },
    { label: 'Done', cls: 'primary' },
  ] });
  document.dispatchEvent(new CustomEvent('shift'));
  renderShift(root);
}
