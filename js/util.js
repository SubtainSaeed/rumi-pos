// Small shared helpers. Money is always an integer number of baisa (1 OMR = 1000 baisa).

export function fmt(baisa) {
  const n = Math.round(Number(baisa) || 0);
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  return `${sign}OMR ${Math.floor(a / 1000)}.${String(a % 1000).padStart(3, '0')}`;
}

/** "1.8" -> 1800, "2" -> 2000, ".5" -> 500. Extra decimals beyond 3 are dropped. Returns NaN if invalid. */
export function parseOMR(text) {
  const s = String(text ?? '').trim().replace(/^OMR\s*/i, '');
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return NaN;
  const [whole, frac = ''] = s.split('.');
  return Number(whole || '0') * 1000 + Number((frac + '000').slice(0, 3));
}

/** baisa -> "1.800" (for input fields) */
export function toOMRText(baisa) {
  return fmt(baisa).replace('OMR ', '');
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const x = [...b].map(n => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function dayKey(d = new Date()) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export function fmtDateTime(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const PBKDF2_ITER = 100000;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/** Salted, slow PIN hash: "pbkdf2$<iter>$<salt>$<hash>". */
export async function hashPin(pin, salt) {
  salt = salt || hex(crypto.getRandomValues(new Uint8Array(16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITER }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${salt}$${hex(bits)}`;
}

/** Checks a PIN against a stored hash (new PBKDF2 format or the v1 SHA-256 format). */
export async function verifyPinHash(pin, stored) {
  if (!stored) return false;
  if (stored.startsWith('pbkdf2$')) return (await hashPin(pin, stored.split('$')[2])) === stored;
  return (await legacyHashPin(pin)) === stored;
}
export const isLegacyHash = stored => !String(stored).startsWith('pbkdf2$');

async function legacyHashPin(pin) {
  const data = new TextEncoder().encode('rumi-pos:' + pin);
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 5381; // fallback for non-secure contexts
  for (const b of data) h = ((h << 5) + h + b) | 0;
  return 'djb2-' + (h >>> 0).toString(16);
}

export function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid().slice(0, 8);
}

export function downloadFile(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
