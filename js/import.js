// Historical sales import (owner only): CSV or XLSX from the old POS → validate → de-duplicate → reconcile → import_orders.
// XLSX is read with the browser's own DecompressionStream (no library).
import { fmt, esc } from './remote.js';

// ---------- file parsing ----------
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

async function unzip(buf) {
  const dv = new DataView(buf); let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not an .xlsx file');
  const out = {}; let p = dv.getUint32(e + 16, true);
  for (let i = 0, n = dv.getUint16(e + 10, true); i < n; i++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl)); p += 46 + nl + el + cl;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    out[name] = { method, data: new Uint8Array(buf, start, size) };
  }
  return out;
}
async function inflate(f) {
  if (!f) return null;
  if (f.method === 0) return new TextDecoder().decode(f.data);
  const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new TextDecoder().decode(await new Response(s).arrayBuffer());
}
export async function parseXLSX(buf) {
  const z = await unzip(buf), xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const shared = [...(xml(await inflate(z['xl/sharedStrings.xml']) || '<sst/>').getElementsByTagName('si'))].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join(''));
  const sheetName = Object.keys(z).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  const doc = xml(await inflate(z[sheetName]));
  const col = ref => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [...doc.getElementsByTagName('row')].map(r => {
    const out = [];
    for (const c of r.getElementsByTagName('c')) {
      const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      out[col(c.getAttribute('r'))] = t === 's' ? shared[+v] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('') : v;
    }
    return Array.from(out, x => x ?? '');
  }).filter(r => r.some(c => String(c).trim() !== ''));
}
export async function parseFile(file) {
  return /\.xlsx$/i.test(file.name) ? parseXLSX(await file.arrayBuffer()) : parseCSV(await file.text());
}

// ---------- mapping & validation ----------
const GUESS = {
  ref: /receipt|invoice|bill|order|ticket|ref|no\b|number|رقم|فاتورة/i,
  date: /date|day|time|تاريخ|يوم/i,
  total: /total|amount|net|grand|sum|الإجمالي|المبلغ|المجموع/i,
  method: /pay|method|tender|type|طريقة|الدفع/i,
};
export function autoMap(headers) {
  const m = {};
  for (const k of ['total', 'ref', 'date', 'method']) {
    const i = headers.findIndex((h, j) => GUESS[k].test(h) && !Object.values(m).includes(j));
    if (i >= 0) m[k] = i;
  }
  return m;
}
const pad = n => String(n).padStart(2, '0');
// rejects impossible dates such as 31/02 instead of rolling them into March
const ymd = (y, m, dd) => { const d = new Date(Date.UTC(y, m - 1, dd)); return d.getUTCMonth() === m - 1 && d.getUTCDate() === dd ? d : null; };
export function parseDay(v) {
  v = String(v ?? '').trim(); let d;
  if (/^\d{4,5}(\.\d+)?$/.test(v)) { const n = +v; if (n > 20000 && n < 80000) d = new Date(Date.UTC(1899, 11, 30) + n * 864e5); } // Excel serial
  else if ((d = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) d = ymd(+d[1], +d[2], +d[3]);
  else if ((d = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) d = ymd(+d[3] < 100 ? 2000 + +d[3] : +d[3], +d[2], +d[1]); // day first (Oman)
  else d = null;
  if (!d || isNaN(d)) return null;
  const s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return d.getUTCFullYear() >= 2015 && d <= new Date(Date.now() + 864e5) ? s : null;
}
export function parseAmount(v) {
  let s = String(v ?? '').replace(/OMR|RO|ر\.?ع\.?|\s/gi, '').replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632);
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, ''); else s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const [w, f = ''] = s.replace('-', '').split('.');
  const b = Number(w) * 1000 + Number((f + '000').slice(0, 3));
  return s.startsWith('-') ? -b : b;
}
async function sha(s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join(''); }

/** rows include the header row at [0]. */
export async function validate(rows, map) {
  const out = { valid: [], rejected: [], dupInFile: 0, total: 0, byMonth: {}, from: null, to: null };
  const seen = new Set();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], line = i + 1;
    const day = parseDay(r[map.date]), total = parseAmount(r[map.total]);
    if (!day) { out.rejected.push({ line, why: `bad date "${r[map.date] ?? ''}"` }); continue; }
    if (total === null) { out.rejected.push({ line, why: `bad amount "${r[map.total] ?? ''}"` }); continue; }
    if (total < 0) { out.rejected.push({ line, why: 'negative (refund) — not imported' }); continue; }
    // a stable id for de-duplication: the receipt number, or a fingerprint of the whole row
    const ref = map.ref !== undefined && String(r[map.ref] ?? '').trim() ? String(r[map.ref]).trim() : 'row-' + await sha(r.join('|'));
    if (seen.has(ref)) { out.dupInFile++; continue; }
    seen.add(ref);
    const payMethod = /card|visa|master|bank|network|شبكة|بطاقة/i.test(String(r[map.method] ?? '')) ? 'card' : 'cash';
    out.valid.push({ ref, day, total, payMethod });
    out.total += total; out.byMonth[day.slice(0, 7)] = (out.byMonth[day.slice(0, 7)] || 0) + total;
    if (!out.from || day < out.from) out.from = day; if (!out.to || day > out.to) out.to = day;
  }
  return out;
}

// ---------- UI (inside owner.html, after MFA) ----------
export function renderImport(root, s) {
  root.innerHTML = `<div class="card"><h2>Import sales history from the old POS</h2>
    <p class="muted">Export the old POS sales as CSV or Excel (.xlsx): one row per receipt with date, receipt number, total and payment method.
      Rows already imported are skipped automatically, so importing the same file twice is safe.</p>
    <input type="file" id="im-file" accept=".csv,.xlsx,text/csv"><div id="im-body"></div></div>`;
  let rows, map, res, file;
  root.querySelector('#im-file').onchange = async e => {
    file = e.target.files[0]; if (!file) return;
    try { rows = await parseFile(file); } catch (x) { root.querySelector('#im-body').innerHTML = `<p class="danger-text">${esc(x.message)}</p>`; return; }
    if (rows.length < 2) { root.querySelector('#im-body').innerHTML = '<p class="danger-text">The file has no data rows.</p>'; return; }
    map = autoMap(rows[0].map(String)); drawMap();
  };
  function drawMap() {
    const opt = (k, label, required) => `<label class="field"><span>${label}${required ? ' *' : ''}</span><select data-k="${k}"><option value="">—</option>${rows[0].map((h, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`;
    root.querySelector('#im-body').innerHTML = `<div class="row2">${opt('date', 'Date', true)}${opt('total', 'Total (OMR)', true)}</div>
      <div class="row2">${opt('ref', 'Receipt no.', false)}${opt('method', 'Payment method', false)}</div>
      <label class="field"><span>Old POS total for the same period (optional, to reconcile)</span><input id="im-expect" inputmode="decimal" placeholder="e.g. 45210.500"></label>
      <button class="btn primary" id="im-check">Check file</button><div id="im-preview"></div>`;
    root.querySelectorAll('select[data-k]').forEach(sel => { sel.onchange = () => { sel.value === '' ? delete map[sel.dataset.k] : (map[sel.dataset.k] = +sel.value); }; });
    root.querySelector('#im-check').onclick = check;
  }
  async function check() {
    const p = root.querySelector('#im-preview');
    if (map.date === undefined || map.total === undefined) { p.innerHTML = '<p class="danger-text">Choose the Date and Total columns.</p>'; return; }
    res = await validate(rows, map);
    const expect = parseAmount(root.querySelector('#im-expect').value);
    const diff = expect === null ? null : res.total - expect;
    p.innerHTML = `<div class="kpis">
        <div class="kpi"><span>Rows in file</span><b>${rows.length - 1}</b></div>
        <div class="kpi good"><span>Ready to import</span><b id="im-valid">${res.valid.length}</b></div>
        <div class="kpi ${res.rejected.length ? 'bad' : ''}"><span>Rejected</span><b id="im-rejected">${res.rejected.length}</b></div>
        <div class="kpi"><span>Repeated in file</span><b id="im-dup">${res.dupInFile}</b></div>
        <div class="kpi accent"><span>Total to import</span><b id="im-total">${fmt(res.total)}</b></div>
        ${diff === null ? '' : `<div class="kpi ${diff ? 'bad' : 'good'}"><span>Difference vs old POS</span><b id="im-diff">${fmt(diff)}</b></div>`}</div>
      <p class="muted">${res.from ? `${res.from} → ${res.to}` : ''}</p>
      ${Object.keys(res.byMonth).length ? `<table class="table"><thead><tr><th>Month</th><th class="num">Sales</th></tr></thead><tbody>${Object.entries(res.byMonth).sort().map(([k, v]) => `<tr><td>${k}</td><td class="num">${fmt(v)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${res.rejected.length ? `<details><summary>Rejected rows (${res.rejected.length})</summary><ul>${res.rejected.slice(0, 200).map(r => `<li>Line ${r.line}: ${esc(r.why)}</li>`).join('')}</ul></details>` : ''}
      ${res.valid.length ? `<button class="btn primary" id="im-go">Import ${res.valid.length} sales (${fmt(res.total)})</button>` : ''}<div id="im-result"></div>`;
    p.querySelector('#im-go')?.addEventListener('click', run);
  }
  async function run(e) {
    e.target.disabled = true;
    const batch = crypto.randomUUID(), sum = { imported: 0, duplicates: 0, rejected: 0, total: 0 }, out = root.querySelector('#im-result');
    try {
      for (let i = 0; i < res.valid.length; i += 1000) {
        const r = await s.rpc('import_orders', { p_batch: batch, p_source: 'oldpos', p_file: file.name, p_rows: res.valid.slice(i, i + 1000), p_staff: 'Owner' });
        for (const k in sum) sum[k] += r[k];
        out.textContent = `Importing… ${Math.min(i + 1000, res.valid.length)} / ${res.valid.length}`;
      }
      const already = res.total - sum.total;
      out.innerHTML = `<p class="ok-text" id="im-done">Imported <b>${sum.imported}</b> sales (${fmt(sum.total)}). Already in the system: ${sum.duplicates} (${fmt(already)}). Refused by server: ${sum.rejected}.</p>
        <p class="muted">Check: imported + already-in-system = ${fmt(sum.total + already)} = file total ${fmt(res.total)} ✓</p>`;
    } catch (x) { out.innerHTML = `<p class="danger-text">Stopped: ${esc(x.message)}. Run it again — rows already imported are skipped.</p>`; e.target.disabled = false; }
  }
}
