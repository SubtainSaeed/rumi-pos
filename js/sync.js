// Cloud sync: every finished order / purchase / shift goes into an IndexedDB outbox and is pushed to Supabase
// (rpc sync_push). The server de-duplicates by id, so retries are safe (idempotent). Config (menu, staff,
// heads, suppliers, settings) is pushed first when it changed, so purchases never reference unknown heads.
import { getReceipt, allOrders, putOrder, outboxAll, outboxDelete, queueAll, getCloud, saveCloud, configDirty, clearConfigDirty, getMenu, getStaff, getSettings, getHeads, getSuppliers, onChange, fromCloudBackup, applyCloudConfig, mergeCloudRecords } from './store.js';

const URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 200;
let running = null, timer = null;
export const syncState = { last: 0, error: '', pending: 0, online: [] };
const listeners = new Set();
export const onSync = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => fn(syncState));

export const isConfigured = () => { const c = getCloud(); return !!(c.url && c.anonKey && c.refresh); };
export const rejectedList = () => getCloud().rejected || [];

async function auth(body, grant) {
  const c = getCloud();
  const r = await fetch(`${c.url}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST', headers: { apikey: c.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || `Sign-in failed (${r.status})`);
  saveCloud({ ...getCloud(), access: j.access_token, refresh: j.refresh_token, expiresAt: Date.now() + (j.expires_in - 60) * 1000 });
}

/** One-time device sign-in with the till account (email + password typed by the owner). */
export async function connect(url, anonKey, email, password) {
  url = url.trim().replace(/\/+$/, '');
  if (!URL_RE.test(url)) throw new Error('Project URL must look like https://xxxx.supabase.co');
  saveCloud({ ...getCloud(), url, anonKey: anonKey.trim(), email: email.trim(), rejected: [] });
  await auth({ email: email.trim(), password }, 'password');
  // a café already set up on another device: take its staff, menu and settings instead of uploading this device's
  // factory ones (which would switch the real staff off and bring back the default Admin)
  clearConfigDirty();
  const joined = await pullConfig(true);
  await queueAll(); // first connection uploads all existing history
  if (!joined) saveCloud({ ...getCloud(), configDirtyAll: true }); // first device: the cloud takes this one's config
  return syncNow();
}
export function disconnect() { const c = getCloud(); saveCloud({ url: c.url, anonKey: c.anonKey }); emit(); }

async function token() {
  const c = getCloud();
  if (!c.access || Date.now() > (c.expiresAt || 0)) await auth({ refresh_token: c.refresh }, 'refresh_token');
  return getCloud().access;
}

async function rpc(name, args, retried) {
  const c = getCloud();
  const r = await fetch(`${c.url}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: c.anonKey, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args) });
  if (r.status === 401 && !retried) { saveCloud({ ...getCloud(), expiresAt: 0 }); return rpc(name, args, true); }
  const j = await r.json().catch(() => null);
  // 404 = function not on the server yet (migration pending): keep the records queued instead of refusing them
  if (!r.ok) { const e = new Error(j?.message || `Server error ${r.status}`); e.server = r.status !== 404; throw e; }
  return j;
}
export { rpc as cloudRpc };
async function rest(path) {
  const c = getCloud();
  const r = await fetch(`${c.url}/rest/v1/${path}`, { headers: { apikey: c.anonKey, Authorization: `Bearer ${await token()}` } });
  if (!r.ok) { const e = new Error(`Server error ${r.status}`); e.server = true; throw e; }
  return r.json();
}

// ---------- kitchen tickets (for a separate kitchen screen) ----------
const ORDER = ['new', 'preparing', 'ready', 'served'];
const ticketLabel = o => o.customer?.carPlate ? `${o.customer.name || ''} · ${o.customer.carPlate}` : o.type === 'dine' ? `Dine-in T${o.table}` : o.type === 'delivery' ? 'Delivery' : 'Takeaway';
const ticket = o => ({ id: o.id, no: o.no, source: o.source === 'online' ? 'online' : 'pos', label: ticketLabel(o), status: o.kitchenStatus,
  lines: o.lines.map(l => ({ qty: l.qty, name: l.name, mods: l.mods.map(m => m.name), note: l.note || '' })) });
async function syncTickets() {
  const recent = (await allOrders()).filter(o => !o.fromCloud && o.kitchenStatus && ['paid', 'held'].includes(o.status) && Date.now() - o.createdAt < 864e5);
  if (!recent.length) return;
  const sent = getCloud().ktSent || {};
  const todo = recent.filter(o => sent[o.id] !== o.kitchenStatus + o.lines.length);
  for (let i = 0; i < todo.length; i += 100) await rpc('kitchen_upsert', { p: todo.slice(i, i + 100).map(ticket) });
  // pull status moves made on the kitchen screen
  const remote = await rest('kitchen_tickets?select=id,status');
  for (const r of remote) {
    const o = recent.find(x => x.id === r.id);
    if (o && ORDER.indexOf(r.status) > ORDER.indexOf(o.kitchenStatus)) {
      o.kitchenStatus = r.status; o.kitchenAt = { ...(o.kitchenAt || {}), [r.status]: Date.now() }; await putOrder(o);
    }
  }
  const fresh = {}; (await allOrders()).filter(o => o.kitchenStatus && Date.now() - o.createdAt < 864e5).forEach(o => { fresh[o.id] = o.kitchenStatus + o.lines.length; });
  saveCloud({ ...getCloud(), ktSent: fresh });
}

// ---------- QR (online) orders ----------
async function syncOnline() {
  syncState.online = await rest('online_orders?status=eq.pending&order=created_at.asc&select=id,code,created_at,first_name,last_name,phone,car_plate,note,lines,total,lang');
  // close accepted QR orders once the till has taken payment
  for (const o of (await allOrders()).filter(x => x.onlineOrderId && x.status === 'paid' && !x.onlineClosed)) {
    await rpc('complete_online_order', { p_id: o.onlineOrderId, p_pos_order: o.id });
    o.onlineClosed = true; await putOrder(o);
  }
}
export async function decideOnline(id, accept, staff, reason) {
  const r = await rpc('decide_online_order', { p_id: id, p_accept: accept, p_staff: staff, p_reason: reason || null });
  syncState.online = syncState.online.filter(x => x.id !== id); emit();
  return r;
}

// ---------- config made on other devices (staff, menu, settings, purchase heads, suppliers) ----------
const hashOf = v => { const t = JSON.stringify(v ?? null); let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return h; };
const PULL_EVERY = 14000; // laptop, tablet and phone stay in step within about 15 seconds
/** Downloads the café config (always when forced). Returns false while the cloud has none yet. */
async function pullConfig(force) {
  const c = getCloud();
  if (!force && Date.now() - (c.cfgPulledAt || 0) < PULL_EVERY) return true;
  const [settings, staff, menu_categories, modifier_groups, menu_items, purchase_heads, suppliers] = await Promise.all(['settings?select=key,value',
    'staff?select=id,name,role,pin_hash,must_change,active', 'menu_categories?select=*', 'modifier_groups?select=*', 'menu_items?select=*',
    'purchase_heads?select=*', 'suppliers?select=*'].map(rest));
  const cfg = fromCloudBackup({ tables: { settings, staff, menu_categories, modifier_groups, menu_items, purchase_heads, suppliers } });
  if (!cfg.staff.length) return false; // nothing set up in the cloud yet
  const got = { staff: cfg.staff };
  if (Object.keys(cfg.settings || {}).length) got.settings = cfg.settings;
  if (cfg.menu) got.menu = cfg.menu;
  if (cfg.heads.length) got.heads = cfg.heads;
  got.suppliers = cfg.suppliers;
  // apply only what changed in the cloud since the last download, so local screens are not redrawn for nothing
  const seen = force ? {} : (c.cfgSeen || {}), next = {}, changed = {};
  for (const k in got) { next[k] = hashOf(got[k]); if (seen[k] !== next[k]) changed[k] = got[k]; }
  const applied = applyCloudConfig(changed);
  for (const k in changed) if (!applied.includes(k)) delete next[k]; // not applied (local change waiting): try again next time
  saveCloud({ ...getCloud(), cfgPulledAt: Date.now(), cfgSeen: { ...seen, ...next } });
  return true;
}

// ---------- sales / purchases / money entries made on other devices ----------
/** This month and last month (what a till may read). After the first full download only new rows and new voids are fetched. */
async function pullRecords() {
  const c = getCloud();
  if (Date.now() - (c.recPulledAt || 0) < PULL_EVERY) return;
  const d = new Date(), from = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const fromDay = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-01`;
  const startedAt = new Date(Date.now() - 120000).toISOString(); // 2 min overlap: a slow clock never skips a row
  const since = c.recSince && c.recFrom === fromDay ? `&or=${encodeURIComponent(`(received_at.gt.${c.recSince},void_at.gt.${c.recSince})`)}` : '';
  const [orders, purchases, ledger] = await Promise.all(['orders', 'purchases', 'ledger'].map(t => rest(`${t}?select=*&day=gte.${fromDay}${since}`)));
  await mergeCloudRecords(fromCloudBackup({ tables: { orders, purchases, ledger } }));
  saveCloud({ ...getCloud(), recPulledAt: Date.now(), recSince: startedAt, recFrom: fromDay });
}

async function pushConfig(staffName) {
  const all = getCloud().configDirtyAll;
  const d = all ? { menu: 1, staff: 1, settings: 1, heads: 1, suppliers: 1 } : configDirty();
  if (!Object.keys(d).length) return;
  const p = {};
  if (d.menu) p.menu = getMenu();
  if (d.staff) p.staff = getStaff().map(({ id, name, role, pinHash, mustChange }) => ({ id, name, role, pinHash, mustChange }));
  if (d.settings) p.settings = getSettings();
  if (d.heads) p.heads = getHeads();
  if (d.suppliers) p.suppliers = getSuppliers();
  await rpc('push_config', { p, p_staff_name: staffName || 'device' });
  clearConfigDirty(); saveCloud({ ...getCloud(), configDirtyAll: false });
}

function reject(entry, reason) {
  const c = getCloud();
  c.rejected = [{ key: entry.key, kind: entry.kind, no: entry.rec.no, amount: entry.rec.total ?? entry.rec.amount, reason, at: Date.now() }, ...(c.rejected || [])].slice(0, 200);
  saveCloud(c);
}

async function pushBatch(entries) {
  const p = { orders: [], purchases: [], shifts: [], ledger: [] };
  entries.forEach(e => p[e.kind === 'ledger' ? 'ledger' : e.kind + 's'].push(e.rec));
  const res = await rpc('sync_push', { p });
  for (const r of res) {
    const e = entries.find(x => x.kind === r.kind && x.rec.id === r.id); if (!e) continue;
    if (String(r.result).startsWith('rejected')) reject(e, r.result);
    await outboxDelete(e.key, e.v);
  }
}

// activity log entries go to the append-only cloud audit log; the server ignores ids it already has
async function pushActivity(entries) {
  await rpc('activity_push', { p: entries.map(e => e.rec) });
  for (const e of entries) await outboxDelete(e.key, e.v);
}

// receipt photos go to the private 'receipts' storage bucket as <purchase id>.jpg (insert only: never replaced)
async function pushReceipts(entries) {
  for (const e of entries) {
    const r0 = await getReceipt(e.rec.id);
    if (r0) {
      const c = getCloud(), send = async () => fetch(`${c.url}/storage/v1/object/receipts/${e.rec.id}.jpg`, { method: 'POST',
        headers: { apikey: c.anonKey, Authorization: `Bearer ${await token()}`, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: r0.blob });
      let r = await send();
      if (r.status === 401) { saveCloud({ ...getCloud(), expiresAt: 0 }); r = await send(); }
      const txt = r.ok ? '' : await r.text().catch(() => '');
      const already = /duplicate|already exists/i.test(txt) || r.status === 409;
      if (!r.ok && !already) {
        // bucket not set up yet (404) → keep it queued; anything else is refused by the server
        const err = new Error(`Receipt upload failed (${r.status})`); err.server = r.status !== 404 && r.status < 500; throw err;
      }
    }
    await outboxDelete(e.key, e.v);
  }
}

let followUp = null;
export function syncNow(staffName) {
  // not connected / offline: nothing to do. Checked before `running` is set — an early return inside the run
  // would leave `running` set forever and the follow-up below would then loop without end (page hang).
  if (!isConfigured() || !navigator.onLine) return Promise.resolve(syncState);
  // a run is in flight: queue exactly one more so changes made meanwhile are not missed
  if (running) return followUp || (followUp = running.then(() => { followUp = null; return syncNow(staffName); }));
  running = (async () => {
    try {
      await pushConfig(staffName);
      await pullConfig();
      let entries = await outboxAll();
      for (const e of entries.filter(x => !UUID_RE.test(x.rec.id || ''))) { reject(e, 'rejected:invalid id'); await outboxDelete(e.key, e.v); }
      entries = (await outboxAll()).sort((a, b) => a.seq - b.seq);
      const isAct = e => e.kind === 'activity', isRc = e => e.kind === 'receipt';
      for (const [list, push] of [[entries.filter(e => !isAct(e) && !isRc(e)), pushBatch], [entries.filter(isAct), pushActivity], [entries.filter(isRc), pushReceipts]]) {
        for (let i = 0; i < list.length; i += BATCH) {
          const chunk = list.slice(i, i + BATCH);
          try { await push(chunk); } catch (err) {
            if (!err.server) throw err;
            // the whole batch rolled back on the server: retry one by one to isolate the bad record
            for (const e of chunk) {
              try { await push([e]); } catch (e2) { if (!e2.server) throw e2; reject(e, 'rejected:' + e2.message); await outboxDelete(e.key, e.v); }
            }
          }
        }
      }
      await pullRecords();
      await syncOnline();
      await syncTickets();
      Object.assign(syncState, { last: Date.now(), error: '' });
      saveCloud({ ...getCloud(), lastSync: syncState.last });
    } catch (err) {
      syncState.error = err.message || String(err);
    } finally {
      syncState.pending = (await outboxAll()).length;
      running = null; emit();
    }
    return syncState;
  })();
  return running;
}

export function startSync() {
  syncState.last = getCloud().lastSync || 0;
  const kick = () => { clearTimeout(timer); timer = setTimeout(() => syncNow(), 3000); };
  onChange(k => { if (['orders', 'purchases', 'shifts', 'ledger', 'activity', 'config'].includes(k)) kick(); });
  addEventListener('online', kick);
  setInterval(() => syncNow(), 15000);
  kick();
}
