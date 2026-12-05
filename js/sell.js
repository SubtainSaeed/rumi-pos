// Sell screen: catalogue, order ticket, modifiers, hold/recall, discount and payment.
import { S, requireAdmin } from './ctx.js';
import { fmt, esc, uid, bizDay, parseOMR, toOMRText, fmtTime, PAY_LABEL } from './util.js';
import { totals, lineTotal } from './calc.js';
import { putOrder, getOrder, allOrders, nextOrderNo, onChange } from './store.js';
import { $, $$, h, openModal, toast, confirmDialog, formDialog } from './ui.js';
import { receiptHtml, kitchenHtml, printHtml } from './print.js';
import { ensureShift } from './shift.js';
import { drawMoneyBar } from './money.js';

const DRAFT = 'rumi.draft';
const blankOrder = () => ({ id: null, no: null, lines: [], type: 'takeaway', table: '', customer: { name: '', phone: '', address: '' }, discount: null, createdAt: null });
let cart = loadDraft();
let activeCat = 'all', query = '';

function loadDraft() {
  try { return { ...blankOrder(), ...JSON.parse(localStorage.getItem(DRAFT) || 'null') }; } catch { return blankOrder(); }
}
function saveDraft() { localStorage.setItem(DRAFT, JSON.stringify(cart)); }
const lineKey = (itemId, mods, note) => [itemId, ...mods.map(m => m.id).sort(), note || ''].join('|');

export function renderSell(root) {
  root.innerHTML = `<div class="sell">
    <section class="catalog">
      <div class="money-bar" id="money-bar"></div>
      <div class="cat-top">
        <div class="search"><span aria-hidden="true">🔍</span><input id="search" type="search" placeholder="Search menu…" aria-label="Search menu" value="${esc(query)}"></div>
      </div>
      <nav class="cat-tabs" role="tablist"></nav>
      <div class="grid" id="grid"></div>
    </section>
    <aside class="ticket" id="ticket"></aside>
    <button class="btn primary mobile-cart" id="mobile-cart"></button>
  </div>`;
  $('#search', root).addEventListener('input', e => { query = e.target.value; drawGrid(); });
  $('#mobile-cart', root).addEventListener('click', () => $('#ticket').classList.toggle('open'));
  drawTabs(); drawGrid(); drawTicket(); drawMoneyBar($('#money-bar', root));
}

function drawTabs() {
  const el = $('.cat-tabs');
  const cats = [{ id: 'all', name: 'All', icon: '✨' }, ...S.menu.categories];
  el.innerHTML = cats.map(c => `<button role="tab" class="tab ${c.id === activeCat ? 'active' : ''}" data-cat="${c.id}" aria-selected="${c.id === activeCat}"><span aria-hidden="true">${esc(c.icon || '')}</span> ${esc(c.name)}</button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    activeCat = b.dataset.cat; drawTabs(); drawGrid();
  };
}

function drawGrid() {
  const q = query.trim().toLowerCase();
  const catMap = Object.fromEntries(S.menu.categories.map(c => [c.id, c]));
  const items = S.menu.items.filter(i => (activeCat === 'all' || i.catId === activeCat) && (!q || i.name.toLowerCase().includes(q) || (i.desc || '').toLowerCase().includes(q)));
  const grid = $('#grid');
  grid.innerHTML = items.length ? items.map(i => `<button class="tile ${i.soldOut ? 'soldout' : ''}" data-id="${i.id}" ${i.soldOut ? 'aria-disabled="true"' : ''}>
      <span class="tile-icon" aria-hidden="true">${esc(catMap[i.catId]?.icon || '🍽️')}</span>
      <span class="tile-name">${esc(i.name)}</span>
      ${i.desc ? `<span class="tile-desc">${esc(i.desc)}</span>` : ''}
      <span class="tile-price">${i.soldOut ? 'Sold out' : fmt(i.price)}</span>
    </button>`).join('') : '<p class="empty">No items match your search.</p>';
  grid.onclick = e => {
    const t = e.target.closest('.tile'); if (!t) return;
    const item = S.menu.items.find(i => i.id === t.dataset.id);
    if (item.soldOut) { toast(`${item.name} is sold out`, 'err'); return; }
    // one tap adds the item; the options window opens only when a choice is required (optional extras: tap the line)
    const required = (item.modGroups || []).some(id => S.menu.modGroups.find(g => g.id === id)?.min > 0);
    if (required) modifierDialog(item); else addLine(item, [], '', 1);
  };
}

function addLine(item, mods, note, qty) {
  const cat = S.menu.categories.find(c => c.id === item.catId);
  const key = lineKey(item.id, mods, note);
  const existing = cart.lines.find(l => l.key === key);
  if (existing) existing.qty += qty;
  else cart.lines.push({ key, itemId: item.id, name: item.name, catId: item.catId, catName: cat?.name || '', unit: item.price, mods, note, qty });
  saveDraft(); drawTicket();
  toast(`Added ${qty} × ${item.name}`);
}

/** Modifier picker for a new item, or for editing an existing line (pass line). */
function modifierDialog(item, line) {
  const groups = (item.modGroups || []).map(id => S.menu.modGroups.find(g => g.id === id)).filter(Boolean);
  const chosen = new Map(); // groupId -> Set(optionId)
  for (const g of groups) {
    const pre = line ? line.mods.filter(m => m.groupId === g.id).map(m => m.id) : (g.min > 0 ? [g.options[0]?.id] : []);
    chosen.set(g.id, new Set(pre.filter(Boolean)));
  }
  let qty = line?.qty || 1;
  const body = h(`<div class="mods">
    ${item.desc ? `<p class="muted">${esc(item.desc)}</p>` : ''}
    ${groups.map(g => `<fieldset class="mod-group" data-g="${g.id}">
      <legend>${esc(g.name)} ${g.min > 0 ? '<span class="req">Required</span>' : '<span class="opt">Optional</span>'}</legend>
      ${g.hint ? `<small class="muted">${esc(g.hint)}</small>` : ''}
      <div class="chips">${g.options.map(o => `<button type="button" class="chip" data-o="${o.id}">${esc(o.name)}${o.price ? ` <b>+${toOMRText(o.price)}</b>` : ''}</button>`).join('')}</div>
    </fieldset>`).join('')}
    <div class="field"><label for="mod-note">Note for the kitchen</label><input id="mod-note" maxlength="120" placeholder="e.g. no onions, extra crispy" value="${esc(line?.note || '')}"></div>
    <div class="qty-row"><span>Quantity</span><div class="stepper"><button type="button" class="step" data-d="-1" aria-label="Less">−</button><span class="qty">${qty}</span><button type="button" class="step" data-d="1" aria-label="More">+</button></div></div>
  </div>`);
  const sync = () => {
    for (const g of groups) $$(`[data-g="${g.id}"] .chip`, body).forEach(c => c.classList.toggle('on', chosen.get(g.id).has(c.dataset.o)));
    $('.qty', body).textContent = qty;
    const mods = currentMods();
    const unit = item.price + mods.reduce((s, m) => s + m.price, 0);
    const btn = $('.modal-foot .primary', m.el);
    if (btn) btn.textContent = `${line ? 'Update' : 'Add'} · ${fmt(unit * qty)}`;
  };
  const currentMods = () => groups.flatMap(g => g.options.filter(o => chosen.get(g.id).has(o.id)).map(o => ({ groupId: g.id, id: o.id, name: o.name, price: o.price })));
  body.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (chip) {
      const g = groups.find(x => x.id === chip.closest('[data-g]').dataset.g);
      const set = chosen.get(g.id), id = chip.dataset.o;
      if (set.has(id)) { if (g.min === 0 || set.size > g.min) set.delete(id); }
      else { if (g.max === 1) set.clear(); if (set.size < (g.max || 99)) set.add(id); }
      sync();
    }
    const st = e.target.closest('.step');
    if (st) { qty = Math.max(1, qty + Number(st.dataset.d)); sync(); }
  });
  const actions = [];
  if (line) actions.push({ label: 'Remove', cls: 'danger ghost', onClick: () => { cart.lines = cart.lines.filter(l => l !== line); saveDraft(); drawTicket(); } });
  actions.push({ label: 'Cancel', cls: 'ghost' });
  actions.push({
    label: 'Add', cls: 'primary', onClick: () => {
      for (const g of groups) if (chosen.get(g.id).size < g.min) { toast(`Please choose: ${g.name}`, 'err'); return false; }
      const mods = currentMods(), note = $('#mod-note', body).value.trim();
      if (line) cart.lines = cart.lines.filter(l => l !== line);
      addLine(item, mods, note, qty);
    },
  });
  const m = openModal({ title: item.name + ' · ' + fmt(item.price), body, actions, cls: 'mod-modal' });
  sync();
}

function editLine(line) {
  const item = S.menu.items.find(i => i.id === line.itemId) || { id: line.itemId, name: line.name, price: line.unit, modGroups: [], catId: line.catId };
  modifierDialog({ ...item, price: line.unit, modGroups: item.modGroups?.length ? item.modGroups : [] }, line);
}

async function drawTicket() {
  if (!$('#ticket')) return;
  // read storage first: everything below must use the cart as it is *after* the await
  const held = (await allOrders()).filter(o => o.status === 'held');
  const el = $('#ticket'); if (!el) return;
  const t = totals(cart, S.settings);
  el.innerHTML = `
    <div class="ticket-head">
      <h2>${cart.no ? `Order #${cart.no}` : 'New order'}</h2>
      <button class="btn small ghost" id="btn-held">Held <span class="badge">${held.length}</span></button>
    </div>
    <div class="seg" role="radiogroup" aria-label="Order type">
      ${[['dine', 'Dine-in'], ['takeaway', 'Takeaway'], ['delivery', 'Delivery']].map(([v, l]) => `<button role="radio" aria-checked="${cart.type === v}" class="${cart.type === v ? 'on' : ''}" data-type="${v}">${l}</button>`).join('')}
    </div>
    <div class="type-fields">
      ${cart.type === 'dine' ? `<input id="f-table" inputmode="numeric" placeholder="Table no." aria-label="Table number" value="${esc(cart.table)}">` : ''}
      ${cart.type !== 'dine' ? `<input id="f-cname" placeholder="Customer name${cart.type === 'takeaway' ? ' (optional)' : ''}" aria-label="Customer name" value="${esc(cart.customer.name)}">` : ''}
      ${cart.type === 'delivery' ? `<input id="f-cphone" inputmode="tel" placeholder="Phone" aria-label="Phone" value="${esc(cart.customer.phone)}">
        <input id="f-caddr" class="wide" placeholder="Delivery address" aria-label="Delivery address" value="${esc(cart.customer.address)}">` : ''}
    </div>
    <ul class="lines">${cart.lines.length ? cart.lines.map((l, i) => `<li class="line" data-i="${i}">
        <button class="line-main" data-act="edit"><span class="line-name">${esc(l.name)}</span>
          ${l.mods.map(m => `<span class="line-mod">+ ${esc(m.name)}</span>`).join('')}
          ${l.note ? `<span class="line-note">“${esc(l.note)}”</span>` : ''}</button>
        <div class="stepper sm"><button class="step" data-act="dec" aria-label="Less ${esc(l.name)}">−</button><span class="qty">${l.qty}</span><button class="step" data-act="inc" aria-label="More ${esc(l.name)}">+</button></div>
        <span class="line-total">${fmt(lineTotal(l))}</span>
      </li>`).join('') : '<li class="empty">Tap an item to start an order</li>'}</ul>
    <div class="sums">
      <div><span>Subtotal</span><span>${fmt(t.subtotal)}</span></div>
      ${t.discount ? `<div class="disc"><span>Discount${cart.discount.type === 'pct' ? ` (${cart.discount.value}%)` : ''}</span><span>-${fmt(t.discount)}</span></div>` : ''}
      ${S.settings.vatEnabled ? `<div><span>VAT ${S.settings.vatRate}%${S.settings.vatInclusive ? ' (incl.)' : ''}</span><span>${fmt(t.tax)}</span></div>` : ''}
      <div class="grand"><span>Total</span><span id="grand-total">${fmt(t.total)}</span></div>
    </div>
    <div class="ticket-actions">
      <button class="btn ghost" id="btn-hold">Hold</button>
      <button class="btn ghost" id="btn-disc">Discount</button>
      <button class="btn ghost danger" id="btn-clear">Clear</button>
    </div>
    <button class="btn pay" id="btn-pay" ${cart.lines.length ? '' : 'disabled'}>Pay ${fmt(t.total)}</button>`;
  const mc = $('#mobile-cart');
  if (mc) mc.textContent = `View order (${t.items}) · ${fmt(t.total)}`;

  $$('.seg [data-type]', el).forEach(b => b.addEventListener('click', () => { cart.type = b.dataset.type; saveDraft(); drawTicket(); }));
  const bind = (id, fn) => $(id, el)?.addEventListener('input', e => { fn(e.target.value); saveDraft(); });
  bind('#f-table', v => cart.table = v.trim());
  bind('#f-cname', v => cart.customer.name = v);
  bind('#f-cphone', v => cart.customer.phone = v);
  bind('#f-caddr', v => cart.customer.address = v);
  $('.lines', el).onclick = e => {
    const li = e.target.closest('.line'); const act = e.target.closest('[data-act]')?.dataset.act;
    if (!li || !act) return;
    const line = cart.lines[li.dataset.i];
    if (act === 'inc') line.qty++;
    if (act === 'dec') { line.qty--; if (line.qty < 1) cart.lines.splice(li.dataset.i, 1); }
    if (act === 'edit') return editLine(line);
    saveDraft(); drawTicket();
  };
  $('#btn-held', el).onclick = showHeld;
  $('#btn-hold', el).onclick = holdOrder;
  $('#btn-disc', el).onclick = discountDialog;
  $('#btn-clear', el).onclick = async () => {
    if (!cart.lines.length && !cart.id) return;
    if (await confirmDialog('Clear order?', cart.id ? 'This removes the items from the screen. The held copy stays in Held orders.' : 'All items in this order will be removed.', 'Clear', true)) {
      cart = blankOrder(); saveDraft(); drawTicket();
    }
  };
  $('#btn-pay', el).onclick = startPayment;
}

onChange(kind => { if (kind === 'orders' && S.view === 'sell') drawTicket(); });

async function holdOrder() {
  if (!cart.lines.length) { toast('Nothing to hold', 'err'); return; }
  const o = await persistDraft('held');
  toast(`Order #${o.no} held`);
  cart = blankOrder(); saveDraft(); drawTicket();
}

/** Save the current cart as an order record (keeps id/no if recalled). */
async function persistDraft(status) {
  const existing = cart.id ? await getOrder(cart.id) : null;
  const t = totals(cart, S.settings);
  const o = {
    ...(existing || {}),
    id: cart.id || uid(),
    no: cart.no || nextOrderNo(),
    day: existing?.day || bizDay(),
    createdAt: cart.createdAt || Date.now(),
    status,
    type: cart.type, table: cart.table, customer: { ...cart.customer },
    lines: cart.lines.map(l => ({ ...l, mods: l.mods.map(m => ({ ...m })) })),
    discount: cart.discount, subtotal: t.subtotal, discountAmt: t.discount, tax: t.tax, total: t.total,
    vatRate: S.settings.vatEnabled ? S.settings.vatRate : 0, vatInclusive: S.settings.vatInclusive,
    staffId: S.user.id, staffName: S.user.name, shiftId: S.shift?.id || null,
  };
  // the day/number belong to the moment the order is paid if it was held over midnight
  if (status === 'paid' && o.day !== bizDay()) { o.day = bizDay(); o.no = nextOrderNo(); }
  await putOrder(o);
  return o;
}

async function showHeld() {
  const held = (await allOrders()).filter(o => o.status === 'held').sort((a, b) => a.createdAt - b.createdAt);
  const body = h(`<div class="held-list">${held.length ? held.map(o => `<div class="held-row" data-id="${o.id}">
      <div><b>#${o.no}</b> · ${o.type === 'dine' ? 'Table ' + esc(o.table) : o.type === 'delivery' ? 'Delivery' : 'Takeaway'}${o.customer?.name ? ' · ' + esc(o.customer.name) : ''}
        <div class="muted small">${fmtTime(o.createdAt)} · ${o.lines.reduce((s, l) => s + l.qty, 0)} items · ${esc(o.staffName)}</div></div>
      <b>${fmt(o.total)}</b>
      <button class="btn small primary" data-act="recall">Recall</button>
    </div>`).join('') : '<p class="empty">No held orders.</p>'}</div>`);
  const m = openModal({ title: 'Held orders', body, wide: true });
  body.addEventListener('click', async e => {
    const id = e.target.closest('.held-row')?.dataset.id;
    if (e.target.closest('[data-act=recall]')) { m.close(); recallOrder(id); }
  });
}

export async function recallOrder(id) {
  const o = await getOrder(id);
  if (!o || o.status !== 'held') { toast('That order is no longer held', 'err'); return; }
  if (cart.lines.length && cart.id !== id) { await holdOrder(); }
  cart = { id: o.id, no: o.no, lines: o.lines, type: o.type, table: o.table || '', customer: { name: '', phone: '', address: '', ...o.customer }, discount: o.discount, createdAt: o.createdAt };
  saveDraft();
  S.view !== 'sell' ? document.dispatchEvent(new CustomEvent('nav', { detail: 'sell' })) : drawTicket();
  toast(`Order #${o.no} recalled`);
}

async function discountDialog() {
  if (!cart.lines.length) { toast('Add items first', 'err'); return; }
  const approver = await requireAdmin('Discounts need an admin PIN');
  if (!approver) return;
  const cur = cart.discount;
  const vals = await formDialog('Discount', [
    { name: 'type', label: 'Type', type: 'select', value: cur?.type || 'pct', options: [{ value: 'pct', label: 'Percent (%)' }, { value: 'amt', label: 'Amount (OMR)' }] },
    { name: 'value', label: 'Value (0 removes the discount)', value: cur ? (cur.type === 'pct' ? cur.value : toOMRText(cur.value)) : '', inputmode: 'decimal', placeholder: 'e.g. 10 or 0.500' },
  ], 'Apply', v => {
    if (v.type === 'pct') { const n = Number(v.value); if (!(n >= 0 && n <= 100)) return 'Percent must be 0–100.'; }
    else if (isNaN(parseOMR(v.value || '0'))) return 'Enter an amount like 0.500';
  });
  if (!vals) return;
  const value = vals.type === 'pct' ? Number(vals.value || 0) : parseOMR(vals.value || '0');
  cart.discount = value > 0 ? { type: vals.type, value, by: approver.name } : null;
  saveDraft(); drawTicket();
}

// ---------------- payment ----------------
async function startPayment() {
  if (!cart.lines.length) return;
  if (cart.type === 'dine' && !cart.table) { toast('Enter the table number', 'err'); $('#f-table')?.focus(); return; }
  if (cart.type === 'delivery' && (!cart.customer.name || !cart.customer.phone || !cart.customer.address)) { toast('Delivery needs name, phone and address', 'err'); return; }
  if (!(await ensureShift())) return;
  const t = totals(cart, S.settings);
  let mode = 'cash', entry = '';
  const body = h(`<div class="pay">
    <div class="pay-total"><span>Amount due</span><b id="pay-due">${fmt(t.total)}</b></div>
    <div class="seg pay-modes" role="radiogroup" aria-label="Payment method">
      <button data-m="cash" class="on">Cash</button><button data-m="card">Card</button><button data-m="transfer">Transfer</button><button data-m="split">Cash + Card</button>
    </div>
    <div class="pay-grid">
      <div class="pay-left">
        <div class="pay-display"><span class="lbl" id="entry-label">Cash received</span><span id="entry">OMR 0.000</span></div>
        <div class="quick">
          <button data-q="exact">Exact</button><button data-q="1">1</button><button data-q="5">5</button><button data-q="10">10</button><button data-q="20">20</button>
        </div>
        <div class="keys">${[7, 8, 9, 4, 5, 6, 1, 2, 3, '.', 0, '⌫'].map(k => `<button class="key" data-k="${k}">${k}</button>`).join('')}</div>
      </div>
      <div class="pay-right">
        <div class="pay-info" id="pay-info"></div>
        <button class="btn ghost block" id="pay-clear">Clear amount</button>
        <button class="btn pay block" id="pay-go">Complete</button>
      </div>
    </div>
  </div>`);
  const m = openModal({ title: `Payment · ${cart.no ? 'Order #' + cart.no : 'New order'}`, body, wide: true, cls: 'pay-modal' });
  const val = () => { const v = parseOMR(entry); return isNaN(v) ? 0 : v; };
  const draw = () => {
    $$('.pay-modes button', body).forEach(b => b.classList.toggle('on', b.dataset.m === mode));
    const noCash = mode === 'card' || mode === 'transfer';
    const left = $('.pay-left', body); left.hidden = noCash;
    $('#entry-label', body).textContent = mode === 'split' ? 'Cash part' : 'Cash received';
    $('#entry', body).textContent = fmt(val());
    const info = $('#pay-info', body), go = $('#pay-go', body);
    $('#pay-clear', body).hidden = noCash;
    if (mode === 'cash') {
      const change = val() - t.total;
      info.innerHTML = `<div class="pi"><span>Received</span><b>${fmt(val())}</b></div>
        <div class="pi big ${change >= 0 ? 'good' : 'bad'}"><span>${change >= 0 ? 'Change due' : 'Still due'}</span><b id="change-due">${fmt(Math.abs(change))}</b></div>`;
      go.disabled = val() < t.total; go.textContent = 'Complete cash payment';
    } else if (mode === 'card') {
      info.innerHTML = `<div class="pi big"><span>Charge to card</span><b>${fmt(t.total)}</b></div><p class="muted">Run the card on the terminal, then press Complete when it is approved.</p>`;
      go.disabled = false; go.textContent = 'Card approved — Complete';
    } else if (mode === 'transfer') {
      info.innerHTML = `<div class="pi big"><span>Bank transfer</span><b>${fmt(t.total)}</b></div><p class="muted">Check the transfer has arrived in the café bank account, then press Complete.</p>`;
      go.disabled = false; go.textContent = 'Transfer received — Complete';
    } else {
      const cash = Math.min(val(), t.total);
      info.innerHTML = `<div class="pi"><span>Cash</span><b>${fmt(cash)}</b></div><div class="pi big"><span>Card</span><b id="split-card">${fmt(t.total - cash)}</b></div>`;
      go.disabled = !(val() > 0 && val() < t.total); go.textContent = 'Complete split payment';
    }
  };
  body.addEventListener('click', e => {
    const mb = e.target.closest('[data-m]'); if (mb) { mode = mb.dataset.m; entry = ''; draw(); return; }
    const q = e.target.closest('[data-q]')?.dataset.q;
    if (q) { entry = toOMRText(q === 'exact' ? t.total : (val() + Number(q) * 1000)); draw(); return; }
    const k = e.target.closest('.key')?.dataset.k;
    if (k !== undefined) {
      if (k === '⌫') entry = entry.slice(0, -1);
      else if (k === '.') { if (!entry.includes('.')) entry = (entry || '0') + '.'; }
      else if (!(entry.includes('.') && entry.split('.')[1].length >= 3) && entry.length < 9) entry += k;
      draw();
    }
  });
  $('#pay-clear', body).onclick = () => { entry = ''; draw(); };
  $('#pay-go', body).onclick = async e => {
    if (e.currentTarget.dataset.busy) return; e.currentTarget.dataset.busy = '1'; // a double tap must not record the sale twice
    let payments, tendered = 0, change = 0;
    if (mode === 'cash') { tendered = val(); change = tendered - t.total; payments = [{ method: 'cash', amount: t.total }]; }
    else if (mode === 'card' || mode === 'transfer') payments = [{ method: mode, amount: t.total }];
    else { const cash = val(); payments = [{ method: 'cash', amount: cash }, { method: 'card', amount: t.total - cash }]; tendered = cash; }
    const o = await persistDraft('paid');
    Object.assign(o, { payments, tendered: mode === 'card' || mode === 'transfer' ? 0 : tendered, change, paidAt: Date.now(), kitchenStatus: o.kitchenStatus || 'new', shiftId: S.shift.id });
    await putOrder(o);
    m.close();
    cart = blankOrder(); saveDraft(); drawTicket();
    showComplete(o);
  };
  draw();
}

function showComplete(o) {
  const body = h(`<div class="done">
    <div class="done-top">
      <div class="done-check" aria-hidden="true">✓</div>
      <div><h3>Order #${o.no} paid</h3>${o.change ? `<p class="change-big">Change: <b>${fmt(o.change)}</b></p>` : `<p class="muted">${fmt(o.total)} · ${o.payments.map(p => PAY_LABEL[p.method] || p.method).join(' + ')}</p>`}</div>
    </div>
    <div class="receipt-preview">${receiptHtml(o, S.settings)}</div>
  </div>`);
  openModal({
    title: 'Payment complete', body, wide: true, cls: 'done-modal',
    actions: [
      { label: 'Kitchen ticket', cls: 'ghost', onClick: () => { printHtml(kitchenHtml(o)); return false; } },
      { label: 'Print receipt', cls: 'ghost', onClick: () => { printHtml(receiptHtml(o, S.settings)); return false; } },
      { label: 'New order', cls: 'primary' },
    ],
  });
}
