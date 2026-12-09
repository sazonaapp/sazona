-- Sazona · 003 · Operación real: ciclo de mesa, cobro seguro, mozo que carga pedidos, caja, promos y plan
--
-- Resultado de la revisión 2 (6 roles). Qué cambia respecto de 002:
--  1. Cobro seguro: close_table bloquea la mesa (FOR UPDATE), cobra solo lo no pagado y compara con el total
--     que vio el mozo (p_expected_total). Dos mozos cobrando a la vez ya no generan dos pagos.
--  2. Ciclo de mesa (table_occupancies): el primer escaneo abre la mesa. Si la abrió el QR y ningún mozo la
--     confirmó todavía, admite hasta 2 pedidos (corta "pedir desde casa con la foto del QR"). Cualquier acción
--     del mozo la confirma. Al cobrar, la mesa queda en solo lectura para los teléfonos; se cierra sola cuando
--     se entrega lo último, o cuando el mozo la libera (también como incobrable).
--  3. Cobrar NO saca las comandas de la cocina: la cocina sigue el estado del pedido, no si está pagado.
--  4. Límites con bloqueo de fila (no se saltean en paralelo): pedidos por mesa, llamados por sesión
--     (un llamado repetido en 30 s no vuelve a sonar), contactos por sesión, tope de pedidos sin confirmar por local.
--  5. Una baja de promos no se puede revertir desde un teléfono.
--  6. El mozo carga pedidos (staff_place_order): revive el plan "carta + mozo + cuenta". Cocina, barra y mozo
--     marcan agotados; cancelar exige motivo y queda auditado; la cocina puede deshacer "Listo".
--  7. Plan y funciones del local en venue_billing (solo Santi). El dueño ya no puede cambiar su plan, ni el
--     slug (rompería los QR impresos), ni activar/desactivar el local. Mesas se archivan, no se borran.
--  8. Jornada comercial con zona horaria y hora de corte, cierre de caja por turno y reporte por rango.
--  9. Promos con código de canje: se sabe a quién se le mandó y quién volvió.
-- 10. Latido de pantallas (cocina sin conexión), health() para monitoreo, borrar cliente, aumento masivo de
--     precios con auditoría, panel interno para Santi.

-- ───────── Plan del local (lo maneja Santi) ─────────
create table if not exists platform_admins (user_id uuid primary key references auth.users on delete cascade);
alter table platform_admins enable row level security;

create or replace function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid());
$$;

create table if not exists venue_billing (
  venue_id uuid primary key references venues on delete cascade,
  plan text not null default 'completo' check (plan in ('carta', 'completo')),
  allowed_features jsonb not null default '{"orders": true, "customers": true}',
  status text not null default 'prueba' check (status in ('prueba', 'activo', 'moroso', 'suspendido')),
  trial_ends_at date,
  paid_until date,
  notes text
);
alter table venue_billing enable row level security;
create policy "dueño ve su plan" on venue_billing for select using (is_member(venue_id, array['owner']) or is_platform_admin());
insert into venue_billing (venue_id, trial_ends_at) select id, (now() + interval '30 days')::date from venues on conflict do nothing;
-- todo local nuevo arranca con 30 días de prueba
create or replace function venues_billing_row() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into venue_billing (venue_id, trial_ends_at) values (new.id, (now() + interval '30 days')::date) on conflict do nothing; return new; end $$;
drop trigger if exists venues_billing on venues;
create trigger venues_billing after insert on venues for each row execute function venues_billing_row();

-- ───────── Columnas nuevas ─────────
alter table venues
  add column if not exists address text,               -- domicilio del responsable de la base (Ley 25.326)
  add column if not exists timezone text not null default 'America/Argentina/Buenos_Aires',
  add column if not exists day_cutoff int not null default 6 check (day_cutoff between 0 and 12),   -- la jornada termina a las 6 AM
  add column if not exists ordering_paused boolean not null default false,       -- "pausar pedidos por QR" (cocina saturada)
  add column if not exists photos_illustrative boolean not null default false,   -- muestra "imágenes ilustrativas"
  add column if not exists staff_runs_bar boolean not null default true;         -- el mozo puede operar la barra

alter table tables add column if not exists archived_at timestamptz;

create table if not exists table_occupancies (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  table_id uuid not null references tables on delete restrict,
  opened_at timestamptz not null default now(),
  opened_via text not null check (opened_via in ('qr', 'mozo')),
  confirmed_at timestamptz,            -- un mozo la vio (cualquier acción suya la confirma)
  paid_at timestamptz,                 -- se cobró: los teléfonos quedan en solo lectura
  closed_at timestamptz,               -- mesa libre
  close_reason text check (close_reason in ('cobrada', 'liberada', 'incobrable')),
  closed_by uuid
);
create unique index if not exists occupancy_open_idx on table_occupancies (table_id) where closed_at is null;
create index if not exists occupancy_venue_idx on table_occupancies (venue_id, opened_at desc);

alter table customer_sessions
  add column if not exists occupancy_id uuid references table_occupancies on delete set null,
  add column if not exists calls_window timestamptz,
  add column if not exists calls_count int not null default 0,
  add column if not exists contacts_count int not null default 0;

alter table orders
  add column if not exists occupancy_id uuid references table_occupancies on delete set null,
  add column if not exists source text not null default 'qr' check (source in ('qr', 'mozo')),
  add column if not exists created_by uuid,
  add column if not exists cancel_reason text,
  add column if not exists cancelled_by uuid;
-- borrar una mesa ya no borra el historial
alter table orders drop constraint if exists orders_table_id_fkey;
alter table orders add constraint orders_table_id_fkey foreign key (table_id) references tables (id) on delete restrict;
alter table service_requests drop constraint if exists service_requests_table_id_fkey;
alter table service_requests add constraint service_requests_table_id_fkey foreign key (table_id) references tables (id) on delete restrict;

alter table service_requests add column if not exists occupancy_id uuid references table_occupancies on delete set null;

create table if not exists cash_closings (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  business_day date not null,
  closed_at timestamptz not null default now(),
  closed_by uuid,
  expected jsonb not null,       -- {"efectivo": 120000, "tarjeta": ..., "mercadopago": ..., "propinas": ...}
  declared jsonb,                -- lo que contó quien cierra
  note text
);
alter table cash_closings enable row level security;
create policy "staff ve cierres" on cash_closings for select using (is_member(venue_id, array['owner', 'staff']));

alter table payments
  add column if not exists occupancy_id uuid references table_occupancies on delete set null,
  add column if not exists business_day date,
  add column if not exists closing_id uuid references cash_closings on delete set null,
  add column if not exists promo_send_id uuid;

create table if not exists promo_sends (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  customer_id uuid references customers on delete set null,
  code text not null,
  message text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  redeemed_by uuid,
  redeemed_table int,
  unique (venue_id, code)
);
alter table promo_sends enable row level security;
create policy "dueño ve promos" on promo_sends for select using (is_member(venue_id, array['owner']));

create table if not exists screen_heartbeats (
  venue_id uuid not null references venues on delete cascade,
  screen text not null check (screen in ('cocina', 'barra', 'mozo')),
  last_seen timestamptz not null default now(),
  primary key (venue_id, screen)
);
alter table screen_heartbeats enable row level security;
create policy "staff ve latidos" on screen_heartbeats for select using (is_member(venue_id));

-- Categoría siempre del mismo local que el plato
alter table categories drop constraint if exists categories_id_venue_key;
alter table categories add constraint categories_id_venue_key unique (id, venue_id);
alter table menu_items drop constraint if exists menu_items_category_venue_fkey;
alter table menu_items add constraint menu_items_category_venue_fkey foreign key (category_id, venue_id) references categories (id, venue_id) on delete cascade;
alter table menu_items add constraint menu_items_price_positive check (price > 0) not valid;

-- Índices para lo que consultan los teléfonos cada pocos segundos
create index if not exists orders_session_idx on orders (session_id);
create index if not exists orders_occupancy_idx on orders (occupancy_id);
create index if not exists requests_table_idx on service_requests (table_id, created_at desc);
create index if not exists requests_occupancy_idx on service_requests (occupancy_id);
create index if not exists sessions_occupancy_idx on customer_sessions (occupancy_id);
create index if not exists payments_day_idx on payments (venue_id, business_day);

-- ───────── Permisos ─────────
-- Funciones futuras no quedan públicas por defecto.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
-- el permiso a PUBLIC de las funciones nuevas solo se puede quitar a nivel global (sin "in schema")
alter default privileges revoke execute on functions from public;

-- El dueño solo edita estas columnas del local (no slug, active, features ni color de plan).
revoke update on venues from anon, authenticated;
grant update (name, tagline, color, logo_url, cover_image_url, legal_name, privacy_contact, address,
              ordering_paused, photos_illustrative, staff_runs_bar, timezone, day_cutoff) on venues to authenticated;
-- Las mesas se archivan, no se borran.
revoke delete on tables from anon, authenticated;
-- Nadie toca estas tablas directo.
revoke all on table_occupancies, venue_billing, platform_admins, cash_closings, promo_sends, screen_heartbeats from anon;
revoke insert, update, delete on table_occupancies, venue_billing, platform_admins, cash_closings, promo_sends, screen_heartbeats from authenticated;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
grant select on table_occupancies to authenticated;
alter table table_occupancies enable row level security;
create policy "staff ve ocupaciones" on table_occupancies for select using (is_member(venue_id));

-- El equipo ve su local aunque esté suspendido (para exportar sus datos).
create policy "miembro ve su local" on venues for select using (is_member(id));
create policy "miembro ve sus mesas" on tables for select using (is_member(venue_id));
create policy "miembro ve su carta" on categories for select using (is_member(venue_id));
create policy "miembro ve sus platos" on menu_items for select using (is_member(venue_id));

-- ───────── Utilidades ─────────
create or replace function business_day(p_venue uuid, p_ts timestamptz) returns date
language sql stable security definer set search_path = public as $$
  select ((p_ts at time zone v.timezone) - make_interval(hours => v.day_cutoff))::date from venues v where v.id = p_venue;
$$;

create or replace function payments_fill_day() returns trigger language plpgsql security definer set search_path = public as $$
begin new.business_day := business_day(new.venue_id, new.created_at); return new; end $$;
drop trigger if exists payments_day on payments;
create trigger payments_day before insert on payments for each row execute function payments_fill_day();
update payments set business_day = business_day(venue_id, created_at) where business_day is null;

-- Cambios de precio y de disponibilidad quedan auditados (para "¿quién cambió el precio?").
create or replace function menu_items_audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.price is distinct from old.price then
    perform audit(new.venue_id, 'precio', jsonb_build_object('item', new.id, 'nombre', new.name, 'de', old.price, 'a', new.price));
  end if;
  if new.available is distinct from old.available then
    perform audit(new.venue_id, 'disponible', jsonb_build_object('item', new.id, 'nombre', new.name, 'disponible', new.available));
  end if;
  return new;
end $$;
drop trigger if exists menu_items_audit on menu_items;
create trigger menu_items_audit after update on menu_items for each row execute function menu_items_audit();

-- Ocupación abierta de la mesa (o una nueva). Bloquea la mesa para que dos teléfonos no abran dos.
create or replace function current_occupancy(p_table uuid, p_via text, p_confirm boolean) returns table_occupancies
language plpgsql security definer set search_path = public as $$
declare t tables; o table_occupancies;
begin
  select * into t from tables where id = p_table for update;
  select * into o from table_occupancies where table_id = p_table and closed_at is null;
  if o.id is null then
    insert into table_occupancies (venue_id, table_id, opened_via, confirmed_at)
    values (t.venue_id, t.id, p_via, case when p_confirm then now() end) returning * into o;
  elsif p_confirm and o.confirmed_at is null then
    update table_occupancies set confirmed_at = now() where id = o.id returning * into o;
  end if;
  return o;
end $$;

create or replace function confirm_occupancy(p_occ uuid) returns void
language sql security definer set search_path = public as $$
  update table_occupancies set confirmed_at = coalesce(confirmed_at, now()) where id = p_occ;
$$;

-- Sesión válida para ACTUAR (pedir, llamar): local activo, mesa abierta y sin cobrar.
create or replace function session_for(p_token uuid) returns customer_sessions
language sql stable security definer set search_path = public as $$
  select s.* from customer_sessions s
    join venues v on v.id = s.venue_id
    join table_occupancies o on o.id = s.occupancy_id
   where s.token = p_token and v.active and s.created_at > now() - interval '12 hours'
     and o.closed_at is null and o.paid_at is null;
$$;

-- Inserta un pedido dividido por estación. Lo usan el QR y el mozo (misma lógica: precios de la carta, agotados).
create or replace function insert_orders(p_venue uuid, p_table tables, p_occ uuid, p_session uuid, p_customer uuid, p_name text,
  p_items jsonb, p_note text, p_req uuid, p_source text, p_by uuid) returns setof orders
language plpgsql security definer set search_path = public as $$
declare v_missing text; st text; v_items jsonb; v_total numeric; o orders;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'PEDIDO_VACIO'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'LIMITE'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) x
              where jsonb_typeof(x->'qty') not in ('number') or (x->>'qty')::numeric <> floor((x->>'qty')::numeric)
                 or (x->>'qty')::int not between 1 and 50 or (x->>'menu_item_id') !~ '^[0-9a-f-]{36}$') then
    raise exception 'PEDIDO_INVALIDO';
  end if;
  select string_agg(coalesce(m.name, '?'), ', ') into v_missing
    from jsonb_array_elements(p_items) x
    left join menu_items m on m.id = (x->>'menu_item_id')::uuid and m.venue_id = p_venue
   where m.id is null or not m.available;
  if v_missing is not null then raise exception 'AGOTADO:%', v_missing; end if;

  for st in
    select distinct c.station from jsonb_array_elements(p_items) x
      join menu_items m on m.id = (x->>'menu_item_id')::uuid join categories c on c.id = m.category_id
  loop
    select jsonb_agg(jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'price', m.price,
             'qty', (x->>'qty')::int, 'note', nullif(left(x->>'note', 200), ''))),
           sum(m.price * (x->>'qty')::int)
      into v_items, v_total
      from jsonb_array_elements(p_items) x
      join menu_items m on m.id = (x->>'menu_item_id')::uuid
      join categories c on c.id = m.category_id and c.station = st;
    insert into orders (venue_id, table_id, table_number, occupancy_id, customer_id, customer_name, session_id, client_request_id,
                        station, items, total, note, source, created_by)
    values (p_venue, p_table.id, p_table.number, p_occ, p_customer, p_name, p_session, p_req, st, v_items, v_total,
            nullif(left(p_note, 300), ''), p_source, p_by)
    returning * into o;
    return next o;
  end loop;
end $$;

-- ───────── Cliente (sin login) ─────────
drop function if exists open_session(uuid);
create or replace function open_session(p_table uuid)
returns table (session_id uuid, token uuid)
language plpgsql security definer set search_path = public as $$
declare t tables; o table_occupancies;
begin
  select tb.* into t from tables tb join venues v on v.id = tb.venue_id where tb.id = p_table and v.active and tb.archived_at is null;
  if t.id is null then raise exception 'MESA_INVALIDA'; end if;
  o := current_occupancy(t.id, 'qr', false);
  if (select count(*) from customer_sessions s where s.occupancy_id = o.id and s.created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'LIMITE';
  end if;
  return query insert into customer_sessions (venue_id, table_id, occupancy_id) values (t.venue_id, t.id, o.id)
    returning customer_sessions.id, customer_sessions.token;
end $$;

create or replace function save_contact(p_token uuid, p_name text, p_phone text, p_email text, p_opt_in boolean, p_consent_text text)
returns table (has_contact boolean, opt_in boolean)
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; v_phone text; c customers; v_customers boolean; v_existed boolean; v_out boolean;
begin
  -- se puede dejar el nombre también con la mesa ya cobrada (por eso no usa session_for)
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '12 hours' for update;
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  update customer_sessions set name = left(trim(p_name), 60) where id = s.id;

  select coalesce((v.features->>'customers')::boolean, true) into v_customers from venues v where v.id = s.venue_id;
  v_phone := normalize_ar_phone(p_phone);
  if coalesce(p_phone, '') <> '' and v_phone is null then raise exception 'TELEFONO_INVALIDO'; end if;
  if v_phone is null or not v_customers then return query select false, false; return; end if;
  -- tope: 3 contactos por teléfono/sesión (evita cargar cientos de números inventados)
  if s.contacts_count >= 3 then raise exception 'LIMITE'; end if;
  update customer_sessions set contacts_count = contacts_count + 1 where id = s.id;

  select * into c from customers where venue_id = s.venue_id and phone = v_phone for update;
  v_existed := c.id is not null;
  if not v_existed then
    insert into customers (venue_id, name, phone, email, opt_in, consent_at, consent_text)
    values (s.venue_id, left(trim(p_name), 60), v_phone, nullif(left(trim(coalesce(p_email, '')), 120), ''),
            coalesce(p_opt_in, false), case when p_opt_in then now() end, case when p_opt_in then left(p_consent_text, 500) end)
    returning * into c;
  else
    v_out := c.opt_out_at is not null;
    update customers cu set
        visits = cu.visits + case when cu.last_visit_at < now() - interval '4 hours' then 1 else 0 end,
        last_visit_at = now(),
        -- Una baja NO se revierte desde un teléfono (cualquiera podría escribir tu número). Solo suma consentimiento
        -- si nunca se dio de baja.
        opt_in = cu.opt_in or (coalesce(p_opt_in, false) and not v_out),
        consent_at = case when p_opt_in and not cu.opt_in and not v_out then now() else cu.consent_at end,
        consent_text = case when p_opt_in and not cu.opt_in and not v_out then left(p_consent_text, 500) else cu.consent_text end
      where cu.id = c.id returning cu.* into c;
  end if;
  update customer_sessions set customer_id = c.id,
         can_opt_out = can_opt_out or not v_existed or (coalesce(p_opt_in, false) and c.opt_in)
   where id = s.id;
  perform audit(s.venue_id, 'contacto', jsonb_build_object('customer', c.id, 'opt_in', c.opt_in));
  return query select true, c.opt_in and (not v_existed or coalesce(p_opt_in, false));
end $$;

drop function if exists place_order(uuid, jsonb, text, uuid);
create or replace function place_order(p_token uuid, p_items jsonb, p_note text, p_client_request_id uuid)
returns setof orders
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables; v venues; occ table_occupancies; v_batches int;
begin
  s := session_for(p_token);
  if s.id is null then
    if exists (select 1 from customer_sessions cs join table_occupancies o on o.id = cs.occupancy_id
                where cs.token = p_token and (o.paid_at is not null or o.closed_at is not null)) then
      raise exception 'MESA_CERRADA';
    end if;
    raise exception 'SESION_INVALIDA';
  end if;
  -- bloqueos: la sesión y la mesa (los límites no se saltean con pedidos en paralelo)
  perform 1 from customer_sessions where id = s.id for update;
  select * into occ from table_occupancies where id = s.occupancy_id for update;
  select * into v from venues where id = s.venue_id;
  if not coalesce((v.features->>'orders')::boolean, true) then raise exception 'DESACTIVADO'; end if;
  if v.ordering_paused then raise exception 'PAUSADO'; end if;
  select * into t from tables where id = s.table_id;
  if s.name is null then raise exception 'FALTA_NOMBRE'; end if;

  if p_client_request_id is not null and exists (select 1 from orders where session_id = s.id and client_request_id = p_client_request_id) then
    return query select * from orders where session_id = s.id and client_request_id = p_client_request_id; return;
  end if;

  select count(distinct coalesce(client_request_id, id)) into v_batches from orders where occupancy_id = occ.id and status <> 'cancelado';
  -- Mesa abierta por QR sin que un mozo la haya visto: hasta 2 pedidos. Así nadie pide desde su casa con una foto del QR.
  if occ.confirmed_at is null and v_batches >= 2 then raise exception 'A_CONFIRMAR'; end if;
  if (select count(distinct coalesce(client_request_id, id)) from orders where occupancy_id = occ.id and created_at > now() - interval '2 minutes') >= 6 then
    raise exception 'LIMITE';
  end if;
  -- tope por local de pedidos en mesas sin confirmar (inundación con muchas fotos de QR)
  if occ.confirmed_at is null and (select count(*) from orders o join table_occupancies x on x.id = o.occupancy_id
       where o.venue_id = s.venue_id and x.confirmed_at is null and x.closed_at is null and o.status = 'pendiente') >= 30 then
    raise exception 'LIMITE';
  end if;

  return query select * from insert_orders(s.venue_id, t, occ.id, s.id, s.customer_id, s.name, p_items, p_note, p_client_request_id, 'qr', null);
end $$;

drop function if exists call_service(uuid, text, text, int, int);
create or replace function call_service(p_token uuid, p_type text, p_payment text, p_split int, p_tip int)
returns void language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables; v venues; r service_requests;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into s from customer_sessions where id = s.id for update;
  if p_type not in ('mozo', 'cuenta') then raise exception 'MESA_INVALIDA'; end if;
  -- límite real: 4 llamados por minuto por teléfono (contador con bloqueo, no se saltea en paralelo)
  if s.calls_window is not null and s.calls_window > now() - interval '1 minute' then
    if s.calls_count >= 4 then raise exception 'LIMITE'; end if;
    update customer_sessions set calls_count = calls_count + 1 where id = s.id;
  else
    update customer_sessions set calls_window = now(), calls_count = 1 where id = s.id;
  end if;
  select * into t from tables where id = s.table_id;
  select * into v from venues where id = s.venue_id;
  -- La cuenta exige consumo cargado, salvo en el plan sin pedidos (ahí el mozo trae la cuenta de su sistema).
  if p_type = 'cuenta' and coalesce((v.features->>'orders')::boolean, true)
     and not exists (select 1 from orders where occupancy_id = s.occupancy_id and not paid and status <> 'cancelado') then
    raise exception 'SIN_CONSUMO';
  end if;
  select * into r from service_requests where table_id = t.id and type = p_type and status = 'abierto' for update;
  if r.id is not null then
    -- un llamado repetido en menos de 30 s se registra pero no vuelve a sonar
    update service_requests set session_id = s.id, payment = coalesce(p_payment, payment), split = coalesce(p_split, split),
           tip_percent = coalesce(p_tip, tip_percent),
           created_at = case when created_at < now() - interval '30 seconds' then now() else created_at end
     where id = r.id;
  else
    insert into service_requests (venue_id, table_id, table_number, occupancy_id, customer_name, session_id, type, payment, split, tip_percent)
    values (t.venue_id, t.id, t.number, s.occupancy_id, s.name, s.id, p_type, p_payment, p_split, p_tip);
  end if;
end $$;

-- Lo que ve el cliente. closed = la mesa ya se cerró (mostrar "gracias"); paid = cobrada (solo lectura).
create or replace function my_status(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s customer_sessions; c customers; o table_occupancies;
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '12 hours';
  if s.id is null then return null; end if;
  select * into o from table_occupancies where id = s.occupancy_id;
  select * into c from customers where id = s.customer_id;
  return jsonb_build_object(
    'name', s.name,
    'has_contact', c.id is not null,
    'opt_in', coalesce(c.opt_in, false) and s.can_opt_out,
    'closed', o.closed_at is not null,
    'paid', o.paid_at is not null,
    'confirmed', o.confirmed_at is not null,
    'orders', coalesce((select jsonb_agg(to_jsonb(x) - 'session_id' - 'created_by' order by x.created_at desc) from orders x where x.session_id = s.id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'status', r.status, 'attended_at', r.attended_at, 'created_at', r.created_at))
                  from service_requests r where r.occupancy_id = s.occupancy_id), '[]'),
    'table_total', coalesce((select sum(total) from orders where occupancy_id = s.occupancy_id and not paid and status <> 'cancelado'), 0)
  );
end $$;

-- ───────── Staff ─────────
create or replace function staff_place_order(p_table uuid, p_items jsonb, p_note text, p_client_request_id uuid)
returns setof orders language plpgsql security definer set search_path = public as $$
declare t tables; occ table_occupancies;
begin
  select * into t from tables where id = p_table;
  if t.id is null or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  if p_client_request_id is not null and exists (select 1 from orders where table_id = t.id and created_by = auth.uid() and client_request_id = p_client_request_id) then
    return query select * from orders where table_id = t.id and created_by = auth.uid() and client_request_id = p_client_request_id; return;
  end if;
  occ := current_occupancy(t.id, 'mozo', true);
  if occ.paid_at is not null then
    -- la mesa ya se cobró y siguen sentados: se reabre la cuenta
    update table_occupancies set paid_at = null where id = occ.id;
  end if;
  return query select * from insert_orders(t.venue_id, t, occ.id, null, null, 'Mozo', p_items, p_note, p_client_request_id, 'mozo', auth.uid());
end $$;

create or replace function confirm_table(p_table uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t tables;
begin
  select * into t from tables where id = p_table;
  if t.id is null or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  update table_occupancies set confirmed_at = coalesce(confirmed_at, now()) where table_id = t.id and closed_at is null;
end $$;

-- Cierra la mesa si ya se cobró y no queda nada por entregar.
create or replace function close_if_done(p_occ uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update table_occupancies set closed_at = now(), close_reason = 'cobrada'
   where id = p_occ and closed_at is null and paid_at is not null
     and not exists (select 1 from orders where occupancy_id = p_occ and status in ('pendiente', 'preparando', 'listo'))
     and not exists (select 1 from orders where occupancy_id = p_occ and not paid and status <> 'cancelado');
end $$;

-- Cocina/barra: pendiente → preparando → listo (y deshacer listo). Mozo: entregar, y la barra si el local lo permite.
drop function if exists set_order_status(uuid, text);
create or replace function set_order_status(p_order uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v venues; ok boolean; kitchen_moves boolean;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if p_status = 'cancelado' then raise exception 'USAR_CANCELAR'; end if;
  select * into v from venues where id = o.venue_id;
  kitchen_moves := (o.status = 'pendiente' and p_status = 'preparando') or (o.status = 'preparando' and p_status = 'listo')
                or (o.status = 'listo' and p_status = 'preparando') or (o.status = 'pendiente' and p_status = 'listo');
  ok := is_member(o.venue_id, array['owner'])
     or (is_member(o.venue_id, array['kitchen']) and kitchen_moves)
     or (is_member(o.venue_id, array['staff']) and (
          (o.status = 'listo' and p_status = 'entregado')
       or (o.station = 'barra' and v.staff_runs_bar and (kitchen_moves or (o.status in ('pendiente', 'preparando') and p_status = 'entregado')))));
  if not ok then raise exception 'SIN_PERMISO'; end if;
  update orders set status = p_status where id = p_order;
  if is_member(o.venue_id, array['owner', 'staff']) then perform confirm_occupancy(o.occupancy_id); end if;
  if p_status = 'entregado' then perform close_if_done(o.occupancy_id); end if;
  perform audit(o.venue_id, 'estado_pedido', jsonb_build_object('order', o.id, 'de', o.status, 'a', p_status));
end $$;

-- Cancelar con motivo. Cocina/barra hasta "listo"; mozo hasta "preparando"; dueño, todo lo no cobrado.
create or replace function cancel_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if o.paid then raise exception 'YA_COBRADO'; end if;
  ok := is_member(o.venue_id, array['owner'])
     or (is_member(o.venue_id, array['kitchen']) and o.status in ('pendiente', 'preparando', 'listo'))
     or (is_member(o.venue_id, array['staff']) and o.status in ('pendiente', 'preparando'));
  if not ok then raise exception 'SIN_PERMISO'; end if;
  update orders set status = 'cancelado', cancel_reason = left(trim(p_reason), 200), cancelled_by = auth.uid() where id = p_order;
  perform close_if_done(o.occupancy_id);
  perform audit(o.venue_id, 'cancelado', jsonb_build_object('order', o.id, 'mesa', o.table_number, 'motivo', p_reason, 'total', o.total));
end $$;

-- Agotar / reponer: cocina, barra, mozo y dueño.
create or replace function set_item_available(p_item uuid, p_available boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m menu_items;
begin
  select * into m from menu_items where id = p_item;
  if m.id is null or not is_member(m.venue_id) then raise exception 'SIN_PERMISO'; end if;
  update menu_items set available = p_available where id = p_item;   -- el trigger lo audita
end $$;

drop function if exists resolve_request(uuid);
create or replace function resolve_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r service_requests;
begin
  select * into r from service_requests where id = p_id;
  if r.id is null or not is_member(r.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  update service_requests set status = 'atendido', attended_at = now() where id = p_id;
  perform confirm_occupancy(r.occupancy_id);
end $$;

-- Cobro seguro: bloquea la mesa, cobra solo lo no pagado, compara con lo que vio el mozo.
-- Cobrar NO saca las comandas de cocina; la mesa queda "cobrada" (teléfonos en solo lectura) y se cierra al entregar lo último.
drop function if exists close_table(uuid, text, boolean);
create or replace function close_table(p_table uuid, p_method text, p_force boolean, p_expected_total numeric, p_promo_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t tables; occ table_occupancies; v_pending int; v_ids uuid[]; v_amount numeric; v_tip numeric; r service_requests;
        p_id uuid; v_promo promo_sends;
begin
  select * into t from tables where id = p_table for update;
  if t.id is null or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into occ from table_occupancies where table_id = t.id and closed_at is null for update;
  if occ.id is null then raise exception 'SIN_CONSUMO'; end if;
  perform 1 from orders where occupancy_id = occ.id and not paid for update;
  select count(*) into v_pending from orders where occupancy_id = occ.id and not paid and status in ('pendiente', 'preparando', 'listo');
  if v_pending > 0 and not coalesce(p_force, false) then raise exception 'PENDIENTES:%', v_pending; end if;
  select array_agg(id), coalesce(sum(total), 0) into v_ids, v_amount from orders where occupancy_id = occ.id and not paid and status <> 'cancelado';
  if v_ids is null then raise exception 'SIN_CONSUMO'; end if;
  if p_expected_total is not null and p_expected_total <> v_amount then raise exception 'MONTO_CAMBIO:%', v_amount; end if;
  if p_method is not null and p_method not in ('efectivo', 'tarjeta', 'mercadopago') then raise exception 'PEDIDO_INVALIDO'; end if;
  select * into r from service_requests where occupancy_id = occ.id and type = 'cuenta' and status = 'abierto' order by created_at desc limit 1;
  v_tip := round(v_amount * coalesce(r.tip_percent, 0) / 100.0);
  if coalesce(p_promo_code, '') <> '' then
    select * into v_promo from promo_sends where venue_id = t.venue_id and code = upper(trim(p_promo_code)) for update;
    if v_promo.id is null then raise exception 'CODIGO_INVALIDO'; end if;
    if v_promo.redeemed_at is not null then raise exception 'CODIGO_USADO'; end if;
  end if;
  insert into payments (venue_id, table_id, table_number, occupancy_id, order_ids, amount, tip, method, created_by, promo_send_id)
  values (t.venue_id, t.id, t.number, occ.id, v_ids, v_amount, v_tip, coalesce(p_method, r.payment), auth.uid(), v_promo.id)
  returning id into p_id;
  if v_promo.id is not null then
    update promo_sends set redeemed_at = now(), redeemed_by = auth.uid(), redeemed_table = t.number where id = v_promo.id;
  end if;
  update orders set paid = true where id = any(v_ids) and not paid;
  update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and status = 'abierto';
  update table_occupancies set paid_at = now(), confirmed_at = coalesce(confirmed_at, now()) where id = occ.id;
  perform close_if_done(occ.id);
  perform audit(t.venue_id, 'cobro', jsonb_build_object('payment', p_id, 'mesa', t.number, 'monto', v_amount, 'forzado', v_pending > 0));
  return p_id;
end $$;

-- Liberar la mesa sin cobrar (se fueron, se juntaron con otra) o como incobrable (se fueron sin pagar).
create or replace function release_table(p_table uuid, p_reason text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare t tables; occ table_occupancies;
begin
  if p_reason not in ('liberada', 'incobrable') then raise exception 'PEDIDO_INVALIDO'; end if;
  select * into t from tables where id = p_table for update;
  if t.id is null or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into occ from table_occupancies where table_id = t.id and closed_at is null for update;
  if occ.id is null then return; end if;
  -- liberar sin cobrar una mesa con consumo solo como incobrable (queda en el reporte)
  if p_reason = 'liberada' and exists (select 1 from orders where occupancy_id = occ.id and not paid and status <> 'cancelado') then
    raise exception 'TIENE_CONSUMO';
  end if;
  update table_occupancies set closed_at = now(), close_reason = case when paid_at is not null then 'cobrada' else p_reason end, closed_by = auth.uid()
   where id = occ.id;
  update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and status = 'abierto';
  perform audit(t.venue_id, 'mesa_' || p_reason, jsonb_build_object('mesa', t.number, 'nota', p_note));
end $$;

-- Deshacer un cobro: 15 min el mozo (solo los suyos), 60 min el dueño. No si ya entró otro grupo a la mesa
-- ni si la caja de ese pago ya se cerró.
drop function if exists undo_payment(uuid);
create or replace function undo_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payments; occ table_occupancies;
begin
  select * into p from payments where id = p_payment and voided_at is null for update;
  if p.id is null then raise exception 'NO_EXISTE'; end if;
  if not ((is_member(p.venue_id, array['owner']) and p.created_at > now() - interval '60 minutes')
       or (is_member(p.venue_id, array['staff']) and p.created_by = auth.uid() and p.created_at > now() - interval '15 minutes')) then
    raise exception 'SIN_PERMISO';
  end if;
  if p.closing_id is not null then raise exception 'CAJA_CERRADA'; end if;
  select * into occ from table_occupancies where id = p.occupancy_id for update;
  if exists (select 1 from table_occupancies where table_id = p.table_id and opened_at > occ.opened_at) then raise exception 'MESA_REABIERTA'; end if;
  update payments set voided_at = now() where id = p.id;
  update orders set paid = false where id = any(p.order_ids);
  update promo_sends set redeemed_at = null, redeemed_by = null, redeemed_table = null where id = p.promo_send_id;
  update table_occupancies set paid_at = null, closed_at = null, close_reason = null where id = occ.id;
  perform audit(p.venue_id, 'cobro_deshecho', jsonb_build_object('payment', p.id, 'mesa', p.table_number));
end $$;

-- ───────── Caja y reportes ─────────
-- Cierra el turno: todo lo cobrado desde el último cierre. Guarda lo esperado y lo contado.
create or replace function close_shift(p_venue uuid, p_declared jsonb, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_exp jsonb; c_id uuid;
begin
  if not is_member(p_venue, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  perform 1 from venues where id = p_venue for update;
  select jsonb_build_object(
      'efectivo', coalesce(sum(amount) filter (where method = 'efectivo'), 0),
      'tarjeta', coalesce(sum(amount) filter (where method = 'tarjeta'), 0),
      'mercadopago', coalesce(sum(amount) filter (where method = 'mercadopago'), 0),
      'sin_metodo', coalesce(sum(amount) filter (where method is null), 0),
      'propinas', coalesce(sum(tip), 0), 'mesas', count(*))
    into v_exp from payments where venue_id = p_venue and closing_id is null and voided_at is null;
  insert into cash_closings (venue_id, business_day, closed_by, expected, declared, note)
  values (p_venue, business_day(p_venue, now()), auth.uid(), v_exp, p_declared, left(p_note, 300)) returning id into c_id;
  update payments set closing_id = c_id where venue_id = p_venue and closing_id is null and voided_at is null;
  perform audit(p_venue, 'cierre_caja', jsonb_build_object('closing', c_id, 'esperado', v_exp, 'declarado', p_declared));
  return c_id;
end $$;

-- Reporte por rango de jornadas (ayer, semana, mes). Solo el dueño.
create or replace function sales_report(p_venue uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_venue, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', business_day, 'cobrado', sum(amount), 'propinas', sum(tip), 'mesas', count(*)) d
          from payments where venue_id = p_venue and voided_at is null and business_day between p_from and p_to group by business_day) x), '[]'),
    'by_method', (select jsonb_object_agg(coalesce(method, 'sin_metodo'), s) from (
        select method, sum(amount) s from payments where venue_id = p_venue and voided_at is null and business_day between p_from and p_to group by method) y),
    'cancelled', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from orders
        where venue_id = p_venue and status = 'cancelado' and business_day(p_venue, created_at) between p_from and p_to),
    'incobrable', (select coalesce(sum(o.total), 0) from orders o join table_occupancies x on x.id = o.occupancy_id
        where x.venue_id = p_venue and x.close_reason = 'incobrable' and not o.paid and o.status <> 'cancelado'
          and business_day(p_venue, x.closed_at) between p_from and p_to),
    'avg_response_s', (select round(avg(extract(epoch from attended_at - created_at))) from service_requests
        where venue_id = p_venue and attended_at is not null and business_day(p_venue, created_at) between p_from and p_to),
    'promos', (select jsonb_build_object('enviadas', count(*), 'canjeadas', count(redeemed_at)) from promo_sends
        where venue_id = p_venue and business_day(p_venue, created_at) between p_from and p_to),
    'top', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'qty', q) order by q desc) from (
        select i->>'name' as name, sum((i->>'qty')::int) q from orders o, jsonb_array_elements(o.items) i
         where o.venue_id = p_venue and o.status <> 'cancelado' and business_day(p_venue, o.created_at) between p_from and p_to
         group by 1 order by 2 desc limit 8) z), '[]')
  );
end $$;

-- ───────── Promos con código de canje ─────────
create or replace function prepare_promo_send(p_customer uuid, p_message text) returns table (code text, phone text)
language plpgsql security definer set search_path = public, extensions as $$
declare c customers; v_code text;
begin
  select * into c from customers where id = p_customer;
  if c.id is null or not is_member(c.venue_id, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  if not c.opt_in or c.phone is null then raise exception 'SIN_CONSENTIMIENTO'; end if;
  loop
    v_code := upper(substr(translate(encode(gen_random_bytes(6), 'base64'), '+/=0O1IL', 'XYZABCDE'), 1, 6));
    exit when not exists (select 1 from promo_sends ps where ps.venue_id = c.venue_id and ps.code = v_code);
  end loop;
  insert into promo_sends (venue_id, customer_id, code, message, created_by) values (c.venue_id, c.id, v_code, left(p_message, 600), auth.uid());
  return query select v_code, c.phone;
end $$;

-- Ver un código antes de cobrar (el mozo lo tipea en el diálogo de cobro).
create or replace function check_promo_code(p_venue uuid, p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p promo_sends; c customers;
begin
  if not is_member(p_venue, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into p from promo_sends where venue_id = p_venue and code = upper(trim(p_code));
  if p.id is null then raise exception 'CODIGO_INVALIDO'; end if;
  select * into c from customers where id = p.customer_id;
  return jsonb_build_object('code', p.code, 'name', c.name, 'message', p.message, 'used', p.redeemed_at is not null);
end $$;

-- ───────── Dueño ─────────
create or replace function customer_delete(p_customer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  select * into c from customers where id = p_customer;
  if c.id is null or not is_member(c.venue_id, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  delete from customers where id = c.id;   -- pedidos quedan, sin el vínculo (customer_id → null)
  perform audit(c.venue_id, 'cliente_borrado', jsonb_build_object('customer', c.id));
end $$;

create or replace function bulk_price_update(p_venue uuid, p_percent numeric, p_category uuid, p_round int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_member(p_venue, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  if p_percent is null or p_percent <= -50 or p_percent > 200 then raise exception 'PEDIDO_INVALIDO'; end if;
  update menu_items set price = greatest(coalesce(nullif(p_round, 0), 1),
           round(price * (1 + p_percent / 100.0) / coalesce(nullif(p_round, 0), 1)) * coalesce(nullif(p_round, 0), 1))
   where venue_id = p_venue and (p_category is null or category_id = p_category);
  get diagnostics n = row_count;
  perform audit(p_venue, 'aumento_masivo', jsonb_build_object('porcentaje', p_percent, 'categoria', p_category, 'platos', n));
  return n;
end $$;

-- Funciones del local: solo las que habilita su plan (o Santi).
create or replace function set_feature(p_venue uuid, p_key text, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
declare b venue_billing;
begin
  if p_key not in ('orders', 'customers') then raise exception 'PEDIDO_INVALIDO'; end if;
  if not (is_member(p_venue, array['owner']) or is_platform_admin()) then raise exception 'SIN_PERMISO'; end if;
  select * into b from venue_billing where venue_id = p_venue;
  if p_value and not is_platform_admin() and not coalesce((b.allowed_features->>p_key)::boolean, false) then raise exception 'NO_INCLUIDO'; end if;
  update venues set features = coalesce(features, '{}') || jsonb_build_object(p_key, p_value) where id = p_venue;
  perform audit(p_venue, 'funcion', jsonb_build_object(p_key, p_value));
end $$;

-- Latido de pantallas (la cocina avisa que está conectada; el salón y el dueño ven "cocina sin conexión").
create or replace function heartbeat(p_venue uuid, p_screen text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(p_venue) then raise exception 'SIN_PERMISO'; end if;
  insert into screen_heartbeats (venue_id, screen, last_seen) values (p_venue, p_screen, now())
  on conflict (venue_id, screen) do update set last_seen = now();
end $$;

create or replace function health() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'at', now());
$$;

-- ───────── Panel interno de Santi ─────────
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
      'cocina_visto', (select last_seen from screen_heartbeats where venue_id = v.id and screen = 'cocina')
    ) order by v.name) from venues v left join venue_billing b on b.venue_id = v.id), '[]');
end $$;

create or replace function set_billing(p_venue uuid, p_plan text, p_status text, p_paid_until date, p_trial_ends date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'SIN_PERMISO'; end if;
  insert into venue_billing (venue_id, plan, status, paid_until, trial_ends_at, allowed_features)
  values (p_venue, p_plan, p_status, p_paid_until, p_trial_ends,
          case when p_plan = 'carta' then '{"orders": false, "customers": true}'::jsonb else '{"orders": true, "customers": true}'::jsonb end)
  on conflict (venue_id) do update set plan = excluded.plan, status = excluded.status, paid_until = excluded.paid_until,
     trial_ends_at = excluded.trial_ends_at, allowed_features = excluded.allowed_features;
  -- suspendido: la carta deja de verse (el equipo sigue entrando para exportar)
  update venues set active = p_status <> 'suspendido' where id = p_venue;
  if p_plan = 'carta' then update venues set features = features || '{"orders": false}' where id = p_venue; end if;
end $$;

-- ───────── Grants ─────────
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function open_session(uuid), save_contact(uuid, text, text, text, boolean, text), opt_out(uuid),
  place_order(uuid, jsonb, text, uuid), call_service(uuid, text, text, int, int), my_status(uuid), health(),
  normalize_ar_phone(text), is_member(uuid, text[])
  to anon, authenticated;
grant execute on function staff_place_order(uuid, jsonb, text, uuid), confirm_table(uuid), set_order_status(uuid, text),
  cancel_order(uuid, text), set_item_available(uuid, boolean), resolve_request(uuid),
  close_table(uuid, text, boolean, numeric, text), release_table(uuid, text, text), undo_payment(uuid),
  customer_opt_out(uuid), customer_delete(uuid), my_role(uuid), close_shift(uuid, jsonb, text), sales_report(uuid, date, date),
  prepare_promo_send(uuid, text), check_promo_code(uuid, text), bulk_price_update(uuid, numeric, uuid, int),
  set_feature(uuid, text, boolean), heartbeat(uuid, text), platform_overview(), set_billing(uuid, text, text, date, date),
  is_platform_admin()
  to authenticated;

-- Tiempo real para los paneles: ocupaciones (mesas abiertas/confirmadas) y latidos.
do $$ begin alter publication supabase_realtime add table table_occupancies; exception when duplicate_object then null; end $$;

-- ───────── Fotos (Supabase Storage) ─────────
-- Bucket "media": carpeta por local ({venue_id}/...), WebP de hasta 2 MB, lectura pública, escritura solo del dueño.
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('media', 'media', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do nothing;
    execute $p$create policy "dueño sube fotos" on storage.objects for insert to authenticated
      with check (bucket_id = 'media' and public.is_member(((storage.foldername(name))[1])::uuid, array['owner']))$p$;
    execute $p$create policy "dueño reemplaza fotos" on storage.objects for update to authenticated
      using (bucket_id = 'media' and public.is_member(((storage.foldername(name))[1])::uuid, array['owner']))$p$;
  end if;
exception when duplicate_object then null; end $$;
