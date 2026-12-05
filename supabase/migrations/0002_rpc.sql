-- Write path: SECURITY DEFINER RPCs with server-side validation. Idempotent by client UUID.

-- ---------------------------------------------------------------- order maths (mirror of js/calc.js)
create or replace function public.order_check(o jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  l jsonb; m jsonb; sub bigint := 0; unit bigint; qty int; disc bigint := 0; net bigint; tax bigint := 0; tot bigint;
  r numeric; dv numeric; pay bigint := 0; cash bigint := 0; p jsonb; n int := 0;
begin
  if jsonb_typeof(o->'lines') <> 'array' or jsonb_array_length(o->'lines') = 0 then return 'no lines'; end if;
  if jsonb_array_length(o->'lines') > 200 then return 'too many lines'; end if;
  for l in select * from jsonb_array_elements(o->'lines') loop
    qty := (l->>'qty')::int; unit := (l->>'unit')::bigint;
    if qty is null or qty < 1 or qty > 999 then return 'bad qty'; end if;
    if unit is null or unit < 0 or unit > 1000000 then return 'bad unit price'; end if;
    for m in select * from jsonb_array_elements(coalesce(l->'mods','[]')) loop
      if (m->>'price')::bigint < 0 then return 'bad modifier price'; end if;
      unit := unit + (m->>'price')::bigint;
    end loop;
    sub := sub + unit * qty;
  end loop;
  if sub <> (o->>'subtotal')::bigint then return format('subtotal mismatch %s<>%s', sub, o->>'subtotal'); end if;

  dv := coalesce((o->'discount'->>'value')::numeric, 0);
  if dv < 0 then return 'bad discount'; end if;
  if dv > 0 then
    if o->'discount'->>'type' = 'pct' then disc := round(sub * least(dv, 100) / 100.0);
    elsif o->'discount'->>'type' = 'amt' then disc := least(dv::bigint, sub);
    else return 'bad discount type'; end if;
  end if;
  if disc <> (o->>'discountAmt')::bigint then return 'discount mismatch'; end if;

  net := sub - disc; tot := net; r := coalesce((o->>'vatRate')::numeric, 0);
  if r < 0 or r > 100 then return 'bad vat rate'; end if;
  if r > 0 then
    if coalesce((o->>'vatInclusive')::boolean, true) then tax := round(net * r / (100 + r));
    else tax := round(net * r / 100); tot := net + tax; end if;
  end if;
  if tax <> (o->>'tax')::bigint then return 'vat mismatch'; end if;
  if tot <> (o->>'total')::bigint then return 'total mismatch'; end if;

  if o->>'source' = 'import' then return null; end if;   -- historical rows may lack payment detail
  for p in select * from jsonb_array_elements(coalesce(o->'payments','[]')) loop
    n := n + 1;
    if p->>'method' not in ('cash','card') or (p->>'amount')::bigint < 0 then return 'bad payment'; end if;
    pay := pay + (p->>'amount')::bigint;
    if p->>'method' = 'cash' then cash := cash + (p->>'amount')::bigint; end if;
  end loop;
  if n = 0 or pay <> tot then return 'payments do not equal total'; end if;
  if coalesce((o->>'change')::bigint, 0) < 0 then return 'negative change'; end if;
  if coalesce((o->>'tendered')::bigint, 0) > 0 and (o->>'tendered')::bigint - cash <> coalesce((o->>'change')::bigint, 0) then
    return 'change mismatch'; end if;
  return null;
end $$;

-- ---------------------------------------------------------------- sync push (till device)
-- p = { orders:[...], purchases:[...], shifts:[...] } in the app's own JSON shape.
-- Returns [{kind,id,result}] with result ok | duplicate | updated | rejected:<reason>.
create or replace function public.sync_push(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o jsonb; x record; err text; res jsonb := '[]'; st text; shift_cash bigint; existed boolean;
begin
  perform public.require_role('cashier','owner');
  if jsonb_array_length(coalesce(p->'orders','[]')) + jsonb_array_length(coalesce(p->'purchases','[]'))
     + jsonb_array_length(coalesce(p->'shifts','[]')) > 500 then raise exception 'batch too large'; end if;

  for o in select * from jsonb_array_elements(coalesce(p->'orders','[]')) loop
    st := o->>'status';
    if st not in ('paid','void','refunded') then
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','rejected:status'); continue; end if;
    select * into x from public.orders where id = (o->>'id')::uuid;
    if not found then
      err := public.order_check(o);
      if err is null and st <> 'paid' and coalesce(o->>'voidReason','') = '' then err := 'void without reason'; end if;
      if err is not null then
        perform public.audit('reject','order',o->>'id',o->>'staffName',jsonb_build_object('reason',err,'total',o->'total'));
        res := res || jsonb_build_object('kind','order','id',o->>'id','result','rejected:'||err); continue;
      end if;
      insert into public.orders(id,no,day,status,source,type,table_no,customer,lines,discount,subtotal,discount_amt,tax,total,
        vat_rate,vat_inclusive,payments,tendered,change_amt,staff_id,staff_name,shift_id,created_at,paid_at,kitchen_status,kitchen_at,
        void_reason,void_by,void_at,online_order_id)
      values ((o->>'id')::uuid,(o->>'no')::int,(o->>'day')::date,st,coalesce(o->>'source','pos'),o->>'type',o->>'table',
        coalesce(o->'customer','{}'),o->'lines',o->'discount',(o->>'subtotal')::bigint,(o->>'discountAmt')::bigint,(o->>'tax')::bigint,
        (o->>'total')::bigint,coalesce((o->>'vatRate')::numeric,0),coalesce((o->>'vatInclusive')::boolean,true),coalesce(o->'payments','[]'),
        coalesce((o->>'tendered')::bigint,0),coalesce((o->>'change')::bigint,0),o->>'staffId',o->>'staffName',(o->>'shiftId')::uuid,
        to_timestamp((o->>'createdAt')::bigint/1000.0),to_timestamp((o->>'paidAt')::bigint/1000.0),o->>'kitchenStatus',
        coalesce(o->'kitchenAt','{}'),o->>'voidReason',o->>'voidBy',to_timestamp((o->>'voidAt')::bigint/1000.0),(o->>'onlineOrderId')::uuid);
      perform public.audit('create','order',o->>'id',o->>'staffName',jsonb_build_object('no',o->'no','total',o->'total','status',st,
        'discount',o->'discountAmt'));
      if st <> 'paid' then perform public.audit(st,'order',o->>'id',o->>'voidBy',jsonb_build_object('reason',o->>'voidReason')); end if;
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','ok'); continue;
    end if;
    -- existing order: only status (paid → void/refunded) and kitchen status may change
    if x.total <> (o->>'total')::bigint or x.lines <> o->'lines' or x.payments <> coalesce(o->'payments','[]') then
      perform public.audit('reject','order',o->>'id',o->>'staffName',jsonb_build_object('reason','financial fields changed'));
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','rejected:immutable'); continue;
    end if;
    if x.status = 'paid' and st in ('void','refunded') then
      if coalesce(o->>'voidReason','') = '' then
        res := res || jsonb_build_object('kind','order','id',o->>'id','result','rejected:void without reason'); continue; end if;
      update public.orders set status = st, void_reason = o->>'voidReason', void_by = o->>'voidBy',
        void_at = to_timestamp((o->>'voidAt')::bigint/1000.0) where id = x.id;
      perform public.audit(st,'order',x.id::text,o->>'voidBy',jsonb_build_object('reason',o->>'voidReason','total',x.total));
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','updated'); continue;
    elsif x.status <> st then
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','rejected:status transition'); continue;
    end if;
    if coalesce(x.kitchen_status,'') is distinct from coalesce(o->>'kitchenStatus','') then
      update public.orders set kitchen_status = o->>'kitchenStatus', kitchen_at = coalesce(o->'kitchenAt','{}') where id = x.id;
      res := res || jsonb_build_object('kind','order','id',o->>'id','result','updated'); continue;
    end if;
    res := res || jsonb_build_object('kind','order','id',o->>'id','result','duplicate');
  end loop;

  for o in select * from jsonb_array_elements(coalesce(p->'purchases','[]')) loop
    select * into x from public.purchases where id = (o->>'id')::uuid;
    if not found then
      if (o->>'amount')::bigint is null or (o->>'amount')::bigint <= 0 or (o->>'amount')::bigint > 100000000 then
        res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','rejected:amount'); continue; end if;
      if not exists (select 1 from public.purchase_heads where id = o->>'headId') then
        res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','rejected:unknown head'); continue; end if;
      insert into public.purchases(id,day,head_id,supplier_id,description,invoice_no,amount,method,shift_id,staff_name,created_at,status,
        void_reason,void_by,void_at)
      values ((o->>'id')::uuid,(o->>'day')::date,o->>'headId',(o->>'supplierId')::uuid,coalesce(o->>'description',''),o->>'invoiceNo',
        (o->>'amount')::bigint,o->>'method',(o->>'shiftId')::uuid,o->>'staffName',to_timestamp((o->>'createdAt')::bigint/1000.0),
        coalesce(o->>'status','active'),o->>'voidReason',o->>'voidBy',to_timestamp((o->>'voidAt')::bigint/1000.0));
      perform public.audit('create','purchase',o->>'id',o->>'staffName',jsonb_build_object('amount',o->'amount','head',o->'headId','method',o->'method'));
      res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','ok'); continue;
    end if;
    if x.amount <> (o->>'amount')::bigint or x.head_id <> o->>'headId' or x.method <> o->>'method' then
      res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','rejected:immutable'); continue; end if;
    if x.status = 'active' and o->>'status' = 'void' and coalesce(o->>'voidReason','') <> '' then
      update public.purchases set status = 'void', void_reason = o->>'voidReason', void_by = o->>'voidBy',
        void_at = to_timestamp((o->>'voidAt')::bigint/1000.0) where id = x.id;
      perform public.audit('void','purchase',x.id::text,o->>'voidBy',jsonb_build_object('reason',o->>'voidReason','amount',x.amount));
      res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','updated'); continue;
    end if;
    res := res || jsonb_build_object('kind','purchase','id',o->>'id','result','duplicate');
  end loop;

  for o in select * from jsonb_array_elements(coalesce(p->'shifts','[]')) loop
    select * into x from public.shifts where id = (o->>'id')::uuid;
    existed := found;
    if not existed then
      insert into public.shifts(id,status,opened_at,opened_by,float)
      values ((o->>'id')::uuid,'open',to_timestamp((o->>'openedAt')::bigint/1000.0),o->>'openedBy',(o->>'float')::bigint);
      perform public.audit('open','shift',o->>'id',o->>'openedBy',jsonb_build_object('float',o->'float'));
      x.status := 'open';
    end if;
    if x.status = 'open' and o->>'status' = 'closed' then
      shift_cash := (select (select s.float from public.shifts s where s.id = (o->>'id')::uuid)
        + coalesce((select sum((pm->>'amount')::bigint) from public.orders od, jsonb_array_elements(od.payments) pm
                    where od.shift_id = (o->>'id')::uuid and od.status = 'paid' and pm->>'method' = 'cash'),0)
        - coalesce((select sum(amount) from public.purchases pu where pu.shift_id = (o->>'id')::uuid and pu.status = 'active'
                    and pu.method = 'cash_drawer'),0));
      update public.shifts set status = 'closed', closed_at = to_timestamp((o->>'closedAt')::bigint/1000.0), closed_by = o->>'closedBy',
        counted = (o->>'counted')::bigint, expected_client = (o->>'expected')::bigint, expected_server = shift_cash,
        diff = (o->>'counted')::bigint - shift_cash where id = (o->>'id')::uuid;
      perform public.audit('close','shift',o->>'id',o->>'closedBy',jsonb_build_object('counted',o->'counted','expected_client',o->'expected',
        'expected_server',shift_cash));
      res := res || jsonb_build_object('kind','shift','id',o->>'id','result','updated'); continue;
    end if;
    res := res || jsonb_build_object('kind','shift','id',o->>'id','result', case when existed then 'duplicate' else 'ok' end);
  end loop;
  return res;
end $$;

-- kitchen screen
create or replace function public.set_kitchen_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_role('kitchen','cashier','owner');
  if p_status not in ('new','preparing','ready','served') then raise exception 'bad status'; end if;
  update public.orders set kitchen_status = p_status, kitchen_at = kitchen_at || jsonb_build_object(p_status, extract(epoch from now())*1000)
   where id = p_id and status = 'paid';
end $$;

-- ---------------------------------------------------------------- configuration push (till admin / owner)
-- p = { menu:{categories,items,modGroups}, staff:[...], settings:{...}, heads:[...], suppliers:[...] } — each key optional.
create or replace function public.push_config(p jsonb, p_staff_name text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c jsonb;
begin
  perform public.require_role('cashier','owner');
  if p ? 'menu' then
    for c in select * from jsonb_array_elements(p->'menu'->'categories') loop
      insert into public.menu_categories(id,name_en,name_ar,icon,sort) values (c->>'id',c->>'name',coalesce(c->>'nameAr',''),coalesce(c->>'icon',''),
        coalesce((c->>'sort')::int,0))
      on conflict (id) do update set name_en = excluded.name_en, name_ar = excluded.name_ar, icon = excluded.icon, sort = excluded.sort,
        active = true, updated_at = now();
    end loop;
    update public.menu_categories set active = false where id not in (select x->>'id' from jsonb_array_elements(p->'menu'->'categories') x);
    for c in select * from jsonb_array_elements(p->'menu'->'modGroups') loop
      insert into public.modifier_groups(id,name_en,name_ar,hint_en,min,max,options)
      values (c->>'id',c->>'name',coalesce(c->>'nameAr',''),coalesce(c->>'hint',''),(c->>'min')::int,(c->>'max')::int,c->'options')
      on conflict (id) do update set name_en = excluded.name_en, name_ar = excluded.name_ar, hint_en = excluded.hint_en, min = excluded.min,
        max = excluded.max, options = excluded.options, updated_at = now();
    end loop;
    for c in select * from jsonb_array_elements(p->'menu'->'items') loop
      if (c->>'price')::bigint < 0 then raise exception 'bad price for %', c->>'id'; end if;
      insert into public.menu_items(id,cat_id,name_en,name_ar,desc_en,desc_ar,price,sold_out,mod_groups,image,sort,popular)
      values (c->>'id',c->>'catId',c->>'name',coalesce(c->>'nameAr',''),coalesce(c->>'desc',''),coalesce(c->>'descAr',''),(c->>'price')::bigint,
        coalesce((c->>'soldOut')::boolean,false),coalesce(array(select jsonb_array_elements_text(c->'modGroups')),'{}'),c->>'image',
        coalesce((c->>'sort')::int,0),coalesce((c->>'popular')::boolean,false))
      on conflict (id) do update set cat_id = excluded.cat_id, name_en = excluded.name_en, name_ar = excluded.name_ar, desc_en = excluded.desc_en,
        desc_ar = excluded.desc_ar, price = excluded.price, sold_out = excluded.sold_out, mod_groups = excluded.mod_groups,
        image = coalesce(excluded.image, public.menu_items.image), sort = excluded.sort, popular = excluded.popular, active = true, updated_at = now();
    end loop;
    update public.menu_items set active = false where id not in (select x->>'id' from jsonb_array_elements(p->'menu'->'items') x);
    perform public.audit('update','menu',null,p_staff_name,jsonb_build_object('items',jsonb_array_length(p->'menu'->'items')));
  end if;
  if p ? 'staff' then
    for c in select * from jsonb_array_elements(p->'staff') loop
      if c->>'pinHash' not like 'pbkdf2$%' then raise exception 'staff PIN must be PBKDF2-hashed'; end if;
      insert into public.staff(id,name,role,pin_hash,must_change) values (c->>'id',c->>'name',c->>'role',c->>'pinHash',coalesce((c->>'mustChange')::boolean,false))
      on conflict (id) do update set name = excluded.name, role = excluded.role, pin_hash = excluded.pin_hash, must_change = excluded.must_change,
        active = true, updated_at = now();
    end loop;
    update public.staff set active = false where id not in (select x->>'id' from jsonb_array_elements(p->'staff') x);
    perform public.audit('update','staff',null,p_staff_name,jsonb_build_object('count',jsonb_array_length(p->'staff')));
  end if;
  if p ? 'settings' then
    insert into public.settings(key,value) values ('cafe', p->'settings') on conflict (key) do update set value = excluded.value, updated_at = now();
    perform public.audit('update','settings',null,p_staff_name,p->'settings');
  end if;
  if p ? 'heads' then
    for c in select * from jsonb_array_elements(p->'heads') loop
      insert into public.purchase_heads(id,name_en,name_ar,is_default,active,sort)
      values (c->>'id',c->>'name',coalesce(c->>'nameAr',''),coalesce((c->>'isDefault')::boolean,false),coalesce((c->>'active')::boolean,true),coalesce((c->>'sort')::int,0))
      on conflict (id) do update set name_en = excluded.name_en, name_ar = excluded.name_ar, active = excluded.active, sort = excluded.sort, updated_at = now();
    end loop;
    perform public.audit('update','purchase_heads',null,p_staff_name,'{}');
  end if;
  if p ? 'suppliers' then
    for c in select * from jsonb_array_elements(p->'suppliers') loop
      insert into public.suppliers(id,name,phone,notes,active) values ((c->>'id')::uuid,c->>'name',c->>'phone',c->>'notes',coalesce((c->>'active')::boolean,true))
      on conflict (id) do update set name = excluded.name, phone = excluded.phone, notes = excluded.notes, active = excluded.active, updated_at = now();
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------- public QR ordering (anon)
-- p = { lang, firstName, lastName, phone, carPlate, note, consent, lines:[{itemId, qty, mods:[optionId], note}] }
create or replace function public.place_online_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  l jsonb; it record; g record; opt jsonb; priced jsonb := '[]'; mods jsonb; unit bigint; tot bigint := 0; mid text;
  ph text := regexp_replace(regexp_replace(coalesce(p->>'phone',''), '[\s-]', '', 'g'), '^\+?968', ''); new_id uuid; new_code int; cnt int;
begin
  if coalesce((p->>'consent')::boolean,false) is not true then raise exception 'consent required'; end if;
  if ph !~ '^[279][0-9]{7}$' then raise exception 'invalid phone'; end if;
  if length(coalesce(p->>'firstName','')) not between 1 and 40 or length(coalesce(p->>'lastName','')) not between 1 and 40 then
    raise exception 'invalid name'; end if;
  if coalesce(p->>'carPlate','') !~ '^[0-9A-Za-z؀-ۿ \-]{1,12}$' then raise exception 'invalid car plate'; end if;
  if length(coalesce(p->>'note','')) > 200 then raise exception 'note too long'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') not between 1 and 30 then raise exception 'invalid cart'; end if;
  -- rate limits: per phone and global
  select count(*) into cnt from public.online_orders where phone = ph and created_at > now() - interval '10 minutes';
  if cnt >= 3 then raise exception 'too many orders, please wait'; end if;
  select count(*) into cnt from public.online_orders where status = 'pending' and created_at > now() - interval '10 minutes';
  if cnt >= 40 then raise exception 'busy, please order at the counter'; end if;

  for l in select * from jsonb_array_elements(p->'lines') loop
    select * into it from public.menu_items where id = l->>'itemId' and active;
    if not found or it.sold_out then raise exception 'item not available: %', l->>'itemId'; end if;
    if (l->>'qty')::int not between 1 and 20 then raise exception 'invalid quantity'; end if;
    unit := it.price; mods := '[]';
    for mid in select jsonb_array_elements_text(coalesce(l->'mods','[]')) loop
      select og.* into g from public.modifier_groups og where og.id = any(it.mod_groups) and og.options @> jsonb_build_array(jsonb_build_object('id',mid));
      if not found then raise exception 'invalid option'; end if;
      select x into opt from jsonb_array_elements(g.options) x where x->>'id' = mid;
      unit := unit + (opt->>'price')::bigint;
      mods := mods || jsonb_build_object('groupId',g.id,'id',mid,'name',opt->>'name','nameAr',coalesce(opt->>'nameAr',''),'price',(opt->>'price')::bigint);
    end loop;
    for g in select og.* from public.modifier_groups og where og.id = any(it.mod_groups) loop
      if (select count(*) from jsonb_array_elements(mods) x where x->>'groupId' = g.id) < g.min then raise exception 'choose: %', g.name_en; end if;
      if g.max > 0 and (select count(*) from jsonb_array_elements(mods) x where x->>'groupId' = g.id) > g.max then raise exception 'too many options'; end if;
    end loop;
    priced := priced || jsonb_build_object('itemId',it.id,'name',it.name_en,'nameAr',it.name_ar,'catId',it.cat_id,'unit',it.price,
      'qty',(l->>'qty')::int,'mods',mods,'note',left(coalesce(l->>'note',''),80));
    tot := tot + unit * (l->>'qty')::int;
  end loop;

  insert into public.online_orders(lang,first_name,last_name,phone,car_plate,note,lines,total,consent)
  values (case when p->>'lang' = 'en' then 'en' else 'ar' end, p->>'firstName', p->>'lastName', ph, upper(p->>'carPlate'), p->>'note', priced, tot, true)
  returning id, code into new_id, new_code;
  return jsonb_build_object('id', new_id, 'code', new_code, 'total', tot);
end $$;

create or replace function public.online_order_status(p_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('status', status, 'code', code, 'total', total) from public.online_orders where id = p_id
$$;

create or replace function public.decide_online_order(p_id uuid, p_accept boolean, p_staff text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.online_orders;
begin
  perform public.require_role('cashier','owner');
  update public.online_orders set status = case when p_accept then 'accepted' else 'rejected' end, decided_by = p_staff, decided_at = now(),
    reject_reason = case when p_accept then null else p_reason end
   where id = p_id and status = 'pending' returning * into r;
  if not found then raise exception 'order is no longer pending'; end if;
  perform public.audit(case when p_accept then 'accept' else 'reject' end,'online_order',p_id::text,p_staff,jsonb_build_object('total',r.total,'reason',p_reason));
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------- privacy (Oman PDPL)
create or replace function public.purge_customer_pii(p_days int default 90) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform public.require_role('owner','backup');
  update public.online_orders set first_name = null, last_name = null, phone = null, car_plate = null, note = null, pii_erased_at = now()
   where created_at < now() - make_interval(days => greatest(p_days, 30)) and pii_erased_at is null;
  get diagnostics n = row_count;
  update public.orders set customer = '{}' where source = 'online' and created_at < now() - make_interval(days => greatest(p_days, 30)) and customer <> '{}';
  if n > 0 then perform public.audit('purge_pii','online_order',null,null,jsonb_build_object('rows',n)); end if;
  return n;
end $$;

create or replace function public.erase_customer(p_phone text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; ph text := regexp_replace(regexp_replace(coalesce(p_phone,''), '[\s-]', '', 'g'), '^\+?968', '');
begin
  perform public.require_role('owner');
  update public.online_orders set first_name = null, last_name = null, phone = null, car_plate = null, note = null, pii_erased_at = now() where phone = ph;
  get diagnostics n = row_count;
  update public.orders set customer = '{}' where customer->>'phone' = ph;
  perform public.audit('erase_customer','online_order',null,null,jsonb_build_object('rows',n));
  return n;
end $$;

-- ---------------------------------------------------------------- backups & dashboard
create or replace function public.record_backup_run(p_ok boolean, p_rows int, p_bytes bigint, p_detail text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_role('backup');
  insert into public.backup_runs(ok, rows_total, bytes, detail) values (p_ok, p_rows, p_bytes, left(p_detail, 500));
end $$;

create or replace function public.dash_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare j jsonb;
begin
  perform public.require_role('owner');
  with o as (select * from public.orders where day between p_from and p_to),
       pu as (select * from public.purchases where day between p_from and p_to and status = 'active'),
       days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d)
  select jsonb_build_object(
    'sales', coalesce((select sum(total) from o where status = 'paid'),0),
    'orders', (select count(*) from o where status = 'paid'),
    'discounts', coalesce((select sum(discount_amt) from o where status = 'paid'),0),
    'refunds', coalesce((select sum(total) from o where status = 'refunded'),0),
    'voids', coalesce((select sum(total) from o where status = 'void'),0),
    'cash_in', coalesce((select sum((pm->>'amount')::bigint) from o, jsonb_array_elements(o.payments) pm where o.status = 'paid' and pm->>'method' = 'cash'),0),
    'card_in', coalesce((select sum((pm->>'amount')::bigint) from o, jsonb_array_elements(o.payments) pm where o.status = 'paid' and pm->>'method' = 'card'),0),
    'expenses', coalesce((select sum(amount) from pu),0),
    'expenses_by_head', coalesce((select jsonb_agg(jsonb_build_object('head', h.name_en, 'head_ar', h.name_ar, 'amount', s) order by s desc)
        from (select head_id, sum(amount) s from pu group by head_id) t join public.purchase_heads h on h.id = t.head_id),'[]'),
    'by_day', (select jsonb_agg(jsonb_build_object('day', d.day,
        'sales', coalesce((select sum(total) from o where o.day = d.day and status = 'paid'),0),
        'expenses', coalesce((select sum(amount) from pu where pu.day = d.day),0)) order by d.day) from days d),
    'online_pending', (select count(*) from public.online_orders where status = 'pending'),
    'shift_diffs', coalesce((select jsonb_agg(jsonb_build_object('closed_at', closed_at, 'by', closed_by, 'diff', diff) order by closed_at desc)
        from public.shifts where status = 'closed' and closed_at::date between p_from and p_to),'[]'),
    'last_backup', (select jsonb_build_object('at', at, 'ok', ok, 'detail', detail) from public.backup_runs order by at desc limit 1),
    'last_ok_backup', (select max(at) from public.backup_runs where ok)
  ) into j;
  return j;
end $$;

-- ---------------------------------------------------------------- historical import (owner)
-- p_rows: [{ref, day, createdAt(ms), total, subtotal?, discountAmt?, tax?, payMethod?, lines?}] — deduplicated by import_ref.
create or replace function public.import_orders(p_batch uuid, p_source text, p_file text, p_rows jsonb, p_staff text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; ok int := 0; dup int := 0; bad int := 0; amt bigint := 0; ref text; lines jsonb; tot bigint;
begin
  perform public.require_role('owner');
  if jsonb_array_length(p_rows) > 5000 then raise exception 'max 5000 rows per call'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    ref := p_source || ':' || (r->>'ref'); tot := (r->>'total')::bigint;
    if tot is null or tot < 0 or (r->>'day') is null then bad := bad + 1; continue; end if;
    if exists (select 1 from public.orders where import_ref = ref) then dup := dup + 1; continue; end if;
    lines := coalesce(r->'lines', jsonb_build_array(jsonb_build_object('name','Imported sale','catName','Imported','unit',tot,'qty',1,'mods','[]'::jsonb)));
    insert into public.orders(id,no,day,status,source,type,lines,subtotal,discount_amt,tax,total,payments,staff_name,created_at,paid_at,import_batch,import_ref,kitchen_status)
    values (gen_random_uuid(),coalesce((r->>'no')::int,0),(r->>'day')::date,'paid','import','takeaway',lines,
      coalesce((r->>'subtotal')::bigint,tot),coalesce((r->>'discountAmt')::bigint,0),coalesce((r->>'tax')::bigint,0),tot,
      jsonb_build_array(jsonb_build_object('method',case when r->>'payMethod' = 'card' then 'card' else 'cash' end,'amount',tot)),
      p_staff,to_timestamp(coalesce((r->>'createdAt')::bigint, extract(epoch from (r->>'day')::date)*1000)/1000.0),
      to_timestamp(coalesce((r->>'createdAt')::bigint, extract(epoch from (r->>'day')::date)*1000)/1000.0),p_batch,ref,'served');
    ok := ok + 1; amt := amt + tot;
  end loop;
  insert into public.import_batches(id,source,file_name,rows_total,imported,duplicates,rejected,total,staff_name)
  values (p_batch,p_source,p_file,jsonb_array_length(p_rows),ok,dup,bad,amt,p_staff)
  on conflict (id) do update set rows_total = public.import_batches.rows_total + excluded.rows_total, imported = public.import_batches.imported + ok,
    duplicates = public.import_batches.duplicates + dup, rejected = public.import_batches.rejected + bad, total = public.import_batches.total + amt;
  perform public.audit('import','orders',p_batch::text,p_staff,jsonb_build_object('imported',ok,'duplicates',dup,'rejected',bad,'total',amt));
  return jsonb_build_object('imported',ok,'duplicates',dup,'rejected',bad,'total',amt);
end $$;

-- ---------------------------------------------------------------- grants (explicit allow-list)
-- Supabase grants new functions to anon/authenticated by default: strip everything, then allow-list.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant execute on function public.place_online_order(jsonb), public.online_order_status(uuid) to anon, authenticated;
grant execute on function public.sync_push(jsonb), public.set_kitchen_status(uuid,text), public.push_config(jsonb,text),
  public.decide_online_order(uuid,boolean,text,text), public.purge_customer_pii(int), public.erase_customer(text),
  public.record_backup_run(boolean,int,bigint,text), public.dash_summary(date,date),
  public.import_orders(uuid,text,text,jsonb,text), public.app_role(), public.is_owner_mfa() to authenticated;
-- helpers used inside RLS policies must stay callable by the policy's role
grant execute on function public.app_role(), public.is_owner_mfa() to authenticated;
