-- Sazona 005: modelos 3D de los platos a partir de un video grabado con el celular.
-- El teléfono saca 4 vistas del video; la Edge Function "modelo-3d" le pide el modelo a Meshy (Multi-Image to 3D),
-- lo baja al Storage del local y lo pone en el plato. Acá queda el registro de cada trabajo.

create table if not exists model_jobs (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  item_id uuid not null references menu_items on delete cascade,
  status text not null default 'procesando' check (status in ('procesando', 'listo', 'error')),
  progress int not null default 0,
  provider text not null default 'meshy',
  provider_task_id text,
  frame_urls text[] not null,
  result_url text,
  error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists model_jobs_venue_idx on model_jobs (venue_id, created_at desc);
alter table model_jobs enable row level security;
create policy "dueño ve sus modelos 3D" on model_jobs for select using (is_member(venue_id, array['owner']));
revoke insert, update, delete on model_jobs from anon, authenticated;   -- solo la Edge Function (service_role)

-- Videos e imágenes de origen y modelos en el bucket de fotos (la carpeta del local la escribe solo el dueño).
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    update storage.buckets set file_size_limit = 15728640,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png', 'model/gltf-binary', 'application/octet-stream']
     where id = 'media';
  end if;
end $$;

-- ───────── 3D hecho por Sazona (incluido) vs. 3D al instante (adicional pago) ─────────
-- Sin el adicional, el dueño graba el plato y le MANDA las vistas a Sazona; Santi arma el modelo y lo carga.
-- Con el adicional "modelos_3d", el dueño lo genera solo al instante (Edge Function modelo-3d).
create table if not exists model_requests (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  item_id uuid not null references menu_items on delete cascade,
  frame_urls text[] not null,
  note text,
  status text not null default 'pendiente' check (status in ('pendiente', 'listo', 'rechazado')),
  result_url text,
  reply text,
  created_by uuid,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists model_requests_status_idx on model_requests (status, created_at);
alter table model_requests enable row level security;
create policy "dueño y plataforma ven pedidos 3D" on model_requests for select using (is_member(venue_id, array['owner']) or is_platform_admin());
revoke insert, update, delete on model_requests from anon, authenticated;

create or replace function request_model(p_item uuid, p_frames text[], p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare m menu_items; r_id uuid;
begin
  select * into m from menu_items where id = p_item;
  if m.id is null or not is_member(m.venue_id, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  if coalesce(array_length(p_frames, 1), 0) not between 1 and 4 or exists (select 1 from unnest(p_frames) f where f !~ '^https://') then
    raise exception 'PEDIDO_INVALIDO';
  end if;
  if (select count(*) from model_requests where venue_id = m.venue_id and status = 'pendiente') >= 20 then raise exception 'LIMITE'; end if;
  -- un pedido abierto por plato: el nuevo reemplaza al anterior
  update model_requests set status = 'rechazado', reply = 'Reemplazado por un video nuevo', done_at = now()
   where item_id = m.id and status = 'pendiente';
  insert into model_requests (venue_id, item_id, frame_urls, note, created_by)
  values (m.venue_id, m.id, p_frames, nullif(left(trim(coalesce(p_note, '')), 300), ''), auth.uid()) returning id into r_id;
  perform audit(m.venue_id, 'pedido_3d', jsonb_build_object('plato', m.name));
  return r_id;
end $$;

-- Panel de Santi: los pedidos pendientes de todos los locales
create or replace function platform_model_requests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'venue_id', r.venue_id, 'venue', v.name, 'item_id', r.item_id, 'item', m.name,
      'frame_urls', r.frame_urls, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at)
    from model_requests r join venues v on v.id = r.venue_id join menu_items m on m.id = r.item_id where r.status = 'pendiente'), '[]');
end $$;

create or replace function complete_model_request(p_req uuid, p_url text, p_reply text) returns void
language plpgsql security definer set search_path = public as $$
declare r model_requests;
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  select * into r from model_requests where id = p_req for update;
  if r.id is null then raise exception 'NO_EXISTE'; end if;
  if p_url is null then
    update model_requests set status = 'rechazado', reply = left(p_reply, 300), done_at = now() where id = r.id;
  else
    if p_url !~ '^https://' then raise exception 'PEDIDO_INVALIDO'; end if;
    update menu_items set model_url = p_url where id = r.item_id;
    update model_requests set status = 'listo', result_url = p_url, reply = left(p_reply, 300), done_at = now() where id = r.id;
  end if;
end $$;

-- Adicionales del plan (los prende Santi): hoy, "modelos_3d" = generar el 3D al instante.
create or replace function set_addon(p_venue uuid, p_key text, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  if p_key not in ('modelos_3d') then raise exception 'PEDIDO_INVALIDO'; end if;
  update venue_billing set allowed_features = allowed_features || jsonb_build_object(p_key, p_value) where venue_id = p_venue;
end $$;

-- set_billing ya no pisa los adicionales
create or replace function set_billing(p_venue uuid, p_plan text, p_status text, p_paid_until date, p_trial_ends date) returns void
language plpgsql security definer set search_path = public as $$
declare v_addons jsonb;
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  select coalesce(allowed_features, '{}') - 'orders' - 'customers' into v_addons from venue_billing where venue_id = p_venue;
  insert into venue_billing (venue_id, plan, status, paid_until, trial_ends_at, allowed_features)
  values (p_venue, p_plan, p_status, p_paid_until, p_trial_ends,
          (case when p_plan = 'carta' then '{"orders": false, "customers": true}'::jsonb else '{"orders": true, "customers": true}'::jsonb end) || coalesce(v_addons, '{}'))
  on conflict (venue_id) do update set plan = excluded.plan, status = excluded.status, paid_until = excluded.paid_until,
     trial_ends_at = excluded.trial_ends_at, allowed_features = excluded.allowed_features;
  update venues set active = p_status <> 'suspendido' where id = p_venue;
  if p_plan = 'carta' then update venues set features = features || '{"orders": false}' where id = p_venue; end if;
end $$;

grant execute on function request_model(uuid, text[], text), platform_model_requests(), complete_model_request(uuid, text, text),
  set_addon(uuid, text, boolean), set_billing(uuid, text, text, date, date) to authenticated;

-- Santi (plataforma) puede subir el .glb a la carpeta de cualquier local
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute $p$create policy "plataforma sube modelos" on storage.objects for insert to authenticated
      with check (bucket_id = 'media' and public.is_platform_admin())$p$;
  end if;
exception when duplicate_object then null; end $$;

-- el panel de Santi muestra los adicionales de cada local
create or replace function platform_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', v.id, 'slug', v.slug, 'name', v.name, 'active', v.active, 'plan', b.plan, 'status', b.status,
      'trial_ends_at', b.trial_ends_at, 'paid_until', b.paid_until,
      'last_order', (select max(created_at) from orders where venue_id = v.id),
      'orders_7d', (select count(*) from orders where venue_id = v.id and created_at > now() - interval '7 days'),
      'cobrado_7d', (select coalesce(sum(amount), 0) from payments where venue_id = v.id and voided_at is null and created_at > now() - interval '7 days'),
      'contactos', (select count(*) from customers where venue_id = v.id),
      'promos_canjeadas_30d', (select count(*) from promo_sends where venue_id = v.id and redeemed_at > now() - interval '30 days'),
      'cocina_visto', (select last_seen from screen_heartbeats where venue_id = v.id and screen = 'cocina'),
      'addons', coalesce(b.allowed_features, '{}') - 'orders' - 'customers'
    ) order by v.name) from venues v left join venue_billing b on b.venue_id = v.id), '[]');
end $$;
