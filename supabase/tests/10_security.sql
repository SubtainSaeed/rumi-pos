-- Security + money tests. Run as postgres after the migrations. Any failure aborts (ON_ERROR_STOP).
\set ON_ERROR_STOP 1
create schema t;
grant usage on schema t to anon, authenticated;
create function t.ok(c boolean, msg text) returns void language plpgsql as
  $$ begin if c is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create function t.expect_err(q text, pat text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ~* pat then raise notice 'ok - % (%)', msg, sqlerrm; return; end if;
    raise exception 'FAIL: % — wrong error: %', msg, sqlerrm;
  end;
  raise exception 'FAIL: % — no error raised', msg;
end $$;
create function t.claims(sub text, aal text default 'aal1') returns void language sql as
  $$ select set_config('request.jwt.claims', json_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)::text, false) $$;
grant execute on all functions in schema t to anon, authenticated;

insert into public.app_users values
 ('11111111-1111-1111-1111-111111111111','owner','Owner'),
 ('22222222-2222-2222-2222-222222222222','cashier','Till 1'),
 ('33333333-3333-3333-3333-333333333333','kitchen','Kitchen'),
 ('44444444-4444-4444-4444-444444444444','backup','Laptop backup');
insert into public.menu_categories(id,name_en,name_ar,icon) values ('beef','Beef Smash','برجر لحم','🍔'),('drinks','Drinks','مشروبات','🥤');
insert into public.modifier_groups(id,name_en,min,max,options) values
 ('meal','Make it a meal',0,1,'[{"id":"meal-0","name":"Meal with Kinza Cola","price":500}]'),
 ('sauce','Choose your sauce',1,1,'[{"id":"sauce-sig","name":"Rumi Signature","price":0},{"id":"sauce-chip","name":"Spicy Chipotle","price":0}]');
insert into public.menu_items(id,cat_id,name_en,name_ar,price,mod_groups) values
 ('last-dance','beef','Last Dance','لاست دانس',2600,'{meal,sauce}'),('kinza-cola','drinks','Kinza Cola','كينزا كولا',300,'{}');

-- ===================================================== anonymous (QR page)
set role anon;
select t.expect_err('select * from public.orders', 'permission denied', 'anon cannot read orders');
select t.expect_err('select * from public.menu_items', 'permission denied', 'anon cannot read menu table');
select t.expect_err('select * from public.audit_log', 'permission denied', 'anon cannot read audit');
select t.expect_err($q$insert into public.public_modifiers(id,name_en,options) values ('x','x','[]')$q$, 'permission denied', 'anon cannot write through the public view');
select t.expect_err($q$select public.sync_push('{}')$q$, 'permission denied', 'anon cannot push sales');
select t.expect_err($q$select public.dash_summary(current_date,current_date)$q$, 'permission denied', 'anon cannot read dashboard');
select t.ok((select count(*) from public.public_menu) = 2, 'anon reads public menu');
select t.expect_err($q$select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"91234567","carPlate":"12345 A","consent":false,"lines":[{"itemId":"kinza-cola","qty":1}]}')$q$,
  'consent', 'order needs privacy consent');
select t.expect_err($q$select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"1234","carPlate":"12345 A","consent":true,"lines":[{"itemId":"kinza-cola","qty":1}]}')$q$,
  'invalid phone', 'bad phone rejected');
select t.expect_err($q$select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"91234567","carPlate":"12345 A","consent":true,"lines":[{"itemId":"last-dance","qty":1}]}')$q$,
  'choose', 'required sauce enforced');
-- client sends a fake price: server prices from the menu (2600 + meal 500 + 300 = 3400)
select t.ok((public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"+968 9123 4567","carPlate":"12345 A","consent":true,
  "lines":[{"itemId":"last-dance","qty":1,"unit":1,"mods":["meal-0","sauce-chip"]},{"itemId":"kinza-cola","qty":1,"price":0}]}') ->> 'total')::bigint = 3400,
  'server-side pricing ignores client prices');
select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"91234567","carPlate":"1 A","consent":true,"lines":[{"itemId":"kinza-cola","qty":1}]}');
select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"91234567","carPlate":"1 A","consent":true,"lines":[{"itemId":"kinza-cola","qty":1}]}');
select t.expect_err($q$select public.place_online_order('{"firstName":"Ali","lastName":"Said","phone":"91234567","carPlate":"1 A","consent":true,"lines":[{"itemId":"kinza-cola","qty":1}]}')$q$,
  'too many', 'per-phone rate limit');
reset role;
update public.menu_items set sold_out = true where id = 'kinza-cola';
set role anon;
select t.expect_err($q$select public.place_online_order('{"firstName":"Sara","lastName":"K","phone":"92222222","carPlate":"9 B","consent":true,"lines":[{"itemId":"kinza-cola","qty":1}]}')$q$,
  'not available', 'sold-out item refused');
reset role;
update public.menu_items set sold_out = false where id = 'kinza-cola';

-- ===================================================== cashier (till)
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
select t.ok(public.app_role() = 'cashier', 'cashier role resolved server-side');
\set order1 '{"id":"aaaaaaaa-0000-0000-0000-000000000001","no":1,"day":"2026-12-05","status":"paid","type":"takeaway","lines":[{"itemId":"last-dance","name":"Last Dance","unit":2600,"qty":2,"mods":[{"id":"sauce-sig","price":0}]},{"itemId":"kinza-cola","name":"Kinza Cola","unit":300,"qty":1,"mods":[]}],"discount":null,"subtotal":5500,"discountAmt":0,"tax":0,"total":5500,"vatRate":0,"payments":[{"method":"cash","amount":5500}],"tendered":10000,"change":4500,"staffName":"Ali","shiftId":"bbbbbbbb-0000-0000-0000-000000000001","createdAt":1764900000000,"paidAt":1764900060000,"kitchenStatus":"new"}'
select t.ok((public.sync_push(jsonb_build_object('shifts', jsonb_build_array('{"id":"bbbbbbbb-0000-0000-0000-000000000001","status":"open","openedAt":1764890000000,"openedBy":"Ali","float":20000}'::jsonb),
  'orders', jsonb_build_array(:'order1'::jsonb))) -> 1 ->> 'result') = 'ok', '2× Last Dance + Kinza = 5.500 accepted');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(:'order1'::jsonb))) -> 0 ->> 'result') = 'duplicate', 'resend is idempotent');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(jsonb_set(jsonb_set(:'order1'::jsonb,'{id}','"aaaaaaaa-0000-0000-0000-000000000002"'),'{total}','100')))) -> 0 ->> 'result')
  like 'rejected:total mismatch%', 'tampered total rejected');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(jsonb_set(jsonb_set(:'order1'::jsonb,'{id}','"aaaaaaaa-0000-0000-0000-000000000003"'),'{payments}','[{"method":"cash","amount":1}]')))) -> 0 ->> 'result')
  like 'rejected:payments%', 'underpayment rejected');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(jsonb_set(:'order1'::jsonb,'{payments}','[{"method":"card","amount":5500}]')))) -> 0 ->> 'result')
  = 'rejected:immutable', 'paid order cannot be rewritten');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(jsonb_set(:'order1'::jsonb,'{status}','"void"')))) -> 0 ->> 'result')
  = 'rejected:void without reason', 'void needs a reason');
-- 10% discount + 5% VAT exclusive: 5500 - 550 = 4950, VAT 248 (247.5 → 248), total 5198
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(:'order1'::jsonb,
  '{id}','"aaaaaaaa-0000-0000-0000-000000000004"'),'{discount}','{"type":"pct","value":10}'),'{discountAmt}','550'),'{vatRate}','5'),'{vatInclusive}','false'),
  '{tax}','248'),'{total}','5198'),'{payments}','[{"method":"card","amount":5198}]') - 'tendered' - 'change'))) -> 0 ->> 'result') = 'ok', 'discount + VAT recomputed server-side');
select t.ok((public.sync_push(jsonb_build_object('purchases', jsonb_build_array('{"id":"cccccccc-0000-0000-0000-000000000001","day":"2026-12-05","headId":"vegetables","description":"Tomatoes","amount":3200,"method":"cash_drawer","shiftId":"bbbbbbbb-0000-0000-0000-000000000001","staffName":"Ali","createdAt":1764900100000}'::jsonb))) -> 0 ->> 'result') = 'ok',
  'purchase recorded');
select t.ok((public.sync_push(jsonb_build_object('purchases', jsonb_build_array('{"id":"cccccccc-0000-0000-0000-000000000002","day":"2026-12-05","headId":"nope","amount":100,"method":"bank","createdAt":1764900100000}'::jsonb))) -> 0 ->> 'result') = 'rejected:unknown head',
  'unknown purchase head rejected');
-- ===== money: transfer payments, Talabat, deposits (0006)
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(:'order1'::jsonb || '{"id":"aaaaaaaa-0000-0000-0000-0000000000a1","day":"2026-11-01","payments":[{"method":"transfer","amount":5500}],"tendered":0,"change":0}'))) -> 0 ->> 'result') = 'ok', 'bank transfer payment accepted');
select t.ok((public.sync_push(jsonb_build_object('orders', jsonb_build_array(:'order1'::jsonb || '{"id":"aaaaaaaa-0000-0000-0000-0000000000a2","day":"2026-11-01","payments":[{"method":"crypto","amount":5500}],"tendered":0,"change":0}'))) -> 0 ->> 'result') = 'rejected:bad payment', 'unknown payment method rejected');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000001","kind":"talabat_sale","day":"2026-11-01","amount":30000,"staffName":"Ali","createdAt":1764900000000,"status":"active"}'::jsonb))) -> 0 ->> 'result') = 'ok', 'Talabat day sales recorded');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000002","kind":"talabat_sale","day":"2026-11-01","amount":30000,"staffName":"Ali","createdAt":1764900000000,"status":"active"}'::jsonb))) -> 0 ->> 'result') = 'rejected:talabat day already entered', 'second Talabat figure for the same day refused (no double count)');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000001","kind":"talabat_sale","day":"2026-11-01","amount":1,"staffName":"Ali","createdAt":1764900000000,"status":"active"}'::jsonb))) -> 0 ->> 'result') = 'rejected:immutable', 'saved Talabat amount cannot be changed');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000001","kind":"talabat_sale","day":"2026-11-01","amount":30000,"staffName":"Ali","createdAt":1764900000000,"status":"void","voidReason":"typo","voidBy":"Admin","voidAt":1764900500000}'::jsonb))) -> 0 ->> 'result') = 'updated', 'Talabat entry voided with reason');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000003","kind":"talabat_sale","day":"2026-11-01","amount":31000,"staffName":"Ali","createdAt":1764900000000,"status":"active"}'::jsonb))) -> 0 ->> 'result') = 'ok', 'corrected Talabat figure accepted after void');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000004","kind":"talabat_settle","day":"2026-11-03","amount":25000,"fee":3000,"staffName":"Ali","createdAt":1764900000000}'::jsonb))) -> 0 ->> 'result') = 'ok', 'Talabat payout recorded');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000005","kind":"cash_out","day":"2026-11-03","amount":1000,"shiftId":"bbbbbbbb-0000-0000-0000-000000000002","staffName":"Ali","createdAt":1764900000000}'::jsonb))) -> 0 ->> 'result') = 'rejected:no reason', 'cash taken out needs a reason');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000006","kind":"deposit","day":"2026-11-03","amount":1000,"staffName":"Ali","createdAt":1764900000000}'::jsonb))) -> 0 ->> 'result') = 'rejected:no shift', 'deposit must come from a shift drawer');
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000007","kind":"deposit","day":"2026-11-03","amount":-5,"shiftId":"bbbbbbbb-0000-0000-0000-000000000002","staffName":"Ali","createdAt":1764900000000}'::jsonb))) -> 0 ->> 'result') = 'rejected:amount', 'negative amount refused');
select public.sync_push(jsonb_build_object('shifts', jsonb_build_array('{"id":"bbbbbbbb-0000-0000-0000-000000000002","status":"open","openedAt":1764890000000,"openedBy":"Ali","float":10000}'::jsonb)));
select t.ok((public.sync_push(jsonb_build_object('ledger', jsonb_build_array('{"id":"f0000000-0000-4000-8000-000000000008","kind":"deposit","day":"2026-11-03","amount":4000,"shiftId":"bbbbbbbb-0000-0000-0000-000000000002","staffName":"Ali","createdAt":1764900000000}'::jsonb))) -> 0 ->> 'result') = 'ok', 'cash deposit to bank recorded');
select public.sync_push(jsonb_build_object('shifts', jsonb_build_array('{"id":"bbbbbbbb-0000-0000-0000-000000000002","status":"closed","closedAt":1764930000000,"closedBy":"Ali","counted":6000,"expected":6000}'::jsonb)));
-- close shift: server expected = float 20.000 + cash 5.500 − drawer purchase 3.200 = 22.300
select public.sync_push(jsonb_build_object('shifts', jsonb_build_array('{"id":"bbbbbbbb-0000-0000-0000-000000000001","status":"closed","closedAt":1764930000000,"closedBy":"Ali","counted":22000,"expected":22300}'::jsonb)));
select t.ok((select count(*) from public.audit_log) = 0, 'cashier cannot read the audit log');
select t.expect_err($q$select public.dash_summary(current_date,current_date)$q$, 'forbidden', 'cashier cannot open owner dashboard');
select t.expect_err($q$select public.import_orders(gen_random_uuid(),'old','f',jsonb_build_array(),'x')$q$, 'forbidden', 'cashier cannot import');
select t.expect_err($q$update public.orders set total = 0$q$, 'permission denied', 'no direct table writes');
select t.ok((select count(*) from public.online_orders where status = 'pending') = 3, 'cashier sees pending QR orders');
select t.ok((public.decide_online_order((select id from public.online_orders order by code limit 1), true, 'Ali') ->> 'status') = 'accepted', 'cashier accepts QR order');
reset role;
select t.ok((select expected_server from public.shifts where id = 'bbbbbbbb-0000-0000-0000-000000000002') = 6000, 'server expected cash takes off the bank deposit');
select t.ok((select expected_server from public.shifts where id = 'bbbbbbbb-0000-0000-0000-000000000001') = 22300 and (select diff from public.shifts where id = 'bbbbbbbb-0000-0000-0000-000000000001') = -300, 'server recomputes expected cash incl. drawer purchase');
insert into public.orders(id,no,day,status,type,lines,subtotal,discount_amt,tax,total,created_at) values
  (gen_random_uuid(),9,current_date - 70,'paid','takeaway','[]',1,0,0,1,now() - interval '70 days'),
  (gen_random_uuid(),8,current_date - 25,'paid','takeaway','[]',1,0,0,1,now() - interval '25 days');
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
select t.ok((select count(*) from public.orders where day = current_date - 25) = 1, 'till reads this and last month (every device shows the café''s sales)');
select t.ok((select count(*) from public.orders where day < (date_trunc('month', current_date) - interval '1 month')::date) = 0, 'till cannot read older sales history');
reset role;

-- ===== staff roles + activity log (0007)
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
select public.push_config('{"staff":[{"id":"s1","name":"Subtain","role":"super","pinHash":"pbkdf2$x"},{"id":"k1","name":"Chef","role":"kitchen","pinHash":"pbkdf2$y"}]}', 'Subtain');
select t.ok(public.activity_push('[{"id":"eeeeeeee-0000-0000-0000-000000000001","action":"add","entity":"item","name":"Iced Latte","staff":"Saud","changes":[{"f":"price","to":1500}]},
  {"id":"eeeeeeee-0000-0000-0000-000000000002","action":"remove","entity":"staff","name":"Admin","staff":"Subtain"}]') = 2, 'activity: two entries stored');
select t.ok(public.activity_push('[{"id":"eeeeeeee-0000-0000-0000-000000000001","action":"add","entity":"item","name":"Iced Latte","staff":"Saud"}]') = 0, 'activity: retry is not stored twice');
select t.expect_err($q$select public.activity_push('[{"id":"eeeeeeee-0000-0000-0000-000000000003","action":"drop","entity":"item","staff":"x"}]')$q$, 'invalid activity', 'activity: unknown action refused');
select t.expect_err($q$select public.activity_push('[{"id":"eeeeeeee-0000-0000-0000-000000000004","action":"add","entity":"item","staff":""}]')$q$, 'invalid activity', 'activity: entry without a name of who did it refused');
reset role;
select t.ok((select role from public.staff where id = 's1') = 'super' and (select role from public.staff where id = 'k1') = 'kitchen', 'server accepts Super admin and Kitchen staff');
select t.ok((select staff_name || ':' || (detail->>'name') from public.audit_log where client_id = 'eeeeeeee-0000-0000-0000-000000000001') = 'Saud:Iced Latte', 'audit log says who added what');
select t.expect_err($q$update public.audit_log set staff_name = 'x' where client_id is not null$q$, 'append-only', 'activity entries cannot be edited');
select t.claims('33333333-3333-3333-3333-333333333333');
set role authenticated;
select t.expect_err($q$select public.activity_push('[]')$q$, 'forbidden', 'kitchen cannot write activity');
reset role;

-- ===== receipt photos (0008)
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('receipts', 'bbbbbbbb-0000-0000-0000-000000000001.jpg');
select t.ok((select count(*) from storage.objects where bucket_id = 'receipts') = 1, 'till uploads and reads a receipt photo');
select t.expect_err($q$insert into storage.objects(bucket_id, name) values ('receipts', '../menu.jpg')$q$, 'row-level security', 'receipt name must be <purchase id>.jpg');
select t.expect_err($q$insert into storage.objects(bucket_id, name) values ('other', 'bbbbbbbb-0000-0000-0000-000000000002.jpg')$q$, 'row-level security', 'till cannot write other buckets');
update storage.objects set name = 'x.jpg' where bucket_id = 'receipts';
delete from storage.objects where bucket_id = 'receipts';
reset role;
select t.ok((select name from storage.objects where bucket_id = 'receipts') = 'bbbbbbbb-0000-0000-0000-000000000001.jpg', 'receipt photos cannot be changed or deleted from a device');
select t.claims('33333333-3333-3333-3333-333333333333');
set role authenticated;
select t.ok((select count(*) from storage.objects) = 0, 'kitchen cannot see receipt photos');
select t.expect_err($q$insert into storage.objects(bucket_id, name) values ('receipts', 'bbbbbbbb-0000-0000-0000-000000000003.jpg')$q$, 'row-level security', 'kitchen cannot upload receipts');
reset role;
select t.claims('11111111-1111-1111-1111-111111111111', 'aal1');
set role authenticated;
select t.ok((select count(*) from storage.objects) = 0, 'owner without MFA cannot see receipt photos');
select t.claims('11111111-1111-1111-1111-111111111111', 'aal2');
select t.ok((select count(*) from storage.objects) = 1, 'owner with MFA sees receipt photos');
reset role;
set role anon;
select t.ok((select count(*) from storage.objects) = 0, 'public key cannot see receipt photos');
reset role;
select t.ok((select not public from storage.buckets where id = 'receipts'), 'receipts bucket is private');

-- ===================================================== kitchen
select t.claims('33333333-3333-3333-3333-333333333333');
set role authenticated;
select public.set_kitchen_status('aaaaaaaa-0000-0000-0000-000000000001', 'preparing');
select t.expect_err($q$select public.sync_push('{}')$q$, 'forbidden', 'kitchen cannot push sales');
select t.ok((select count(*) from public.purchases) = 0, 'kitchen cannot see purchases');
reset role;
select t.ok((select kitchen_status from public.orders where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'preparing', 'kitchen status updated');

-- ===================================================== kitchen tickets (separate kitchen device)
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
select public.kitchen_upsert('[{"id":"eeeeeeee-0000-4000-8000-000000000001","no":7,"source":"online","label":"Ahmed · 123 AB","lines":[{"qty":1,"name":"Last Dance","mods":["Spicy Chipotle"]}],"status":"new"}]');
reset role;
select t.claims('33333333-3333-3333-3333-333333333333');
set role authenticated;
select t.ok((select count(*) from public.kitchen_tickets) = 1, 'kitchen sees its tickets');
select public.kitchen_set('eeeeeeee-0000-4000-8000-000000000001', 'ready');
select t.expect_err($q$select public.kitchen_upsert('[]')$q$, 'forbidden', 'kitchen cannot create tickets');
select t.expect_err($q$select public.kitchen_set('eeeeeeee-0000-4000-8000-000000000001', 'cooked')$q$, 'bad status', 'kitchen status values checked');
reset role;
select t.claims('22222222-2222-2222-2222-222222222222');
set role authenticated;
select public.kitchen_upsert('[{"id":"eeeeeeee-0000-4000-8000-000000000001","no":7,"source":"online","label":"Ahmed · 123 AB","lines":[],"status":"new"}]');
select t.ok((select status from public.kitchen_tickets) = 'ready', 'till re-push never moves a ticket backwards');
reset role;
set role anon;
select t.expect_err('select count(*) from public.kitchen_tickets', 'permission denied', 'anon cannot read kitchen tickets');
select t.expect_err('select count(*) from public.ledger', 'permission denied', 'anon cannot read money moves');
reset role;

-- ===================================================== owner: MFA enforced
select t.claims('11111111-1111-1111-1111-111111111111', 'aal1');
set role authenticated;
select t.expect_err($q$select public.dash_summary('2026-12-01','2026-12-31')$q$, 'mfa required', 'owner without MFA is blocked');
select t.ok((select count(*) from public.orders) = 0, 'owner without MFA sees no sales');
select t.claims('11111111-1111-1111-1111-111111111111', 'aal2');
select t.ok((public.dash_summary('2026-12-05','2026-12-05') ->> 'sales')::bigint = 10698 and (public.dash_summary('2026-12-05','2026-12-05') ->> 'expenses')::bigint = 3200,
  'owner (MFA) dashboard: sales 10.698, expenses 3.200');
select t.ok((public.import_orders('dddddddd-0000-0000-0000-000000000001','oldpos','sales.csv','[{"ref":"A1","day":"2025-12-01","total":4200},{"ref":"A2","day":"2025-12-01","total":800,"payMethod":"card"},{"ref":"bad","total":5}]','Owner') ->> 'imported')::int = 2,
  'import: valid rows in, bad row rejected');
select t.ok((public.import_orders('dddddddd-0000-0000-0000-000000000001','oldpos','sales.csv','[{"ref":"A1","day":"2025-12-01","total":4200}]','Owner') ->> 'duplicates')::int = 1,
  'import: re-import deduplicated');
select t.ok((public.import_orders('dddddddd-0000-0000-0000-000000000002','oldpos','x.csv','[{"day":"2025-12-02","total":900}]','Owner') ->> 'rejected')::int = 1,
  'import: row without receipt reference refused (cannot be de-duplicated)');
select t.ok((select count(*) from public.audit_log) > 5, 'owner (MFA) reads audit log');
select t.ok((public.dash_summary('2026-11-01','2026-11-01') ->> 'talabat_due')::bigint = 3000 and (public.dash_summary('2026-11-01','2026-11-01') ->> 'transfer_in')::bigint = 5500
  and (public.dash_summary('2026-11-01','2026-11-01') ->> 'talabat_sales')::bigint = 31000, 'owner sees transfer, Talabat sales and Talabat still owed (31 − 25 − 3)');
reset role;

-- ===================================================== immutability & privacy
select t.expect_err('update public.audit_log set action = $$x$$', 'append-only', 'audit log cannot be edited (even by postgres)');
select t.expect_err('delete from public.audit_log', 'append-only', 'audit log cannot be deleted');
update public.online_orders set created_at = now() - interval '100 days';
select t.claims('44444444-4444-4444-4444-444444444444');
set role authenticated;
select t.ok(public.purge_customer_pii(90) = 3, 'customer details erased after 90 days');
select public.record_backup_run(true, 10, 1000, 'test');
reset role;
select t.ok((select count(*) from public.online_orders where phone is not null) = 0, 'no phone numbers kept');
select t.ok(not exists (select 1 from information_schema.role_table_grants where grantee in ('anon','authenticated')
  and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE') and table_schema = 'public'), 'no table write grants to client roles');
select t.ok(not exists (select 1 from information_schema.routine_privileges where grantee = 'anon' and routine_schema = 'public'
  and routine_name not in ('place_online_order','online_order_status')), 'anon can execute only the 2 public functions');
select t.ok(not exists (select 1 from pg_tables where schemaname = 'public' and not rowsecurity), 'RLS on every table');
\echo ALL SECURITY TESTS PASSED
