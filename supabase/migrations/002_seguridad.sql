-- Sazona · 002 · Seguridad, consentimiento, roles y cobros
--
-- Qué cambia respecto de 001:
--  1. Sesiones por dispositivo: cada teléfono que abre la mesa recibe su propio token.
--     Ya no existe "registrarse con un teléfono y recibir el token de quien lo usó antes".
--  2. Pedir solo necesita un nombre. WhatsApp/email son opcionales y las promos arrancan APAGADAS.
--     Se guarda cuándo y con qué texto se dio el consentimiento, y hay baja (desde la app o por el local).
--  3. Todo lo que hace el cliente pasa por funciones con límites de frecuencia y solo en locales activos.
--  4. Roles reales: owner (dueño), staff (mozo), kitchen (cocina/barra). Nadie edita pedidos "a mano":
--     los cambios de estado y los cobros pasan por funciones que validan el rol y quedan auditados.
--  5. Cobro atómico con tabla de pagos (método, propina, quién cobró) y deshacer dentro de 5 minutos.
--  6. Pedidos idempotentes (client_request_id): si se corta el wifi y el teléfono reintenta, no se duplica.
--  7. Platos agotados: el pedido se rechaza con la lista de lo que falta (antes se descartaba en silencio).
--  8. Barra separada de cocina: cada categoría tiene estación; un pedido mixto se divide en dos comandas.
--  9. Funciones por local (features): se puede vender solo carta + mozo + cuenta, sin pedidos ni base.

-- ───────── Cambios de esquema ─────────
alter table venues
  add column if not exists features jsonb not null default '{"orders": true, "customers": true}',
  add column if not exists legal_name text,          -- razón social del local (responsable de la base)
  add column if not exists privacy_contact text;     -- email o WhatsApp para ejercer derechos (Ley 25.326)

alter table categories
  add column if not exists station text not null default 'cocina' check (station in ('cocina', 'barra'));

alter table customers
  alter column phone drop not null,
  add column if not exists consent_at timestamptz,
  add column if not exists consent_text text,
  add column if not exists opt_out_at timestamptz;
alter table customers drop column if exists token;

create table if not exists customer_sessions (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  table_id uuid references tables on delete set null,
  token uuid not null unique default gen_random_uuid(),
  name text,
  customer_id uuid references customers on delete set null,
  -- puede darse de baja desde la app solo si este dispositivo creó el contacto o dio el consentimiento
  -- (sin verificación por SMS no sabemos si el teléfono es suyo)
  can_opt_out boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists customer_sessions_table_idx on customer_sessions (table_id, created_at desc);

alter table orders
  add column if not exists session_id uuid references customer_sessions on delete set null,
  add column if not exists client_request_id uuid,
  add column if not exists station text not null default 'cocina' check (station in ('cocina', 'barra'));
create unique index if not exists orders_idempotency_idx on orders (session_id, client_request_id, station)
  where client_request_id is not null;
create index if not exists orders_table_open_idx on orders (table_id) where not paid;

alter table service_requests
  add column if not exists session_id uuid references customer_sessions on delete set null,
  add column if not exists split int check (split between 1 and 30),
  add column if not exists tip_percent int check (tip_percent between 0 and 30),
  add column if not exists attended_at timestamptz;

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  table_id uuid references tables on delete set null,
  table_number int not null,
  order_ids uuid[] not null,
  amount numeric(12,2) not null,
  tip numeric(12,2) not null default 0,
  method text check (method in ('efectivo', 'tarjeta', 'mercadopago')),
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create index if not exists payments_venue_idx on payments (venue_id, created_at desc);

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  venue_id uuid references venues on delete cascade,
  actor uuid,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

-- ───────── Permisos (RLS) ─────────
alter table customer_sessions enable row level security;   -- sin políticas: solo funciones
alter table payments enable row level security;
alter table audit_log enable row level security;

-- La carta es pública, pero solo de locales activos.
drop policy if exists "mesas publicas" on tables;
drop policy if exists "categorias publicas" on categories;
drop policy if exists "platos publicos" on menu_items;
create policy "mesas publicas" on tables for select
  using (exists (select 1 from venues v where v.id = venue_id and v.active));
create policy "categorias publicas" on categories for select
  using (exists (select 1 from venues v where v.id = venue_id and v.active));
create policy "platos publicos" on menu_items for select
  using (exists (select 1 from venues v where v.id = venue_id and v.active));

-- El staff ya no puede hacer UPDATE directo: cambia estados y cobra solo por funciones.
drop policy if exists "staff actualiza pedidos" on orders;
drop policy if exists "staff atiende llamados" on service_requests;
revoke insert, update, delete on orders, service_requests, payments, audit_log, customer_sessions from anon, authenticated;
revoke select on customer_sessions from anon, authenticated;

-- Los teléfonos de clientes los ve solo el dueño (antes también el mozo).
drop policy if exists "dueño ve clientes" on customers;
create policy "dueño ve clientes" on customers for select using (is_member(venue_id, array['owner']));
revoke insert, update, delete on customers from anon, authenticated;

create policy "staff ve pagos" on payments for select using (is_member(venue_id, array['owner', 'staff']));
create policy "dueño ve auditoria" on audit_log for select using (is_member(venue_id, array['owner']));

-- ───────── Utilidades ─────────
-- Normaliza teléfonos argentinos al formato internacional de WhatsApp: 549 + área + número (sin 0 ni 15).
create or replace function normalize_ar_phone(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d = '' then return null; end if;
  if d like '00%' then d := substr(d, 3); end if;
  if d like '549%' then d := substr(d, 4);
  elsif d like '54%' then d := substr(d, 3); end if;
  if d like '0%' then d := substr(d, 2); end if;
  -- "15" después del código de área (2 a 4 dígitos): 223 15 5551234 → 223 5551234
  if length(d) = 12 then
    if substr(d, 3, 2) = '15' then d := substr(d, 1, 2) || substr(d, 5);
    elsif substr(d, 4, 2) = '15' then d := substr(d, 1, 3) || substr(d, 6);
    elsif substr(d, 5, 2) = '15' then d := substr(d, 1, 4) || substr(d, 7);
    end if;
  end if;
  if length(d) <> 10 then return null; end if;   -- área + número siempre suman 10 dígitos
  return '549' || d;
end $$;

-- Sesión válida (12 h) de un local activo. Devuelve null si no sirve.
create or replace function session_for(p_token uuid) returns customer_sessions
language sql stable security definer set search_path = public as $$
  select s.* from customer_sessions s join venues v on v.id = s.venue_id
   where s.token = p_token and v.active and s.created_at > now() - interval '12 hours';
$$;

create or replace function audit(p_venue uuid, p_action text, p_detail jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (venue_id, actor, action, detail) values (p_venue, auth.uid(), p_action, p_detail);
$$;

-- ───────── Funciones del cliente (sin login) ─────────
drop function if exists register_customer(uuid, text, text, text, boolean);
drop function if exists place_order(uuid, uuid, uuid, jsonb, text);
drop function if exists call_service(uuid, uuid, uuid, text, text);
drop function if exists my_orders(uuid, uuid);

-- Abre una sesión para este teléfono en esta mesa. Límite: 40 sesiones por mesa cada 10 minutos.
create or replace function open_session(p_table uuid)
returns table (session_id uuid, token uuid)
language plpgsql security definer set search_path = public as $$
declare t tables;
begin
  select tb.* into t from tables tb join venues v on v.id = tb.venue_id where tb.id = p_table and v.active;
  if t.id is null then raise exception 'MESA_INVALIDA'; end if;
  if (select count(*) from customer_sessions s where s.table_id = t.id and s.created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'LIMITE';
  end if;
  return query insert into customer_sessions (venue_id, table_id) values (t.venue_id, t.id)
    returning customer_sessions.id, customer_sessions.token;
end $$;

-- Nombre (obligatorio) + contacto (opcional). Las promos solo se activan con p_opt_in = true explícito.
-- Nunca devuelve datos de otro cliente aunque el teléfono ya exista.
create or replace function save_contact(p_token uuid, p_name text, p_phone text, p_email text, p_opt_in boolean, p_consent_text text)
returns table (has_contact boolean, opt_in boolean)
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; v_phone text; c customers; v_customers boolean; v_existed boolean;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'FALTA_NOMBRE'; end if;
  update customer_sessions set name = left(trim(p_name), 60) where id = s.id;

  select coalesce((v.features->>'customers')::boolean, true) into v_customers from venues v where v.id = s.venue_id;
  v_phone := normalize_ar_phone(p_phone);
  if coalesce(p_phone, '') <> '' and v_phone is null then raise exception 'TELEFONO_INVALIDO'; end if;
  if v_phone is null or not v_customers then
    return query select false, false; return;
  end if;

  v_existed := exists (select 1 from customers where venue_id = s.venue_id and phone = v_phone);
  insert into customers as cu (venue_id, name, phone, email, opt_in, consent_at, consent_text)
  values (s.venue_id, left(trim(p_name), 60), v_phone, nullif(left(trim(coalesce(p_email, '')), 120), ''),
          coalesce(p_opt_in, false), case when p_opt_in then now() end, case when p_opt_in then left(p_consent_text, 500) end)
  on conflict (venue_id, phone) do update
    set visits = cu.visits + case when cu.last_visit_at < now() - interval '4 hours' then 1 else 0 end,
        last_visit_at = now(),
        -- solo se puede SUMAR consentimiento desde acá; nunca se pisa nombre, email ni se quita la baja ajena
        opt_in = cu.opt_in or coalesce(p_opt_in, false),
        consent_at = case when p_opt_in and not cu.opt_in then now() else cu.consent_at end,
        consent_text = case when p_opt_in and not cu.opt_in then left(p_consent_text, 500) else cu.consent_text end,
        opt_out_at = case when p_opt_in then null else cu.opt_out_at end
  returning * into c;
  update customer_sessions set customer_id = c.id,
         can_opt_out = can_opt_out or not v_existed or coalesce(p_opt_in, false)
   where id = s.id;
  perform audit(s.venue_id, 'contacto', jsonb_build_object('customer', c.id, 'opt_in', c.opt_in));
  -- no revelamos si OTRA persona con ese teléfono aceptó promos
  return query select true, c.opt_in and (not v_existed or coalesce(p_opt_in, false));
end $$;

-- Baja de promos desde la app (para el contacto asociado a esta sesión).
create or replace function opt_out(p_token uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s customer_sessions;
begin
  s := session_for(p_token);
  if s.id is null or s.customer_id is null then raise exception 'SESION_INVALIDA'; end if;
  if not s.can_opt_out then raise exception 'SIN_PERMISO'; end if;
  update customers set opt_in = false, opt_out_at = now() where id = s.customer_id;
  perform audit(s.venue_id, 'baja_promos', jsonb_build_object('customer', s.customer_id, 'via', 'app'));
end $$;

-- Los precios se toman de la carta. Rechaza agotados con la lista de nombres. Divide cocina / barra.
create or replace function place_order(p_token uuid, p_items jsonb, p_note text, p_client_request_id uuid)
returns setof orders
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables; v venues; v_missing text; st text; v_items jsonb; v_total numeric; o orders;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into v from venues where id = s.venue_id;
  if not coalesce((v.features->>'orders')::boolean, true) then raise exception 'DESACTIVADO'; end if;
  select * into t from tables where id = s.table_id;
  if t.id is null then raise exception 'MESA_INVALIDA'; end if;
  if s.name is null then raise exception 'FALTA_NOMBRE'; end if;

  -- Reintento del mismo pedido (wifi que se cortó): devolvemos lo que ya está.
  if p_client_request_id is not null and exists (select 1 from orders where session_id = s.id and client_request_id = p_client_request_id) then
    return query select * from orders where session_id = s.id and client_request_id = p_client_request_id; return;
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'PEDIDO_VACIO'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'LIMITE'; end if;
  if (select count(*) from orders where session_id = s.id and created_at > now() - interval '2 minutes') >= 6 then
    raise exception 'LIMITE';
  end if;

  select string_agg(coalesce(m.name, '?'), ', ') into v_missing
    from jsonb_array_elements(p_items) x
    left join menu_items m on m.id = (x->>'menu_item_id')::uuid and m.venue_id = s.venue_id
   where m.id is null or not m.available;
  if v_missing is not null then raise exception 'AGOTADO:%', v_missing; end if;

  for st in
    select distinct c.station from jsonb_array_elements(p_items) x
      join menu_items m on m.id = (x->>'menu_item_id')::uuid join categories c on c.id = m.category_id
  loop
    select jsonb_agg(jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'price', m.price,
             'qty', least(greatest(coalesce((x->>'qty')::int, 1), 1), 50), 'note', nullif(left(x->>'note', 200), ''))),
           sum(m.price * least(greatest(coalesce((x->>'qty')::int, 1), 1), 50))
      into v_items, v_total
      from jsonb_array_elements(p_items) x
      join menu_items m on m.id = (x->>'menu_item_id')::uuid
      join categories c on c.id = m.category_id and c.station = st;
    insert into orders (venue_id, table_id, table_number, customer_id, customer_name, session_id, client_request_id, station, items, total, note)
    values (s.venue_id, t.id, t.number, s.customer_id, s.name, s.id, p_client_request_id, st, v_items, v_total, nullif(left(p_note, 300), ''))
    returning * into o;
    return next o;
  end loop;
end $$;

-- Llamar al mozo / pedir la cuenta. Exige sesión válida; la cuenta exige consumo en la mesa.
create or replace function call_service(p_token uuid, p_type text, p_payment text, p_split int, p_tip int)
returns void language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into t from tables where id = s.table_id;
  if t.id is null or p_type not in ('mozo', 'cuenta') then raise exception 'MESA_INVALIDA'; end if;
  if (select count(*) from service_requests where session_id = s.id and created_at > now() - interval '1 minute') >= 4 then
    raise exception 'LIMITE';
  end if;
  if p_type = 'cuenta' and not exists (select 1 from orders where table_id = t.id and not paid and status <> 'cancelado') then
    raise exception 'SIN_CONSUMO';
  end if;
  update service_requests set created_at = now(), session_id = s.id,
         payment = coalesce(p_payment, payment), split = coalesce(p_split, split), tip_percent = coalesce(p_tip, tip_percent)
   where table_id = t.id and type = p_type and status = 'abierto';
  if not found then
    insert into service_requests (venue_id, table_id, table_number, customer_name, session_id, type, payment, split, tip_percent)
    values (t.venue_id, t.id, t.number, s.name, s.id, p_type, p_payment, p_split, p_tip);
  end if;
end $$;

-- Lo que ve el cliente: SUS pedidos (de esta sesión) y los llamados de su mesa en las últimas 12 h.
create or replace function my_status(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s customer_sessions; c customers;
begin
  s := session_for(p_token);
  if s.id is null then return null; end if;
  select * into c from customers where id = s.customer_id;
  return jsonb_build_object(
    'name', s.name,
    'has_contact', c.id is not null,
    'opt_in', coalesce(c.opt_in, false) and s.can_opt_out,
    'orders', coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from orders o where o.session_id = s.id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'status', r.status, 'attended_at', r.attended_at, 'created_at', r.created_at))
                  from service_requests r where r.table_id = s.table_id and r.created_at > now() - interval '12 hours'), '[]'),
    -- total de la MESA sin cobrar (para la hoja de cuenta y para no pedir la cuenta en $0)
    'table_total', coalesce((select sum(total) from orders where table_id = s.table_id and not paid and status <> 'cancelado'), 0)
  );
end $$;

-- ───────── Funciones del staff (con login) ─────────
-- Cocina/barra: pendiente → preparando → listo (y cancelar solo si está pendiente). Mozo: entregar. Dueño: todo.
create or replace function set_order_status(p_order uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean;
begin
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  ok := is_member(o.venue_id, array['owner'])
     or (is_member(o.venue_id, array['kitchen']) and (
          (o.status = 'pendiente' and p_status in ('preparando', 'cancelado'))
       or (o.status = 'preparando' and p_status = 'listo')))
     or (is_member(o.venue_id, array['staff']) and (
          (o.status = 'listo' and p_status = 'entregado')
       or (o.status = 'pendiente' and p_status = 'cancelado')));
  if not ok then raise exception 'SIN_PERMISO'; end if;
  if o.paid then raise exception 'YA_COBRADO'; end if;
  update orders set status = p_status where id = p_order;
  perform audit(o.venue_id, 'estado_pedido', jsonb_build_object('order', o.id, 'de', o.status, 'a', p_status));
end $$;

create or replace function resolve_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r service_requests;
begin
  select * into r from service_requests where id = p_id;
  if r.id is null or not is_member(r.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  update service_requests set status = 'atendido', attended_at = now() where id = p_id;
end $$;

-- Cobrar la mesa en una sola transacción. Si hay comandas sin entregar, pide p_force = true.
create or replace function close_table(p_table uuid, p_method text, p_force boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare t tables; v_pending int; v_ids uuid[]; v_amount numeric; v_tip numeric; r service_requests; p_id uuid;
begin
  select * into t from tables where id = p_table;
  if t.id is null or not is_member(t.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select count(*) into v_pending from orders where table_id = t.id and not paid and status in ('pendiente', 'preparando', 'listo');
  if v_pending > 0 and not coalesce(p_force, false) then raise exception 'PENDIENTES:%', v_pending; end if;
  select array_agg(id), coalesce(sum(total), 0) into v_ids, v_amount from orders where table_id = t.id and not paid and status <> 'cancelado';
  if v_ids is null then raise exception 'SIN_CONSUMO'; end if;
  select * into r from service_requests where table_id = t.id and type = 'cuenta' and status = 'abierto' order by created_at desc limit 1;
  v_tip := round(v_amount * coalesce(r.tip_percent, 0) / 100.0);
  insert into payments (venue_id, table_id, table_number, order_ids, amount, tip, method, created_by)
  values (t.venue_id, t.id, t.number, v_ids, v_amount, v_tip, coalesce(p_method, r.payment), auth.uid())
  returning id into p_id;
  update orders set paid = true where id = any(v_ids);
  update service_requests set status = 'atendido', attended_at = now() where table_id = t.id and status = 'abierto';
  perform audit(t.venue_id, 'cobro', jsonb_build_object('payment', p_id, 'mesa', t.number, 'monto', v_amount, 'forzado', v_pending > 0));
  return p_id;
end $$;

-- Deshacer un cobro (dentro de 5 minutos; el dueño puede siempre).
create or replace function undo_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = p_payment and voided_at is null;
  if p.id is null then raise exception 'NO_EXISTE'; end if;
  if not (is_member(p.venue_id, array['owner'])
       or (is_member(p.venue_id, array['staff']) and p.created_by = auth.uid() and p.created_at > now() - interval '5 minutes')) then
    raise exception 'SIN_PERMISO';
  end if;
  update payments set voided_at = now() where id = p.id;
  update orders set paid = false where id = any(p.order_ids);
  perform audit(p.venue_id, 'cobro_deshecho', jsonb_build_object('payment', p.id, 'mesa', p.table_number));
end $$;

-- Baja de promos hecha por el local (cuando el cliente responde BAJA por WhatsApp).
create or replace function customer_opt_out(p_customer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  select * into c from customers where id = p_customer;
  if c.id is null or not is_member(c.venue_id, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  update customers set opt_in = false, opt_out_at = now() where id = c.id;
  perform audit(c.venue_id, 'baja_promos', jsonb_build_object('customer', c.id, 'via', 'local'));
end $$;

-- El rol del usuario en este local (para mostrar solo las pantallas que le tocan).
create or replace function my_role(p_venue uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from venue_members where venue_id = p_venue and user_id = auth.uid();
$$;

-- ───────── Grants ─────────
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function open_session(uuid), save_contact(uuid, text, text, text, boolean, text), opt_out(uuid),
  place_order(uuid, jsonb, text, uuid), call_service(uuid, text, text, int, int), my_status(uuid)
  to anon, authenticated;
grant execute on function set_order_status(uuid, text), resolve_request(uuid), close_table(uuid, text, boolean),
  undo_payment(uuid), customer_opt_out(uuid), my_role(uuid)
  to authenticated;
-- is_member se usa dentro de las políticas RLS, que también se evalúan para anon: necesita poder ejecutarla.
grant execute on function is_member(uuid, text[]) to anon, authenticated;
-- normalize_ar_phone es pura y no expone nada
grant execute on function normalize_ar_phone(text) to anon, authenticated;

-- ───────── Tiempo real ─────────
-- Solo los paneles del staff escuchan cambios. El teléfono del cliente consulta my_status cada pocos segundos
-- (así no se gasta una conexión de tiempo real por comensal).
do $$ begin
  alter publication supabase_realtime add table payments;
exception when duplicate_object then null; end $$;
