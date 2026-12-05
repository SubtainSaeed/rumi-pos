// Persistence: settings / staff / menu in localStorage, orders / shifts in IndexedDB.
import { DEFAULT_SETTINGS, defaultMenu, DEFAULT_ADMIN, DEFAULT_HEADS } from './defaults.js';
import { hashPin, dayKey } from './util.js';

const LS = {
  settings: 'rumi.settings', staff: 'rumi.staff', menu: 'rumi.menu', counter: 'rumi.counter', lastBackup: 'rumi.lastBackup', heads: 'rumi.heads', suppliers: 'rumi.suppliers',
};
const read = (k, fallback) => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const getSettings = () => ({ ...DEFAULT_SETTINGS, ...read(LS.settings, {}) });
export const saveSettings = s => write(LS.settings, s);
export const getMenu = () => read(LS.menu, null) || defaultMenu();
export const saveMenu = m => write(LS.menu, m);
export const getStaff = () => read(LS.staff, []);
export const getHeads = () => read(LS.heads, null) || DEFAULT_HEADS.map(h => ({ ...h }));
export const saveHeads = h => write(LS.heads, h);
export const getSuppliers = () => read(LS.suppliers, []);
export const saveSuppliers = s => write(LS.suppliers, s);
export const saveStaff = s => write(LS.staff, s);

export async function ensureSeed() {
  if (!localStorage.getItem(LS.menu)) saveMenu(defaultMenu());
  if (getStaff().length === 0) {
    const { pin, ...rest } = DEFAULT_ADMIN;
    saveStaff([{ ...rest, pinHash: await hashPin(pin) }]);
  }
}

/** Daily order number: resets to 1 each calendar day. */
export function nextOrderNo() {
  const today = dayKey();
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
      const req = indexedDB.open('rumi-pos', 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('orders')) d.createObjectStore('orders', { keyPath: 'id' }).createIndex('day', 'day');
        if (!d.objectStoreNames.contains('shifts')) d.createObjectStore('shifts', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('purchases')) d.createObjectStore('purchases', { keyPath: 'id' }).createIndex('day', 'day');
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

export const putOrder = async o => { o.updatedAt = Date.now(); await tx('orders', 'readwrite', s => s.put(o)); notify('orders'); return o; };
export const getOrder = id => tx('orders', 'readonly', s => s.get(id));
export const allOrders = () => tx('orders', 'readonly', s => s.getAll());
export async function ordersBetween(fromDay, toDay) {
  return tx('orders', 'readonly', s => s.index('day').getAll(IDBKeyRange.bound(fromDay, toDay)));
}
export const putShift = async sh => { await tx('shifts', 'readwrite', s => s.put(sh)); notify('shifts'); return sh; };
export const allShifts = () => tx('shifts', 'readonly', s => s.getAll());
export const putPurchase = async p => { p.updatedAt = Date.now(); await tx('purchases', 'readwrite', s => s.put(p)); notify('purchases'); return p; };
export const allPurchases = () => tx('purchases', 'readonly', s => s.getAll());
export async function purchasesBetween(fromDay, toDay) {
  return tx('purchases', 'readonly', s => s.index('day').getAll(IDBKeyRange.bound(fromDay, toDay)));
}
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
    orders: await allOrders(), shifts: await allShifts(), purchases: await allPurchases(),
  }, null, 1);
}

export async function importBackup(text) {
  const data = JSON.parse(text);
  if (data.app !== 'rumi-pos' || !Array.isArray(data.orders)) throw new Error('This is not a RUMI POS backup file.');
  saveSettings(data.settings || {});
  if (Array.isArray(data.staff) && data.staff.length) saveStaff(data.staff);
  if (data.menu?.items) saveMenu(data.menu);
  if (data.counter) write(LS.counter, data.counter);
  if (Array.isArray(data.heads)) saveHeads(data.heads);
  if (Array.isArray(data.suppliers)) saveSuppliers(data.suppliers);
  await tx('orders', 'readwrite', s => { s.clear(); data.orders.forEach(o => s.put(o)); });
  await tx('shifts', 'readwrite', s => { s.clear(); (data.shifts || []).forEach(o => s.put(o)); });
  await tx('purchases', 'readwrite', s => { s.clear(); (data.purchases || []).forEach(o => s.put(o)); });
  notify('orders');
}

export async function resetAll() {
  Object.values(LS).forEach(k => localStorage.removeItem(k));
  await tx('orders', 'readwrite', s => s.clear());
  await tx('shifts', 'readwrite', s => s.clear());
  await tx('purchases', 'readwrite', s => s.clear());
}
