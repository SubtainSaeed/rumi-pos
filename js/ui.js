// Modals, toasts and the PIN pad.
import { esc } from './util.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  let el = $('#toast');
  if (!el) { el = h('<div id="toast" role="status" aria-live="polite"></div>'); document.body.appendChild(el); }
  el.textContent = msg;
  el.className = 'show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 2600);
}

/**
 * openModal({ title, body, actions:[{label, cls, onClick}], wide, onClose })
 * onClick may return false to keep the modal open. Returns { el, close }.
 */
export function openModal({ title = '', body = '', actions = [], wide = false, cls = '', onClose } = {}) {
  const back = h(`<div class="modal-back"><div class="modal ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      ${title ? `<header class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn x" aria-label="Close">✕</button></header>` : ''}
      <div class="modal-body"></div>
      ${actions.length ? '<footer class="modal-foot"></footer>' : ''}
    </div></div>`);
  const bodyEl = $('.modal-body', back);
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    back.remove(); document.removeEventListener('keydown', onKey); onClose?.();
  };
  const onKey = e => { if (e.key === 'Escape' && back === $$('.modal-back').at(-1)) close(); };
  document.addEventListener('keydown', onKey);
  $('.x', back)?.addEventListener('click', close);
  const foot = $('.modal-foot', back);
  for (const a of actions) {
    const b = h(`<button class="btn ${a.cls || ''}">${esc(a.label)}</button>`);
    b.addEventListener('click', async () => {
      const r = await a.onClick?.();
      if (r !== false) close();
    });
    foot.appendChild(b);
  }
  document.body.appendChild(back);
  setTimeout(() => { if (!bodyEl.contains(document.activeElement)) $('input,select,textarea', bodyEl)?.focus(); }, 30);
  return { el: back, body: bodyEl, close };
}

export function confirmDialog(title, message, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    openModal({
      title, body: `<p>${esc(message)}</p>`, onClose: () => res(false),
      actions: [
        { label: 'Cancel', cls: 'ghost', onClick: () => res(false) },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => res(true) },
      ],
    });
  });
}

export function alertDialog(title, message) {
  return new Promise(res => openModal({ title, body: `<p>${esc(message)}</p>`, onClose: res, actions: [{ label: 'OK', cls: 'primary' }] }));
}

/** Numeric PIN pad. Resolves the typed PIN, or null if cancelled. */
export function pinPrompt(title, subtitle = '') {
  return new Promise(res => {
    let pin = '', done = false;
    const body = h(`<div class="pinpad">
      ${subtitle ? `<p class="muted center">${esc(subtitle)}</p>` : ''}
      <div class="pin-dots" aria-live="polite"></div>
      <input class="pin-hidden" type="password" inputmode="numeric" autocomplete="off" aria-label="PIN" maxlength="6">
      <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'C', 0, '⌫'].map(k => `<button class="key" data-k="${k}">${k}</button>`).join('')}</div>
      <button class="btn primary block pin-ok">OK</button>
    </div>`);
    const dots = $('.pin-dots', body), input = $('.pin-hidden', body);
    const draw = () => { dots.innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join(''); input.value = pin; };
    const m = openModal({ title, body, cls: 'pin-modal', onClose: () => { if (!done) res(null); } });
    const submit = () => { if (pin.length >= 4) { done = true; res(pin); m.close(); } };
    body.addEventListener('click', e => {
      const k = e.target.closest('.key')?.dataset.k;
      if (k === undefined) return;
      if (k === 'C') pin = ''; else if (k === '⌫') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k;
      draw();
    });
    input.addEventListener('input', () => { pin = input.value.replace(/\D/g, '').slice(0, 6); draw(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    $('.pin-ok', body).addEventListener('click', submit);
    draw();
  });
}

/** Simple form dialog. fields: [{name,label,type,value,options,placeholder,required}] → resolves values or null. */
export function formDialog(title, fields, okLabel = 'Save', validate) {
  return new Promise(res => {
    let done = false;
    const body = h(`<form class="form" novalidate>${fields.map(f => fieldHtml(f)).join('')}<p class="form-error" hidden></p></form>`);
    const submit = async () => {
      const vals = {};
      for (const f of fields) {
        const el = body.elements[f.name];
        vals[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'file' ? el.files[0] || null : el.value.trim();
      }
      const missing = fields.find(f => f.required && !vals[f.name]);
      const err = missing ? `${missing.label} is required.` : await validate?.(vals);
      if (err) { const p = $('.form-error', body); p.textContent = err; p.hidden = false; return false; }
      done = true; res(vals);
    };
    body.addEventListener('submit', e => { e.preventDefault(); $('.modal-foot .primary', m.el).click(); });
    const m = openModal({
      title, body, onClose: () => { if (!done) res(null); },
      actions: [{ label: 'Cancel', cls: 'ghost' }, { label: okLabel, cls: 'primary', onClick: submit }],
    });
  });
}

export function fieldHtml(f) {
  const id = 'f-' + f.name;
  const v = esc(f.value ?? '');
  if (f.type === 'checkbox') {
    return `<label class="check"><input type="checkbox" name="${f.name}" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label>`;
  }
  let input;
  if (f.type === 'select') {
    input = `<select id="${id}" name="${f.name}">${f.options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(f.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (f.type === 'file') {
    input = `<input id="${id}" name="${f.name}" type="file" accept="${esc(f.accept || 'image/*')}">`;
  } else if (f.type === 'textarea') {
    input = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 3}" placeholder="${esc(f.placeholder || '')}">${v}</textarea>`;
  } else {
    input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${v}" placeholder="${esc(f.placeholder || '')}" ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} autocomplete="off">`;
  }
  return `<div class="field"><label for="${id}">${esc(f.label)}</label>${input}${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</div>`;
}
