// Shared runtime state + permission helpers.
import { getSettings, getMenu, getStaff } from './store.js';
import { hashPin } from './util.js';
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
}

export const isAdmin = () => S.user?.role === 'admin';

export async function findStaffByPin(pin, roleFilter) {
  const hash = await hashPin(pin);
  return getStaff().find(st => st.pinHash === hash && (!roleFilter || st.role === roleFilter)) || null;
}

/** Admins pass straight through; cashiers need an admin to type their PIN. Returns the approving admin or null. */
export async function requireAdmin(reason) {
  if (isAdmin()) return S.user;
  const pin = await pinPrompt('Admin approval', reason);
  if (!pin) return null;
  const admin = await findStaffByPin(pin, 'admin');
  if (!admin) { toast('Wrong admin PIN', 'err'); return null; }
  return admin;
}
