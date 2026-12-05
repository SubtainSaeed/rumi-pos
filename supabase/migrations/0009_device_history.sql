-- Every till device shows the café's sales and purchases from all devices (the owner asked to see December's
-- figures on the phone). Tills may now read this month and last month; older history stays owner (MFA) / backup only.
-- The kitchen screen keeps its 2-day window. Shifts stay per device (each device counts its own drawer).
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup'
  or (public.app_role() = 'cashier' and day >= (date_trunc('month', current_date) - interval '1 month')::date)
  or (public.app_role() = 'kitchen' and day >= current_date - 2));
drop policy if exists purch_read on public.purchases;
create policy purch_read on public.purchases for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup'
  or (public.app_role() = 'cashier' and day >= (date_trunc('month', current_date) - interval '1 month')::date));
drop policy if exists ledger_read on public.ledger;
create policy ledger_read on public.ledger for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup'
  or (public.app_role() = 'cashier' and day >= (date_trunc('month', current_date) - interval '1 month')::date));
