// Purchases / expenses: heads (default + custom), suppliers, invoices, cash-drawer pay-outs.
import { S, isAdmin, requireAdmin } from './ctx.js';
import { fmt, esc, uid, bizDay, parseOMR, fmtDateTime } from './util.js';
import { getHeads, saveHeads, getSuppliers, saveSuppliers, putPurchase, purchasesBetween, allPurchases, onChange, putReceipt, getReceipt } from './store.js';
import { PAY_METHODS } from './defaults.js';
import { $, openModal, toast, formDialog, confirmDialog } from './ui.js';
import { loadShift } from './shift.js';

let tab = 'list', range = { from: bizDay(), to: bizDay() };
const headName = id => getHeads().find(x => x.id === id)?.name || id;
const supName = id => getSuppliers().find(x => x.id === id)?.name || '';

/** Phone photos are several MB: shrink to 1280 px JPEG (~100–150 KB) before saving / uploading. */
async function shrinkPhoto(file) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('That file is not a photo the app can read. Use JPG or PNG.'); }
  const k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close?.();
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.6));
}
async function attachReceipt(p, file) {
  await putReceipt(p.id, await shrinkPhoto(file));
  if (!p.receipt) { p.receipt = true; await putPurchase(p); }
}

export async function renderPurchases(root) {
  const tabs = [['list', 'Purchases'], ['heads', 'Heads'], ['suppliers', 'Suppliers']];
  root.innerHTML = `<div class="page"><div class="page-head"><h1>Purchases</h1>
    <div class="seg">${tabs.map(([v, l]) => `<button data-tab="${v}" class="${tab === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div id="p-body"></div></div>`;
  root.querySelector('.seg').onclick = e => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) { tab = t; renderPurchases(root); } };
  const body = $('#p-body', root);
  if (tab === 'list') return drawList(body);
  if (tab === 'heads') return drawHeads(body, root);
  return drawSuppliers(body, root);
}

async function drawList(body) {
  body.innerHTML = `<div class="card"><div class="toolbar">
      <div class="filters"><input type="date" id="pf" value="${range.from}" aria-label="From"> – <input type="date" id="pt" value="${range.to}" aria-label="To"></div>
      <button class="btn primary" id="p-add">+ New purchase</button></div><div id="p-list"></div></div>`;
  $('#pf', body).onchange = e => { range.from = e.target.value || range.from; if (range.to < range.from) range.to = range.from; drawList(body); };
  $('#pt', body).onchange = e => { range.to = e.target.value || range.to; if (range.to < range.from) range.from = range.to; drawList(body); };
  $('#p-add', body).onclick = () => purchaseForm(() => drawList(body));
  const list = (await purchasesBetween(range.from, range.to)).sort((a, b) => b.createdAt - a.createdAt);
  const active = list.filter(p => p.status === 'active');
  const total = active.reduce((s, p) => s + p.amount, 0);
  const byHead = {}; active.forEach(p => { byHead[p.headId] = (byHead[p.headId] || 0) + p.amount; });
  $('#p-list', body).innerHTML = list.length ? `
    <div class="kpis"><div class="kpi accent"><span>Total purchases</span><b id="p-total">${fmt(total)}</b></div>
      ${Object.entries(byHead).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([hd, v]) => `<div class="kpi"><span>${esc(headName(hd))}</span><b>${fmt(v)}</b></div>`).join('')}</div>
    <table class="table click"><thead><tr><th>Date</th><th>Head</th><th>Supplier</th><th>Description</th><th>Invoice</th><th>Paid by</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
    ${list.map(p => `<tr data-id="${p.id}"><td>${esc(p.day)}</td><td>${esc(headName(p.headId))}</td><td>${esc(supName(p.supplierId))}</td><td>${esc(p.description)}</td>
      <td>${esc(p.invoiceNo || '')}${p.receipt ? ' <span title="Receipt photo">📎</span>' : ''}</td><td>${esc(PAY_METHODS[p.method])}</td><td class="num">${fmt(p.amount)}</td>
      <td><span class="status ${p.status === 'void' ? 's-void' : 's-paid'}">${p.status === 'void' ? 'Void' : 'OK'}</span></td></tr>`).join('')}
    </tbody></table>` : '<p class="empty">No purchases in this period.</p>';
  $('#p-list', body).onclick = async e => {
    const id = e.target.closest('tr[data-id]')?.dataset.id; if (!id) return;
    const p = (await allPurchases()).find(x => x.id === id);
    const actions = p.status === 'active' ? [{ label: 'Void', cls: 'ghost danger', onClick: () => voidPurchase(p, () => drawList(body)) }] : [];
    const rc = p.receipt && await getReceipt(p.id);
    const url = rc ? URL.createObjectURL(rc.blob) : '';
    if (!p.receipt) actions.unshift({ label: 'Add receipt photo', cls: 'ghost', onClick: () => addLater(p, () => drawList(body)) });
    openModal({ title: `Purchase · ${fmt(p.amount)}`, onClose: () => url && URL.revokeObjectURL(url), body: `<dl class="dl">
      <dt>Date</dt><dd>${esc(p.day)}</dd><dt>Head</dt><dd>${esc(headName(p.headId))}</dd><dt>Supplier</dt><dd>${esc(supName(p.supplierId) || '—')}</dd>
      <dt>Description</dt><dd>${esc(p.description || '—')}</dd><dt>Invoice no.</dt><dd>${esc(p.invoiceNo || '—')}</dd>
      <dt>Paid by</dt><dd>${esc(PAY_METHODS[p.method])}</dd><dt>Recorded</dt><dd>${fmtDateTime(p.createdAt)} by ${esc(p.staffName)}</dd>
      ${p.voidReason ? `<dt>Voided</dt><dd>${esc(p.voidBy)}: ${esc(p.voidReason)}</dd>` : ''}</dl>
      ${url ? `<a href="${url}" target="_blank" rel="noopener"><img class="receipt-photo" src="${url}" alt="Receipt photo"></a>`
        : p.receipt ? '<p class="muted small">Receipt photo was taken on another device (kept in the cloud).</p>' : ''}`, actions });
  };
}

async function purchaseForm(done) {
  const heads = getHeads().filter(x => x.active).sort((a, b) => a.sort - b.sort);
  const sups = getSuppliers().filter(x => x.active);
  const v = await formDialog('New purchase', [
    { name: 'day', label: 'Date', type: 'date', value: bizDay() },
    { name: 'headId', label: 'Head', type: 'select', value: heads[0]?.id, options: heads.map(x => ({ value: x.id, label: x.name })) },
    { name: 'supplierId', label: 'Supplier', type: 'select', value: '', options: [{ value: '', label: '— none —' }, ...sups.map(x => ({ value: x.id, label: x.name })), { value: '__new', label: '+ New supplier…' }] },
    { name: 'description', label: 'What was bought', placeholder: 'e.g. 10 kg tomatoes' },
    { name: 'invoiceNo', label: 'Invoice / receipt no. (optional)' },
    { name: 'amount', label: 'Amount (OMR)', inputmode: 'decimal', placeholder: '0.000', required: true },
    { name: 'method', label: 'Paid by', type: 'select', value: 'cash_drawer', options: Object.entries(PAY_METHODS).map(([value, label]) => ({ value, label })) },
    { name: 'photo', label: 'Receipt photo (optional)', type: 'file', help: 'Take a photo of the bill or choose one from the gallery.' },
  ], 'Save purchase', async x => {
    if (x.photo && !/^image\//.test(x.photo.type)) return 'The receipt must be a photo (JPG or PNG).';
    const a = parseOMR(x.amount);
    if (isNaN(a) || a <= 0) return 'Enter an amount like 3.200';
    if (!x.day) return 'Choose a date';
    if (x.method === 'cash_drawer' && !(await loadShift())) return 'Open a shift first to pay from the till drawer (or choose another payment method).';
  });
  if (!v) return;
  let supplierId = v.supplierId || null;
  if (supplierId === '__new') supplierId = await supplierForm(null);
  const p = { id: uid(), day: v.day, headId: v.headId, supplierId: supplierId || null, description: v.description, invoiceNo: v.invoiceNo,
    amount: parseOMR(v.amount), method: v.method, shiftId: v.method === 'cash_drawer' ? S.shift?.id : null,
    staffName: S.user.name, createdAt: Date.now(), status: 'active' };
  await putPurchase(p);
  let photoErr = '';
  if (v.photo) await attachReceipt(p, v.photo).catch(e => { photoErr = e.message; });
  toast(photoErr ? `Purchase saved, but the photo was not: ${photoErr}` : `Purchase saved: ${fmt(p.amount)}${p.receipt ? ' with receipt photo' : ''}${p.method === 'cash_drawer' ? ' — taken from the till' : ''}`, photoErr ? 'err' : 'ok');
  done?.();
}

async function addLater(p, done) {
  const v = await formDialog('Add receipt photo', [{ name: 'photo', label: 'Receipt photo', type: 'file', required: true }], 'Save photo',
    x => !/^image\//.test(x.photo?.type || '') ? 'Choose a photo (JPG or PNG).' : null);
  if (!v) return;
  try { await attachReceipt(p, v.photo); toast('Receipt photo saved'); } catch (e) { toast(e.message, 'err'); }
  done?.();
}

async function voidPurchase(p, done) {
  const approver = await requireAdmin('Voiding a purchase needs an admin PIN');
  if (!approver) return;
  const v = await formDialog('Void purchase', [{ name: 'reason', label: 'Reason', type: 'textarea', rows: 2, required: true }], `Void ${fmt(p.amount)}`);
  if (!v) return;
  Object.assign(p, { status: 'void', voidReason: v.reason, voidBy: approver.name, voidAt: Date.now() });
  await putPurchase(p);
  toast('Purchase voided'); done?.();
}

// ---------------- heads ----------------
function drawHeads(body, root) {
  const heads = getHeads().sort((a, b) => a.sort - b.sort);
  body.innerHTML = `<div class="card"><div class="toolbar"><span class="muted">Default heads can be renamed or hidden. Custom heads can also be deleted if unused.</span>
    ${isAdmin() ? '<button class="btn primary" id="h-add">+ Add head</button>' : ''}</div>
    <table class="table"><thead><tr><th>Head</th><th>Arabic</th><th>Type</th><th>Shown</th><th></th></tr></thead><tbody>
    ${heads.map(x => `<tr data-id="${x.id}"><td><b>${esc(x.name)}</b></td><td dir="rtl">${esc(x.nameAr || '')}</td><td>${x.isDefault ? 'Default' : 'Custom'}</td>
      <td><label class="switch"><input type="checkbox" data-act="active" ${x.active ? 'checked' : ''} ${isAdmin() ? '' : 'disabled'} aria-label="Show ${esc(x.name)}"><span></span></label></td>
      <td class="right">${isAdmin() ? `<button class="btn small ghost" data-act="edit">Edit</button>${x.isDefault ? '' : ' <button class="btn small ghost danger" data-act="del">Delete</button>'}` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  const redraw = () => drawHeads(body, root);
  $('#h-add', body)?.addEventListener('click', () => headForm(null, redraw));
  body.querySelector('tbody').onchange = e => {
    if (e.target.dataset.act !== 'active') return;
    const all = getHeads(), x = all.find(y => y.id === e.target.closest('tr').dataset.id);
    x.active = e.target.checked; saveHeads(all); toast(`${x.name} ${x.active ? 'shown' : 'hidden'}`);
  };
  body.querySelector('tbody').onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act || act === 'active') return;
    const all = getHeads(), x = all.find(y => y.id === e.target.closest('tr').dataset.id);
    if (act === 'edit') headForm(x, redraw);
    if (act === 'del') {
      if ((await allPurchases()).some(p => p.headId === x.id)) { toast('This head has purchases — hide it instead', 'err'); return; }
      if (await confirmDialog('Delete head?', `Delete “${x.name}”?`, 'Delete', true)) { saveHeads(all.filter(y => y !== x)); redraw(); }
    }
  };
}

async function headForm(x, done) {
  const v = await formDialog(x ? 'Edit head' : 'Add head', [
    { name: 'name', label: 'Name (English)', value: x?.name, required: true },
    { name: 'nameAr', label: 'Name (Arabic)', value: x?.nameAr },
  ]);
  if (!v) return;
  const all = getHeads();
  if (x) Object.assign(all.find(y => y.id === x.id), v);
  else all.push({ id: 'c-' + uid().slice(0, 8), ...v, isDefault: false, active: true, sort: 50 });
  saveHeads(all); done();
}

// ---------------- suppliers ----------------
function drawSuppliers(body, root) {
  const sups = getSuppliers();
  body.innerHTML = `<div class="card"><div class="toolbar"><span class="muted">Suppliers you buy from.</span><button class="btn primary" id="s-add">+ Add supplier</button></div>
    ${sups.length ? `<table class="table"><thead><tr><th>Name</th><th>Phone</th><th>Notes</th><th>Active</th><th></th></tr></thead><tbody>
    ${sups.map(x => `<tr data-id="${x.id}"><td><b>${esc(x.name)}</b></td><td>${esc(x.phone || '')}</td><td>${esc(x.notes || '')}</td><td>${x.active ? 'Yes' : 'No'}</td>
      <td class="right"><button class="btn small ghost" data-act="edit">Edit</button></td></tr>`).join('')}</tbody></table>` : '<p class="empty">No suppliers yet.</p>'}</div>`;
  $('#s-add', body).onclick = async () => { await supplierForm(null); drawSuppliers(body, root); };
  body.querySelector('tbody')?.addEventListener('click', async e => {
    if (e.target.closest('[data-act]')?.dataset.act !== 'edit') return;
    await supplierForm(getSuppliers().find(y => y.id === e.target.closest('tr').dataset.id));
    drawSuppliers(body, root);
  });
}

async function supplierForm(x) {
  const v = await formDialog(x ? 'Edit supplier' : 'Add supplier', [
    { name: 'name', label: 'Name', value: x?.name, required: true },
    { name: 'phone', label: 'Phone', value: x?.phone, inputmode: 'tel' },
    { name: 'notes', label: 'Notes', value: x?.notes },
    ...(x ? [{ name: 'active', label: 'Active', type: 'checkbox', value: x.active }] : []),
  ]);
  if (!v) return null;
  const all = getSuppliers();
  if (x) { Object.assign(all.find(y => y.id === x.id), v); saveSuppliers(all); return x.id; }
  const id = uid(); all.push({ id, ...v, active: true }); saveSuppliers(all); return id;
}

onChange(k => { if (k === 'purchases' && S.view === 'purchases' && tab === 'list') { const b = $('#p-body'); if (b) drawList(b); } });
