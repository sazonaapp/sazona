-- Los proyectos nuevos de Supabase no dan permisos automáticos a anon/authenticated sobre las tablas.
-- Permisos explícitos: qué filas ve cada uno lo sigue decidiendo RLS; las escrituras de pedidos y cobros van por funciones.
grant usage on schema public to anon, authenticated;
grant select on venues, tables, categories, menu_items to anon, authenticated;
grant select on venue_members, orders, service_requests, customers, payments, audit_log, cash_closings,
  screen_heartbeats, table_occupancies, venue_billing, promo_sends, payment_intents, feedback, model_jobs, model_requests
  to authenticated;
grant insert, update on tables to authenticated;
grant insert, update, delete on categories, menu_items to authenticated;
grant update (name, tagline, color, logo_url, cover_image_url, legal_name, privacy_contact, address,
              ordering_paused, photos_illustrative, staff_runs_bar, timezone, day_cutoff,
              languages, happy_hour, google_review_url, takeaway_enabled, online_payments, staff_max_discount,
              prepay, club, theme) on venues to authenticated;
