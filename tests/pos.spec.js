// End-to-end check of a full café day: login, sell, modifiers, cash/card/split, hold/recall,
// discount, void, kitchen, reports and shift close. Also saves screenshots to docs/screenshots.
const { test, expect } = require('@playwright/test');
const path = require('path');

const shots = path.join(__dirname, '..', 'docs', 'screenshots');
const top = page => page.locator('.modal-back').last();
const calm = page => page.waitForFunction(() => !document.querySelector('#toast.show'));

async function pin(page, digits) {
  const m = top(page);
  await expect(m.locator('.pinpad')).toBeVisible();
  for (const d of digits) await m.locator(`.key[data-k="${d}"]`).click();
  await m.locator('.pin-ok').click();
}
// admins are not asked for a shift at login: open it from the shift pill
async function openShiftNow(page) { await page.evaluate(() => { import('/js/shift.js').then(m => m.openShiftDialog()); }); await expect(top(page)).toContainText('Open shift'); }
async function modalButton(page, name) { await top(page).locator('.modal-foot button', { hasText: name }).click(); }
const exact = s => new RegExp('^' + s.replace(/[()]/g, '\\$&') + '$');
async function addSimple(page, name) { await page.locator('.tile-name', { hasText: exact(name) }).click(); }

test('a full day at RUMI Café', async ({ page }) => {
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  await page.goto('/');

  await test.step('first login forces a new admin PIN, then open shift', async () => {
    await expect(page.locator('.hint')).toContainText('1234');
    await page.locator('.staff-tile').first().click();
    await pin(page, '1234');
    await pin(page, '1234'); // new PIN cannot be 1234
    await expect(page.locator('#toast')).toContainText('other than 1234');
    await pin(page, '2580');
    await pin(page, '2580');
    await expect(page.locator('#user-chip')).toBeVisible();
    await expect(page.locator('.modal-back')).toHaveCount(0); // an admin is not asked to open a shift
    await openShiftNow(page);
    await expect(top(page)).toContainText('Open shift');
    await top(page).locator('input[name=float]').fill('20.000');
    await modalButton(page, 'Open shift');
    await expect(page.locator('#shift-pill')).toHaveText('Shift open');
  });

  await test.step('2× Last Dance + 1× Kinza = OMR 5.500, cash 10 → change 4.500', async () => {
    await addSimple(page, 'Last Dance'); // one tap, no options window
    await expect(page.locator('.modal-back')).toHaveCount(0);
    await addSimple(page, 'Last Dance');
    await expect(page.locator('.line').first()).toContainText('Last Dance');
    await expect(page.locator('#grand-total')).toHaveText('OMR 5.200');
    await addSimple(page, 'Kinza (any flavour)');
    await expect(page.locator('#grand-total')).toHaveText('OMR 5.500');
    await page.locator('#grid').evaluate(el => el.scrollTo(0, 0));
    await page.waitForTimeout(2800); // let the "added" toast fade
    await page.screenshot({ path: path.join(shots, '1-sell.png') });
    await page.locator('#btn-pay').click();
    const m = top(page);
    await m.locator('.key[data-k="1"]').click();
    await m.locator('.key[data-k="0"]').click();
    await expect(m.locator('#change-due')).toHaveText('OMR 4.500');
    await calm(page);
    await page.screenshot({ path: path.join(shots, '2-payment.png') });
    await m.locator('#pay-go').click();
    await expect(top(page)).toContainText('Order #1 paid');
    await expect(top(page).locator('.change-big')).toContainText('OMR 4.500');
    await modalButton(page, 'New order');
  });

  await test.step('burger, then tap the line to make it a meal and add a note; quick cash 5 → change 2.700; receipt layout', async () => {
    await addSimple(page, 'Rumi Classic');
    await page.locator('.line .line-main').first().click();
    await top(page).locator('.chip', { hasText: 'Make it a meal (fries + Kinza)' }).click();
    await top(page).locator('#mod-note').fill('no onions');
    await top(page).locator('.modal-foot .primary').click();
    const line = page.locator('.line').first();
    await expect(line).toContainText('Make it a meal (fries + Kinza)');
    await expect(line).toContainText('no onions');
    await expect(page.locator('#grand-total')).toHaveText('OMR 2.300');
    await page.locator('.seg [data-type=dine]').click();
    await page.locator('#btn-pay').click();
    await expect(page.locator('#toast')).toContainText('table');
    await page.locator('#f-table').fill('4');
    await page.locator('#btn-pay').click();
    await top(page).locator('[data-q="5"]').click();
    await expect(top(page).locator('#change-due')).toHaveText('OMR 2.700');
    await top(page).locator('#pay-go').click();
    const r = top(page).locator('.receipt');
    for (const text of ['Order #2', 'Dine-in · Table 4', '1 × Rumi Classic', 'Note: no onions',
      'Make it a meal (fries + Kinza) (+0.500)', 'TOTAL', 'OMR 2.300', 'Cash tendered', 'OMR 5.000', 'Change', 'OMR 2.700', 'Mawaleh South Marina, Yaqoot Building, Seeb, Muscat', '98183175', '@rumi_cafee']) {
      await expect(r).toContainText(text);
    }
    await expect(r.locator('.r-qr')).toHaveAttribute('src', /review-qr\.svg/);
    await expect(r.locator('.r-logo')).toBeVisible();
    const box = await r.boundingBox();
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(268); // 72 mm printable width ≈ 272 px
    expect(Math.round(box.width)).toBeLessThanOrEqual(310);
    await top(page).locator('.receipt-preview').evaluate(el => { el.style.maxHeight = 'none'; });
    await page.waitForFunction(() => [...document.querySelectorAll('.receipt img')].every(i => i.complete));
    await r.screenshot({ path: path.join(shots, '3-receipt.png') });
    await top(page).locator('.receipt-preview').evaluate(el => { el.style.maxHeight = ''; });
    await modalButton(page, 'Print receipt');
    expect(await page.evaluate(() => window.__printed)).toBe(1);
    await expect(page.locator('#print-area .receipt')).toContainText('Order #2');
    await modalButton(page, 'Kitchen ticket');
    await expect(page.locator('#print-area .kitchen')).toContainText('#2');
    await expect(page.locator('#print-area .kitchen')).not.toContainText('OMR');
    await modalButton(page, 'New order');
  });

  await test.step('hold, sell another order, recall and pay split', async () => {
    await addSimple(page, 'Plain Fries with Sauce');
    await addSimple(page, 'Water');
    await page.locator('#btn-hold').click();
    await expect(page.locator('#toast')).toContainText('Order #3 held');
    await expect(page.locator('#btn-held .badge')).toHaveText('1');
    await expect(page.locator('.lines .empty')).toBeVisible();
    await addSimple(page, 'Alfredo Pasta');
    await expect(page.locator('#grand-total')).toHaveText('OMR 2.200');
    await page.locator('#btn-pay').click();
    await top(page).locator('[data-m=card]').click();
    await top(page).locator('#pay-go').click();
    await expect(top(page)).toContainText('Order #4 paid');
    await modalButton(page, 'New order');
    await page.locator('#btn-held').click();
    await top(page).locator('.held-row', { hasText: '#3' }).locator('[data-act=recall]').click();
    await expect(page.locator('.ticket-head h2')).toHaveText('Order #3');
    await expect(page.locator('#grand-total')).toHaveText('OMR 0.900');
    await page.locator('#btn-pay').click();
    await top(page).locator('[data-m=split]').click();
    for (const k of ['.', '5']) await top(page).locator(`.key[data-k="${k}"]`).click();
    await expect(top(page).locator('#split-card')).toHaveText('OMR 0.400');
    await top(page).locator('#pay-go').click();
    await expect(top(page)).toContainText('Order #3 paid');
    await modalButton(page, 'New order');
    await expect(page.locator('#btn-held .badge')).toHaveText('0');
  });

  await test.step('10% discount on Family Feast → OMR 7.380 by card', async () => {
    await addSimple(page, 'Family Feast');
    await page.locator('#btn-disc').click();
    await top(page).locator('select[name=type]').selectOption('pct');
    await top(page).locator('input[name=value]').fill('10');
    await modalButton(page, 'Apply');
    await expect(page.locator('.sums .disc')).toContainText('-OMR 0.820');
    await expect(page.locator('#grand-total')).toHaveText('OMR 7.380');
    await page.locator('#btn-pay').click();
    await top(page).locator('[data-m=card]').click();
    await top(page).locator('#pay-go').click();
    await modalButton(page, 'New order');
  });

  await test.step('void order #4 with a reason', async () => {
    await page.locator('.nav [data-v=orders]').click();
    await page.locator('tr', { has: page.locator('td:first-child b', { hasText: /^4$/ }) }).click();
    await modalButton(page, 'Void');
    await top(page).locator('textarea[name=reason]').fill('entered by mistake');
    await modalButton(page, 'Void OMR 2.200');
    await expect(page.locator('tr', { has: page.locator('td:first-child b', { hasText: /^4$/ }) })).toContainText('Void');
  });

  await test.step('kitchen display shows paid tickets and moves them along', async () => {
    await page.locator('.nav [data-v=kitchen]').click();
    await expect(page.locator('.kcard')).toHaveCount(4); // #1 #2 #3 #5 (void #4 hidden)
    await page.locator('.kcard', { hasText: '#1' }).locator('[data-adv]').click();
    await expect(page.locator('.kcol[data-s=preparing] .kcard')).toHaveCount(1);
    await page.locator('.kcard', { hasText: '#2' }).locator('[data-adv]').click();
    await page.locator('.kcard', { hasText: '#2' }).locator('[data-adv]').click();
    await expect(page.locator('.kcol[data-s=ready] .kcard')).toHaveCount(1);
    await expect(page.locator('.kcol[data-s=ready]')).toContainText('no onions');
    await calm(page);
    await page.screenshot({ path: path.join(shots, '4-kitchen.png') });
    await page.locator('.kcard', { hasText: '#2' }).locator('[data-adv]').click();
    await expect(page.locator('.kcard')).toHaveCount(3);
  });

  await test.step('report totals', async () => {
    await page.locator('.nav [data-v=reports]').click();
    // paid: 5.500 + 2.300 + 0.900 + 7.380 = 16.080 over 4 orders
    await expect(page.locator('#r-total')).toHaveText('OMR 16.080');
    await expect(page.locator('#r-orders')).toHaveText('4');
    await expect(page.locator('#r-avg')).toHaveText('OMR 4.020');
    await expect(page.locator('#r-cash')).toHaveText('OMR 8.300');
    await expect(page.locator('#r-card')).toHaveText('OMR 7.780');
    await expect(page.locator('#r-top')).toContainText('Last Dance');
    await calm(page);
    await page.screenshot({ path: path.join(shots, '5-reports.png') });
    await page.locator('#r-z').click();
    await expect(page.locator('#print-area')).toContainText('NET SALES');
    await expect(page.locator('#print-area')).toContainText('OMR 16.080');
    const download = page.waitForEvent('download');
    await page.locator('#r-csv').click();
    expect((await download).suggestedFilename()).toMatch(/^rumi-sales-.*\.csv$/);
  });

  await test.step('close shift: expected 20.000 float + 8.300 cash = 28.300, counted 28.000', async () => {
    await page.locator('.nav [data-v=shift]').click();
    await expect(page.locator('#shift-expected')).toHaveText('OMR 28.300');
    await page.locator('#close-shift').click();
    await top(page).locator('input[name=counted]').fill('28.000');
    await modalButton(page, 'Close shift');
    await expect(top(page).locator('#shift-diff')).toHaveText('-OMR 0.300');
    const dl = page.waitForEvent('download');
    await modalButton(page, 'Download backup');
    const backup = JSON.parse(require('fs').readFileSync(await (await dl).path(), 'utf8'));
    expect(backup.app).toBe('rumi-pos');
    expect(backup.orders).toHaveLength(5);
    expect(backup.shifts[0].counted).toBe(28000);
    await modalButton(page, 'Done');
    await page.locator('.nav [data-v=settings]').click();
    await expect(page.locator('#bk-status')).not.toContainText('never');
    await expect(page.locator('#shift-pill')).toHaveText('No shift');
  });

  await test.step('menu manager: sold out item cannot be sold', async () => {
    await page.locator('.nav [data-v=menu]').click();
    await page.locator('tr', { hasText: 'Water' }).locator('.switch span').click();
    await page.locator('.nav [data-v=sell]').click();
    await expect(page.locator('.tile', { hasText: 'Water' })).toContainText('Sold out');
    await page.locator('.tile-name', { hasText: /^Water$/ }).click({ force: true }); // tile is aria-disabled
    await expect(page.locator('#toast')).toContainText('Water is sold out');
    await expect(page.locator('.lines .empty')).toBeVisible();
  });

  expect(errors).toEqual([]);
});

test('money maths has no floating point errors', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const { fmt, parseOMR } = await import('./js/util.js');
    const { totals } = await import('./js/calc.js');
    const line = (unit, qty) => ({ unit, qty, mods: [] });
    return {
      a: fmt(totals({ lines: [line(100, 3)] }).total),          // 0.1 × 3
      b: parseOMR('0.3') + parseOMR('0.6'),
      c: fmt(totals({ lines: [line(5000, 1)] }, { vatEnabled: true, vatRate: 5, vatInclusive: true }).tax),
      d: fmt(totals({ lines: [line(5000, 1)] }, { vatEnabled: true, vatRate: 5, vatInclusive: false }).total),
      e: fmt(-300),
    };
  });
  expect(r).toEqual({ a: 'OMR 0.300', b: 900, c: 'OMR 0.238', d: 'OMR 5.250', e: '-OMR 0.300' });
});

test('PIN lockout after 5 wrong tries, and PBKDF2 hashes', async ({ page }) => {
  await page.goto('/');
  for (let i = 0; i < 5; i++) {
    await page.locator('.staff-tile').first().click();
    await pin(page, '9999');
  }
  await expect(page.locator('#toast')).toContainText('Too many wrong PINs');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); // correct PIN is refused while locked
  await expect(page.locator('#toast')).toContainText('Too many wrong PINs');
  await expect(page.locator('.login')).toBeVisible();
  const h = await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.staff'))[0].pinHash);
  expect(h).toMatch(/^pbkdf2\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
});

test('purchases: drawer pay-out, custom heads, profit and void', async ({ page }) => {
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  await page.locator('.nav [data-v=purchases]').click();
  await page.locator('#p-add').click();
  const m = top(page);
  await m.locator('select[name=headId]').selectOption('vegetables');
  await m.locator('input[name=description]').fill('Tomatoes 10 kg');
  await m.locator('input[name=amount]').fill('3.200');
  await modalButton(page, 'Save purchase');
  await expect(page.locator('#p-total')).toHaveText('OMR 3.200');

  await page.locator('.nav [data-v=shift]').click();
  await expect(page.locator('#shift-paidout')).toHaveText('OMR 3.200');
  await expect(page.locator('#shift-expected')).toHaveText('OMR 16.800');

  await page.locator('.nav [data-v=purchases]').click();
  await page.locator('[data-tab=heads]').click();
  await page.locator('#h-add').click();
  await top(page).locator('input[name=name]').fill('Coffee beans');
  await top(page).locator('input[name=nameAr]').fill('بن');
  await modalButton(page, 'Save');
  await expect(page.locator('tbody')).toContainText('Coffee beans');
  await page.locator('tr', { hasText: 'Vegetables & Fruit' }).locator('[data-act=edit]').click();
  await top(page).locator('input[name=name]').fill('Veg');
  await modalButton(page, 'Save');
  await expect(page.locator('tbody')).toContainText('Veg');
  await page.locator('tr', { hasText: 'Veg' }).first().locator('[data-act=del]').count().then(n => expect(n).toBe(0)); // defaults can't be deleted

  await page.locator('.nav [data-v=reports]').click();
  await expect(page.locator('#r-expenses')).toHaveText('OMR 3.200');
  await expect(page.locator('#r-profit')).toHaveText('-OMR 3.200');
  await expect(page.locator('#r-heads')).toContainText('Veg');

  await page.locator('.nav [data-v=purchases]').click();
  await page.locator('[data-tab=list]').click();
  await page.locator('tr[data-id]').first().click();
  await modalButton(page, 'Void'); // admin is signed in, so no extra PIN
  await top(page).locator('textarea[name=reason]').fill('Wrong amount');
  await modalButton(page, 'Void OMR 3.200');
  await expect(page.locator('#p-total')).toHaveText('OMR 0.000');
  await expect(page.locator('tr[data-id]').first()).toContainText('Void');
  await page.locator('.nav [data-v=shift]').click();
  await expect(page.locator('#shift-expected')).toHaveText('OMR 20.000');
});

test('cloud sync: offline queue, retry, idempotent push, bad record isolated', async ({ page }) => {
  const server = { orders: new Map(), purchases: new Map(), shifts: new Map(), config: 0, calls: 0, down: true, logins: 0 };
  await page.route('https://demo.supabase.co/**', async route => {
    const url = route.request().url();
    if (server.down) return route.abort('internetdisconnected');
    if (url.includes('/auth/v1/token')) { server.logins++; return route.fulfill({ json: { access_token: 'a' + server.logins, refresh_token: 'r', expires_in: 3600 } }); }
    const body = route.request().postDataJSON();
    if (url.endsWith('/rpc/push_config')) { server.config++; return route.fulfill({ status: 204, body: '' }); }
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    if (!url.endsWith('/rpc/sync_push')) return route.fulfill({ status: 204, body: '' });
    server.calls++;
    const p = body.p, res = [];
    if (p.purchases.some(x => x.description === 'POISON')) return route.fulfill({ status: 400, json: { message: 'invalid input syntax' } });
    for (const k of ['orders', 'purchases', 'shifts']) for (const r of p[k]) {
      const m = server[k], had = m.has(r.id);
      m.set(r.id, r);
      res.push({ kind: k.slice(0, -1), id: r.id, result: had ? 'duplicate' : 'ok' });
    }
    return route.fulfill({ json: res });
  });
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('10.000');
  await modalButton(page, 'Open shift');
  await addSimple(page, 'Water');
  await page.locator('#btn-pay').click();
  await top(page).locator('[data-q=exact]').click();
  await top(page).locator('#pay-go').click();
  await expect(top(page)).toContainText('paid');
  await modalButton(page, 'New order');

  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#sy-on').click();
  const m = top(page);
  await m.locator('input[name=url]').fill('https://demo.supabase.co');
  await m.locator('input[name=anonKey]').fill('anon');
  await m.locator('input[name=email]').fill('till@example.com');
  await m.locator('input[name=password]').fill('x');
  await modalButton(page, 'Connect');
  await expect(m.locator('.form-error')).toBeVisible(); // server unreachable → stays on the form
  server.down = false;
  await modalButton(page, 'Connect');
  await expect(page.locator('#sy-pending')).toHaveText('0');
  expect(server.orders.size).toBe(1);
  expect(server.shifts.size).toBe(1);
  expect(server.config).toBe(1);

  // a purchase made offline waits in the outbox, then goes up once; a re-push is a harmless duplicate
  server.down = true;
  await page.evaluate(async () => {
    const st = await import('/js/store.js');
    await st.putPurchase({ id: crypto.randomUUID(), day: '2026-12-05', headId: 'gas', amount: 1500, method: 'cash_other', status: 'active', createdAt: Date.now() });
    await st.putPurchase({ id: crypto.randomUUID(), day: '2026-12-05', headId: 'gas', amount: 100, method: 'cash_other', status: 'active', description: 'POISON', createdAt: Date.now() });
  });
  await page.locator('#sy-now').click();
  await expect(page.locator('#sy-pending')).toHaveText('2');
  server.down = false;
  await page.locator('#sy-now').click();
  await expect(page.locator('#sy-pending')).toHaveText('0');
  expect(server.purchases.size).toBe(1); // the good one landed, the poison one was isolated and reported
  await expect(page.locator('#sy-status')).toContainText('refused by the server');
  const before = server.orders.size;
  await page.evaluate(async () => { const st = await import('/js/store.js'); await st.queueAll(); });
  await page.locator('#sy-now').click();
  await expect(page.locator('#sy-pending')).toHaveText('0');
  expect(server.orders.size).toBe(before);
});

test('QR menu: Arabic default, English toggle, meal option, order placed and accepted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let placed = null, status = 'pending';
  await page.route('**/menu/js/config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'var RUMI_CLOUD = { url: "https://demo.supabase.co", anonKey: "anon" };' }));
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url();
    if (u.includes('/public_menu')) return r.fulfill({ json: [
      { id: 'rumi-classic', name_en: 'Rumi Classic', name_ar: '', price: 1900, sold_out: false, mod_groups: ['meal'] },
      { id: 'water', name_en: 'Water', name_ar: '', price: 100, sold_out: true, mod_groups: [] }] });
    if (u.includes('/public_modifiers')) return r.fulfill({ json: [] });
    if (u.endsWith('/rpc/place_online_order')) { placed = r.request().postDataJSON().p; return r.fulfill({ json: { id: '11111111-1111-4111-8111-111111111111', code: 42, total: 2400 } }); }
    if (u.endsWith('/rpc/online_order_status')) return r.fulfill({ json: { status, code: 42, total: 2400 } });
    return r.fulfill({ status: 404, json: {} });
  });
  await page.goto('/menu/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#menuGrid .card')).toHaveCount(2); // only items live on the POS menu
  await expect(page.locator('#menuGrid')).toContainText('رومي كلاسيك');
  await expect(page.locator('#menuGrid')).toContainText('ر.ع 1.900'); // live price wins
  await expect(page.locator('#menuGrid .card.sold-out .add-btn')).toBeDisabled();
  await page.screenshot({ path: path.join(shots, '7-qr-menu-ar.png') });
  await page.locator('#langBtn').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('#menuGrid')).toContainText('Rumi Classic');

  await page.locator('#menuGrid .card', { hasText: 'Rumi Classic' }).locator('.add-btn').click();
  await page.locator('.mod-opt', { hasText: 'Make it a meal (fries + Kinza)' }).click();
  await expect(page.locator('#modalPrice')).toHaveText('OMR 2.400');
  await page.locator('#modalAdd').click();
  await expect(page.locator('#fabCount')).toHaveText('1');
  await page.locator('#fabCart').click();
  await expect(page.locator('#cartTotal')).toHaveText('OMR 2.400');
  await page.locator('#firstName').fill('Ahmed');
  await page.locator('#lastName').fill('Al Balushi');
  await page.locator('#phone').fill('123');
  await page.locator('#carPlate').fill('12345 AB');
  await page.locator('#placeBtn').click();
  await expect(page.locator('#formErr')).toContainText('valid Oman mobile');
  await page.locator('#phone').fill('+968 9123 4567');
  await page.locator('#placeBtn').click();
  await expect(page.locator('#formErr')).toContainText('agree');
  await page.locator('#consent').check();
  await page.screenshot({ path: path.join(shots, '8-qr-checkout.png') });
  await page.locator('#placeBtn').click();
  await expect(page.locator('#stCode')).toHaveText('42');
  await expect(page.locator('#stTitle')).toHaveText('Order received');
  expect(placed).toMatchObject({ firstName: 'Ahmed', lastName: 'Al Balushi', phone: '91234567', carPlate: '12345 AB', consent: true, lang: 'en',
    lines: [{ itemId: 'rumi-classic', qty: 1, mods: ['meal-0'] }] });
  status = 'accepted';
  await expect(page.locator('#stTitle')).toHaveText('Order accepted', { timeout: 8000 });
});

const jwt = claims => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');
const cloudConfig = r => r.fulfill({ contentType: 'text/javascript', body: 'var RUMI_CLOUD = { url: "https://demo.supabase.co", anonKey: "anon" };' });

test('QR order: cashier accepts → kitchen ticket → paid at car → closed on server', async ({ page }) => {
  const calls = [];
  const q = { id: '22222222-2222-4222-8222-222222222222', code: 5, created_at: new Date().toISOString(), first_name: 'Sara', last_name: 'Al Hinai', phone: '91234567',
    car_plate: '7788 RA', note: 'no onion', total: 2100, lang: 'ar',
    lines: [{ itemId: 'rumi-classic', name: 'Rumi Classic', catId: 'beef', unit: 1800, qty: 1, mods: [{ groupId: 'sauce', id: 'sauce-sig', name: 'Rumi Signature (mild)', price: 0 }], note: '' },
            { itemId: 'kinza-cola', name: 'Kinza Cola', catId: 'drinks', unit: 300, qty: 1, mods: [], note: '' }] };
  let pending = [q], tickets = [];
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url(), name = u.split('/').pop().split('?')[0];
    calls.push(name);
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: 'a', refresh_token: 'r', expires_in: 3600 } });
    if (u.includes('/online_orders')) return r.fulfill({ json: pending });
    if (u.includes('/kitchen_tickets')) return r.fulfill({ json: tickets });
    if (r.request().method() === 'GET') return r.fulfill({ json: [] }); // config tables: nothing set up in the cloud
    const body = r.request().postDataJSON();
    if (name === 'decide_online_order') { pending = []; return r.fulfill({ json: { id: q.id, status: 'accepted' } }); }
    if (name === 'kitchen_upsert') { body.p.forEach(t => { tickets = tickets.filter(x => x.id !== t.id).concat({ id: t.id, status: t.status }); }); return r.fulfill({ status: 204, body: '' }); }
    if (name === 'sync_push') return r.fulfill({ json: [...body.p.orders, ...body.p.shifts].map(x => ({ kind: x.lines ? 'order' : 'shift', id: x.id, result: 'ok' })) });
    return r.fulfill({ status: 204, body: '' });
  });
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('10.000');
  await modalButton(page, 'Open shift');
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#sy-on').click();
  const m = top(page);
  await m.locator('input[name=url]').fill('https://demo.supabase.co');
  await m.locator('input[name=anonKey]').fill('anon');
  await m.locator('input[name=email]').fill('till@example.com');
  await m.locator('input[name=password]').fill('x');
  await modalButton(page, 'Connect');
  await expect(page.locator('#online-btn b')).toHaveText('1');
  await page.locator('#online-btn').click();
  await expect(top(page)).toContainText('7788 RA');
  await top(page).locator('[data-act=accept]').click();
  await expect(page.locator('#toast')).toContainText('sent to kitchen');
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-v=kitchen]').click();
  await expect(page.locator('.kcol[data-s=new] .kcard')).toHaveCount(1);
  await expect(page.locator('.kcard')).toContainText('7788 RA · not paid');
  // kitchen screen on another device marks it ready → the till picks that up
  await expect.poll(() => tickets.length).toBe(1);
  tickets[0].status = 'ready';
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#sy-now').click();
  await page.locator('.nav [data-v=kitchen]').click();
  await expect(page.locator('.kcol[data-s=ready] .kcard')).toHaveCount(1);
  // pay at the car: Held → Recall → Pay, kitchen status is kept, QR order closed on the server
  await page.locator('.nav [data-v=sell]').click();
  await page.locator('#btn-held').click();
  await top(page).locator('.held-row').first().locator('[data-act=recall]').click();
  await expect(page.locator('#grand-total')).toHaveText('OMR 2.100');
  await page.locator('#btn-pay').click();
  await top(page).locator('[data-q=exact]').click();
  await top(page).locator('#pay-go').click();
  await modalButton(page, 'New order');
  await page.locator('.nav [data-v=kitchen]').click();
  await expect(page.locator('.kcol[data-s=ready] .kcard')).toHaveCount(1);
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#sy-now').click();
  await expect.poll(() => calls.includes('complete_online_order')).toBe(true);
});

test('kitchen role sees only the kitchen screen', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const st = await import('/js/store.js'), u = await import('/js/util.js');
    const all = st.getStaff(); all[0].mustChange = false; all[0].pinHash = await u.hashPin('2580');
    all.push({ id: 'k1', name: 'Chef', role: 'kitchen', pinHash: await u.hashPin('4321'), mustChange: false });
    st.saveStaff(all);
  });
  await page.reload();
  await page.locator('.staff-tile', { hasText: 'Chef' }).click();
  await pin(page, '4321');
  await expect(page.locator('.nav button')).toHaveCount(1);
  await expect(page.locator('.kds')).toBeVisible();
});

test('separate kitchen screen moves cloud tickets forward', async ({ page }) => {
  const set = [];
  await page.route('**/menu/js/config.js', cloudConfig);
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url();
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: jwt({ aal: 'aal1' }), refresh_token: 'r', expires_in: 3600 } });
    if (u.includes('/kitchen_tickets')) return r.fulfill({ json: [{ id: 't1', no: 9, source: 'online', label: 'Sara · 7788 RA', status: set.length ? 'preparing' : 'new',
      created_at: new Date().toISOString(), lines: [{ qty: 2, name: 'Last Dance', mods: ['Spicy Chipotle'], note: '' }] }] });
    if (u.endsWith('/rpc/kitchen_set')) { set.push(r.request().postDataJSON()); return r.fulfill({ status: 204, body: '' }); }
  });
  await page.goto('/kitchen.html');
  await page.locator('input[name=email]').fill('kitchen@example.com');
  await page.locator('input[name=password]').fill('x');
  await page.locator('button', { hasText: 'Sign in' }).click();
  await expect(page.locator('.kcol[data-s=new] .kcard')).toContainText('7788 RA');
  await expect(page.locator('.kcard')).not.toContainText('OMR');
  await page.locator('.kcard [data-adv]').click();
  await expect(page.locator('.kcol[data-s=preparing] .kcard')).toHaveCount(1);
  expect(set[0]).toEqual({ p_id: 't1', p_status: 'preparing' });
});

test('owner dashboard needs the authenticator code, then shows profit and backup status', async ({ page }) => {
  let verified = false;
  await page.route('**/menu/js/config.js', cloudConfig);
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url();
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: jwt({ aal: 'aal1' }), refresh_token: 'r', expires_in: 3600 } });
    if (u.endsWith('/auth/v1/user')) return r.fulfill({ json: { factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] } });
    if (u.endsWith('/factors/f1/challenge')) return r.fulfill({ json: { id: 'c1' } });
    if (u.endsWith('/factors/f1/verify')) {
      if (r.request().postDataJSON().code !== '123456') return r.fulfill({ status: 422, json: { msg: 'Invalid TOTP code entered' } });
      verified = true; return r.fulfill({ json: { access_token: jwt({ aal: 'aal2' }), refresh_token: 'r2', expires_in: 3600 } });
    }
    if (u.endsWith('/rpc/dash_summary')) {
      if (!verified) return r.fulfill({ status: 403, json: { message: 'mfa required' } });
      return r.fulfill({ json: { sales: 50000, orders: 20, discounts: 0, refunds: 0, voids: 0, cash_in: 30000, card_in: 20000, expenses: 12500,
        expenses_by_head: [{ head: 'Meat & Chicken', amount: 12500 }], by_day: [{ day: '2026-12-05', sales: 50000, expenses: 12500 }], online_pending: 1,
        shift_diffs: [], last_backup: { at: new Date(Date.now() - 2 * 36e5).toISOString(), ok: true, detail: 'ok' } } });
    }
    if (u.includes('/rest/v1/ledger?') && u.includes('kind=eq.talabat_settle')) return r.fulfill({ json: [{ amount: 4000 }, { amount: 1500 }] });
  });
  await page.goto('/owner.html');
  await page.locator('input[name=email]').fill('owner@example.com');
  await page.locator('input[name=password]').fill('x');
  await page.locator('button', { hasText: 'Sign in' }).click();
  await page.locator('input[name=code]').fill('000000');
  await page.locator('button', { hasText: 'Verify' }).click();
  await expect(page.locator('.form-error')).toContainText('Invalid');
  await page.locator('input[name=code]').fill('123456');
  await page.locator('button', { hasText: 'Verify' }).click();
  await expect(page.locator('#o-talabat')).toHaveText('OMR 5.500');
  await expect(page.locator('#o-profit')).toHaveText('OMR 43.000'); // 50 sales + 5.5 Talabat received − 12.5 expenses
  await expect(page.locator('#o-flow')).toHaveText('OMR 43.000');
  await expect(page.locator('#o-backup')).toContainText('OK · 2 h ago');
  await page.screenshot({ path: path.join(shots, '9-owner-dashboard.png'), fullPage: true });
});

test('restore drill: laptop backup restores into the POS with matching figures', async ({ page }) => {
  test.skip(!process.env.RESTORE_DRILL, 'run ops/backup/drill.sh first, then RESTORE_DRILL=1');
  const fs = require('fs'), dir = path.join(__dirname, '..', 'ops', 'backup', '.drill');
  const exp = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('0');
  await modalButton(page, 'Open shift');
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#bk-import').setInputFiles(path.join(dir, 'restore.json'));
  await modalButton(page, 'Restore');
  await expect(page.locator('#toast')).toContainText('Backup restored');
  await page.waitForLoadState('load');
  await page.waitForTimeout(1200);
  const got = await page.evaluate(async () => {
    const st = await import('/js/store.js');
    const o = await st.allOrders(), p = await st.allPurchases(), s = await st.allShifts();
    return { orders: o.length, paid: o.filter(x => x.status === 'paid').reduce((t, x) => t + x.total, 0), purchases: p.length, shifts: s.length,
      sample: o.find(x => x.id === 'aaaaaaaa-0000-0000-0000-000000000001') };
  });
  expect({ orders: got.orders, paid: got.paid, purchases: got.purchases, shifts: got.shifts }).toEqual(exp);
  expect(typeof got.sample.createdAt).toBe('number');
  expect(got.sample).toMatchObject({ total: 5500, tendered: 10000, change: 4500, payments: [{ method: 'cash', amount: 5500 }], kitchenStatus: 'preparing' });
});

test('historical import: CSV + XLSX parsed, validated, de-duplicated and reconciled', async ({ page }) => {
  const sent = [], seen = new Set();
  await page.route('**/menu/js/config.js', cloudConfig);
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url();
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: jwt({ aal: 'aal2' }), refresh_token: 'r', expires_in: 3600 } });
    if (u.endsWith('/rpc/dash_summary')) return r.fulfill({ json: { sales: 0, orders: 0, discounts: 0, refunds: 0, voids: 0, cash_in: 0, card_in: 0, expenses: 0, by_day: [], online_pending: 0 } });
    if (u.endsWith('/rpc/import_orders')) {
      const b = r.request().postDataJSON(); sent.push(b);
      let imported = 0, duplicates = 0, total = 0;
      for (const x of b.p_rows) { if (seen.has(x.ref)) duplicates++; else { seen.add(x.ref); imported++; total += x.total; } }
      return r.fulfill({ json: { imported, duplicates, rejected: 0, total } });
    }
    return r.fulfill({ json: [] }); // anything else (e.g. Talabat received list): empty
  });
  await page.goto('/owner.html');
  await page.locator('input[name=email]').fill('owner@example.com');
  await page.locator('input[name=password]').fill('x');
  await page.locator('button', { hasText: 'Sign in' }).click();
  await page.locator('#imp').click();

  // CSV (semicolon, day-first dates, "OMR" prefix, one row without receipt no., one impossible date)
  await page.locator('#im-file').setInputFiles(path.join(__dirname, 'fixtures', 'oldpos.csv'));
  await page.locator('#im-expect').fill('10.800');
  await page.locator('#im-check').click();
  await expect(page.locator('#im-valid')).toHaveText('4');
  await expect(page.locator('#im-rejected')).toHaveText('1');
  await expect(page.locator('#im-total')).toHaveText('OMR 10.800');
  await expect(page.locator('#im-diff')).toHaveText('OMR 0.000');
  await page.locator('#im-go').click();
  await expect(page.locator('#im-done')).toContainText('Imported 4 sales');
  expect(sent[0].p_rows.find(x => x.ref === 'A-2')).toMatchObject({ day: '2025-11-01', total: 5500, payMethod: 'card' });
  expect(sent[0].p_rows.find(x => x.day === '2025-11-03').ref).toMatch(/^row-[0-9a-f]{16}$/);

  // same CSV again → everything is a duplicate, nothing double-counted
  await page.locator('#im-file').setInputFiles(path.join(__dirname, 'fixtures', 'oldpos.csv'));
  await page.locator('#im-check').click();
  await page.locator('#im-go').click();
  await expect(page.locator('#im-done')).toContainText('Imported 0 sales');
  await expect(page.locator('#im-done')).toContainText('Already in the system: 4');

  // XLSX (deflate, shared strings, Excel serial dates, repeated receipt, bad date)
  await page.locator('#im-file').setInputFiles(path.join(__dirname, 'fixtures', 'oldpos.xlsx'));
  await page.locator('#im-expect').fill('');
  await page.locator('#im-check').click();
  await expect(page.locator('#im-valid')).toHaveText('3');
  await expect(page.locator('#im-dup')).toHaveText('1');
  await expect(page.locator('#im-rejected')).toHaveText('1');
  await expect(page.locator('#im-total')).toHaveText('OMR 18.050');
  await page.locator('#im-go').click();
  await expect(page.locator('#im-done')).toContainText('Imported 3 sales');
  expect(sent.at(-1).p_rows.find(x => x.ref === 'R-1001')).toMatchObject({ day: '2025-12-09', total: 3500, payMethod: 'cash' });
  expect(sent.at(-1).p_rows.find(x => x.ref === 'R-1003')).toMatchObject({ total: 1800, payMethod: 'card' });
});

test('money: transfer payment, Talabat received, deposit, balances and no duplicates', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  const bar = id => page.locator(`#${id} b`);
  // drawer and bank balances are not on the till screen; Settings shows them after the PIN
  await expect(page.locator('#mb-drawer, #mb-bank')).toHaveCount(0);
  const bal = async () => {
    await page.locator('.nav [data-v=settings]').click(); await page.locator('#bal-show').click(); await pin(page, '2580');
    const r = { drawer: await page.locator('#bal-drawer').textContent(), bank: await page.locator('#bal-bank').textContent() };
    await page.locator('.nav [data-v=sell]').click(); return r;
  };
  expect(await bal()).toEqual({ drawer: 'OMR 20.000', bank: 'OMR 0.000' });

  await test.step('online bank transfer payment', async () => {
    await addSimple(page, 'Kinza (any flavour)');
    await page.locator('#btn-pay').click();
    await top(page).locator('[data-m=transfer]').click();
    await expect(top(page).locator('#pay-go')).toHaveText('Transfer received — Complete');
    await top(page).locator('#pay-go').dblclick(); // a double tap records one sale only
    await expect(top(page)).toContainText('Transfer');
    await modalButton(page, 'New order');
    await expect(page.locator('#mb-transfer, #mb-talabat, #mb-due, #mb-drawer, #mb-bank')).toHaveCount(0); // bar shows today's cash and card only
    await expect(bar('mb-cash')).toHaveText('OMR 0.000');
    expect(await bal()).toEqual({ drawer: 'OMR 20.000', bank: 'OMR 0.300' });
  });

  await test.step('deposit cash to bank; duplicate warning; cannot deposit more than the drawer', async () => {
    const deposit = async amt => { await page.locator('#mb-money').click(); await top(page).locator('[data-k=deposit]').click();
      await top(page).locator('input[name=amount]').fill(amt); await modalButton(page, 'Save'); };
    await deposit('5.000');
    expect(await bal()).toEqual({ drawer: 'OMR 15.000', bank: 'OMR 5.300' });
    await deposit('5.000');
    await expect(top(page)).toContainText('Possible duplicate');
    await modalButton(page, 'Cancel');
    expect((await bal()).drawer).toBe('OMR 15.000');
    await deposit('50.000');
    await expect(top(page).locator('.form-error')).toContainText('Only OMR 15.000');
    await modalButton(page, 'Cancel');
  });

  await test.step('Talabat received: amount only, adds to the bank', async () => {
    await page.locator('#mb-money').click(); await top(page).locator('[data-k=talabat_settle]').click();
    await expect(top(page).locator('input')).toHaveCount(1); // nothing to fill but the amount
    await top(page).locator('input[name=amount]').fill('11.000'); await modalButton(page, 'Save');
    await expect(page.locator('#mb-money')).toBeVisible();
    expect((await bal()).bank).toBe('OMR 16.300');
  });

  await test.step('shift and settings', async () => {
    await page.locator('.nav [data-v=shift]').click();
    await expect(page.locator('#shift-moved')).toHaveText('OMR 5.000');
    await expect(page.locator('#shift-expected')).toHaveText('OMR 15.000');
    await page.locator('.nav [data-v=settings]').click();
    await expect(page.locator('#reset')).toHaveCount(0);
    await expect(page.getByText('Danger zone')).toHaveCount(0);
    await expect(page.locator('#hours-form input[name=o5]')).toHaveValue('16:00');
    await expect(page.locator('#hours-form input[name=c5]')).toHaveValue('01:00');
    await expect(page.locator('#hours-form input[name=o1]')).toHaveValue('12:00');
    // the hours table must sit inside its own card (a shared class name once pushed it over the card above)
    const card = await page.locator('#hours-form').boundingBox(), tbl = await page.locator('#hours-form tbody').boundingBox();
    expect(tbl.y).toBeGreaterThanOrEqual(card.y);
    expect(tbl.y + tbl.height).toBeLessThanOrEqual(card.y + card.height);
    await page.locator('#hours-form').screenshot({ path: path.join(__dirname, '..', 'test-results', 'hours-form.png') });
  });

  await test.step('after-midnight sales count for the previous business day', async () => {
    const r = await page.evaluate(async () => {
      const u = await import('/js/util.js');
      const hours = [['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['16:00', '01:00'], ['12:00', '00:00']];
      const cut = u.dayCutoff(hours); u.setDayCutoff(cut);
      return { cut, late: u.bizDay(new Date(2026, 11, 5, 0, 45)), after: u.bizDay(new Date(2026, 11, 5, 3, 5)) };
    });
    expect(r).toEqual({ cut: 180, late: '2026-12-04', after: '2026-12-05' });
  });
  expect(errors).toEqual([]);
});

test('a till that is not connected to the cloud stays responsive (no sync loop)', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  await addSimple(page, 'Kinza (any flavour)');
  await page.waitForTimeout(45000); // two background sync ticks (every 20 s) while not connected
  const t = Date.now();
  await page.evaluate(() => 1, null, { timeout: 3000 });
  expect(Date.now() - t).toBeLessThan(1000);
  await expect(page.locator('#grand-total')).toHaveText('OMR 0.300');
});

test('staff: super admin manages admins, and every change shows who did it in Activity', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  const settings = () => page.locator('.nav [data-v=settings]').click();
  const addStaff = async (name, role, p) => {
    await page.locator('#staff-add').click();
    await top(page).locator('input[name=name]').fill(name);
    await top(page).locator('select[name=role]').selectOption(role);
    await modalButton(page, 'Save');
    await pin(page, p); await pin(page, p);
    await expect(page.locator('#staff-rows')).toContainText(name);
  };
  const login = async (name, p, np) => {
    await page.locator('#user-chip').click(); await top(page).locator('[data-a=lock]').click();
    await page.locator('.staff-tile', { hasText: name }).click(); await pin(page, p);
    if (np) { await pin(page, np); await pin(page, np); }
    await expect(page.locator('#user-chip')).toContainText(name);
  };
  const row = name => page.locator('#staff-rows tr').filter({ has: page.locator('td:first-child b', { hasText: exact(name) }) });

  await test.step('first admin creates the super admin; super admin adds two admins and removes the default Admin', async () => {
    await settings();
    await addStaff('Subtain', 'super', '1357');
    await login('Subtain', '1357', '1470');
    await settings();
    await addStaff('Tayyab', 'admin', '3690');
    await addStaff('Saud', 'admin', '4826');
    await row('Admin').locator('[data-act=del]').click(); await modalButton(page, 'Delete');
    await expect(row('Admin')).toHaveCount(0);
    await expect(row('Subtain')).toContainText('Super admin');
    await expect(row('Subtain').locator('[data-act=del]')).toHaveCount(0); // cannot delete yourself
  });

  await test.step('an admin cannot touch other admins or create admins', async () => {
    await login('Tayyab', '3690', '3691');
    await expect(page.locator('.staff-tile')).toHaveCount(0);
    await settings();
    await expect(row('Subtain')).toContainText('Super admin only');
    await expect(row('Saud')).toContainText('Super admin only');
    await expect(row('Tayyab').locator('[data-act=edit]')).toHaveCount(1); // own name / PIN
    await page.locator('#staff-add').click();
    await expect(top(page).locator('select[name=role] option')).toHaveText(['Cashier', 'Kitchen (kitchen screen only)']);
    await modalButton(page, 'Cancel');
  });

  await test.step('menu add / change / remove by Tayyab is logged with his name', async () => {
    await page.locator('.nav [data-v=menu]').click();
    await page.locator('#m-add').click();
    await top(page).locator('input[name=name]').fill('Iced Spanish Latte');
    await top(page).locator('input[name=price]').fill('1.800');
    await modalButton(page, 'Save');
    const item = page.locator('tr', { hasText: 'Iced Spanish Latte' });
    await item.locator('[data-act=edit]').click();
    await top(page).locator('input[name=price]').fill('2.000');
    await modalButton(page, 'Save');
    await item.locator('[data-act=del]').click(); await modalButton(page, 'Delete');
    await expect(item).toHaveCount(0);
  });

  await test.step('Activity shows who added, changed and removed what — never PIN hashes', async () => {
    await page.locator('.nav [data-v=activity]').click();
    const list = page.locator('#a-list');
    const r = (who, act, what) => list.locator('tr', { hasText: what }).filter({ hasText: who }).filter({ hasText: act });
    await expect(r('Tayyab', 'Added', 'Menu item “Iced Spanish Latte”')).toContainText('Price: OMR 1.800');
    await expect(r('Tayyab', 'Changed', 'Menu item “Iced Spanish Latte”')).toContainText('Price: OMR 1.800 → OMR 2.000');
    await expect(r('Tayyab', 'Removed', 'Menu item “Iced Spanish Latte”')).toHaveCount(1);
    await expect(r('Subtain', 'Removed', 'Staff “Admin”')).toHaveCount(1);
    await expect(r('Subtain', 'Added', 'Staff “Saud”')).toContainText('Role: Admin');
    await expect(r('Admin', 'Added', 'Staff “Subtain”')).toContainText('Role: Super admin');
    await expect(r('Admin', 'Opened', 'Shift')).toHaveCount(1);
    await page.locator('.view').screenshot({ path: path.join(__dirname, '..', 'test-results', 'activity.png') });
    await page.locator('#a-who').selectOption('Tayyab');
    await expect(list.locator('tbody tr')).toHaveCount(3);
    await page.locator('#a-group').selectOption('staff'); await page.locator('#a-who').selectOption('');
    await expect(list.locator('tbody tr', { hasText: 'Menu item' })).toHaveCount(0);
    const raw = await page.evaluate(async () => JSON.stringify(await (await import('/js/store.js')).allActivity()));
    expect(raw).not.toContain('pbkdf2');
    const queued = await page.evaluate(async () => (await (await import('/js/store.js')).outboxAll()).filter(e => e.kind === 'activity').length);
    expect(queued).toBe(7); // 3 staff added, 1 removed, item added/changed/removed — waiting for the cloud log
  });
  expect(errors).toEqual([]);
});

test('second menu update adds the old-till items once, keeps the café own edits, logged in Activity', async ({ page }) => {
  await page.goto('/');
  const fresh = await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.menu')).items.map(i => `${i.name} ${i.price}`));
  expect(fresh).toEqual(expect.arrayContaining(['Shake 1000', 'Fresh Juice 800', 'Rumi Signature Tea 200', 'Zingeratha Wrap 1200', 'Sandos Sandwich 599']));
  // a till from before this update: no extra items, the café renamed tea itself and re-priced cheese balls
  await page.evaluate(async () => {
    const { EXTRA_ITEMS } = await import('/js/defaults.js');
    const m = JSON.parse(localStorage.getItem('rumi.menu'));
    m.items = m.items.filter(i => !EXTRA_ITEMS.some(e => e.id === i.id))
      .map(i => i.id === 'cheese-chilli-balls' ? { ...i, price: 1200 } : i)
      .concat({ id: 'my-tea', catId: 'drinks', name: 'rumi signature tea', price: 250, desc: '', modGroups: [], soldOut: false });
    localStorage.setItem('rumi.menu', JSON.stringify(m)); localStorage.removeItem('rumi.menuFix2');
  });
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem('rumi.menuFix2') === '1');
  const m = await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.menu')));
  const names = m.items.map(i => i.name);
  expect(names.filter(n => /signature tea/i.test(n))).toEqual(['rumi signature tea']); // not added twice
  expect(m.items.find(i => i.id === 'cheese-chilli-balls').price).toBe(1200);
  expect(m.items.find(i => i.id === 'shake')).toMatchObject({ catId: 'drinks', price: 1000 });
  expect(names.indexOf('Zingeratha Wrap')).toBe(names.indexOf('Zingeratha Twister') + 1);
  await page.reload(); // runs only once
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.menu')).items.length)).toBe(m.items.length);
  const log = await page.evaluate(async () => (await (await import('/js/store.js')).allActivity()).map(a => `${a.staff}|${a.action}|${a.name}`));
  expect(log).toContain('System update|add|Shake');
  expect(log.filter(l => l.startsWith('System update|add|'))).toHaveLength(7);
});

test('one-time menu update on an existing till: one Kinza item, burgers without the sauce step, logged in Activity', async ({ page }) => {
  await page.goto('/');
  // a till set up before the update: old menu saved, update not yet run
  await page.evaluate(() => {
    const K = ['Kinza Cola', 'Kinza Cola Zero', 'Kinza Lemon Zero', 'Kinza Blackcurrant', 'Kinza Citrus'];
    const m = JSON.parse(localStorage.getItem('rumi.menu'));
    m.modGroups = [{ id: 'meal', name: 'Make it a meal', min: 0, max: 1, options: K.map((k, i) => ({ id: 'meal-' + i, name: 'Meal with ' + k, price: 500 })) },
      { id: 'sauce', name: 'Choose your sauce', min: 1, max: 1, options: [{ id: 'sauce-sig', name: 'Rumi Signature (mild)', price: 0 }] }];
    m.items = m.items.filter(i => i.id !== 'kinza').map(i => i.catId === 'beef' ? { ...i, modGroups: ['meal', 'sauce'] } : i)
      .concat(K.map(k => ({ id: k.toLowerCase().replace(/ /g, '-'), catId: 'drinks', name: k, price: k === 'Kinza Citrus' ? 350 : 300, desc: '', modGroups: [], soldOut: false })));
    localStorage.setItem('rumi.menu', JSON.stringify(m)); localStorage.removeItem('rumi.menuFix1');
  });
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem('rumi.menuFix1') === '1');
  const m = await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.menu')));
  const drinks = m.items.filter(i => i.catId === 'drinks').map(i => `${i.name} ${i.price}`);
  expect(drinks).toEqual(['Water 100', 'Rumi Signature Tea 200', 'Peach Ice Tea 1500', 'Hibiscus Mixed Berries 1500', 'Shake 1000', 'Fresh Juice 800', 'Kinza (any flavour) 300', 'Kinza Citrus 350']); // a flavour the café re-priced is kept
  expect(m.items.filter(i => i.catId === 'beef').every(i => i.modGroups.join() === 'meal')).toBe(true);
  expect(m.modGroups.map(g => g.id)).toEqual(['meal']);
  expect(m.modGroups[0].options.map(o => o.name)).toEqual(['Make it a meal (fries + Kinza)']);
  await page.reload(); // runs only once
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rumi.menu')).items.length)).toBe(m.items.length);
  const log = await page.evaluate(async () => (await (await import('/js/store.js')).allActivity()).map(a => `${a.staff}|${a.action}|${a.name}`));
  expect(log).toContain('System update|add|Kinza (any flavour)');
  expect(log).toContain('System update|remove|Kinza Cola');
  expect(log).toContain('System update|remove|Choose your sauce');
});

test('purchase receipt photo: attached at entry, shrunk, shown, uploaded once to the private cloud bucket', async ({ page }) => {
  const uploads = [];
  await page.addInitScript(() => localStorage.setItem('rumi.cloud', JSON.stringify({ url: 'https://demo.supabase.co', anonKey: 'anon', refresh: 'r' })));
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url(), req = r.request();
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: 'a', refresh_token: 'r', expires_in: 3600 } });
    if (u.includes('/storage/v1/object/receipts/')) {
      const name = u.split('/').pop(), dup = uploads.some(x => x.name === name);
      uploads.push({ name, type: req.headers()['content-type'], size: (req.postDataBuffer() || Buffer.alloc(0)).length, upsert: req.headers()['x-upsert'] });
      return dup ? r.fulfill({ status: 400, json: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } }) : r.fulfill({ json: { Key: 'receipts/' + name } });
    }
    if (u.endsWith('/rpc/sync_push')) {
      const p = req.postDataJSON().p;
      return r.fulfill({ json: ['orders', 'purchases', 'shifts', 'ledger'].flatMap(k => p[k].map(x => ({ kind: k === 'ledger' ? 'ledger' : k.slice(0, -1), id: x.id, result: 'ok' }))) });
    }
    if (u.endsWith('/rpc/activity_push')) return r.fulfill({ json: 0 });
    if (req.method() === 'GET') return r.fulfill({ json: [] });
    return r.fulfill({ status: 204, body: '' });
  });
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  // a big phone-camera sized photo
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 3000; c.height = 4000; const g = c.getContext('2d');
    for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 7},60%,50%)`; g.fillRect((i * 97) % 3000, (i * 131) % 4000, 300, 200); }
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');

  await page.locator('.nav [data-v=purchases]').click();
  await page.locator('#p-add').click();
  const m = top(page);
  await m.locator('input[name=description]').fill('Chicken 20 kg');
  await m.locator('input[name=amount]').fill('24.000');
  await m.locator('input[name=photo]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: png });
  await modalButton(page, 'Save purchase');
  await expect(page.locator('#toast')).toContainText('with receipt photo');
  const row = page.locator('#p-list tr', { hasText: 'Chicken 20 kg' });
  await expect(row).toContainText('📎');

  await row.click();
  const img = top(page).locator('img.receipt-photo');
  await expect(img).toBeVisible();
  expect(await img.evaluate(i => [i.naturalWidth, i.naturalHeight])).toEqual([960, 1280]); // shrunk to 1280 px, portrait kept
  await expect(top(page).locator('.modal-foot button', { hasText: 'Add receipt photo' })).toHaveCount(0);
  await top(page).locator('.modal-foot button', { hasText: 'Void' }).waitFor();
  await page.keyboard.press('Escape');

  await expect.poll(() => uploads.length, { timeout: 15000 }).toBe(1);
  const pid = await page.evaluate(async () => (await (await import('/js/store.js')).allPurchases())[0].id);
  expect(uploads[0]).toMatchObject({ name: pid + '.jpg', type: 'image/jpeg', upsert: 'false' });
  expect(uploads[0].size).toBeLessThan(400 * 1024);
  // a second upload of the same receipt (e.g. after reconnecting) is accepted as already there
  const left = await page.evaluate(async () => {
    const st = await import('/js/store.js'), sy = await import('/js/sync.js');
    await st.queueAll(); await sy.syncNow();
    return { queued: (await st.outboxAll()).filter(e => e.kind === 'receipt').length, rejected: sy.rejectedList().length, error: sy.syncState.error };
  });
  expect(uploads.length).toBe(2);
  expect(left).toEqual({ queued: 0, rejected: 0, error: '' });
});

test('purchase without a photo can get one later; a non-photo file is refused', async ({ page }) => {
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('20.000');
  await modalButton(page, 'Open shift');
  await page.locator('.nav [data-v=purchases]').click();
  await page.locator('#p-add').click();
  await top(page).locator('input[name=amount]').fill('2.000');
  await top(page).locator('input[name=photo]').setInputFiles({ name: 'bill.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await modalButton(page, 'Save purchase');
  await expect(top(page).locator('.form-error')).toContainText('must be a photo');
  await top(page).locator('input[name=photo]').setInputFiles([]);
  await modalButton(page, 'Save purchase');
  const row = page.locator('#p-list tbody tr').first();
  await expect(row).not.toContainText('📎');
  await row.click();
  await top(page).locator('.modal-foot button', { hasText: 'Add receipt photo' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await top(page).locator('input[name=photo]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: png });
  await modalButton(page, 'Save photo');
  await expect(page.locator('#toast')).toContainText('Receipt photo saved');
  await expect(page.locator('#p-list tbody tr').first()).toContainText('📎');
});

test('go-live: test data removed, Pralix 1–5 Dec loaded with its purchase heads, logged, once only', async ({ page }) => {
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('10.000');
  await modalButton(page, 'Open shift');
  // test data: a voided order and a purchase made while trying the app
  await page.evaluate(async () => {
    const st = await import('/js/store.js');
    await st.putOrder({ id: crypto.randomUUID(), no: 1, day: '2026-12-01', status: 'void', voidReason: 'test', total: 10400, lines: [], payments: [] });
    await st.putPurchase({ id: crypto.randomUUID(), day: '2026-12-01', headId: 'meat', description: 'test', amount: 500, method: 'cash_drawer', status: 'active' });
  });
  await page.locator('.nav [data-v=settings]').click();
  await expect(page.locator('#golive-card')).toContainText('61 sales (OMR 295.300)');
  await page.locator('#golive-go').click();
  await expect(top(page)).toContainText('1 orders, 1 shifts, 1 purchases');
  const reloaded = page.waitForEvent('load');
  await modalButton(page, 'Clear & load');
  await reloaded; // the till reloads so nothing old stays in memory (the open test shift)
  const r = await page.evaluate(async () => {
    const st = await import('/js/store.js');
    const o = await st.allOrders(), p = await st.allPurchases(), ob = await st.outboxAll();
    const cash = o.flatMap(x => x.payments).filter(x => x.method === 'cash').reduce((s, x) => s + x.amount, 0);
    return { orders: o.length, sales: o.reduce((s, x) => s + x.total, 0), cash, void: o.filter(x => x.status !== 'paid').length,
      purchases: p.length, spent: p.reduce((s, x) => s + x.amount, 0), shifts: (await st.allShifts()).length,
      heads: st.getHeads().filter(h => h.id.startsWith('px-')).length, defaults: st.getHeads().filter(h => h.isDefault).length,
      unknownHead: p.filter(x => !st.getHeads().some(h => h.id === x.headId)).length,
      queued: ob.filter(e => e.kind === 'order').length + '/' + ob.filter(e => e.kind === 'purchase').length + '/' + ob.filter(e => e.kind === 'shift').length,
      log: (await st.allActivity()).map(a => `${a.action}|${a.entity}|${a.name}`) };
  });
  expect(r).toMatchObject({ orders: 61, sales: 295300, cash: 4100, void: 0, purchases: 61, spent: 645910, shifts: 0, heads: 37, defaults: 14, unknownHead: 0, queued: '61/61/0' });
  expect(r.log).toContain('restore|backup|Go-live: test data removed, Pralix 1–5 Dec loaded');
  expect(r.log.filter(l => l.startsWith('add|purchase head|'))).toHaveLength(37);
  await expect(page.locator('#shift-pill')).not.toHaveText('Shift open');
  await page.locator('.nav [data-v=settings]').click();
  await expect(page.locator('#golive-card')).toContainText('Done on');
  await expect(page.locator('#golive-go')).toHaveCount(0);
});

test('second device: joining the café cloud takes its staff, menu and settings, never uploads its factory Admin', async ({ page }) => {
  const cloud = {
    settings: [{ key: 'cafe', value: { cafeName: 'RUMI Café', phone: '98183175', hours: [['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['16:00', '01:00'], ['12:00', '00:00']] } }],
    staff: [], menu_categories: [{ id: 'drinks', name_en: 'Drinks', name_ar: '', icon: '🥤', sort: 1, active: true }],
    modifier_groups: [], menu_items: [{ id: 'kinza', cat_id: 'drinks', name_en: 'Kinza', name_ar: '', desc_en: '', desc_ar: '', price: 300, sold_out: false, mod_groups: [], image: null, sort: 1, popular: false, active: true }],
    purchase_heads: [{ id: 'px-rent', name_en: 'Rent', name_ar: '', is_default: false, active: true, sort: 1 }], suppliers: [],
  };
  const pushed = [];
  await page.route('https://demo.supabase.co/**', async r => {
    const u = r.request().url(), name = u.split('/').pop().split('?')[0];
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: 'a', refresh_token: 'r', expires_in: 3600 } });
    if (r.request().method() === 'GET') return r.fulfill({ json: cloud[name] || [] });
    pushed.push(name);
    if (name === 'sync_push') return r.fulfill({ json: [] });
    return r.fulfill({ status: 204, body: '' });
  });
  await page.goto('/');
  // the café's real staff, set up on the laptop (PIN 4321 for subtain)
  cloud.staff = await page.evaluate(async () => {
    const { hashPin } = await import('/js/util.js'); const h = await hashPin('4321');
    return [{ id: 'subtain', name: 'subtain', role: 'super', pin_hash: h, must_change: false, active: true },
      { id: 'saud', name: 'saud', role: 'admin', pin_hash: h, must_change: false, active: true },
      { id: 'admin', name: 'Admin', role: 'admin', pin_hash: h, must_change: false, active: false }];
  });
  // a fresh phone: only the factory Admin
  await expect(page.locator('.staff-tile')).toHaveCount(1);
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await openShiftNow(page);
  await top(page).locator('input[name=float]').fill('0.000');
  await modalButton(page, 'Open shift');
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#sy-on').click();
  const m = top(page);
  await m.locator('input[name=url]').fill('https://demo.supabase.co');
  await m.locator('input[name=anonKey]').fill('anon');
  await m.locator('input[name=email]').fill('till@example.com');
  await m.locator('input[name=password]').fill('x');
  await modalButton(page, 'Connect');
  // the factory Admin is gone: back to the login screen with the café's own staff
  await expect(page.locator('.staff-tile')).toHaveCount(2, { timeout: 10000 });
  await expect(page.locator('.login')).toContainText('subtain');
  await expect(page.locator('.login')).toContainText('Super admin');
  expect(pushed).not.toContain('push_config'); // never overwrote the cloud with factory config
  const local = await page.evaluate(async () => { const st = await import('/js/store.js'); return { menu: st.getMenu().items.map(i => i.name), heads: st.getHeads().map(h => h.id), cafe: st.getSettings().phone }; });
  expect(local).toEqual({ menu: ['Kinza'], heads: ['px-rent'], cafe: '98183175' });
  // the café's PIN works on the phone
  await page.locator('.staff-tile', { hasText: 'subtain' }).click();
  await pin(page, '4321');
  await expect(page.locator('#user-chip')).toContainText('subtain');
  // a new staff member added on the laptop shows up here by itself
  cloud.staff = [...cloud.staff, { ...cloud.staff[1], id: 'tayyab', name: 'tayyab' }];
  await page.evaluate(async () => { const c = JSON.parse(localStorage.getItem('rumi.cloud')); c.cfgPulledAt = 0; localStorage.setItem('rumi.cloud', JSON.stringify(c)); (await import('/js/sync.js')).syncNow(); });
  await expect.poll(() => page.evaluate(async () => (await import('/js/store.js')).getStaff().map(s => s.name).join())).toBe('subtain,saud,tayyab');
  expect(pushed).not.toContain('push_config');
});

test('login: a cashier is asked to open the shift, admins are not', async ({ page }) => {
  await page.goto('/');
  await page.locator('.staff-tile').first().click();
  await pin(page, '1234'); await pin(page, '2580'); await pin(page, '2580');
  await expect(page.locator('#shift-pill')).toHaveText('No shift');
  await expect(page.locator('.modal-back')).toHaveCount(0);
  await page.locator('.nav [data-v=settings]').click();
  await page.locator('#staff-add').click();
  await top(page).locator('input[name=name]').fill('Tayyab');
  await top(page).locator('select[name=role]').selectOption('cashier');
  await modalButton(page, 'Save');
  await pin(page, '3690'); await pin(page, '3690');
  await page.locator('#user-chip').click(); await top(page).locator('[data-a=lock]').click();
  await page.locator('.staff-tile', { hasText: 'Tayyab' }).click(); await pin(page, '3690');
  await pin(page, '3691'); await pin(page, '3691'); // first login: own new PIN
  await expect(top(page)).toContainText('Open shift');
});

test('new phone joins from the login screen; sales, purchases and voids from other devices show up within seconds', async ({ page }) => {
  const day = await page.evaluate(() => null) || new Date().toISOString().slice(0, 10);
  const order = (no, total, extra = {}) => ({ id: crypto.randomUUID(), no, day, status: 'paid', source: 'pos', type: 'takeaway', table_no: '', customer: {},
    lines: [{ itemId: 'kinza', name: 'Kinza', catId: 'drinks', catName: 'Drinks', unit: total, qty: 1, mods: [], note: '' }], discount: null, subtotal: total, discount_amt: 0, tax: 0, total,
    vat_rate: 0, vat_inclusive: true, payments: [{ method: 'card', amount: total }], tendered: 0, change_amt: 0, staff_id: 'tayyab', staff_name: 'tayyab',
    shift_id: crypto.randomUUID(), created_at: new Date().toISOString(), paid_at: new Date().toISOString(), kitchen_status: 'new', kitchen_at: {}, ...extra });
  const cloud = { settings: [], staff: [], menu_categories: [], modifier_groups: [], menu_items: [], purchase_heads: [], suppliers: [],
    orders: [order(1, 1800), order(2, 2600)],
    purchases: [{ id: crypto.randomUUID(), day, head_id: 'meat', supplier_id: null, description: 'Chicken 6Kg', invoice_no: '', amount: 10350, method: 'bank', shift_id: null, staff_name: 'tayyab', created_at: new Date().toISOString(), status: 'active' }],
    ledger: [] };
  const gets = [];
  await page.route(/supabase\.co\//, async r => {
    const u = r.request().url(), name = u.split('/').pop().split('?')[0];
    if (u.includes('/auth/v1/token')) return r.fulfill({ json: { access_token: 'a', refresh_token: 'r', expires_in: 3600 } });
    if (r.request().method() === 'GET') { gets.push(decodeURIComponent(u)); return r.fulfill({ json: cloud[name] || [] }); }
    if (name === 'sync_push') return r.fulfill({ json: [] });
    return r.fulfill({ status: 204, body: '' });
  });
  await page.goto('/');
  cloud.staff = await page.evaluate(async () => {
    const h = await (await import('/js/util.js')).hashPin('4321');
    return [{ id: 'subtain', name: 'subtain', role: 'super', pin_hash: h, must_change: false, active: true },
      { id: 'tayyab', name: 'tayyab', role: 'admin', pin_hash: h, must_change: false, active: true }];
  });
  // a fresh phone: no Admin login needed to join
  await page.locator('#join-cafe').click();
  await top(page).locator('input[name=email]').fill('till@example.com');
  await top(page).locator('input[name=password]').fill('x');
  await modalButton(page, 'Connect');
  await expect(page.locator('.staff-tile')).toHaveCount(2, { timeout: 10000 });
  await expect(page.locator('#join-cafe')).toHaveCount(0);
  const local = () => page.evaluate(async () => { const st = await import('/js/store.js'); const o = await st.allOrders();
    return { orders: o.length, paid: o.filter(x => x.status === 'paid').reduce((s, x) => s + x.total, 0), purchases: (await st.allPurchases()).length, queued: (await st.outboxAll()).filter(e => e.kind === 'order').length }; });
  await expect.poll(local).toEqual({ orders: 2, paid: 4400, purchases: 1, queued: 0 }); // nothing sent back
  // the admin logs in (no shift prompt) and sees the café's sales, not on the kitchen screen
  await page.locator('.staff-tile', { hasText: 'subtain' }).click(); await pin(page, '4321');
  await expect(page.locator('.modal-back')).toHaveCount(0);
  await page.locator('.nav [data-v=kitchen]').click();
  await expect(page.locator('.v-kitchen')).not.toContainText('#1');
  // Tayyab sells again and voids order #1 on the tablet: the phone follows on its next sync
  cloud.orders = [{ ...cloud.orders[0], status: 'void', void_reason: 'wrong item', void_by: 'tayyab', void_at: new Date().toISOString() }, cloud.orders[1], order(3, 1400)];
  await page.evaluate(async () => { const c = JSON.parse(localStorage.getItem('rumi.cloud')); c.recPulledAt = 0; localStorage.setItem('rumi.cloud', JSON.stringify(c)); (await import('/js/sync.js')).syncNow(); });
  await expect.poll(local).toEqual({ orders: 3, paid: 4000, purchases: 1, queued: 0 });
  // after the first full download only new rows and voids are asked for
  expect(gets.filter(u => u.includes('/orders?')).at(-1)).toContain('or=(received_at.gt.');
});
