// QR (online) orders: the cashier accepts or rejects; accepted orders become held POS orders that go
// straight to the kitchen and are paid at the car with the normal Recall → Pay flow.
import { S } from './ctx.js';
import { fmt, esc, uid, dayKey } from './util.js';
import { putOrder, nextOrderNo } from './store.js';
import { totals } from './calc.js';
import { openModal, toast, formDialog } from './ui.js';
import { syncState, decideOnline, onSync, isConfigured } from './sync.js';

const lineKey = (itemId, mods, note) => [itemId, ...mods.map(m => m.id).sort(), note || ''].join('|');

/** Converts a server-priced QR order into a POS order (held, kitchen = new). */
export function toPosOrder(q, menu, settings, user) {
  const lines = q.lines.map(l => {
    const item = menu.items.find(i => i.id === l.itemId);
    const cat = menu.categories.find(c => c.id === (item?.catId || l.catId));
    const mods = (l.mods || []).map(m => ({ groupId: m.groupId, id: m.id, name: m.name, price: m.price }));
    return { key: lineKey(l.itemId, mods, l.note), itemId: l.itemId, name: l.name, catId: item?.catId || l.catId, catName: cat?.name || '',
      unit: l.unit, mods, note: l.note || '', qty: l.qty };
  });
  const cart = { lines, discount: null };
  const t = totals(cart, settings);
  return {
    id: uid(), no: nextOrderNo(), day: dayKey(), createdAt: Date.now(), status: 'held', source: 'online', onlineOrderId: q.id, onlineCode: q.code,
    type: 'takeaway', table: '', customer: { name: `${q.first_name} ${q.last_name}`, phone: q.phone, carPlate: q.car_plate, address: '' },
    lines, discount: null, subtotal: t.subtotal, discountAmt: t.discount, tax: t.tax, total: t.total,
    vatRate: settings.vatEnabled ? settings.vatRate : 0, vatInclusive: settings.vatInclusive,
    staffId: user.id, staffName: user.name, shiftId: S.shift?.id || null, kitchenStatus: 'new', kitchenAt: { new: Date.now() },
  };
}

export function drawOnlineBadge() {
  const b = document.getElementById('online-btn'); if (!b) return;
  b.hidden = !isConfigured() || S.user?.role === 'kitchen';
  const n = syncState.online.length;
  b.querySelector('b').textContent = n;
  b.classList.toggle('ring', n > 0);
}

export function showOnlineOrders() {
  const list = syncState.online;
  const body = list.length ? list.map(q => `<div class="online-row" data-id="${q.id}">
      <div class="or-head"><b>QR #${q.code}</b> · ${esc(q.first_name)} ${esc(q.last_name)} · <span dir="ltr">${esc(q.phone || '')}</span> · 🚗 <b>${esc(q.car_plate || '')}</b>
        <span class="muted small">${new Date(q.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
      <ul>${q.lines.map(l => `<li>${l.qty}× ${esc(l.name)}${l.mods.map(m => ` <span class="muted">+ ${esc(m.name)}</span>`).join('')}${l.note ? ` <i>(${esc(l.note)})</i>` : ''}</li>`).join('')}</ul>
      ${q.note ? `<p class="knote">⚠ ${esc(q.note)}</p>` : ''}
      <div class="or-foot"><b>${fmt(q.total)}</b><span><button class="btn small ghost danger" data-act="reject">Reject</button> <button class="btn small primary" data-act="accept">Accept → kitchen</button></span></div>
    </div>`).join('') : '<p class="empty">No QR orders waiting.</p>';
  const m = openModal({ title: `QR orders waiting (${list.length})`, body, wide: true, actions: [{ label: 'Close', cls: 'ghost' }] });
  m.el.addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
    const row = e.target.closest('.online-row'), q = syncState.online.find(x => x.id === row.dataset.id);
    e.target.disabled = true;
    try {
      if (act === 'accept') {
        await decideOnline(q.id, true, S.user.name);
        const o = await putOrder(toPosOrder(q, S.menu, S.settings, S.user));
        toast(`QR #${q.code} accepted → order #${o.no} sent to kitchen. Take payment at the car (Held orders → Recall).`);
      } else {
        const v = await formDialog('Reject QR order', [{ name: 'reason', label: 'Reason (shown to staff only)', value: 'Item not available', required: true }], 'Reject');
        if (!v) { e.target.disabled = false; return; }
        await decideOnline(q.id, false, S.user.name, v.reason);
        toast(`QR #${q.code} rejected`);
      }
      row.remove();
    } catch (err) { toast(err.message || 'Could not reach the server', 'err'); e.target.disabled = false; }
  });
}

onSync(drawOnlineBadge);
