// Persistence: settings / staff / menu in localStorage, orders / shifts in IndexedDB.
import { DEFAULT_SETTINGS, defaultMenu, DEFAULT_ADMIN, DEFAULT_HEADS, OLD_KINZA_IDS, KINZA_ITEM, MEAL_OPTIONS, EXTRA_ITEMS } from './defaults.js';
import { hashPin, bizDay, uid } from './util.js';
import { diffList, diffObject } from './audit.js';

const LS = {
  settings: 'rumi.settings', staff: 'rumi.staff', menu: 'rumi.menu', counter: 'rumi.counter', lastBackup: 'rumi.lastBackup', heads: 'rumi.heads', suppliers: 'rumi.suppliers',
  cloud: 'rumi.cloud', dirty: 'rumi.sync.dirty',
};
const read = (k, fallback) => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// config changes are marked dirty so the sync engine pushes them to the cloud
const writeCfg = (kind, v) => { write(LS[kind], v); write(LS.dirty, { ...read(LS.dirty, {}), [kind]: 1 }); notify('config'); };
export const configDirty = () => read(LS.dirty, {});
export const clearConfigDirty = () => localStorage.removeItem(LS.dirty);
export const getCloud = () => read(LS.cloud, {});
export const saveCloud = c => write(LS.cloud, c);
export const getSettings = () => ({ ...DEFAULT_SETTINGS, ...read(LS.settings, {}) });
export const getMenu = () => read(LS.menu, null) || defaultMenu();
export const getStaff = () => read(LS.staff, []);
export const getHeads = () => read(LS.heads, null) || DEFAULT_HEADS.map(h => ({ ...h }));
export const getSuppliers = () => read(LS.suppliers, []);

/** Config downloaded from the cloud (made on another device): saved without marking it changed here and without
 *  activity entries (they were logged on the device where the change was made). Kinds with unsent local changes are
 *  left alone: they are pushed first and come back on the next download. */
export function applyCloudConfig(cfg) {
  const dirty = configDirty(), done = [];
  for (const k of ['settings', 'staff', 'menu', 'heads', 'suppliers']) {
    if (cfg[k] === undefined || dirty[k]) continue;
    write(LS[k], cfg[k]); done.push(k);
  }
  if (done.length) notify('config-cloud');
  return done;
}

/** Sales, purchases and money entries made on other devices (downloaded from the cloud). New ones are saved as they are,
 *  a void/refund done elsewhere is applied to the local copy; nothing is queued back (the cloud already has them). */
export async function mergeCloudRecords({ orders = [], purchases = [], ledger = [] }) {
  const changed = [], DONE = ['void', 'refunded'];
  for (const [store, list] of [['orders', orders], ['purchases', purchases], ['ledger', ledger]]) {
    if (!list.length) continue;
    let n = 0;
    await tx(store, 'readwrite', s => {
      for (const r of list) {
        const g = s.get(r.id);
        g.onsuccess = () => {
          const l = g.result;
          if (!l) { s.put({ ...r, fromCloud: true }); n++; }
          else if (DONE.includes(r.status) && !DONE.includes(l.status)) { s.put({ ...l, status: r.status, voidReason: r.voidReason, voidBy: r.voidBy, voidAt: r.voidAt }); n++; }
        };
      }
    });
    if (n) changed.push(store);
  }
  changed.forEach(k => notify(k));
  return changed;
}

// ---------- activity log: every config save records who added / changed / removed what ----------
let actorOf = () => null, quiet = false;
export const setActorSource = fn => { actorOf = fn; };
export async function addActivity(e) {
  const rec = { id: uid(), at: Date.now(), ...e };
  await tx('activity', 'readwrite', s => s.put(rec)); await queue('activity', rec); notify('activity');
  return rec;
}
function logChanges(entries) {
  const a = actorOf();
  if (quiet || !a || !entries.length) return; // first-run seeding and restores are not someone's edit
  (async () => { for (const e of entries) await addActivity({ ...e, staff: a.name, staffId: a.id }); })().catch(() => {});
}
const logged = (kind, get, diff) => v => { const old = get(); writeCfg(kind, v); logChanges(diff(old, v)); };
export const saveSettings = logged('settings', getSettings, (a, b) => diffObject('settings', 'Settings', a, b));
export const saveMenu = logged('menu', getMenu, (a, b) => [...diffList('category', a.categories, b.categories),
  ...diffList('item', a.items, b.items), ...diffList('modifier group', a.modGroups, b.modGroups)]);
export const saveHeads = logged('heads', getHeads, (a, b) => diffList('purchase head', a, b));
export const saveSuppliers = logged('suppliers', getSuppliers, (a, b) => diffList('supplier', a, b));
export const saveStaff = logged('staff', getStaff, (a, b) => diffList('staff', a, b));
export const saveStaffQuiet = s => writeCfg('staff', s); // silent hash upgrade on login, not a PIN change
export const activityBetween = (from, to) => tx('activity', 'readonly', s => s.index('at').getAll(IDBKeyRange.bound(from, to)));
export const allActivity = () => tx('activity', 'readonly', s => s.getAll());

/** One-time update of a menu saved before 2026-12-06: the five 0.300 Kinza items become one, burgers lose the
 *  required sauce choice and the meal upgrade becomes a single option. Items the café changed are left alone. */
export function simplifyMenu(m) {
  const old = m.items.filter(i => OLD_KINZA_IDS.includes(i.id) && i.price === 300);
  let items = m.items.filter(i => !old.includes(i));
  if (old.length && !items.some(i => i.id === KINZA_ITEM.id)) {
    const at = m.items.indexOf(old[0]);
    items.splice(Math.min(at, items.length), 0, { ...KINZA_ITEM, catId: old[0].catId });
  }
  items = items.map(i => ({ ...i, modGroups: (i.modGroups || []).filter(g => g !== 'sauce') }));
  const modGroups = m.modGroups.filter(g => g.id !== 'sauce' || items.some(i => i.modGroups.includes('sauce')))
    .map(g => g.id === 'meal' && g.options.every(o => /^Meal with Kinza/.test(o.name)) ? { ...g, hint: 'Adds fries + a Kinza', options: MEAL_OPTIONS.map(o => ({ ...o })) } : g);
  return { ...m, items, modGroups };
}
/** Adds the items from the old till that are missing (matched by id or name); each goes after its category's last item. */
export function addExtraItems(m) {
  const items = [...m.items], has = i => items.some(x => x.id === i.id || x.name.trim().toLowerCase() === i.name.toLowerCase());
  for (const e of EXTRA_ITEMS) {
    if (has(e)) continue;
    const catId = m.categories.some(c => c.id === e.catId) ? e.catId : m.categories[0]?.id;
    const last = items.map(i => i.catId).lastIndexOf(catId);
    items.splice(last < 0 ? items.length : last + 1, 0, { ...e, catId });
  }
  return { ...m, items };
}
const MENU_FIXES = [['rumi.menuFix1', simplifyMenu], ['rumi.menuFix2', addExtraItems]];
export async function ensureSeed() {
  if (!localStorage.getItem(LS.menu)) { saveMenu(defaultMenu()); for (const [k] of MENU_FIXES) localStorage.setItem(k, '1'); }
  for (const [key, fix] of MENU_FIXES) {
    if (localStorage.getItem(key)) continue;
    const before = getMenu(), after = fix(before);
    const changes = [...diffList('item', before.items, after.items), ...diffList('modifier group', before.modGroups, after.modGroups)];
    // log first, then switch the menu: closing the app midway never leaves an unlogged change
    for (const e of changes) await addActivity({ ...e, staff: 'System update', staffId: 'system' });
    writeCfg('menu', after); localStorage.setItem(key, '1');
  }
  if (getStaff().length === 0) {
    const { pin, ...rest } = DEFAULT_ADMIN;
    saveStaff([{ ...rest, pinHash: await hashPin(pin) }]);
  }
}

/** Daily order number: resets to 1 each calendar day. */
export function nextOrderNo() {
  const today = bizDay();
  const c = read(LS.counter, { day: today, n: 0 });
  const n = c.day === today ? c.n + 1 : 1;
  write(LS.counter, { day: today, n });
  return n;
}

// ---------- IndexedDB ----------
let dbp;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('rumi-pos', 6);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('orders')) d.createObjectStore('orders', { keyPath: 'id' }).createIndex('day', 'day');
        if (!d.objectStoreNames.contains('shifts')) d.createObjectStore('shifts', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('purchases')) d.createObjectStore('purchases', { keyPath: 'id' }).createIndex('day', 'day');
        if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('ledger')) d.createObjectStore('ledger', { keyPath: 'id' }).createIndex('day', 'day');
        if (!d.objectStoreNames.contains('activity')) d.createObjectStore('activity', { keyPath: 'id' }).createIndex('at', 'at');
        if (!d.objectStoreNames.contains('receipts')) d.createObjectStore('receipts', { keyPath: 'id' }); // purchase receipt photos (Blob)
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
  }));
}

const channel = 'BroadcastChannel' in self ? new BroadcastChannel('rumi-pos') : null;
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); }
function notify(kind) {
  listeners.forEach(fn => fn(kind));
  channel?.postMessage(kind);
}
channel && (channel.onmessage = e => listeners.forEach(fn => fn(e.data)));

// ---------- sync outbox: latest snapshot of each finished record, removed once the server confirms it ----------
const FINAL = ['paid', 'void', 'refunded'];
let seqN = 0;
const nextSeq = () => Date.now() * 1000 + (seqN++ % 1000);
function queue(kind, rec) {
  if (kind === 'order' && !FINAL.includes(rec.status)) return;
  const v = nextSeq();
  return tx('outbox', 'readwrite', s => s.put({ key: `${kind}:${rec.id}`, kind, rec: JSON.parse(JSON.stringify(rec)), seq: v, v }));
}
export const outboxAll = () => tx('outbox', 'readonly', s => s.getAll());
export async function outboxDelete(key, v) {
  await tx('outbox', 'readwrite', s => { const r = s.get(key); r.onsuccess = () => { if (r.result?.v === v) s.delete(key); }; });
}
export async function queueAll() {
  for (const sh of await allShifts()) await queue('shift', sh);
  for (const o of await allOrders()) await queue('order', o);
  for (const p of await allPurchases()) await queue('purchase', p);
  for (const x of await allLedger()) await queue('ledger', x);
  for (const x of await allActivity()) await queue('activity', x);
  for (const id of await tx('receipts', 'readonly', s => s.getAllKeys())) await queue('receipt', { id });
}

export const putOrder = async o => { o.updatedAt = Date.now(); await tx('orders', 'readwrite', s => s.put(o)); await queue('order', o); notify('orders'); return o; };
export const getOrder = id => tx('orders', 'readonly', s => s.get(id));
export const allOrders = () => tx('orders', 'readonly', s => s.getAll());
export async function ordersBetween(fromDay, toDay) {
  return tx('orders', 'readonly', s => s.index('day').getAll(IDBKeyRange.bound(fromDay, toDay)));
}
export const putShift = async sh => { await tx('shifts', 'readwrite', s => s.put(sh)); await queue('shift', sh); notify('shifts'); return sh; };
export const allShifts = () => tx('shifts', 'readonly', s => s.getAll());
export const putPurchase = async p => { p.updatedAt = Date.now(); await tx('purchases', 'readwrite', s => s.put(p)); await queue('purchase', p); notify('purchases'); return p; };
export const allPurchases = () => tx('purchases', 'readonly', s => s.getAll());
// receipt photo of a purchase (same id); queued so the cloud gets a copy
export const putReceipt = async (id, blob) => { await tx('receipts', 'readwrite', s => s.put({ id, blob, at: Date.now() })); await queue('receipt', { id }); notify('purchases'); };
export const getReceipt = id => tx('receipts', 'readonly', s => s.get(id));
export async function purchasesBetween(fromDay, toDay) {
  return tx('purchases', 'readonly', s => s.index('day').getAll(IDBKeyRange.bound(fromDay, toDay)));
}
// money moves: Talabat sales / payouts, bank deposits, withdrawals. Never deleted — corrected by voiding.
export const putLedger = async x => { x.updatedAt = Date.now(); await tx('ledger', 'readwrite', s => s.put(x)); await queue('ledger', x); notify('ledger'); return x; };
export const allLedger = () => tx('ledger', 'readonly', s => s.getAll());
export async function openShift() {
  return (await allShifts()).find(s => s.status === 'open') || null;
}

// ---------- storage safety ----------
/** Ask the browser never to auto-delete our data when the device is low on space. */
export async function protectStorage() {
  try {
    if (!navigator.storage?.persist) return false;
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch { return false; }
}
export const isStorageProtected = async () => { try { return !!(await navigator.storage?.persisted?.()); } catch { return false; } };
export const lastBackupAt = () => Number(localStorage.getItem('rumi.lastBackup') || 0);

// ---------- backup ----------
export async function exportBackup() {
  localStorage.setItem('rumi.lastBackup', String(Date.now()));
  return JSON.stringify({
    app: 'rumi-pos', version: 1, exportedAt: new Date().toISOString(),
    settings: getSettings(), staff: getStaff(), menu: getMenu(), counter: read(LS.counter, null),
    heads: getHeads(), suppliers: getSuppliers(),
    orders: await allOrders(), shifts: await allShifts(), purchases: await allPurchases(), ledger: await allLedger(), activity: await allActivity(),
  }, null, 1);
}

// Laptop backups hold the cloud tables as stored; turn them back into this app's records.
const ms = t => (t ? Date.parse(t) : undefined);
export function fromCloudBackup(c) {
  const T = c.tables || {}, act = r => r.active !== false;
  const cafe = (T.settings || []).find(s => s.key === 'cafe');
  return {
    app: 'rumi-pos', version: 1, exportedAt: c.exportedAt,
    settings: cafe ? cafe.value : {},
    staff: (T.staff || []).filter(act).map(s => ({ id: s.id, name: s.name, role: s.role, pinHash: s.pin_hash, mustChange: s.must_change })),
    menu: (T.menu_items || []).length ? {
      categories: T.menu_categories.filter(act).sort((a, b) => a.sort - b.sort).map(x => ({ id: x.id, name: x.name_en, nameAr: x.name_ar, icon: x.icon, sort: x.sort })),
      modGroups: (T.modifier_groups || []).map(g => ({ id: g.id, name: g.name_en, nameAr: g.name_ar, hint: g.hint_en || '', min: g.min, max: g.max, options: g.options })),
      items: T.menu_items.filter(act).sort((a, b) => a.sort - b.sort).map(i => ({ id: i.id, catId: i.cat_id, name: i.name_en, nameAr: i.name_ar, desc: i.desc_en || '', descAr: i.desc_ar || '',
        price: Number(i.price), modGroups: i.mod_groups || [], soldOut: i.sold_out, image: i.image || undefined, popular: i.popular, sort: i.sort })),
    } : null,
    heads: (T.purchase_heads || []).map(h => ({ id: h.id, name: h.name_en, nameAr: h.name_ar, isDefault: h.is_default, active: h.active, sort: h.sort })),
    suppliers: (T.suppliers || []).map(s => ({ id: s.id, name: s.name, phone: s.phone || '', notes: s.notes || '', active: s.active })),
    orders: (T.orders || []).map(o => ({ id: o.id, no: o.no, day: o.day, status: o.status, source: o.source, type: o.type, table: o.table_no || '', customer: o.customer || {},
      lines: o.lines, discount: o.discount, subtotal: Number(o.subtotal), discountAmt: Number(o.discount_amt), tax: Number(o.tax), total: Number(o.total),
      vatRate: Number(o.vat_rate), vatInclusive: o.vat_inclusive, payments: o.payments, tendered: Number(o.tendered), change: Number(o.change_amt),
      staffId: o.staff_id, staffName: o.staff_name, shiftId: o.shift_id, createdAt: ms(o.created_at), paidAt: ms(o.paid_at), kitchenStatus: o.kitchen_status || undefined,
      kitchenAt: o.kitchen_at, voidReason: o.void_reason || undefined, voidBy: o.void_by || undefined, voidAt: ms(o.void_at), onlineOrderId: o.online_order_id || undefined, onlineClosed: !!o.online_order_id })),
    shifts: (T.shifts || []).map(s => ({ id: s.id, status: s.status, openedAt: ms(s.opened_at), openedBy: s.opened_by, float: Number(s.float), closedAt: ms(s.closed_at), closedBy: s.closed_by,
      counted: s.counted == null ? undefined : Number(s.counted), expected: s.expected_client == null ? undefined : Number(s.expected_client), diff: s.diff == null ? undefined : Number(s.diff) })),
    purchases: (T.purchases || []).map(p => ({ id: p.id, day: p.day, headId: p.head_id, supplierId: p.supplier_id, description: p.description, invoiceNo: p.invoice_no || '',
      amount: Number(p.amount), method: p.method, shiftId: p.shift_id, staffName: p.staff_name, createdAt: ms(p.created_at), status: p.status,
      voidReason: p.void_reason || undefined, voidBy: p.void_by || undefined, voidAt: ms(p.void_at) })),
    ledger: (T.ledger || []).map(x => ({ id: x.id, kind: x.kind, day: x.day, amount: Number(x.amount), fee: Number(x.fee || 0), note: x.note || '',
      shiftId: x.shift_id, staffName: x.staff_name, createdAt: ms(x.created_at), status: x.status,
      voidReason: x.void_reason || undefined, voidBy: x.void_by || undefined, voidAt: ms(x.void_at) })),
  };
}

/** Go-live: removes every sale, shift, purchase, money entry and receipt photo on this device (and any not yet sent),
 *  then saves the given records. Config and the activity log are kept. Returns what was removed. */
export async function replaceRecords({ orders = [], purchases = [] }) {
  const STORES = ['orders', 'shifts', 'purchases', 'ledger', 'receipts'], KINDS = ['order', 'shift', 'purchase', 'ledger', 'receipt'];
  const removed = { orders: (await allOrders()).length, shifts: (await allShifts()).length, purchases: (await allPurchases()).length, ledger: (await allLedger()).length };
  for (const st of STORES) await tx(st, 'readwrite', s => { s.clear(); });
  await tx('outbox', 'readwrite', s => { const r = s.getAll(); r.onsuccess = () => r.result.filter(e => KINDS.includes(e.kind)).forEach(e => s.delete(e.key)); });
  for (const o of orders) await putOrder(o);
  for (const p of purchases) await putPurchase(p);
  notify('shifts'); notify('ledger');
  return removed;
}

export async function importBackup(text) {
  let data = JSON.parse(text);
  if (data.app === 'rumi-cloud-backup') data = fromCloudBackup(data);
  if (data.app !== 'rumi-pos' || !Array.isArray(data.orders)) throw new Error('This is not a RUMI POS backup file.');
  quiet = true; // one "restored backup" entry instead of hundreds of diffs
  try {
    saveSettings(data.settings || {});
    if (Array.isArray(data.staff) && data.staff.length) saveStaff(data.staff);
    if (data.menu?.items) saveMenu(data.menu);
    if (data.counter) write(LS.counter, data.counter);
    if (Array.isArray(data.heads)) saveHeads(data.heads);
    if (Array.isArray(data.suppliers)) saveSuppliers(data.suppliers);
  } finally { quiet = false; }
  await tx('orders', 'readwrite', s => { s.clear(); data.orders.forEach(o => s.put(o)); });
  await tx('shifts', 'readwrite', s => { s.clear(); (data.shifts || []).forEach(o => s.put(o)); });
  await tx('purchases', 'readwrite', s => { s.clear(); (data.purchases || []).forEach(o => s.put(o)); });
  await tx('ledger', 'readwrite', s => { s.clear(); (data.ledger || []).forEach(o => s.put(o)); });
  // the activity log is never cleared: entries from the file are merged in
  await tx('activity', 'readwrite', s => { (data.activity || []).forEach(o => o?.id && s.put(o)); });
  const a = actorOf(); if (a) await addActivity({ action: 'restore', entity: 'backup', name: 'Restored a backup file', staff: a.name, staffId: a.id, changes: [] });
  await queueAll(); // server ignores records it already has
  notify('orders');
}
