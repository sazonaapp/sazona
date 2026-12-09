-- Sazona 004: opciones de plato, idiomas, 3D, happy hour, pedidos para retirar, mover/juntar mesas,
-- descuentos y cortesías, pago dividido (por persona/plato/método), pago online con Mercado Pago y reseñas.
-- Se corre después de 003. Idempotente donde se puede.

-- ───────── Carta ─────────
alter table menu_items
  -- [{id, name, min, max, i18n?, choices: [{id, name, price, i18n?}]}]
  add column if not exists options jsonb not null default '[]',
  -- {en: {name, description}, pt: {...}}
  add column if not exists i18n jsonb not null default '{}',
  -- modelo 3D (GLB) para ver el plato en 3D / realidad aumentada
  add column if not exists model_url text;
alter table categories add column if not exists i18n jsonb not null default '{}';

alter table venues
  add column if not exists languages text[] not null default array['es'],
  -- {enabled, days: [0..6] (0 = domingo), from: 'HH:MM', to: 'HH:MM', percent, category_ids: []}
  add column if not exists happy_hour jsonb not null default '{"enabled": false}',
  add column if not exists google_review_url text,
  add column if not exists takeaway_enabled boolean not null default false,
  add column if not exists online_payments boolean not null default false,
  add column if not exists staff_max_discount int not null default 15 check (staff_max_discount between 0 and 100);

grant update (languages, happy_hour, google_review_url, takeaway_enabled, online_payments, staff_max_discount) on venues to authenticated;

-- Secretos del local (token de Mercado Pago): nadie los lee desde la app, solo las funciones del servidor.
create table if not exists venue_secrets (
  venue_id uuid primary key references venues on delete cascade,
  mp_access_token text,
  updated_at timestamptz not null default now()
);
alter table venue_secrets enable row level security;
revoke all on venue_secrets from anon, authenticated;

-- ───────── Mesas: retiro, unir, descuentos ─────────
alter table tables add column if not exists kind text not null default 'mesa' check (kind in ('mesa', 'retiro'));
alter table table_occupancies
  add column if not exists kind text not null default 'mesa' check (kind in ('mesa', 'retiro')),
  add column if not exists pickup_name text,
  add column if not exists pickup_phone text,
  add column if not exists pickup_code text,
  add column if not exists pickup_ready_at timestamptz,
  add column if not exists merged_into uuid references table_occupancies on delete set null,
  add column if not exists discount_kind text check (discount_kind in ('percent', 'amount')),
  add column if not exists discount_value numeric(12,2),
  add column if not exists discount_reason text,
  add column if not exists discount_by uuid;
alter table table_occupancies drop constraint if exists table_occupancies_close_reason_check;
alter table table_occupancies add constraint table_occupancies_close_reason_check
  check (close_reason in ('cobrada', 'liberada', 'incobrable', 'unida'));
-- una sola ocupación abierta por MESA; los retiros comparten la mesa virtual "retiro"
drop index if exists occupancy_open_idx;
create unique index if not exists occupancy_open_idx on table_occupancies (table_id) where closed_at is null and kind = 'mesa';

-- Pago: subtotal, descuento y partes (pago mixto o dividido): [{method, amount, label}]
alter table payments
  add column if not exists subtotal numeric(12,2),
  add column if not exists discount numeric(12,2) not null default 0,
  add column if not exists parts jsonb,
  add column if not exists online_intent uuid;

create table if not exists payment_intents (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  occupancy_id uuid not null references table_occupancies on delete cascade,
  session_id uuid references customer_sessions on delete set null,
  amount numeric(12,2) not null,
  tip numeric(12,2) not null default 0,
  status text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'revisar', 'vencido')),
  mp_preference_id text,
  mp_payment_id text,
  payment_id uuid references payments on delete set null,
  created_at timestamptz not null default now()
);
alter table payment_intents enable row level security;
create policy "staff ve pagos online" on payment_intents for select using (is_member(venue_id, array['owner', 'staff']));

-- Reseñas: 4-5 estrellas → se invita a Google; 1-3 → queda en privado para el dueño.
create table if not exists feedback (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  occupancy_id uuid references table_occupancies on delete set null,
  session_id uuid unique references customer_sessions on delete set null,
  table_number int,
  rating int not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);
alter table feedback enable row level security;
create policy "dueño ve reseñas" on feedback for select using (is_member(venue_id, array['owner']));

-- Mesa virtual de retiro (número 0) para cada local
insert into tables (venue_id, number, label, kind)
select v.id, 0, 'Para retirar', 'retiro' from venues v
 where not exists (select 1 from tables t where t.venue_id = v.id and t.kind = 'retiro');
create or replace function venues_retiro_table() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into tables (venue_id, number, label, kind) values (new.id, 0, 'Para retirar', 'retiro');
  return new;
end $$;
set client_min_messages = warning;
drop trigger if exists venues_retiro_table on venues;
create trigger venues_retiro_table after insert on venues for each row execute function venues_retiro_table();

-- ───────── Precio de una línea: opciones + happy hour ─────────
create or replace function happy_hour_pct(v venues, p_category uuid, p_at timestamptz default now()) returns numeric
language plpgsql stable set search_path = public as $$
declare h jsonb := v.happy_hour; lt timestamp; t time; d int;
begin
  if not coalesce((h->>'enabled')::boolean, false) then return 0; end if;
  lt := p_at at time zone coalesce(v.timezone, 'America/Argentina/Buenos_Aires');
  t := lt::time; d := extract(dow from lt)::int;
  if h ? 'days' and not (h->'days') @> to_jsonb(d) then return 0; end if;
  if jsonb_array_length(coalesce(h->'category_ids', '[]')) > 0 and not (h->'category_ids') @> to_jsonb(p_category::text) then return 0; end if;
  if (h->>'from')::time <= (h->>'to')::time then
    if t < (h->>'from')::time or t >= (h->>'to')::time then return 0; end if;
  else -- cruza la medianoche (ej. 23:00 a 01:00)
    if t < (h->>'from')::time and t >= (h->>'to')::time then return 0; end if;
  end if;
  return least(greatest(coalesce((h->>'percent')::numeric, 0), 0), 90);
end $$;

-- Valida las opciones elegidas contra la carta y devuelve {unit, base, hh, options: [{group, name, price}]}
create or replace function line_price(v venues, m menu_items, p_choices jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare g jsonb; n int; picked jsonb := '[]'; extra numeric := 0; c jsonb; v_hh numeric; v_base numeric; ch text;
begin
  p_choices := coalesce(p_choices, '[]');
  if jsonb_typeof(p_choices) <> 'array' or jsonb_array_length(p_choices) > 20 then raise exception 'OPCION_INVALIDA'; end if;
  -- toda opción elegida tiene que existir en este plato
  for ch in select jsonb_array_elements_text(p_choices) loop
    if not exists (select 1 from jsonb_array_elements(m.options) gg, jsonb_array_elements(gg->'choices') cc where cc->>'id' = ch) then
      raise exception 'OPCION_INVALIDA:%', m.name;
    end if;
  end loop;
  for g in select * from jsonb_array_elements(m.options) loop
    select count(*) into n from jsonb_array_elements(g->'choices') cc where p_choices @> to_jsonb(cc->>'id');
    if n < coalesce((g->>'min')::int, 0) or n > coalesce((g->>'max')::int, 99) then
      raise exception 'OPCION_INVALIDA:% (%)', m.name, g->>'name';
    end if;
    for c in select cc from jsonb_array_elements(g->'choices') cc where p_choices @> to_jsonb(cc->>'id') loop
      picked := picked || jsonb_build_object('group', g->>'name', 'name', c->>'name', 'price', coalesce((c->>'price')::numeric, 0));
      extra := extra + coalesce((c->>'price')::numeric, 0);
    end loop;
  end loop;
  v_hh := happy_hour_pct(v, m.category_id);
  v_base := round(m.price * (1 - v_hh / 100.0));
  return jsonb_build_object('unit', v_base + extra, 'base', m.price, 'hh', v_hh, 'options', picked);
end $$;

-- Inserta un pedido dividido por estación (redefinida: opciones, happy hour, cortesías).
create or replace function insert_orders(p_venue uuid, p_table tables, p_occ uuid, p_session uuid, p_customer uuid, p_name text,
  p_items jsonb, p_note text, p_req uuid, p_source text, p_by uuid) returns setof orders
language plpgsql security definer set search_path = public as $$
declare v_missing text; st text; v_items jsonb; v_total numeric; o orders; v venues; x jsonb; m menu_items; lp jsonb; c categories;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'PEDIDO_VACIO'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'LIMITE'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
              where jsonb_typeof(e->'qty') not in ('number') or (e->>'qty')::numeric <> floor((e->>'qty')::numeric)
                 or (e->>'qty')::int not between 1 and 50 or (e->>'menu_item_id') !~ '^[0-9a-f-]{36}$') then
    raise exception 'PEDIDO_INVALIDO';
  end if;
  select string_agg(coalesce(m2.name, '?'), ', ') into v_missing
    from jsonb_array_elements(p_items) x2
    left join menu_items m2 on m2.id = (x2->>'menu_item_id')::uuid and m2.venue_id = p_venue
   where m2.id is null or not m2.available;
  if v_missing is not null then raise exception 'AGOTADO:%', v_missing; end if;
  select * into v from venues where id = p_venue;

  for st in
    select distinct c2.station from jsonb_array_elements(p_items) x2
      join menu_items m2 on m2.id = (x2->>'menu_item_id')::uuid join categories c2 on c2.id = m2.category_id
  loop
    v_items := '[]'; v_total := 0;
    for x in select * from jsonb_array_elements(p_items) loop
      select * into m from menu_items where id = (x->>'menu_item_id')::uuid;
      select * into c from categories where id = m.category_id;
      continue when c.station <> st;
      lp := line_price(v, m, x->'options');
      v_items := v_items || jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'price', (lp->>'unit')::numeric,
        'base', (lp->>'base')::numeric, 'hh', (lp->>'hh')::numeric, 'options', lp->'options',
        'qty', (x->>'qty')::int, 'note', nullif(left(x->>'note', 200), ''));
      v_total := v_total + (lp->>'unit')::numeric * (x->>'qty')::int;
    end loop;
    insert into orders (venue_id, table_id, table_number, occupancy_id, customer_id, customer_name, session_id, client_request_id,
                        station, items, total, note, source, created_by)
    values (p_venue, p_table.id, p_table.number, p_occ, p_customer, p_name, p_session, p_req, st, v_items, v_total,
            nullif(left(p_note, 300), ''), p_source, p_by)
    returning * into o;
    return next o;
  end loop;
end $$;

-- open_session no abre la mesa virtual de retiro (para eso está open_takeaway)
create or replace function open_session(p_table uuid)
returns table (session_id uuid, token uuid)
language plpgsql security definer set search_path = public as $$
declare t tables; o table_occupancies;
begin
  select tb.* into t from tables tb join venues v on v.id = tb.venue_id
   where tb.id = p_table and v.active and tb.archived_at is null and tb.kind = 'mesa';
  if t.id is null then raise exception 'MESA_INVALIDA'; end if;
  o := current_occupancy(t.id, 'qr', false);
  if (select count(*) from customer_sessions s where s.occupancy_id = o.id and s.created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'LIMITE';
  end if;
  return query insert into customer_sessions (venue_id, table_id, occupancy_id) values (t.venue_id, t.id, o.id)
    returning customer_sessions.id, customer_sessions.token;
end $$;

-- ───────── Pedidos para retirar ─────────
-- Cada retiro es una ocupación propia en la mesa virtual 0. Pide nombre y WhatsApp; hasta que el local
-- lo acepta, no entra a cocina (para que nadie mande pedidos falsos).
create or replace function open_takeaway(p_venue uuid, p_name text, p_phone text)
returns table (session_id uuid, token uuid, pickup_code text)
language plpgsql security definer set search_path = public as $$
declare v venues; t tables; o table_occupancies; v_phone text; v_code text;
begin
  select * into v from venues where id = p_venue and active;
  if v.id is null then raise exception 'MESA_INVALIDA'; end if;
  if not v.takeaway_enabled or not coalesce((v.features->>'orders')::boolean, true) then raise exception 'DESACTIVADO'; end if;
  if v.ordering_paused then raise exception 'PAUSADO'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  v_phone := normalize_ar_phone(p_phone);
  if v_phone is null then raise exception 'TELEFONO_INVALIDO'; end if;
  select * into t from tables where venue_id = v.id and kind = 'retiro' limit 1;
  -- tope de retiros sin aceptar por local (inundación)
  if (select count(*) from table_occupancies where venue_id = v.id and kind = 'retiro' and closed_at is null and confirmed_at is null) >= 15 then
    raise exception 'LIMITE';
  end if;
  loop
    v_code := lpad((floor(random() * 1000))::int::text, 3, '0');
    exit when not exists (select 1 from table_occupancies x where x.venue_id = v.id and x.kind = 'retiro' and x.closed_at is null and x.pickup_code = v_code);
  end loop;
  insert into table_occupancies (venue_id, table_id, opened_via, kind, pickup_name, pickup_phone, pickup_code)
  values (v.id, t.id, 'qr', 'retiro', left(trim(p_name), 60), v_phone, v_code) returning * into o;
  return query insert into customer_sessions (venue_id, table_id, occupancy_id, name) values (v.id, t.id, o.id, left(trim(p_name), 60))
    returning customer_sessions.id, customer_sessions.token, v_code;
end $$;

-- place_order: en un retiro sin aceptar se admite un solo pedido.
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
  perform 1 from customer_sessions where id = s.id for update;
  select * into occ from table_occupancies where id = s.occupancy_id for update;
  select * into v from venues where id = s.venue_id;
  if not coalesce((v.features->>'orders')::boolean, true) then raise exception 'DESACTIVADO'; end if;
  if v.ordering_paused then raise exception 'PAUSADO'; end if;
  select * into t from tables where id = occ.table_id;
  if s.name is null then raise exception 'FALTA_NOMBRE'; end if;

  if p_client_request_id is not null and exists (select 1 from orders where session_id = s.id and client_request_id = p_client_request_id) then
    return query select * from orders where session_id = s.id and client_request_id = p_client_request_id; return;
  end if;

  select count(distinct coalesce(client_request_id, id)) into v_batches from orders where occupancy_id = occ.id and status <> 'cancelado';
  if occ.confirmed_at is null and v_batches >= (case when occ.kind = 'retiro' then 1 else 2 end) then raise exception 'A_CONFIRMAR'; end if;
  if (select count(distinct coalesce(client_request_id, id)) from orders where occupancy_id = occ.id and created_at > now() - interval '2 minutes') >= 6 then
    raise exception 'LIMITE';
  end if;
  if occ.confirmed_at is null and (select count(*) from orders o join table_occupancies x on x.id = o.occupancy_id
       where o.venue_id = s.venue_id and x.confirmed_at is null and x.closed_at is null and o.status = 'pendiente') >= 30 then
    raise exception 'LIMITE';
  end if;

  return query select * from insert_orders(s.venue_id, t, occ.id, s.id, s.customer_id, s.name, p_items, p_note, p_client_request_id, 'qr', null);
end $$;

-- Aceptar o rechazar un retiro (el mozo o el dueño).
create or replace function accept_takeaway(p_occ uuid, p_minutes int) returns void
language plpgsql security definer set search_path = public as $$
declare o table_occupancies;
begin
  select * into o from table_occupancies where id = p_occ and kind = 'retiro' for update;
  if o.id is null or not is_member(o.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  update table_occupancies set confirmed_at = coalesce(confirmed_at, now()),
         pickup_ready_at = now() + make_interval(mins => least(greatest(coalesce(p_minutes, 20), 5), 120))
   where id = o.id;
end $$;

-- Lo que ve el cliente (redefinida: retiro, descuento, reseña, pago online).
create or replace function my_status(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s customer_sessions; c customers; o table_occupancies; v venues; v_sub numeric;
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '12 hours';
  if s.id is null then return null; end if;
  select * into o from table_occupancies where id = s.occupancy_id;
  -- si la mesa se unió a otra, se sigue la mesa nueva
  while o.merged_into is not null loop select * into o from table_occupancies where id = o.merged_into; end loop;
  select * into c from customers where id = s.customer_id;
  select * into v from venues where id = s.venue_id;
  v_sub := coalesce((select sum(total) from orders where occupancy_id = o.id and not paid and status <> 'cancelado'), 0);
  return jsonb_build_object(
    'name', s.name,
    'has_contact', c.id is not null,
    'opt_in', coalesce(c.opt_in, false) and s.can_opt_out,
    'closed', o.closed_at is not null,
    'paid', o.paid_at is not null,
    'confirmed', o.confirmed_at is not null,
    'kind', o.kind,
    'table_number', (select number from tables where id = o.table_id),
    'pickup', case when o.kind = 'retiro' then jsonb_build_object('code', o.pickup_code, 'ready_at', o.pickup_ready_at) end,
    'orders', coalesce((select jsonb_agg(to_jsonb(x) - 'session_id' - 'created_by' order by x.created_at desc) from orders x where x.session_id = s.id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'status', r.status, 'attended_at', r.attended_at, 'created_at', r.created_at))
                  from service_requests r where r.occupancy_id = o.id), '[]'),
    'table_subtotal', v_sub,
    'discount', occupancy_discount(o, v_sub),
    'table_total', v_sub - occupancy_discount(o, v_sub),
    'feedback_done', exists (select 1 from feedback f where f.session_id = s.id),
    'online_payments', v.online_payments and exists (select 1 from venue_secrets vs where vs.venue_id = v.id and vs.mp_access_token is not null)
  );
end $$;

-- ───────── Descuentos y cortesías ─────────
create or replace function occupancy_discount(o table_occupancies, p_sub numeric) returns numeric
language sql immutable as $$
  select case o.discount_kind
    when 'percent' then round(p_sub * least(o.discount_value, 100) / 100.0)
    when 'amount' then least(o.discount_value, p_sub)
    else 0 end;
$$;

create or replace function set_discount(p_occ uuid, p_kind text, p_value numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o table_occupancies; v venues; v_sub numeric;
begin
  select * into o from table_occupancies where id = p_occ and closed_at is null and paid_at is null for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if not is_member(o.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into v from venues where id = o.venue_id;
  if p_kind is null then
    update table_occupancies set discount_kind = null, discount_value = null, discount_reason = null, discount_by = auth.uid() where id = o.id;
    perform audit(o.venue_id, 'descuento_quitado', jsonb_build_object('ocupacion', o.id));
    return;
  end if;
  if p_kind not in ('percent', 'amount') or p_value is null or p_value <= 0 then raise exception 'PEDIDO_INVALIDO'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  -- el mozo tiene un tope; el dueño no
  if not is_member(o.venue_id, array['owner']) then
    v_sub := coalesce((select sum(total) from orders where occupancy_id = o.id and not paid and status <> 'cancelado'), 0);
    if (p_kind = 'percent' and p_value > v.staff_max_discount)
       or (p_kind = 'amount' and v_sub > 0 and p_value * 100.0 / v_sub > v.staff_max_discount) then
      raise exception 'TOPE_DESCUENTO:%', v.staff_max_discount;
    end if;
  end if;
  if p_kind = 'percent' and p_value > 100 then raise exception 'PEDIDO_INVALIDO'; end if;
  update table_occupancies set discount_kind = p_kind, discount_value = p_value, discount_reason = left(trim(p_reason), 200), discount_by = auth.uid()
   where id = o.id;
  perform audit(o.venue_id, 'descuento', jsonb_build_object('ocupacion', o.id, 'tipo', p_kind, 'valor', p_value, 'motivo', p_reason));
end $$;

-- Cortesía de un plato (invita la casa): la línea queda en $0 con el motivo.
create or replace function comp_item(p_order uuid, p_index int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v_items jsonb; v_total numeric;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if not is_member(o.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  if o.paid then raise exception 'YA_COBRADO'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_index < 0 or p_index >= jsonb_array_length(o.items) then raise exception 'NO_EXISTE'; end if;
  v_items := jsonb_set(o.items, array[p_index::text], (o.items->p_index) || jsonb_build_object('comp', true, 'comp_reason', left(trim(p_reason), 120)));
  select coalesce(sum((i->>'price')::numeric * (i->>'qty')::int) filter (where not coalesce((i->>'comp')::boolean, false)), 0)
    into v_total from jsonb_array_elements(v_items) i;
  update orders set items = v_items, total = v_total where id = o.id;
  perform audit(o.venue_id, 'cortesia', jsonb_build_object('order', o.id, 'mesa', o.table_number, 'plato', o.items->p_index->>'name', 'motivo', p_reason));
end $$;

-- ───────── Mover y unir mesas ─────────
create or replace function move_table(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a tables; b tables; o table_occupancies;
begin
  -- bloqueo en orden fijo para no trabarse con otro mozo haciendo lo inverso
  perform 1 from tables where id in (p_from, p_to) order by id for update;
  select * into a from tables where id = p_from; select * into b from tables where id = p_to;
  if a.id is null or b.id is null or a.venue_id <> b.venue_id or a.kind <> 'mesa' or b.kind <> 'mesa' or b.archived_at is not null then raise exception 'MESA_INVALIDA'; end if;
  if not is_member(a.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into o from table_occupancies where table_id = a.id and closed_at is null and kind = 'mesa';
  if o.id is null then raise exception 'SIN_CONSUMO'; end if;
  if exists (select 1 from table_occupancies where table_id = b.id and closed_at is null and kind = 'mesa') then raise exception 'MESA_OCUPADA'; end if;
  update table_occupancies set table_id = b.id, confirmed_at = coalesce(confirmed_at, now()) where id = o.id;
  update orders set table_id = b.id, table_number = b.number where occupancy_id = o.id;
  update service_requests set table_id = b.id, table_number = b.number where occupancy_id = o.id;
  update customer_sessions set table_id = b.id where occupancy_id = o.id;
  perform audit(a.venue_id, 'mesa_movida', jsonb_build_object('de', a.number, 'a', b.number));
end $$;

create or replace function merge_tables(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a tables; b tables; oa table_occupancies; ob table_occupancies;
begin
  perform 1 from tables where id in (p_from, p_into) order by id for update;
  select * into a from tables where id = p_from; select * into b from tables where id = p_into;
  if a.id is null or b.id is null or a.id = b.id or a.venue_id <> b.venue_id or a.kind <> 'mesa' or b.kind <> 'mesa' then raise exception 'MESA_INVALIDA'; end if;
  if not is_member(a.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into oa from table_occupancies where table_id = a.id and closed_at is null and kind = 'mesa';
  select * into ob from table_occupancies where table_id = b.id and closed_at is null and kind = 'mesa';
  if oa.id is null then raise exception 'SIN_CONSUMO'; end if;
  if ob.id is null then perform move_table(p_from, p_into); return; end if;
  if oa.paid_at is not null or ob.paid_at is not null then raise exception 'YA_COBRADO'; end if;
  update orders set occupancy_id = ob.id, table_id = b.id, table_number = b.number where occupancy_id = oa.id;
  update service_requests set occupancy_id = ob.id, table_id = b.id, table_number = b.number where occupancy_id = oa.id and status = 'abierto';
  update customer_sessions set occupancy_id = ob.id, table_id = b.id where occupancy_id = oa.id;
  update table_occupancies set confirmed_at = coalesce(confirmed_at, now()) where id = ob.id;
  update table_occupancies set closed_at = now(), close_reason = 'unida', merged_into = ob.id, closed_by = auth.uid() where id = oa.id;
  perform audit(a.venue_id, 'mesas_unidas', jsonb_build_object('de', a.number, 'a', b.number));
end $$;

-- ───────── Cobro (redefinido): descuento, pago mixto o dividido, retiros ─────────
create or replace function charge_occupancy(occ table_occupancies, p_method text, p_force boolean, p_expected_total numeric,
  p_promo_code text, p_parts jsonb, p_by uuid, p_intent uuid default null, p_tip numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare t tables; v_pending int; v_ids uuid[]; v_sub numeric; v_disc numeric; v_amount numeric; v_tip numeric; r service_requests;
        p_id uuid; v_promo promo_sends; v_parts_sum numeric; v_method text;
begin
  select * into t from tables where id = occ.table_id;
  perform 1 from orders where occupancy_id = occ.id and not paid for update;
  select count(*) into v_pending from orders where occupancy_id = occ.id and not paid and status in ('pendiente', 'preparando', 'listo');
  if v_pending > 0 and not coalesce(p_force, false) then raise exception 'PENDIENTES:%', v_pending; end if;
  select array_agg(id), coalesce(sum(total), 0) into v_ids, v_sub from orders where occupancy_id = occ.id and not paid and status <> 'cancelado';
  if v_ids is null then raise exception 'SIN_CONSUMO'; end if;
  v_disc := occupancy_discount(occ, v_sub);
  v_amount := v_sub - v_disc;
  if p_expected_total is not null and p_expected_total <> v_amount then raise exception 'MONTO_CAMBIO:%', v_amount; end if;
  if p_method is not null and p_method not in ('efectivo', 'tarjeta', 'mercadopago') then raise exception 'PEDIDO_INVALIDO'; end if;
  select * into r from service_requests where occupancy_id = occ.id and type = 'cuenta' and status = 'abierto' order by created_at desc limit 1;
  v_tip := coalesce(p_tip, round(v_amount * coalesce(r.tip_percent, 0) / 100.0));
  -- partes: tienen que sumar el total con propina; cada una con un medio válido
  if p_parts is not null and jsonb_array_length(p_parts) > 0 then
    if jsonb_array_length(p_parts) > 30 or exists (select 1 from jsonb_array_elements(p_parts) x
         where x->>'method' not in ('efectivo', 'tarjeta', 'mercadopago') or (x->>'amount')::numeric <= 0) then
      raise exception 'PEDIDO_INVALIDO';
    end if;
    select sum((x->>'amount')::numeric) into v_parts_sum from jsonb_array_elements(p_parts) x;
    if v_parts_sum <> v_amount + v_tip then raise exception 'PARTES_NO_SUMAN:%', v_amount + v_tip; end if;
    select case when count(distinct x->>'method') = 1 then min(x->>'method') end into v_method from jsonb_array_elements(p_parts) x;
  else
    p_parts := null; v_method := coalesce(p_method, r.payment);
  end if;
  if coalesce(p_promo_code, '') <> '' then
    select * into v_promo from promo_sends where venue_id = t.venue_id and code = upper(trim(p_promo_code)) for update;
    if v_promo.id is null then raise exception 'CODIGO_INVALIDO'; end if;
    if v_promo.redeemed_at is not null then raise exception 'CODIGO_USADO'; end if;
  end if;
  insert into payments (venue_id, table_id, table_number, occupancy_id, order_ids, subtotal, discount, amount, tip, method, parts, created_by, promo_send_id, online_intent)
  values (t.venue_id, t.id, t.number, occ.id, v_ids, v_sub, v_disc, v_amount, v_tip, v_method, p_parts, p_by, v_promo.id, p_intent)
  returning id into p_id;
  if v_promo.id is not null then
    update promo_sends set redeemed_at = now(), redeemed_by = p_by, redeemed_table = t.number where id = v_promo.id;
  end if;
  update orders set paid = true where id = any(v_ids) and not paid;
  update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and status = 'abierto';
  update table_occupancies set paid_at = now(), confirmed_at = coalesce(confirmed_at, now()) where id = occ.id;
  perform close_if_done(occ.id);
  perform audit(t.venue_id, 'cobro', jsonb_build_object('payment', p_id, 'mesa', t.number, 'monto', v_amount, 'descuento', v_disc,
    'partes', p_parts, 'forzado', v_pending > 0, 'online', p_intent is not null));
  return p_id;
end $$;

drop function if exists close_table(uuid, text, boolean, numeric, text);
create or replace function close_table(p_table uuid, p_method text, p_force boolean, p_expected_total numeric, p_promo_code text, p_parts jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t tables; occ table_occupancies;
begin
  select * into t from tables where id = p_table for update;
  if t.id is null or t.kind <> 'mesa' or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into occ from table_occupancies where table_id = t.id and closed_at is null and kind = 'mesa' for update;
  if occ.id is null then raise exception 'SIN_CONSUMO'; end if;
  return charge_occupancy(occ, p_method, p_force, p_expected_total, p_promo_code, p_parts, auth.uid());
end $$;

create or replace function close_takeaway(p_occ uuid, p_method text, p_force boolean, p_expected_total numeric, p_parts jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare occ table_occupancies;
begin
  select * into occ from table_occupancies where id = p_occ and kind = 'retiro' and closed_at is null for update;
  if occ.id is null then raise exception 'NO_EXISTE'; end if;
  if not is_member(occ.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  return charge_occupancy(occ, p_method, p_force, p_expected_total, null, p_parts, auth.uid());
end $$;

-- Liberar un retiro (no vino a buscarlo / rechazado)
create or replace function release_takeaway(p_occ uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare occ table_occupancies;
begin
  select * into occ from table_occupancies where id = p_occ and kind = 'retiro' and closed_at is null for update;
  if occ.id is null then return; end if;
  if not is_member(occ.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  update orders set status = 'cancelado', cancel_reason = left(trim(p_reason), 200), cancelled_by = auth.uid()
   where occupancy_id = occ.id and not paid and status in ('pendiente', 'preparando', 'listo');
  update table_occupancies set closed_at = now(), close_reason = case when paid_at is not null then 'cobrada' else 'liberada' end, closed_by = auth.uid()
   where id = occ.id;
  perform audit(occ.venue_id, 'retiro_liberado', jsonb_build_object('codigo', occ.pickup_code, 'motivo', p_reason));
end $$;

-- Deshacer cobro: en retiros no existe "otro grupo en la mesa"
create or replace function undo_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payments; occ table_occupancies;
begin
  select * into p from payments where id = p_payment and voided_at is null for update;
  if p.id is null then raise exception 'NO_EXISTE'; end if;
  if p.online_intent is not null then raise exception 'PAGO_ONLINE'; end if;
  if not ((is_member(p.venue_id, array['owner']) and p.created_at > now() - interval '60 minutes')
       or (is_member(p.venue_id, array['staff']) and p.created_by = auth.uid() and p.created_at > now() - interval '15 minutes')) then
    raise exception 'SIN_PERMISO';
  end if;
  if p.closing_id is not null then raise exception 'CAJA_CERRADA'; end if;
  select * into occ from table_occupancies where id = p.occupancy_id for update;
  if occ.kind = 'mesa' and exists (select 1 from table_occupancies where table_id = p.table_id and kind = 'mesa' and opened_at > occ.opened_at) then
    raise exception 'MESA_REABIERTA';
  end if;
  update payments set voided_at = now() where id = p.id;
  update orders set paid = false where id = any(p.order_ids);
  update promo_sends set redeemed_at = null, redeemed_by = null, redeemed_table = null where id = p.promo_send_id;
  update table_occupancies set paid_at = null, closed_at = null, close_reason = null where id = occ.id;
  perform audit(p.venue_id, 'cobro_deshecho', jsonb_build_object('payment', p.id, 'mesa', p.table_number));
end $$;

-- Montos por medio de pago contando las partes (pago mixto)
create or replace function payment_by_method(p payments) returns table (method text, amount numeric)
language sql immutable as $$
  select coalesce(x->>'method', 'sin_metodo'), (x->>'amount')::numeric from jsonb_array_elements(p.parts) x where p.parts is not null
  union all
  select coalesce(p.method, 'sin_metodo'), p.amount + p.tip where p.parts is null;
$$;

create or replace function close_shift(p_venue uuid, p_declared jsonb, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_exp jsonb; c_id uuid;
begin
  if not is_member(p_venue, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  perform 1 from venues where id = p_venue for update;
  -- por medio, con propinas incluidas (es lo que hay en la caja)
  select jsonb_build_object(
      'efectivo', coalesce(sum(m.amount) filter (where m.method = 'efectivo'), 0),
      'tarjeta', coalesce(sum(m.amount) filter (where m.method = 'tarjeta'), 0),
      'mercadopago', coalesce(sum(m.amount) filter (where m.method = 'mercadopago'), 0),
      'sin_metodo', coalesce(sum(m.amount) filter (where m.method = 'sin_metodo'), 0))
    into v_exp from payments p, payment_by_method(p) m where p.venue_id = p_venue and p.closing_id is null and p.voided_at is null;
  v_exp := v_exp || (select jsonb_build_object('propinas', coalesce(sum(tip), 0), 'descuentos', coalesce(sum(discount), 0), 'mesas', count(*))
                       from payments where venue_id = p_venue and closing_id is null and voided_at is null);
  insert into cash_closings (venue_id, business_day, closed_by, expected, declared, note)
  values (p_venue, business_day(p_venue, now()), auth.uid(), v_exp, p_declared, left(p_note, 300)) returning id into c_id;
  update payments set closing_id = c_id where venue_id = p_venue and closing_id is null and voided_at is null;
  perform audit(p_venue, 'cierre_caja', jsonb_build_object('closing', c_id, 'esperado', v_exp, 'declarado', p_declared));
  return c_id;
end $$;

create or replace function sales_report(p_venue uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_venue, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', business_day, 'cobrado', sum(amount), 'propinas', sum(tip), 'mesas', count(*)) d
          from payments where venue_id = p_venue and voided_at is null and business_day between p_from and p_to group by business_day) x), '[]'),
    'by_method', (select jsonb_object_agg(method, s) from (
        select m.method, sum(m.amount) s from payments p, payment_by_method(p) m
         where p.venue_id = p_venue and p.voided_at is null and p.business_day between p_from and p_to group by m.method) y),
    'discounts', (select coalesce(sum(discount), 0) from payments where venue_id = p_venue and voided_at is null and business_day between p_from and p_to),
    'comps', (select coalesce(sum((i->>'price')::numeric * (i->>'qty')::int), 0) from orders o, jsonb_array_elements(o.items) i
        where o.venue_id = p_venue and coalesce((i->>'comp')::boolean, false) and o.status <> 'cancelado'
          and business_day(p_venue, o.created_at) between p_from and p_to),
    'takeaway', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(p.amount), 0)) from payments p
        join table_occupancies x on x.id = p.occupancy_id
        where p.venue_id = p_venue and p.voided_at is null and x.kind = 'retiro' and p.business_day between p_from and p_to),
    'online', (select coalesce(sum(amount + tip), 0) from payments where venue_id = p_venue and voided_at is null and online_intent is not null
        and business_day between p_from and p_to),
    'rating', (select jsonb_build_object('count', count(*), 'avg', round(avg(rating), 1)) from feedback
        where venue_id = p_venue and business_day(p_venue, created_at) between p_from and p_to),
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

-- ───────── Reseñas ─────────
create or replace function leave_feedback(p_token uuid, p_rating int, p_comment text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; o table_occupancies; v venues;
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '24 hours';
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into o from table_occupancies where id = s.occupancy_id;
  if o.paid_at is null and o.closed_at is null then raise exception 'TODAVIA_NO'; end if;
  if p_rating not between 1 and 5 then raise exception 'PEDIDO_INVALIDO'; end if;
  if exists (select 1 from feedback where session_id = s.id) then raise exception 'YA_ENVIADO'; end if;
  select * into v from venues where id = s.venue_id;
  insert into feedback (venue_id, occupancy_id, session_id, table_number, rating, comment)
  values (s.venue_id, o.id, s.id, (select number from tables where id = o.table_id), p_rating, nullif(left(trim(coalesce(p_comment, '')), 600), ''));
  -- solo a quien la pasó bien se lo invita a dejar la reseña pública
  return jsonb_build_object('google', case when p_rating >= 4 then v.google_review_url end);
end $$;

-- ───────── Pago online (Mercado Pago) ─────────
-- 1) el cliente pide pagar: se congela el monto (con propina) en una "intención".
create or replace function create_payment_intent(p_token uuid, p_tip_percent int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; o table_occupancies; v venues; v_sub numeric; v_amount numeric; v_tip numeric; i payment_intents;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into o from table_occupancies where id = s.occupancy_id for update;
  select * into v from venues where id = s.venue_id;
  if not v.online_payments or not exists (select 1 from venue_secrets where venue_id = v.id and mp_access_token is not null) then
    raise exception 'DESACTIVADO';
  end if;
  if exists (select 1 from orders where occupancy_id = o.id and not paid and status in ('pendiente', 'preparando')) and o.kind = 'mesa' then
    null; -- se puede pagar con la comida en camino; la mesa se cierra al entregar
  end if;
  v_sub := coalesce((select sum(total) from orders where occupancy_id = o.id and not paid and status <> 'cancelado'), 0);
  if v_sub <= 0 then raise exception 'SIN_CONSUMO'; end if;
  v_amount := v_sub - occupancy_discount(o, v_sub);
  v_tip := round(v_amount * least(greatest(coalesce(p_tip_percent, 0), 0), 30) / 100.0);
  -- una intención pendiente por mesa: si cambió el monto se reemplaza
  update payment_intents set status = 'vencido' where occupancy_id = o.id and status = 'pendiente';
  insert into payment_intents (venue_id, occupancy_id, session_id, amount, tip) values (v.id, o.id, s.id, v_amount, v_tip) returning * into i;
  return jsonb_build_object('intent', i.id, 'amount', v_amount, 'tip', v_tip, 'total', v_amount + v_tip);
end $$;

-- 2) la Edge Function del webhook de Mercado Pago confirma (solo service_role).
create or replace function confirm_online_payment(p_intent uuid, p_mp_payment_id text, p_paid numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare i payment_intents; o table_occupancies; p_id uuid;
begin
  select * into i from payment_intents where id = p_intent for update;
  if i.id is null then raise exception 'NO_EXISTE'; end if;
  if i.status = 'aprobado' then return i.payment_id; end if;   -- el webhook puede llegar dos veces
  if p_paid <> i.amount + i.tip then
    update payment_intents set status = 'revisar', mp_payment_id = p_mp_payment_id where id = i.id;
    perform audit(i.venue_id, 'pago_online_revisar', jsonb_build_object('intent', i.id, 'pagado', p_paid, 'esperado', i.amount + i.tip));
    return null;
  end if;
  select * into o from table_occupancies where id = i.occupancy_id for update;
  begin
    p_id := charge_occupancy(o, 'mercadopago', true, i.amount, null,
      jsonb_build_array(jsonb_build_object('method', 'mercadopago', 'amount', i.amount + i.tip, 'label', 'Online')), null, i.id, i.tip);
  exception when others then
    -- pagó pero la mesa cambió (pidieron algo más): queda a favor y se avisa al salón
    update payment_intents set status = 'revisar', mp_payment_id = p_mp_payment_id where id = i.id;
    perform audit(i.venue_id, 'pago_online_revisar', jsonb_build_object('intent', i.id, 'error', sqlerrm));
    return null;
  end;
  update payment_intents set status = 'aprobado', mp_payment_id = p_mp_payment_id, payment_id = p_id where id = i.id;
  return p_id;
end $$;


-- El mozo carga pedidos solo en mesas (los retiros los arma el cliente).
create or replace function staff_place_order(p_table uuid, p_items jsonb, p_note text, p_client_request_id uuid)
returns setof orders language plpgsql security definer set search_path = public as $$
declare t tables; occ table_occupancies;
begin
  select * into t from tables where id = p_table;
  if t.id is null or t.kind <> 'mesa' or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  if p_client_request_id is not null and exists (select 1 from orders where table_id = t.id and created_by = auth.uid() and client_request_id = p_client_request_id) then
    return query select * from orders where table_id = t.id and created_by = auth.uid() and client_request_id = p_client_request_id; return;
  end if;
  occ := current_occupancy(t.id, 'mozo', true);
  if occ.paid_at is not null then update table_occupancies set paid_at = null where id = occ.id; end if;
  return query select * from insert_orders(t.venue_id, t, occ.id, null, null, 'Mozo', p_items, p_note, p_client_request_id, 'mozo', auth.uid());
end $$;

-- Llamar al mozo / pedir la cuenta: no aplica a retiros; la mesa sale de la ocupación (por si la movieron).
create or replace function call_service(p_token uuid, p_type text, p_payment text, p_split int, p_tip int)
returns void language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables; v venues; r service_requests; o table_occupancies;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into s from customer_sessions where id = s.id for update;
  select * into o from table_occupancies where id = s.occupancy_id;
  if o.kind = 'retiro' then raise exception 'DESACTIVADO'; end if;
  if p_type not in ('mozo', 'cuenta') then raise exception 'MESA_INVALIDA'; end if;
  if s.calls_window is not null and s.calls_window > now() - interval '1 minute' then
    if s.calls_count >= 4 then raise exception 'LIMITE'; end if;
    update customer_sessions set calls_count = calls_count + 1 where id = s.id;
  else
    update customer_sessions set calls_window = now(), calls_count = 1 where id = s.id;
  end if;
  select * into t from tables where id = o.table_id;
  select * into v from venues where id = s.venue_id;
  if p_type = 'cuenta' and coalesce((v.features->>'orders')::boolean, true)
     and not exists (select 1 from orders where occupancy_id = o.id and not paid and status <> 'cancelado') then
    raise exception 'SIN_CONSUMO';
  end if;
  select * into r from service_requests where table_id = t.id and type = p_type and status = 'abierto' for update;
  if r.id is not null then
    update service_requests set session_id = s.id, payment = coalesce(p_payment, payment), split = coalesce(p_split, split),
           tip_percent = coalesce(p_tip, tip_percent),
           created_at = case when created_at < now() - interval '30 seconds' then now() else created_at end
     where id = r.id;
  else
    insert into service_requests (venue_id, table_id, table_number, occupancy_id, customer_name, session_id, type, payment, split, tip_percent)
    values (t.venue_id, t.id, t.number, o.id, s.name, s.id, p_type, p_payment, p_split, p_tip);
  end if;
end $$;


-- El dueño guarda el token de Mercado Pago (no se puede leer de vuelta).
create or replace function set_mp_token(p_venue uuid, p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(p_venue, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  insert into venue_secrets (venue_id, mp_access_token, updated_at) values (p_venue, nullif(trim(p_token), ''), now())
  on conflict (venue_id) do update set mp_access_token = excluded.mp_access_token, updated_at = now();
  perform audit(p_venue, 'mp_token', jsonb_build_object('cargado', nullif(trim(p_token), '') is not null));
end $$;

-- Para el panel: si el local ya conectó Mercado Pago (sin mostrar el token).
create or replace function mp_connected(p_venue uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from venue_secrets where venue_id = p_venue and mp_access_token is not null) and is_member(p_venue, array['owner']);
$$;

-- ───────── Grants ─────────
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function open_session(uuid), save_contact(uuid, text, text, text, boolean, text), opt_out(uuid),
  place_order(uuid, jsonb, text, uuid), call_service(uuid, text, text, int, int), my_status(uuid), health(),
  normalize_ar_phone(text), is_member(uuid, text[]), open_takeaway(uuid, text, text), leave_feedback(uuid, int, text),
  create_payment_intent(uuid, int)
  to anon, authenticated;
grant execute on function staff_place_order(uuid, jsonb, text, uuid), confirm_table(uuid), set_order_status(uuid, text),
  cancel_order(uuid, text), set_item_available(uuid, boolean), resolve_request(uuid),
  close_table(uuid, text, boolean, numeric, text, jsonb), close_takeaway(uuid, text, boolean, numeric, jsonb),
  release_table(uuid, text, text), release_takeaway(uuid, text), accept_takeaway(uuid, int), undo_payment(uuid),
  set_discount(uuid, text, numeric, text), set_mp_token(uuid, text), mp_connected(uuid), comp_item(uuid, int, text), move_table(uuid, uuid), merge_tables(uuid, uuid),
  customer_opt_out(uuid), customer_delete(uuid), my_role(uuid), close_shift(uuid, jsonb, text), sales_report(uuid, date, date),
  prepare_promo_send(uuid, text), check_promo_code(uuid, text), bulk_price_update(uuid, numeric, uuid, int),
  set_feature(uuid, text, boolean), heartbeat(uuid, text), platform_overview(), set_billing(uuid, text, text, date, date),
  is_platform_admin()
  to authenticated;
-- confirm_online_payment: solo service_role (Edge Function), nunca desde la app.

do $$ begin alter publication supabase_realtime add table payment_intents; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table feedback; exception when duplicate_object then null; end $$;

-- Modelos 3D en el bucket de fotos
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    update storage.buckets set file_size_limit = 15728640,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png', 'model/gltf-binary', 'application/octet-stream']
     where id = 'media';
  end if;
end $$;
