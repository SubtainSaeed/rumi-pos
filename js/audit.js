// Turns "before / after" of a config list into readable activity entries: who added, changed or removed what.
const SKIP = new Set(['id', 'sort', 'updatedAt', 'mustChange']);
const short = v => typeof v !== 'string' ? (v && typeof v === 'object' ? JSON.stringify(v).slice(0, 160) : v)
  : v.startsWith('data:') ? '(photo)' : v.length > 160 ? v.slice(0, 157) + '…' : v;

function fieldChanges(a, b, whole) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP.has(k) || JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    if (k === 'pinHash') { if (!whole) out.push({ f: 'PIN', to: 'changed' }); continue; } // never log PIN hashes
    out.push({ f: k, from: short(a[k]), to: short(b[k]) });
  }
  return out;
}

export function diffList(entity, before = [], after = []) {
  const old = new Map(before.map(x => [x.id, x])), seen = new Set(), out = [];
  for (const b of after) {
    const a = old.get(b.id); seen.add(b.id);
    if (!a) out.push({ action: 'add', entity, name: b.name || b.id, changes: fieldChanges({}, b, true) });
    else { const ch = fieldChanges(a, b); if (ch.length) out.push({ action: 'change', entity, name: b.name || b.id, changes: ch }); }
  }
  for (const a of before) if (!seen.has(a.id)) out.push({ action: 'remove', entity, name: a.name || a.id, changes: fieldChanges(a, {}, true) });
  return out;
}

export function diffObject(entity, name, a = {}, b = {}) {
  const ch = fieldChanges(a, b);
  return ch.length ? [{ action: 'change', entity, name, changes: ch }] : [];
}
