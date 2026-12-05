// Admin: menu manager and settings (café info, VAT, staff, backup, reset).
import { S, reloadConfig, isSuper, ADMIN_ROLES, checkPin } from './ctx.js';
import { currentBalances } from './money.js';
import { fmt, esc, uid, slug, parseOMR, toOMRText, hashPin, verifyPinHash, downloadFile, dayKey, bizDay, fmtDateTime, ROLE_LABEL } from './util.js';
import { saveMenu, saveSettings, getStaff, saveStaff, exportBackup, importBackup, lastBackupAt, isStorageProtected } from './store.js';
import { $, $$, h, toast, formDialog, confirmDialog, openModal, pinPrompt, fieldHtml } from './ui.js';
import { connect, disconnect, syncNow, syncState, isConfigured, rejectedList, onSync } from './sync.js';
import { getCloud, allOrders, allShifts, allPurchases, allLedger } from './store.js';
import { goLive, goLiveDone, PRALIX_SUMMARY } from './golive.js';

let tab = 'items', catFilter = 'all';

// ---------------- staff permissions ----------------
// Once a Super admin exists, only a Super admin can add, change or remove admin accounts.
// Admins still manage cashiers and kitchen staff and can rename themselves / change their own PIN.
const hasSuper = all => all.some(x => x.role === 'super');
function mayManage(all, target, newRole) {
  if (isSuper() || !hasSuper(all)) return true;
  if (target && target.id === S.user.id && (!newRole || newRole === target.role)) return true;
  return !ADMIN_ROLES.includes(target?.role) && !ADMIN_ROLES.includes(newRole);
}
/** Refuses changes that would leave the café without a super admin (or without any admin). */
function keepsAdmins(all, target, newRole) {
  const left = all.map(x => x === target ? { ...x, role: newRole } : x).filter(x => x.role);
  if (hasSuper(all) && !hasSuper(left)) { toast('Keep at least one super admin', 'err'); return false; }
  if (!left.some(x => ADMIN_ROLES.includes(x.role))) { toast('Keep at least one admin', 'err'); return false; }
  return true;
}

// ---------------- menu manager ----------------
export function renderMenu(root) {
  const m = S.menu;
  const catName = id => m.categories.find(c => c.id === id)?.name || '—';
  const groupNames = ids => (ids || []).map(id => m.modGroups.find(g => g.id === id)?.name).filter(Boolean).join(', ') || '—';
  let content = '';
  if (tab === 'items') {
    const items = m.items.filter(i => catFilter === 'all' || i.catId === catFilter);
    content = `<div class="toolbar"><select id="m-cat" aria-label="Filter by category"><option value="all">All categories</option>${m.categories.map(c => `<option value="${c.id}" ${c.id === catFilter ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="btn primary" id="m-add">+ Add item</button></div>
      <table class="table"><thead><tr><th>Item</th><th>Category</th><th class="num">Price</th><th>Modifiers</th><th>Available</th><th></th></tr></thead><tbody>
      ${items.map(i => `<tr data-id="${i.id}"><td><b>${esc(i.name)}</b>${i.desc ? `<div class="muted small">${esc(i.desc)}</div>` : ''}</td><td>${esc(catName(i.catId))}</td><td class="num">${fmt(i.price)}</td><td class="small">${esc(groupNames(i.modGroups))}</td>
        <td><label class="switch"><input type="checkbox" data-act="avail" ${i.soldOut ? '' : 'checked'} aria-label="${esc(i.name)} available"><span></span></label>${i.soldOut ? ' <span class="status s-void">Sold out</span>' : ''}</td>
        <td class="right"><button class="btn small ghost" data-act="edit">Edit</button> <button class="btn small ghost danger" data-act="del">Delete</button></td></tr>`).join('')}
      </tbody></table>`;
  } else if (tab === 'cats') {
    content = `<div class="toolbar"><span class="muted">Order here = order of the tabs on the sell screen.</span><button class="btn primary" id="c-add">+ Add category</button></div>
      <table class="table"><thead><tr><th>Icon</th><th>Name</th><th class="num">Items</th><th></th></tr></thead><tbody>
      ${m.categories.map((c, i) => `<tr data-id="${c.id}"><td class="emoji">${esc(c.icon || '')}</td><td><b>${esc(c.name)}</b></td><td class="num">${m.items.filter(x => x.catId === c.id).length}</td>
        <td class="right"><button class="btn small ghost" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button> <button class="btn small ghost" data-act="down" ${i === m.categories.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        <button class="btn small ghost" data-act="edit">Edit</button> <button class="btn small ghost danger" data-act="del">Delete</button></td></tr>`).join('')}
      </tbody></table>`;
  } else {
    content = `<div class="toolbar"><span class="muted">Modifier groups are attached to items in the item editor.</span><button class="btn primary" id="g-add">+ Add modifier group</button></div>
      <table class="table"><thead><tr><th>Group</th><th>Rule</th><th>Options</th><th class="num">Used by</th><th></th></tr></thead><tbody>
      ${m.modGroups.map(g => `<tr data-id="${g.id}"><td><b>${esc(g.name)}</b>${g.hint ? `<div class="muted small">${esc(g.hint)}</div>` : ''}</td><td>${g.min ? 'Required' : 'Optional'}, ${g.max === 1 ? 'pick one' : 'pick any'}</td>
        <td class="small">${g.options.map(o => esc(o.name) + (o.price ? ` (+${toOMRText(o.price)})` : '')).join(', ')}</td><td class="num">${m.items.filter(i => i.modGroups?.includes(g.id)).length}</td>
        <td class="right"><button class="btn small ghost" data-act="edit">Edit</button> <button class="btn small ghost danger" data-act="del">Delete</button></td></tr>`).join('')}
      </tbody></table>`;
  }
  root.innerHTML = `<div class="page"><div class="page-head"><h1>Menu</h1>
    <div class="seg">${[['items', 'Items'], ['cats', 'Categories'], ['groups', 'Modifiers']].map(([v, l]) => `<button data-tab="${v}" class="${tab === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="card">${content}</div></div>`;
  root.querySelector('.seg').onclick = e => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) { tab = t; renderMenu(root); } };
  const save = () => { saveMenu(S.menu); reloadConfig(); renderMenu(root); };
  $('#m-cat', root)?.addEventListener('change', e => { catFilter = e.target.value; renderMenu(root); });
  $('#m-add', root)?.addEventListener('click', () => itemForm(null, save));
  $('#c-add', root)?.addEventListener('click', () => catForm(null, save));
  $('#g-add', root)?.addEventListener('click', () => groupForm(null, save));
  root.querySelector('tbody')?.addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act, id = e.target.closest('tr')?.dataset.id;
    if (!act || act === 'avail') return;
    if (tab === 'items') {
      const it = m.items.find(i => i.id === id);
      if (act === 'edit') itemForm(it, save);
      if (act === 'del' && await confirmDialog('Delete item?', `Delete “${it.name}” from the menu? Past orders keep their history.`, 'Delete', true)) { m.items = m.items.filter(i => i !== it); save(); }
    } else if (tab === 'cats') {
      const i = m.categories.findIndex(c => c.id === id), c = m.categories[i];
      if (act === 'up' || act === 'down') { const j = i + (act === 'up' ? -1 : 1); [m.categories[i], m.categories[j]] = [m.categories[j], m.categories[i]]; save(); }
      if (act === 'edit') catForm(c, save);
      if (act === 'del') {
        if (m.items.some(x => x.catId === id)) { toast('Move or delete the items in this category first', 'err'); return; }
        if (await confirmDialog('Delete category?', `Delete “${c.name}”?`, 'Delete', true)) { m.categories.splice(i, 1); save(); }
      }
    } else {
      const g = m.modGroups.find(x => x.id === id);
      if (act === 'edit') groupForm(g, save);
      if (act === 'del' && await confirmDialog('Delete modifier group?', `Delete “${g.name}”? It will be removed from all items.`, 'Delete', true)) {
        m.modGroups = m.modGroups.filter(x => x !== g);
        m.items.forEach(i => i.modGroups = (i.modGroups || []).filter(x => x !== id));
        save();
      }
    }
  });
  root.querySelector('tbody')?.addEventListener('change', e => {
    if (e.target.dataset.act !== 'avail') return;
    const it = m.items.find(i => i.id === e.target.closest('tr').dataset.id);
    it.soldOut = !e.target.checked; save();
    toast(`${it.name} is ${it.soldOut ? 'sold out' : 'available again'}`);
  });
}

function uniqueId(base, list) { let id = slug(base), n = 2; while (list.some(x => x.id === id)) id = slug(base) + '-' + n++; return id; }

function itemForm(it, save) {
  const m = S.menu;
  const body = h(`<form class="form">
    ${fieldHtml({ name: 'name', label: 'Name', value: it?.name })}
    <div class="row2">${fieldHtml({ name: 'catId', label: 'Category', type: 'select', value: it?.catId || (catFilter !== 'all' ? catFilter : m.categories[0]?.id), options: m.categories.map(c => ({ value: c.id, label: c.name })) })}
    ${fieldHtml({ name: 'price', label: 'Price (OMR)', value: it ? toOMRText(it.price) : '', inputmode: 'decimal', placeholder: '1.500' })}</div>
    ${fieldHtml({ name: 'desc', label: 'Description (optional)', type: 'textarea', rows: 2, value: it?.desc })}
    <fieldset class="field"><legend>Modifier groups</legend>${m.modGroups.map(g => `<label class="check"><input type="checkbox" name="g" value="${g.id}" ${it?.modGroups?.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('') || '<span class="muted">None yet</span>'}</fieldset>
    <label class="check"><input type="checkbox" name="soldOut" ${it?.soldOut ? 'checked' : ''}> Sold out</label>
    <p class="form-error" hidden></p></form>`);
  openModal({
    title: it ? 'Edit item' : 'Add item', body, actions: [{ label: 'Cancel', cls: 'ghost' }, {
      label: 'Save', cls: 'primary', onClick: () => {
        const f = body.elements, price = parseOMR(f.price.value), name = f.name.value.trim();
        const err = !name ? 'Name is required.' : (isNaN(price) ? 'Enter a price like 1.500' : '');
        if (err) { const p = $('.form-error', body); p.textContent = err; p.hidden = false; return false; }
        const data = { name, catId: f.catId.value, price, desc: f.desc.value.trim(), soldOut: f.soldOut.checked, modGroups: $$('input[name=g]:checked', body).map(x => x.value) };
        if (it) Object.assign(it, data); else m.items.push({ id: uniqueId(name, m.items), ...data });
        save(); toast('Menu saved');
      },
    }],
  });
}

async function catForm(c, save) {
  const v = await formDialog(c ? 'Edit category' : 'Add category', [
    { name: 'name', label: 'Name', value: c?.name, required: true },
    { name: 'icon', label: 'Icon (an emoji)', value: c?.icon || '🍽️' },
  ]);
  if (!v) return;
  if (c) Object.assign(c, v); else S.menu.categories.push({ id: uniqueId(v.name, S.menu.categories), ...v });
  save();
}

async function groupForm(g, save) {
  const v = await formDialog(g ? 'Edit modifier group' : 'Add modifier group', [
    { name: 'name', label: 'Group name', value: g?.name, required: true, placeholder: 'e.g. Choose your sauce' },
    { name: 'hint', label: 'Hint (optional)', value: g?.hint },
    { name: 'rule', label: 'Rule', type: 'select', value: g ? `${g.min ? 1 : 0}-${g.max === 1 ? 1 : 0}` : '0-1', options: [
      { value: '1-1', label: 'Required — pick exactly one' }, { value: '0-1', label: 'Optional — pick at most one' }, { value: '0-0', label: 'Optional — pick any' }] },
    { name: 'options', label: 'Options, one per line: Name | extra price', type: 'textarea', rows: 6, required: true,
      value: g?.options.map(o => `${o.name} | ${toOMRText(o.price)}`).join('\n'), placeholder: 'Cheese | 0.200\nNo onions | 0' },
  ], 'Save', v => {
    for (const line of v.options.split('\n').filter(x => x.trim())) {
      const p = line.split('|')[1]?.trim();
      if (p && isNaN(parseOMR(p))) return `Bad price on line: “${line}”`;
    }
  });
  if (!v) return;
  const [min, max] = v.rule.split('-').map(Number);
  const options = v.options.split('\n').filter(x => x.trim()).map((line, i) => {
    const [name, p] = line.split('|').map(x => x.trim());
    const old = g?.options.find(o => o.name === name);
    return { id: old?.id || (g?.id || 'g') + '-' + slug(name) + '-' + i, name, price: p ? parseOMR(p) : 0 };
  });
  const data = { name: v.name, hint: v.hint, min, max, options };
  if (g) Object.assign(g, data); else S.menu.modGroups.push({ id: uniqueId(v.name, S.menu.modGroups), ...data });
  save();
}

// ---------------- settings ----------------
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function renderSettings(root) {
  const s = S.settings, staff = getStaff();
  root.innerHTML = `<div class="page"><h1>Settings</h1>
    <div class="settings-grid">
    <div class="card" id="bal-card"><h2>Cash &amp; bank balance</h2>
      <p class="muted">Hidden from the till screen because other staff use the tablet.</p>
      <div id="bal-body"><button class="btn primary" id="bal-show">Show balances (PIN)</button></div></div>
    <form class="card form" id="cafe-form"><h2>Café &amp; receipt</h2>
      ${fieldHtml({ name: 'cafeName', label: 'Café name', value: s.cafeName })}
      ${fieldHtml({ name: 'address', label: 'Address', value: s.address })}
      <div class="row2">${fieldHtml({ name: 'phone', label: 'Orders phone', value: s.phone })}${fieldHtml({ name: 'instagram', label: 'Instagram', value: s.instagram })}</div>
      ${fieldHtml({ name: 'receiptFooter', label: 'Receipt footer', type: 'textarea', rows: 3, value: s.receiptFooter })}
      <p class="muted small">The QR code on receipts opens the Google review page: ${esc(s.reviewUrl)}</p>
      <button class="btn primary">Save café info</button></form>
    <form class="card form" id="vat-form"><h2>VAT</h2>
      ${fieldHtml({ name: 'vatEnabled', label: 'Charge VAT', type: 'checkbox', value: s.vatEnabled })}
      <div class="row2">${fieldHtml({ name: 'vatRate', label: 'VAT rate %', value: s.vatRate, inputmode: 'decimal', help: 'Oman VAT is 5%' })}${fieldHtml({ name: 'vatNumber', label: 'VAT number (optional)', value: s.vatNumber })}</div>
      ${fieldHtml({ name: 'vatInclusive', label: 'Menu prices include VAT', type: 'checkbox', value: s.vatInclusive })}
      <p class="muted small">Included: the menu price stays the same and the VAT part is shown on the receipt. Not included: VAT is added on top.</p>
      <button class="btn primary">Save VAT</button></form>
    <form class="card form" id="hours-form"><h2>Opening hours</h2>
      <table class="table hours-tbl"><tbody>${DAYS.map((d, i) => `<tr><td>${d}</td>
        <td><input type="time" name="o${i}" value="${esc(s.hours[i][0])}" aria-label="${d} opens"></td><td>–</td>
        <td><input type="time" name="c${i}" value="${esc(s.hours[i][1])}" aria-label="${d} closes"></td></tr>`).join('')}</tbody></table>
      <p class="muted small">A closing time earlier than the opening time means after midnight. Sales until 2 hours after the latest closing count for the day the shift started.</p>
      <button class="btn primary">Save hours</button></form>
    <form class="card form" id="bank-form"><h2>Bank balance</h2>
      <div class="row2">${fieldHtml({ name: 'bankOpening', label: 'Bank balance (OMR)', value: toOMRText(s.bankOpening || 0), inputmode: 'decimal' })}${fieldHtml({ name: 'bankFrom', label: 'On date', type: 'date', value: s.bankFrom || bizDay() })}</div>
      <p class="muted small">From this day on, card and transfer sales, cash deposits and Talabat payouts are added; bank-paid purchases and bank withdrawals are taken off.</p>
      <button class="btn primary">Save bank balance</button></form>
    <div class="card"><h2>Staff &amp; PINs</h2>
      <table class="table"><thead><tr><th>Name</th><th>Role</th><th></th></tr></thead><tbody id="staff-rows">
        ${staff.map(st => `<tr data-id="${st.id}"><td><b>${esc(st.name)}</b>${st.id === S.user.id ? ' <span class="muted small">(you)</span>' : ''}</td><td>${ROLE_LABEL[st.role] || 'Cashier'}</td>
          <td class="right">${mayManage(staff, st) ? `<button class="btn small ghost" data-act="edit">Edit</button> <button class="btn small ghost" data-act="pin">Reset PIN</button>${st.id === S.user.id ? '' : ' <button class="btn small ghost danger" data-act="del">Delete</button>'}` : '<span class="muted small">Super admin only</span>'}</td></tr>`).join('')}
      </tbody></table>
      <button class="btn primary" id="staff-add">+ Add staff</button></div>
    <div class="card"><h2>Cloud sync</h2>
      <p class="muted">Sends finished orders, purchases and shifts to the café's private Supabase database. The till keeps working offline and catches up when the internet is back.</p>
      <p id="sy-status" class="small"></p>
      <div class="btn-row" id="sy-btns"></div></div>
    <div class="card"><h2>Backup &amp; data</h2>
      <p class="muted">All data lives on this device. Download a backup every day and keep it safe (e.g. on Google Drive).</p>
      <p id="bk-status" class="small"></p>
      <div class="btn-row"><button class="btn primary" id="bk-export">Download backup</button>
      <label class="btn ghost">Restore backup…<input type="file" id="bk-import" accept="application/json,.json" hidden></label></div></div>
    <div class="card" id="golive-card"><h2>Start live use</h2>
      ${goLiveDone() ? `<p class="ok-text">Done on ${fmtDateTime(goLiveDone())}: test data removed and the Pralix data for 1–5 December loaded.</p>` : `
      <p class="muted">Removes every test sale (voided ones too), shift, purchase and money entry on this till, then loads what Pralix recorded
        for 1–5 December: <b>${PRALIX_SUMMARY.sales} sales (${fmt(PRALIX_SUMMARY.salesTotal)})</b>, <b>${PRALIX_SUMMARY.purchases} purchases (${fmt(PRALIX_SUMMARY.purchasesTotal)})</b>
        and Pralix's <b>${PRALIX_SUMMARY.heads} purchase heads</b>. Menu, staff and settings are kept. Download a backup first.</p>
      <button class="btn danger" id="golive-go">Clear test data &amp; load Pralix…</button>`}</div>
    </div></div>`;

  $('#cafe-form', root).onsubmit = e => {
    e.preventDefault(); const f = e.target.elements;
    S.settings = { ...S.settings, cafeName: f.cafeName.value.trim(), address: f.address.value.trim(), phone: f.phone.value.trim(), instagram: f.instagram.value.trim(), receiptFooter: f.receiptFooter.value };
    saveSettings(S.settings); toast('Café info saved');
  };
  $('#vat-form', root).onsubmit = e => {
    e.preventDefault(); const f = e.target.elements, rate = Number(f.vatRate.value);
    if (!(rate >= 0 && rate <= 100)) { toast('VAT rate must be 0–100', 'err'); return; }
    S.settings = { ...S.settings, vatEnabled: f.vatEnabled.checked, vatRate: rate, vatInclusive: f.vatInclusive.checked, vatNumber: f.vatNumber.value.trim() };
    saveSettings(S.settings); toast('VAT settings saved');
  };
  $('#hours-form', root).onsubmit = e => {
    e.preventDefault(); const f = e.target.elements;
    const hours = DAYS.map((_, i) => [f['o' + i].value || '12:00', f['c' + i].value || '00:00']);
    S.settings = { ...S.settings, hours }; saveSettings(S.settings); reloadConfig(); toast('Opening hours saved');
  };
  $('#bank-form', root).onsubmit = e => {
    e.preventDefault(); const f = e.target.elements, a = parseOMR(f.bankOpening.value);
    if (isNaN(a)) { toast('Enter an amount like 250.000', 'err'); return; }
    S.settings = { ...S.settings, bankOpening: a, bankFrom: f.bankFrom.value || bizDay() }; saveSettings(S.settings); toast('Bank balance saved');
  };
  $('#staff-add', root).onclick = () => staffForm(null, () => renderSettings(root));
  $('#staff-rows', root).onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
    const all = getStaff(), st = all.find(x => x.id === e.target.closest('tr').dataset.id);
    if (!st || !mayManage(all, st)) { toast('Only a super admin can change admin accounts', 'err'); return; }
    if (act === 'edit') staffForm(st, () => renderSettings(root));
    if (act === 'pin') {
      const pin = await newPinDialog(`New PIN for ${st.name}`);
      if (pin) { st.pinHash = await hashPin(pin); st.mustChange = st.id !== S.user.id; saveStaff(all); toast(`PIN reset. ${st.name} will choose a new PIN at next login.`); }
    }
    if (act === 'del') {
      if (st.id === S.user.id) { toast('You cannot delete yourself', 'err'); return; }
      if (!keepsAdmins(all, st, null)) return;
      if (await confirmDialog('Delete staff?', `Remove ${st.name}? Their past orders stay.`, 'Delete', true)) { saveStaff(all.filter(x => x !== st)); renderSettings(root); }
    }
  };
  const drawSync = () => {
    const el = $('#sy-status', root); if (!el) return;
    const c = getCloud(), rej = rejectedList();
    el.innerHTML = isConfigured()
      ? `Connected to <b>${esc(c.url)}</b> as ${esc(c.email || '')}<br>Last sync: <b id="sy-last">${syncState.last ? fmtDateTime(syncState.last) : 'not yet'}</b> · Waiting to send: <b id="sy-pending">${syncState.pending}</b>
         ${syncState.error ? `<br><b class="danger-text">Last error: ${esc(syncState.error)}</b>` : ''}
         ${rej.length ? `<br><b class="danger-text">${rej.length} record(s) refused by the server</b> — ${rej.slice(0, 3).map(r => esc(`${r.kind} ${r.no ?? ''} ${r.reason}`)).join('; ')}` : ''}`
      : 'Not connected. Everything stays on this device.';
    $('#sy-btns', root).innerHTML = isConfigured()
      ? '<button class="btn primary" id="sy-now">Sync now</button><button class="btn ghost" id="sy-off">Disconnect</button>'
      : '<button class="btn primary" id="sy-on">Connect…</button>';
    $('#sy-now', root)?.addEventListener('click', async () => { await syncNow(S.user.name); toast(syncState.error ? 'Sync failed — see error' : 'Synced', syncState.error ? 'err' : 'ok'); });
    $('#sy-off', root)?.addEventListener('click', async () => { if (await confirmDialog('Disconnect cloud?', 'This tablet will stop sending data. Local data is kept.', 'Disconnect', true)) { disconnect(); drawSync(); } });
    $('#sy-on', root)?.addEventListener('click', async () => {
      const v = await formDialog('Connect to cloud', [
        { name: 'url', label: 'Project URL', value: c.url || self.RUMI_CLOUD?.url || '', placeholder: 'https://xxxx.supabase.co', required: true },
        { name: 'anonKey', label: 'Public (anon) key', value: c.anonKey || self.RUMI_CLOUD?.anonKey || '', required: true },
        { name: 'email', label: 'Till account email', value: c.email || '', required: true },
        { name: 'password', label: 'Till account password', type: 'password', required: true },
      ], 'Connect', async x => { try { await connect(x.url, x.anonKey, x.email, x.password); return syncState.error || null; } catch (e) { return e.message; } });
      if (v) { toast('Connected — history is uploading'); drawSync(); }
    });
  };
  drawSync(); onSync(drawSync);
  const drawBk = async () => {
    const last = lastBackupAt(), safe = await isStorageProtected();
    $('#bk-status', root).innerHTML = `Last backup: <b>${last ? fmtDateTime(last) : 'never'}</b><br>Storage: ${safe ? '<b class="ok-text">protected — the browser will not auto-delete it</b>' : '<b class="danger-text">not protected yet</b> (install the app from the Chrome menu, then reopen it)'}`;
  };
  drawBk();
  $('#bk-export', root).onclick = async () => { downloadFile(`rumi-pos-backup-${dayKey()}.json`, await exportBackup()); toast('Backup downloaded'); drawBk(); };
  $('#golive-go', root)?.addEventListener('click', async () => {
    const n = { o: (await allOrders()).length, s: (await allShifts()).length, p: (await allPurchases()).length, l: (await allLedger()).length };
    if (!(await confirmDialog('Clear test data?', `This permanently removes ${n.o} orders, ${n.s} shifts, ${n.p} purchases and ${n.l} money entries from this till, `
      + `then loads ${PRALIX_SUMMARY.sales} Pralix sales and ${PRALIX_SUMMARY.purchases} Pralix purchases. It cannot be undone (except from a backup file).`, 'Clear & load', true))) return;
    try { await goLive(S.user); toast('Test data removed, Pralix data loaded'); setTimeout(() => location.reload(), 800); }
    catch (err) { toast(err.message || 'Could not finish', 'err'); }
  });
  $('#bal-show', root).onclick = async () => {
    const p = await pinPrompt('Show balances', 'Enter your PIN'); if (!p) return;
    if (!(await checkPin(S.user, p))) return;
    const b = await currentBalances(), body = $('#bal-body', root); if (!body) return;
    const chip = (id, label, v) => `<div class="kpi ${v < 0 ? 'bad' : ''}"><span>${label}</span><b id="${id}">${v == null ? 'No shift open' : fmt(v)}</b></div>`;
    body.innerHTML = `<div class="kpis">${chip('bal-drawer', 'Cash in drawer', b.drawer)}${chip('bal-bank', 'Bank balance', b.bank)}</div>
      <button class="btn ghost small" id="bal-hide">Hide</button>`;
    $('#bal-hide', root).onclick = () => renderSettings(root);
  };
  $('#bk-import', root).onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!(await confirmDialog('Restore backup?', `Replace ALL data on this device with “${file.name}”?`, 'Restore', true))) return;
    try { await importBackup(await file.text()); toast('Backup restored'); setTimeout(() => location.reload(), 800); }
    catch (err) { toast(err.message || 'Could not read that file', 'err'); }
  };
}

/** Ask for a new PIN twice. Refuses 1234 and mismatches. */
export async function newPinDialog(title) {
  for (;;) {
    const a = await pinPrompt(title, 'Choose a 4–6 digit PIN');
    if (!a) return null;
    if (a === '1234') { toast('Please choose a PIN other than 1234', 'err'); continue; }
    let used = false; for (const st of getStaff()) if (await verifyPinHash(a, st.pinHash)) { used = true; break; }
    if (used) { toast('That PIN is already used by someone', 'err'); continue; }
    const b = await pinPrompt('Repeat the new PIN');
    if (!b) return null;
    if (a === b) return a;
    toast('PINs did not match — try again', 'err');
  }
}

async function staffForm(st, done) {
  const all0 = getStaff(), self = st && st.id === S.user.id;
  const roles = [{ value: 'cashier', label: 'Cashier' }, { value: 'kitchen', label: 'Kitchen (kitchen screen only)' }];
  if (mayManage(all0, null, 'admin')) roles.push({ value: 'admin', label: 'Admin' }, { value: 'super', label: 'Super admin (manages admins)' });
  if (st && !roles.some(r => r.value === st.role)) roles.push({ value: st.role, label: ROLE_LABEL[st.role] });
  const v = await formDialog(st ? 'Edit staff' : 'Add staff', [
    { name: 'name', label: 'Name', value: st?.name, required: true },
    ...(self && !isSuper() && hasSuper(all0) ? [] : [{ name: 'role', label: 'Role', type: 'select', value: st?.role || 'cashier', options: roles }]),
  ]);
  if (!v) return;
  const all = getStaff();
  v.role = v.role || st.role;
  if (!mayManage(all, st && all.find(x => x.id === st.id), v.role)) { toast('Only a super admin can add or change admin accounts', 'err'); return; }
  if (st) {
    const cur = all.find(x => x.id === st.id);
    if (!keepsAdmins(all, cur, v.role)) return;
    Object.assign(cur, v);
    if (cur.id === S.user.id) Object.assign(S.user, v);
  } else {
    const pin = await newPinDialog(`Starting PIN for ${v.name}`);
    if (!pin) return;
    all.push({ id: uid(), ...v, pinHash: await hashPin(pin), mustChange: true });
    toast(`${v.name} added. They will choose their own PIN at first login.`);
  }
  saveStaff(all); done();
}
