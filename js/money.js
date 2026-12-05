// Money bar on the Sell screen (today's takings by method + drawer / bank / Talabat balances)
// and the money moves behind it: Talabat daily sales, Talabat payouts, bank deposits and withdrawals.
import { S, requireAdmin } from './ctx.js';
import { fmt, esc, uid, bizDay, parseOMR } from './util.js';
import { balances } from './calc.js';
import { allOrders, allPurchases, allLedger, putLedger, onChange } from './store.js';
import { openModal, formDialog, confirmDialog, toast, h } from './ui.js';
import { loadShift } from './shift.js';

const KINDS = {
  talabat_sale: { label: 'Talabat sales', icon: '🛵', help: "Today's total from the Talabat tablet." },
  talabat_settle: { label: 'Talabat payout received', icon: '🏦', admin: true, help: 'Money Talabat paid into the bank.' },
  deposit: { label: 'Deposit cash to bank', icon: '⬆️', help: 'Cash taken from the drawer to the bank.' },
  cash_out: { label: 'Take cash from drawer', icon: '💵', admin: true, help: 'Cash taken out for the owner or other use.' },
  bank_out: { label: 'Withdraw from bank', icon: '➖', admin: true, help: 'Money taken out of the bank (not a purchase).' },
};

async function figures() {
  const [orders, purchases, ledger] = await Promise.all([allOrders(), allPurchases(), allLedger(), loadShift()]);
  return { ledger, b: balances({ orders, purchases, ledger, shift: S.shift, settings: S.settings, today: bizDay() }) };
}

export async function drawMoneyBar(el) {
  const { b } = await figures();
  if (!el.isConnected) return;
  const chip = (id, label, v, cls = '') => `<span class="mb-chip ${cls}" id="${id}"><small>${label}</small><b>${fmt(v)}</b></span>`;
  el.innerHTML = `<div class="mb-group" aria-label="Today's sales">
      ${chip('mb-cash', 'Cash', b.today.cash)}${chip('mb-card', 'Card', b.today.card)}${chip('mb-transfer', 'Transfer', b.today.transfer)}
      <button class="mb-chip mb-btn" id="mb-talabat" title="Enter today's Talabat sales"><small>Talabat</small><b>${b.today.talabat ? fmt(b.today.talabat) : '+ Enter'}</b></button></div>
    <div class="mb-group mb-bal" aria-label="Balances">
      ${b.drawer == null ? '<span class="mb-chip muted"><small>Drawer</small><b>No shift</b></span>' : chip('mb-drawer', 'In drawer', b.drawer, b.drawer < 0 ? 'neg' : '')}
      ${chip('mb-bank', 'Bank', b.bank, b.bank < 0 ? 'neg' : '')}${chip('mb-due', 'Talabat due', b.talabatDue)}
      <button class="btn small gold" id="mb-money">± Money</button></div>`;
  el.querySelector('#mb-talabat').onclick = () => entryForm('talabat_sale');
  el.querySelector('#mb-money').onclick = moneyMenu;
}

onChange(k => { if (['orders', 'purchases', 'ledger', 'shifts', 'config'].includes(k)) redraw(); });
document.addEventListener('shift', () => redraw());
let redrawT; // several changes in a row (sale + kitchen + sync) → one recalculation
function redraw() { clearTimeout(redrawT); redrawT = setTimeout(() => { const el = document.getElementById('money-bar'); if (el) drawMoneyBar(el); }, 250); }

async function moneyMenu() {
  const { ledger } = await figures();
  const recent = ledger.sort((a, b) => b.createdAt - a.createdAt).slice(0, 15);
  const body = h(`<div><div class="menu-list">${Object.entries(KINDS).map(([k, x]) => `<button data-k="${k}">${x.icon} ${x.label}${x.admin ? ' <small class="muted">(admin)</small>' : ''}</button>`).join('')}</div>
    <h3>Recent</h3>${recent.length ? `<table class="table"><tbody>${recent.map(x => `<tr data-id="${x.id}" class="${x.status === 'void' ? 'is-void' : ''}">
      <td>${esc(x.day)}</td><td>${esc(KINDS[x.kind]?.label || x.kind)}${x.fee ? ` <small class="muted">fee ${fmt(x.fee)}</small>` : ''}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
      <td class="num">${fmt(x.amount)}</td><td>${x.status === 'void' ? 'Void' : '<button class="btn small ghost danger" data-void="1">Void</button>'}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No money moves yet.</p>'}</div>`);
  const m = openModal({ title: 'Money', body, wide: true });
  body.onclick = async e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k) { m.close(); return entryForm(k); }
    if (e.target.closest('[data-void]')) { m.close(); voidEntry(ledger.find(x => x.id === e.target.closest('tr').dataset.id)); }
  };
}

async function entryForm(kind) {
  const K = KINDS[kind];
  let approver = null;
  if (K.admin && !(approver = await requireAdmin(`${K.label} needs an admin PIN`))) return;
  const settle = kind === 'talabat_settle';
  const v = await formDialog(K.label, [
    ...(kind === 'talabat_sale' || settle ? [{ name: 'day', label: settle ? 'Received on' : 'Sales day', type: 'date', value: bizDay() }] : []),
    { name: 'amount', label: settle ? 'Amount received in bank (OMR)' : 'Amount (OMR)', inputmode: 'decimal', placeholder: '0.000', required: true, help: K.help },
    ...(settle ? [{ name: 'fee', label: 'Commission / fees kept by Talabat (OMR)', inputmode: 'decimal', placeholder: '0.000' }] : []),
    { name: 'note', label: kind === 'cash_out' || kind === 'bank_out' ? 'Reason' : 'Note (optional)', required: kind === 'cash_out' || kind === 'bank_out' },
  ], 'Save', async x => {
    const a = parseOMR(x.amount), fee = x.fee ? parseOMR(x.fee) : 0;
    if (isNaN(a) || a <= 0) return 'Enter an amount like 12.500';
    if (isNaN(fee) || fee < 0) return 'Enter the fee like 1.250, or leave it empty';
    const { b } = await figures();
    if (kind === 'deposit' || kind === 'cash_out') {
      if (!S.shift) return 'Open a shift first — this cash comes from the drawer.';
      if (a > b.drawer) return `Only ${fmt(b.drawer)} should be in the drawer.`;
    }
    if (settle && a + fee > b.talabatDue) return `Talabat only owes ${fmt(b.talabatDue)}. Check the amount, or enter the missing Talabat sales first.`;
  });
  if (!v) return;
  const amount = parseOMR(v.amount), fee = v.fee ? parseOMR(v.fee) : 0, day = v.day || bizDay();
  const ledger = (await allLedger()).filter(x => x.status === 'active');
  if (kind === 'talabat_sale') {
    // one Talabat figure per day: a second entry replaces the first (admin), never adds to it
    const old = ledger.find(x => x.kind === 'talabat_sale' && x.day === day);
    if (old) {
      if (old.amount === amount) { toast(`Talabat sales for ${day} are already ${fmt(amount)}`); return; }
      if (!(await confirmDialog('Already entered', `Talabat sales for ${day} are ${fmt(old.amount)}. Replace with ${fmt(amount)}?`, 'Replace'))) return;
      const ok = await requireAdmin('Changing a saved figure needs an admin PIN'); if (!ok) return;
      await putLedger(Object.assign(old, { status: 'void', voidReason: `Replaced by ${fmt(amount)}`, voidBy: ok.name, voidAt: Date.now() }));
    }
  } else {
    const dup = ledger.find(x => x.kind === kind && x.amount === amount && Date.now() - x.createdAt < 10 * 60e3);
    if (dup && !(await confirmDialog('Possible duplicate', `${K.label} of ${fmt(amount)} was saved ${Math.max(1, Math.round((Date.now() - dup.createdAt) / 60e3))} min ago. Save another one?`, 'Save again'))) return;
  }
  await putLedger({ id: uid(), kind, day, amount, fee, note: v.note || '', shiftId: kind === 'deposit' || kind === 'cash_out' ? S.shift.id : null,
    staffName: S.user.name, approvedBy: approver?.name || null, createdAt: Date.now(), status: 'active' });
  toast(`${K.label}: ${fmt(amount)} saved`);
}

async function voidEntry(x) {
  const approver = await requireAdmin('Voiding needs an admin PIN'); if (!approver) return;
  const v = await formDialog(`Void ${KINDS[x.kind]?.label || x.kind}`, [{ name: 'reason', label: 'Reason', type: 'textarea', rows: 2, required: true }], `Void ${fmt(x.amount)}`);
  if (!v) return;
  await putLedger(Object.assign(x, { status: 'void', voidReason: v.reason, voidBy: approver.name, voidAt: Date.now() }));
  toast('Voided');
}
