// Money bar on the Sell screen (today's cash / card takings + drawer and bank balances)
// and the money moves behind it: Talabat money received, bank deposits and withdrawals.
import { S, requireAdmin } from './ctx.js';
import { fmt, esc, uid, bizDay, parseOMR } from './util.js';
import { balances } from './calc.js';
import { allOrders, allPurchases, allLedger, putLedger, onChange } from './store.js';
import { openModal, formDialog, confirmDialog, toast, h } from './ui.js';
import { loadShift } from './shift.js';

const KINDS = {
  talabat_settle: { label: 'Talabat received', icon: '🛵', admin: true, help: 'The amount Talabat paid into the bank.' },
  deposit: { label: 'Deposit cash to bank', icon: '⬆️', help: 'Cash taken from the drawer to the bank.' },
  cash_out: { label: 'Take cash from drawer', icon: '💵', admin: true, help: 'Cash taken out for the owner or other use.' },
  bank_out: { label: 'Withdraw from bank', icon: '➖', admin: true, help: 'Money taken out of the bank (not a purchase).' },
};
const LABEL = k => KINDS[k]?.label || (k === 'talabat_sale' ? 'Talabat sales (old entry)' : k);

async function figures() {
  const [orders, purchases, ledger] = await Promise.all([allOrders(), allPurchases(), allLedger(), loadShift()]);
  return { ledger, b: balances({ orders, purchases, ledger, shift: S.shift, settings: S.settings, today: bizDay() }) };
}

export async function drawMoneyBar(el) {
  const { b } = await figures();
  if (!el.isConnected) return;
  const chip = (id, label, v, cls = '') => `<span class="mb-chip ${cls}" id="${id}"><small>${label}</small><b>${fmt(v)}</b></span>`;
  el.innerHTML = `<div class="mb-group" aria-label="Today's sales">
      ${chip('mb-cash', 'Cash', b.today.cash)}${chip('mb-card', 'Card', b.today.card)}</div>
    <div class="mb-group mb-bal" aria-label="Balances">
      ${b.drawer == null ? '<span class="mb-chip muted"><small>Drawer</small><b>No shift</b></span>' : chip('mb-drawer', 'In drawer', b.drawer, b.drawer < 0 ? 'neg' : '')}
      ${chip('mb-bank', 'Bank', b.bank, b.bank < 0 ? 'neg' : '')}
      <button class="btn small gold" id="mb-money">± Money</button></div>`;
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
      <td>${esc(x.day)}</td><td>${esc(LABEL(x.kind))}${x.fee ? ` <small class="muted">fee ${fmt(x.fee)}</small>` : ''}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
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
  const talabat = kind === 'talabat_settle', reason = kind === 'cash_out' || kind === 'bank_out';
  const v = await formDialog(K.label, [
    { name: 'amount', label: talabat ? 'Amount received (OMR)' : 'Amount (OMR)', inputmode: 'decimal', placeholder: '0.000', required: true, help: K.help },
    ...(talabat ? [] : [{ name: 'note', label: reason ? 'Reason' : 'Note (optional)', required: reason }]),
  ], 'Save', async x => {
    const a = parseOMR(x.amount);
    if (isNaN(a) || a <= 0) return 'Enter an amount like 12.500';
    const { b } = await figures();
    if (kind === 'deposit' || kind === 'cash_out') {
      if (!S.shift) return 'Open a shift first — this cash comes from the drawer.';
      if (a > b.drawer) return `Only ${fmt(b.drawer)} should be in the drawer.`;
    }
  });
  if (!v) return;
  const amount = parseOMR(v.amount), day = bizDay();
  const ledger = (await allLedger()).filter(x => x.status === 'active');
  const dup = ledger.find(x => x.kind === kind && x.amount === amount && Date.now() - x.createdAt < 10 * 60e3);
  if (dup && !(await confirmDialog('Possible duplicate', `${K.label} of ${fmt(amount)} was saved ${Math.max(1, Math.round((Date.now() - dup.createdAt) / 60e3))} min ago. Save another one?`, 'Save again'))) return;
  await putLedger({ id: uid(), kind, day, amount, fee: 0, note: v.note || '', shiftId: kind === 'deposit' || kind === 'cash_out' ? S.shift.id : null,
    staffName: S.user.name, approvedBy: approver?.name || null, createdAt: Date.now(), status: 'active' });
  toast(`${K.label}: ${fmt(amount)} saved`);
}

async function voidEntry(x) {
  const approver = await requireAdmin('Voiding needs an admin PIN'); if (!approver) return;
  const v = await formDialog(`Void ${LABEL(x.kind)}`, [{ name: 'reason', label: 'Reason', type: 'textarea', rows: 2, required: true }], `Void ${fmt(x.amount)}`);
  if (!v) return;
  await putLedger(Object.assign(x, { status: 'void', voidReason: v.reason, voidBy: approver.name, voidAt: Date.now() }));
  toast('Voided');
}
