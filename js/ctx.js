// Shared runtime state + permission helpers.
import { getSettings, getMenu, getStaff, saveStaffQuiet, setActorSource } from './store.js';
import { hashPin, verifyPinHash, isLegacyHash, setDayCutoff, dayCutoff } from './util.js';
import { pinPrompt, toast } from './ui.js';

export const S = {
  user: null,          // logged-in staff member
  settings: getSettings(),
  menu: getMenu(),
  shift: null,         // open shift or null
  view: 'sell',
};

export function reloadConfig() {
  S.settings = getSettings();
  S.menu = getMenu();
  setDayCutoff(dayCutoff(S.settings.hours));
}
setDayCutoff(dayCutoff(S.settings.hours));

export const ADMIN_ROLES = ['super', 'admin'];
export const isAdmin = () => ADMIN_ROLES.includes(S.user?.role);
export const isSuper = () => S.user?.role === 'super';
setActorSource(() => S.user); // the activity log records the logged-in person

// ---- PIN brute-force guard (per device): 5 free tries, then 30 s lock doubling up to 15 min ----
const GUARD = 'rumi.pinGuard';
const guard = () => { try { return JSON.parse(localStorage.getItem(GUARD)) || { fails: 0, until: 0 }; } catch { return { fails: 0, until: 0 }; } };
export function pinLockedFor() { return Math.max(0, guard().until - Date.now()); }
function recordFail() {
  const g = guard(); g.fails++;
  if (g.fails >= 5) g.until = Date.now() + Math.min(15 * 60e3, 30e3 * 2 ** (g.fails - 5));
  localStorage.setItem(GUARD, JSON.stringify(g));
}
const recordOk = () => localStorage.removeItem(GUARD);
function lockedMessage() {
  const s = Math.ceil(pinLockedFor() / 1000);
  toast(`Too many wrong PINs. Try again in ${s >= 60 ? Math.ceil(s / 60) + ' min' : s + ' s'}.`, 'err');
}

/** Verify one staff member's PIN with lockout; upgrades old hashes. Returns true/false. */
export async function checkPin(staff, pin) {
  if (pinLockedFor()) { lockedMessage(); return false; }
  if (!(await verifyPinHash(pin, staff.pinHash))) { recordFail(); if (pinLockedFor()) lockedMessage(); else toast('Wrong PIN', 'err'); return false; }
  recordOk();
  if (isLegacyHash(staff.pinHash)) {
    const all = getStaff(), me = all.find(x => x.id === staff.id);
    me.pinHash = await hashPin(pin); saveStaffQuiet(all); staff.pinHash = me.pinHash;
  }
  return true;
}

export async function findStaffByPin(pin, roleFilter) {
  if (pinLockedFor()) { lockedMessage(); return null; }
  for (const st of getStaff()) {
    if (roleFilter && ![].concat(roleFilter).includes(st.role)) continue;
    if (await verifyPinHash(pin, st.pinHash)) { recordOk(); return st; }
  }
  recordFail();
  return null;
}

/** Admins pass straight through; cashiers need an admin to type their PIN. Returns the approving admin or null. */
export async function requireAdmin(reason) {
  if (isAdmin()) return S.user;
  if (pinLockedFor()) { lockedMessage(); return null; }
  const pin = await pinPrompt('Admin approval', reason);
  if (!pin) return null;
  const admin = await findStaffByPin(pin, ADMIN_ROLES);
  if (!admin) { if (pinLockedFor()) lockedMessage(); else toast('Wrong admin PIN', 'err'); return null; }
  return admin;
}
