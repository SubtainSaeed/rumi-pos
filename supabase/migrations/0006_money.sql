-- 0006: Online bank transfer payments, Talabat daily sales, and money moves (deposits, withdrawals, Talabat payouts).
-- Ledger rows are append-only like purchases: amounts never change, corrections are voids with a reason (audited).

create table public.ledger (
  id uuid primary key,
  kind text not null check (kind in ('talabat_sale','talabat_settle','deposit','cash_out','bank_out')),
  day date not null, amount bigint not null check (amount > 0 and amount <= 100000000),
  fee bigint not null default 0 check (fee >= 0), note text not null default '',
  shift_id uuid, staff_name text, approved_by text, created_at timestamptz not null,
  status text not null default 'active' check (status in ('active','void')), void_reason text, void_by text, void_at timestamptz,
  device uuid default auth.uid(), received_at timestamptz not null default now()
);
create index ledger_day on public.ledger(day);
-- one Talabat sales figure per day: no double counting even if two devices enter it
create unique index ledger_talabat_day on public.ledger(day) where kind = 'talabat_sale' and status = 'active';
alter table public.ledger enable row level security;
revoke all on public.ledger from anon, authenticated;
grant select on public.ledger to authenticated;
create policy ledger_read on public.ledger for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup' or (public.app_role() = 'cashier' and day >= current_date - 2));

-- calculated bank balance: opening figure from café settings + card/transfer sales + deposits + Talabat payouts
-- − bank/card-paid purchases − bank withdrawals, from the opening date on
create or replace function public.bank_balance() returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select coalesce((v->>'bankOpening')::bigint, 0) as open, coalesce(nullif(v->>'bankFrom','')::date, '1900-01-01'::date) as since
             from (select (select value from public.settings where key = 'cafe') as v) t)
  select s.open
    + coalesce((select sum((pm->>'amount')::bigint) from public.orders o, jsonb_array_elements(o.payments) pm
                where o.status = 'paid' and pm->>'method' in ('card','transfer') and o.day >= s.since),0)
    + coalesce((select sum(amount) from public.ledger where status = 'active' and kind in ('deposit','talabat_settle') and day >= s.since),0)
    - coalesce((select sum(amount) from public.ledger where status = 'active' and kind = 'bank_out' and day >= s.since),0)
    - coalesce((select sum(amount) from public.purchases where status = 'active' and method in ('bank','card') and day >= s.since),0)
  from s
$$;
revoke execute on function public.bank_balance() from public, anon, authenticated;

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
    if p->>'method' not in ('cash','card','transfer') or (p->>'amount')::bigint < 0 then return 'bad payment'; end if;
    pay := pay + (p->>'amount')::bigint;
    if p->>'method' = 'cash' then cash := cash + (p->>'amount')::bigint; end if;
  end loop;
  if n = 0 or pay <> tot then return 'payments do not equal total'; end if;
  if coalesce((o->>'change')::bigint, 0) < 0 then return 'negative change'; end if;
  if coalesce((o->>'tendered')::bigint, 0) > 0 and (o->>'tendered')::bigint - cash <> coalesce((o->>'change')::bigint, 0) then
    return 'change mismatch'; end if;
  return null;
end $$;

create or replace function public.sync_push(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o jsonb; x record; err text; res jsonb := '[]'; st text; shift_cash bigint; existed boolean;
begin
  perform public.require_role('cashier','owner');
  if jsonb_array_length(coalesce(p->'orders','[]')) + jsonb_array_length(coalesce(p->'purchases','[]'))
     + jsonb_array_length(coalesce(p->'shifts','[]')) + jsonb_array_length(coalesce(p->'ledger','[]')) > 500 then raise exception 'batch too large'; end if;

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

  for o in select * from jsonb_array_elements(coalesce(p->'ledger','[]')) loop
    select * into x from public.ledger where id = (o->>'id')::uuid;
    if not found then
      err := case
        when o->>'kind' not in ('talabat_sale','talabat_settle','deposit','cash_out','bank_out') then 'kind'
        when (o->>'amount')::bigint is null or (o->>'amount')::bigint <= 0 or (o->>'amount')::bigint > 100000000 then 'amount'
        when coalesce((o->>'fee')::bigint, 0) < 0 or coalesce((o->>'fee')::bigint, 0) > 100000000 then 'fee'
        when o->>'kind' in ('deposit','cash_out') and (o->>'shiftId') is null then 'no shift'
        when o->>'kind' in ('cash_out','bank_out') and coalesce(o->>'note','') = '' then 'no reason'
        when coalesce(o->>'status','active') = 'void' and coalesce(o->>'voidReason','') = '' then 'void without reason'
        else null end;
      if err is not null then
        perform public.audit('reject','ledger',o->>'id',o->>'staffName',jsonb_build_object('reason',err,'amount',o->'amount','kind',o->'kind'));
        res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','rejected:'||err); continue;
      end if;
      begin
        insert into public.ledger(id,kind,day,amount,fee,note,shift_id,staff_name,approved_by,created_at,status,void_reason,void_by,void_at)
        values ((o->>'id')::uuid,o->>'kind',(o->>'day')::date,(o->>'amount')::bigint,coalesce((o->>'fee')::bigint,0),coalesce(o->>'note',''),
          (o->>'shiftId')::uuid,o->>'staffName',o->>'approvedBy',to_timestamp((o->>'createdAt')::bigint/1000.0),coalesce(o->>'status','active'),
          o->>'voidReason',o->>'voidBy',to_timestamp((o->>'voidAt')::bigint/1000.0));
      exception when unique_violation then
        res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','rejected:talabat day already entered'); continue;
      end;
      perform public.audit('create','ledger',o->>'id',o->>'staffName',jsonb_build_object('kind',o->'kind','amount',o->'amount','fee',o->'fee','day',o->'day'));
      res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','ok'); continue;
    end if;
    if x.amount <> (o->>'amount')::bigint or x.kind <> o->>'kind' or x.day <> (o->>'day')::date or x.fee <> coalesce((o->>'fee')::bigint,0) then
      res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','rejected:immutable'); continue; end if;
    if x.status = 'active' and o->>'status' = 'void' and coalesce(o->>'voidReason','') <> '' then
      update public.ledger set status = 'void', void_reason = o->>'voidReason', void_by = o->>'voidBy',
        void_at = to_timestamp((o->>'voidAt')::bigint/1000.0) where id = x.id;
      perform public.audit('void','ledger',x.id::text,o->>'voidBy',jsonb_build_object('reason',o->>'voidReason','amount',x.amount,'kind',x.kind));
      res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','updated'); continue;
    end if;
    res := res || jsonb_build_object('kind','ledger','id',o->>'id','result','duplicate');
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
                    and pu.method = 'cash_drawer'),0)
        - coalesce((select sum(amount) from public.ledger lg where lg.shift_id = (o->>'id')::uuid and lg.status = 'active'
                    and lg.kind in ('deposit','cash_out')),0));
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
    'transfer_in', coalesce((select sum((pm->>'amount')::bigint) from o, jsonb_array_elements(o.payments) pm where o.status = 'paid' and pm->>'method' = 'transfer'),0),
    'talabat_sales', coalesce((select sum(amount) from public.ledger where kind = 'talabat_sale' and status = 'active' and day between p_from and p_to),0),
    'talabat_due', coalesce((select sum(case when kind = 'talabat_sale' then amount else -(amount + fee) end) from public.ledger
        where kind in ('talabat_sale','talabat_settle') and status = 'active'),0),
    'bank', public.bank_balance(),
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
