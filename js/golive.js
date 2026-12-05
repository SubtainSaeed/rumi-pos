// Go-live (Settings, admins): clear the test data on this till and load what the old till (Pralix) recorded this month.
import { PRALIX_HEADS, PRALIX_PURCHASES, PRALIX_ORDERS } from './pralix-2026-12.js';
import { getHeads, saveHeads, replaceRecords, addActivity } from './store.js';
import { fmt } from './util.js';

const KEY = 'rumi.goLive';
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+04:00`); // Muscat time
const to24 = t => { const [, h, m, ap] = t.match(/(\d+):(\d+) ([AP]M)/); return `${String(+h % 12 + (ap === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}`; };
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);

export const goLiveDone = () => +localStorage.getItem(KEY) || 0;
export const PRALIX_SUMMARY = {
  sales: PRALIX_ORDERS.length, salesTotal: sum(PRALIX_ORDERS, o => o.total),
  purchases: PRALIX_PURCHASES.length, purchasesTotal: sum(PRALIX_PURCHASES, p => p.amount), heads: PRALIX_HEADS.length,
};

export function pralixOrders() {
  return PRALIX_ORDERS.map(x => {
    const t = at(x.day, to24(x.time)), method = x.cash ? 'cash' : 'card';
    return { id: x.id, no: x.no, day: x.day, status: 'paid', source: 'import', type: 'takeaway', table: '', customer: {},
      lines: [{ itemId: 'pralix', name: `Pralix sale #${x.no}`, catId: 'import', catName: 'Imported', unit: x.total, qty: 1, mods: [], note: '' }],
      discount: null, subtotal: x.total, discountAmt: 0, tax: 0, total: x.total, vatRate: 0, vatInclusive: true,
      payments: [{ method, amount: x.total }], tendered: x.cash ? x.total : 0, change: 0,
      staffId: 'pralix', staffName: 'Pralix import', shiftId: null, createdAt: t, paidAt: t, kitchenStatus: 'served' };
  });
}
export function pralixPurchases() {
  return PRALIX_PURCHASES.map(p => ({ ...p, supplierId: null, shiftId: null, staffName: 'Pralix import', createdAt: at(p.day, '12:00'), status: 'active' }));
}

/** actor: the logged-in admin { id, name }. */
export async function goLive(actor) {
  const have = getHeads(), ids = new Set(have.map(h => h.id));
  saveHeads([...have, ...PRALIX_HEADS.filter(h => !ids.has(h.id)).map(h => ({ ...h }))]); // logged as "added purchase head" by the actor
  const removed = await replaceRecords({ orders: pralixOrders(), purchases: pralixPurchases() });
  const S = PRALIX_SUMMARY;
  await addActivity({ action: 'restore', entity: 'backup', name: 'Go-live: test data removed, Pralix 1–5 Dec loaded', staff: actor.name, staffId: actor.id, changes: [
    { f: 'Test orders removed', to: removed.orders }, { f: 'Test shifts removed', to: removed.shifts },
    { f: 'Test purchases removed', to: removed.purchases }, { f: 'Test money entries removed', to: removed.ledger },
    { f: 'Pralix sales loaded', to: `${S.sales} (${fmt(S.salesTotal)})` }, { f: 'Pralix purchases loaded', to: `${S.purchases} (${fmt(S.purchasesTotal)})` }] });
  localStorage.setItem(KEY, String(Date.now()));
  return removed;
}
