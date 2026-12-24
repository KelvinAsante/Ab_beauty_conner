alter table public.store_settings
  add column if not exists order_notification_email text;

update public.store_settings
set order_notification_email = contact_email
where id = true and order_notification_email is null;