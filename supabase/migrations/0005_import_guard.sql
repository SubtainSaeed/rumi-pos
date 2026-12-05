-- Historical import: a row without a receipt reference cannot be de-duplicated, so it is refused.
create or replace function public.import_orders(p_batch uuid, p_source text, p_file text, p_rows jsonb, p_staff text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; ok int := 0; dup int := 0; bad int := 0; amt bigint := 0; ref text; lines jsonb; tot bigint;
begin
  perform public.require_role('owner');
  if jsonb_array_length(p_rows) > 5000 then raise exception 'max 5000 rows per call'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    ref := p_source || ':' || (r->>'ref'); tot := (r->>'total')::bigint;
    if tot is null or tot < 0 or (r->>'day') is null or coalesce(r->>'ref','') = '' then bad := bad + 1; continue; end if;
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
