// Pure order maths, integer baisa only.

export const lineUnit = l => l.unit + l.mods.reduce((s, m) => s + m.price, 0);
export const lineTotal = l => lineUnit(l) * l.qty;

/**
 * @param order { lines, discount: {type:'pct'|'amt', value} | null }
 * @param vat { vatEnabled, vatRate, vatInclusive }
 */
export function totals(order, vat) {
  const subtotal = order.lines.reduce((s, l) => s + lineTotal(l), 0);
  let discount = 0;
  const d = order.discount;
  if (d && d.value > 0) {
    discount = d.type === 'pct' ? Math.round(subtotal * Math.min(d.value, 100) / 100) : Math.min(d.value, subtotal);
  }
  const net = subtotal - discount;
  let tax = 0, total = net;
  if (vat?.vatEnabled) {
    const r = Number(vat.vatRate) || 0;
    if (vat.vatInclusive) tax = Math.round(net * r / (100 + r));
    else { tax = Math.round(net * r / 100); total = net + tax; }
  }
  return { subtotal, discount, tax, total, items: order.lines.reduce((s, l) => s + l.qty, 0) };
}

/** Cash part of a paid order that stays in the drawer (after change). */
export function cashPart(o) {
  return (o.payments || []).filter(p => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
}
export function cardPart(o) {
  return (o.payments || []).filter(p => p.method === 'card').reduce((s, p) => s + p.amount, 0);
}
export function transferPart(o) {
  return (o.payments || []).filter(p => p.method === 'transfer').reduce((s, p) => s + p.amount, 0);
}

/** Summary used by Reports, Z-report and shift close. Only status 'paid' counts as sales. */
export function summarize(orders) {
  const paid = orders.filter(o => o.status === 'paid');
  const refunded = orders.filter(o => o.status === 'refunded');
  const voided = orders.filter(o => o.status === 'void');
  const sum = (arr, f) => arr.reduce((s, o) => s + f(o), 0);
  const items = new Map(), cats = new Map(), hours = new Array(24).fill(0);
  for (const o of paid) {
    hours[new Date(o.paidAt || o.createdAt).getHours()] += o.total;
    for (const l of o.lines) {
      const it = items.get(l.name) || { name: l.name, qty: 0, sales: 0 };
      it.qty += l.qty; it.sales += lineTotal(l); items.set(l.name, it);
      const c = cats.get(l.catName) || { name: l.catName, qty: 0, sales: 0 };
      c.qty += l.qty; c.sales += lineTotal(l); cats.set(l.catName, c);
    }
  }
  const total = sum(paid, o => o.total);
  return {
    orders: paid.length,
    gross: sum(paid, o => o.subtotal),
    discounts: sum(paid, o => o.discountAmt),
    tax: sum(paid, o => o.tax),
    total,
    average: paid.length ? Math.round(total / paid.length) : 0,
    cash: sum(paid, cashPart),
    card: sum(paid, cardPart),
    transfer: sum(paid, transferPart),
    refunds: sum(refunded, o => o.total), refundCount: refunded.length,
    voids: sum(voided, o => o.total), voidCount: voided.length,
    topItems: [...items.values()].sort((a, b) => b.qty - a.qty || b.sales - a.sales),
    categories: [...cats.values()].sort((a, b) => b.sales - a.sales),
    hours,
  };
}

// ---------------- money: drawer, bank, Talabat ----------------
// Ledger kinds: talabat_sale (day total), talabat_settle (payout received in bank + fee kept by Talabat),
// deposit (drawer → bank), cash_out (cash taken from drawer), bank_out (money taken from bank).
const DRAWER_OUT = ['deposit', 'cash_out'];
const sumBy = (arr, f = x => x.amount) => arr.reduce((s, x) => s + f(x), 0);

/** Cash that should be in the drawer for a shift. */
export function drawerCash(sh, orders, purchases, ledger) {
  const cashSales = sumBy(orders.filter(o => o.shiftId === sh.id && o.status === 'paid'), cashPart);
  const paidOut = sumBy(purchases.filter(p => p.shiftId === sh.id && p.status === 'active' && p.method === 'cash_drawer'));
  const moved = sumBy(ledger.filter(x => x.shiftId === sh.id && x.status === 'active' && DRAWER_OUT.includes(x.kind)));
  return { cashSales, paidOut, moved, expected: sh.float + cashSales - paidOut - moved };
}

export function balances({ orders, purchases, ledger, shift, settings, today }) {
  const act = ledger.filter(x => x.status === 'active'), from = settings.bankFrom || '';
  const since = x => !from || x.day >= from;
  const L = (kind, f, cond = () => true) => sumBy(act.filter(x => x.kind === kind && cond(x)), f);
  const paid = orders.filter(o => o.status === 'paid'), td = paid.filter(o => o.day === today);
  const bank = (settings.bankOpening || 0)
    + sumBy(paid.filter(since), o => cardPart(o) + transferPart(o)) + L('deposit', undefined, since) + L('talabat_settle', undefined, since)
    - sumBy(purchases.filter(p => p.status === 'active' && (p.method === 'bank' || p.method === 'card') && since(p))) - L('bank_out', undefined, since);
  return {
    today: { cash: sumBy(td, cashPart), card: sumBy(td, cardPart), transfer: sumBy(td, transferPart), talabat: L('talabat_sale', undefined, x => x.day === today) },
    drawer: shift ? drawerCash(shift, orders, purchases, ledger).expected : null,
    bank,
    talabatDue: L('talabat_sale') - L('talabat_settle', x => x.amount + (x.fee || 0)),
  };
}
