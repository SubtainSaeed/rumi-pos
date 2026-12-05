// 80 mm thermal layouts (browser print): customer receipt, kitchen ticket, Z report.
import { fmt, esc, fmtDateTime, toOMRText, PAY_LABEL } from './util.js';
import { lineTotal, lineUnit } from './calc.js';

const typeLabel = o => o.type === 'dine' ? `Dine-in · Table ${esc(o.table || '-')}` : o.type === 'delivery' ? 'Delivery' : 'Takeaway';

function customerBlock(o) {
  if (o.type !== 'delivery' && !o.customer?.name) return '';
  const c = o.customer || {};
  return `<div class="r-cust">${c.name ? `<div>${esc(c.name)}</div>` : ''}${c.phone ? `<div>${esc(c.phone)}</div>` : ''}${c.address ? `<div>${esc(c.address)}</div>` : ''}</div>`;
}

export function receiptHtml(o, s) {
  const pay = (o.payments || []).map(p => `<div class="r-row"><span>${PAY_LABEL[p.method] || p.method}</span><span>${fmt(p.amount)}</span></div>`).join('');
  const status = o.status === 'void' ? '<div class="r-stamp">VOID</div>' : o.status === 'refunded' ? '<div class="r-stamp">REFUNDED</div>' : '';
  return `<div class="receipt">
    <img class="r-logo" src="assets/logo-dark.png" alt="RUMI Café">
    <div class="r-center r-small">${esc(s.address)}<br>Orders: ${esc(s.phone)} · Instagram ${esc(s.instagram)}${s.vatEnabled && s.vatNumber ? `<br>VAT No. ${esc(s.vatNumber)}` : ''}</div>
    ${status}
    <div class="r-orderno">Order #${o.no}</div>
    <div class="r-center">${typeLabel(o)}</div>
    <div class="r-row r-small"><span>${fmtDateTime(o.paidAt || o.createdAt)}</span><span>Cashier: ${esc(o.staffName || '')}</span></div>
    ${customerBlock(o)}
    <hr>
    ${o.lines.map(l => `<div class="r-item">
        <div class="r-row"><span>${l.qty} × ${esc(l.name)}</span><span>${fmt(lineTotal(l))}</span></div>
        ${l.mods.map(m => `<div class="r-mod">+ ${esc(m.name)}${m.price ? ` (+${toOMRText(m.price)})` : ''}</div>`).join('')}
        ${l.qty > 1 ? `<div class="r-mod">@ ${fmt(lineUnit(l))} each</div>` : ''}
        ${l.note ? `<div class="r-mod">Note: ${esc(l.note)}</div>` : ''}
      </div>`).join('')}
    <hr>
    <div class="r-row"><span>Subtotal</span><span>${fmt(o.subtotal)}</span></div>
    ${o.discountAmt ? `<div class="r-row"><span>Discount${o.discount?.type === 'pct' ? ` (${o.discount.value}%)` : ''}</span><span>-${fmt(o.discountAmt)}</span></div>` : ''}
    ${o.tax ? `<div class="r-row"><span>VAT ${o.vatRate}%${o.vatInclusive ? ' (incl.)' : ''}</span><span>${fmt(o.tax)}</span></div>` : ''}
    <div class="r-row r-total"><span>TOTAL</span><span>${fmt(o.total)}</span></div>
    ${pay}
    ${o.tendered ? `<div class="r-row"><span>Cash tendered</span><span>${fmt(o.tendered)}</span></div>` : ''}
    ${o.change ? `<div class="r-row r-bold"><span>Change</span><span>${fmt(o.change)}</span></div>` : ''}
    <hr>
    <div class="r-center r-footer">${esc(s.receiptFooter).replace(/\n/g, '<br>')}</div>
    <img class="r-qr" src="assets/review-qr.svg" alt="Google review QR code">
    <div class="r-center r-small">Rate us on Google ★★★★★</div>
  </div>`;
}

export function kitchenHtml(o) {
  return `<div class="receipt kitchen">
    <div class="r-orderno big">#${o.no}</div>
    <div class="r-center r-bold">${typeLabel(o).toUpperCase()}</div>
    <div class="r-center r-small">${fmtDateTime(o.createdAt)}</div>
    ${o.customer?.name ? `<div class="r-center">${esc(o.customer.name)}</div>` : ''}
    <hr>
    ${o.lines.map(l => `<div class="k-item"><div class="k-name">${l.qty} × ${esc(l.name)}</div>
      ${l.mods.map(m => `<div class="k-mod">+ ${esc(m.name)}</div>`).join('')}
      ${l.note ? `<div class="k-note">⚠ ${esc(l.note)}</div>` : ''}</div>`).join('')}
    <hr>
    <div class="r-center r-small">${o.lines.reduce((s, l) => s + l.qty, 0)} items</div>
  </div>`;
}

export function zReportHtml(sum, s, title, rangeText, staffName) {
  const row = (a, b) => `<div class="r-row"><span>${a}</span><span>${b}</span></div>`;
  return `<div class="receipt">
    <img class="r-logo" src="assets/logo-dark.png" alt="RUMI Café">
    <div class="r-orderno">${esc(title)}</div>
    <div class="r-center r-small">${esc(rangeText)}<br>Printed ${fmtDateTime(Date.now())} by ${esc(staffName)}</div>
    <hr>
    ${row('Orders', sum.orders)}
    ${row('Gross sales', fmt(sum.gross))}
    ${row('Discounts', '-' + fmt(sum.discounts))}
    ${sum.tax ? row('VAT', fmt(sum.tax)) : ''}
    <div class="r-row r-total"><span>NET SALES</span><span>${fmt(sum.total)}</span></div>
    ${row('Average ticket', fmt(sum.average))}
    <hr>
    ${row('Cash', fmt(sum.cash))}
    ${row('Card', fmt(sum.card))}
    ${sum.transfer ? row('Transfer', fmt(sum.transfer)) : ''}
    ${row(`Refunds (${sum.refundCount})`, fmt(sum.refunds))}
    ${row(`Voids (${sum.voidCount})`, fmt(sum.voids))}
    <hr>
    <div class="r-bold">Sales by category</div>
    ${sum.categories.map(c => row(`${esc(c.name)} (${c.qty})`, fmt(c.sales))).join('') || '<div class="r-small">—</div>'}
    <hr>
    <div class="r-bold">Top items</div>
    ${sum.topItems.slice(0, 10).map(i => row(`${i.qty} × ${esc(i.name)}`, fmt(i.sales))).join('') || '<div class="r-small">—</div>'}
    <hr>
    <div class="r-center r-small">End of report</div>
  </div>`;
}

export async function printHtml(html) {
  const area = document.getElementById('print-area');
  area.innerHTML = html;
  await Promise.all([...area.querySelectorAll('img')].map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; })));
  window.print();
}
