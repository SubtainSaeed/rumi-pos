-- Run in Supabase → SQL Editor AFTER creating the 4 users in Authentication → Users.
-- Replace the e-mails with the ones you used. Roles live only here (server-side); a user without a row can do nothing.
insert into public.app_users(user_id, role, display_name)
select id, r.role, r.display_name from auth.users u
join (values ('owner@YOUR-DOMAIN',   'owner',   'Owner'),
             ('till@YOUR-DOMAIN',    'cashier', 'Till tablet'),
             ('kitchen@YOUR-DOMAIN', 'kitchen', 'Kitchen screen'),
             ('backup@YOUR-DOMAIN',  'backup',  'Laptop backup')) as r(email, role, display_name) on r.email = u.email
on conflict (user_id) do update set role = excluded.role, display_name = excluded.display_name;
select u.email, a.role from public.app_users a join auth.users u on u.id = a.user_id;
