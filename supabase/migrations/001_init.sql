-- Sazona · esquema multi-local
-- Cada local (venue) tiene sus mesas, carta, clientes, pedidos y llamados.
-- El cliente NO tiene cuenta: escribe a través de funciones (RPC) que validan todo del lado del servidor.
-- El staff entra con Supabase Auth y ve solo los locales de los que es miembro.

create extension if not exists pgcrypto;

-- ───────── Tablas ─────────
create table venues (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  tagline text,
  color text not null default '#c2410c',
  currency text not null default 'ARS',
  logo_url text,
  cover_image_url text,
  cover_video_url text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table venue_members (
  venue_id uuid references venues on delete cascade,
  user_id uuid references auth.users on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'staff', 'kitchen')),
  primary key (venue_id, user_id)
);

create table tables (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  number int not null,
  label text,
  unique (venue_id, number)
);

create table categories (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  name text not null,
  slug text,
  description text,
  image_url text,
  video_url text,
  position int not null default 0
);

create table menu_items (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  category_id uuid not null references categories on delete cascade,
  name text not null,
  description text,
  price numeric(12,2) not null check (price >= 0),
  section text,
  image_url text,
  video_url text,
  featured boolean not null default false,
  tags text[] default '{}',
  available boolean not null default true,
  position int not null default 0
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  name text not null,
  phone text not null,
  email text,
  opt_in boolean not null default false,
  visits int not null default 1,
  token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  last_visit_at timestamptz not null default now(),
  unique (venue_id, phone)
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  table_id uuid not null references tables on delete cascade,
  table_number int not null,
  customer_id uuid references customers on delete set null,
  customer_name text,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'preparando', 'listo', 'entregado', 'cancelado')),
  paid boolean not null default false,
  note text,
  items jsonb not null,           -- foto del pedido: [{menu_item_id, name, price, qty, note}]
  total numeric(12,2) not null,
  created_at timestamptz not null default now()
);
create index on orders (venue_id, created_at desc);

create table service_requests (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues on delete cascade,
  table_id uuid not null references tables on delete cascade,
  table_number int not null,
  customer_name text,
  type text not null check (type in ('mozo', 'cuenta')),
  payment text check (payment in ('efectivo', 'tarjeta', 'mercadopago')),
  status text not null default 'abierto' check (status in ('abierto', 'atendido')),
  created_at timestamptz not null default now()
);
create index on service_requests (venue_id, status);

-- ───────── Permisos (RLS) ─────────
create or replace function is_member(v uuid, roles text[] default array['owner','staff','kitchen'])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from venue_members where venue_id = v and user_id = auth.uid() and role = any(roles));
$$;

alter table venues enable row level security;
alter table venue_members enable row level security;
alter table tables enable row level security;
alter table categories enable row level security;
alter table menu_items enable row level security;
alter table customers enable row level security;
alter table orders enable row level security;
alter table service_requests enable row level security;

-- La carta es pública
create policy "carta publica" on venues for select using (active);
create policy "mesas publicas" on tables for select using (true);
create policy "categorias publicas" on categories for select using (true);
create policy "platos publicos" on menu_items for select using (true);

-- El dueño edita su local
create policy "dueño edita local" on venues for update using (is_member(id, array['owner']));
create policy "dueño edita mesas" on tables for all using (is_member(venue_id, array['owner'])) with check (is_member(venue_id, array['owner']));
create policy "dueño edita categorias" on categories for all using (is_member(venue_id, array['owner'])) with check (is_member(venue_id, array['owner']));
create policy "dueño edita platos" on menu_items for all using (is_member(venue_id, array['owner'])) with check (is_member(venue_id, array['owner']));

-- Staff
create policy "miembro se ve" on venue_members for select using (user_id = auth.uid());
create policy "staff ve pedidos" on orders for select using (is_member(venue_id));
create policy "staff actualiza pedidos" on orders for update using (is_member(venue_id));
create policy "staff ve llamados" on service_requests for select using (is_member(venue_id));
create policy "staff atiende llamados" on service_requests for update using (is_member(venue_id));
create policy "dueño ve clientes" on customers for select using (is_member(venue_id, array['owner','staff']));

-- ───────── Funciones para el cliente (sin login) ─────────
create or replace function register_customer(p_venue uuid, p_name text, p_phone text, p_email text, p_opt_in boolean)
returns table (id uuid, token uuid, name text)
language plpgsql security definer set search_path = public as $$
declare v_phone text := regexp_replace(p_phone, '\D', '', 'g');
begin
  if length(trim(p_name)) < 2 or length(v_phone) < 8 then raise exception 'Datos inválidos'; end if;
  return query
  insert into customers as c (venue_id, name, phone, email, opt_in)
  values (p_venue, trim(p_name), v_phone, nullif(trim(p_email), ''), p_opt_in)
  on conflict (venue_id, phone) do update
    set name = excluded.name,
        email = coalesce(excluded.email, c.email),
        opt_in = excluded.opt_in,
        visits = c.visits + case when c.last_visit_at < now() - interval '4 hours' then 1 else 0 end,
        last_visit_at = now()
  returning c.id, c.token, c.name;
end $$;

-- Los precios se toman de la carta, nunca del teléfono del cliente.
create or replace function place_order(p_table uuid, p_customer uuid, p_token uuid, p_items jsonb, p_note text)
returns orders language plpgsql security definer set search_path = public as $$
declare t tables; c customers; v_items jsonb; v_total numeric; o orders;
begin
  select * into t from tables where id = p_table;
  select * into c from customers where id = p_customer and token = p_token and venue_id = t.venue_id;
  if t.id is null or c.id is null then raise exception 'Mesa o cliente inválido'; end if;

  select jsonb_agg(jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'price', m.price,
           'qty', least(greatest((x->>'qty')::int, 1), 50), 'note', left(x->>'note', 200))),
         sum(m.price * least(greatest((x->>'qty')::int, 1), 50))
    into v_items, v_total
    from jsonb_array_elements(p_items) x
    join menu_items m on m.id = (x->>'menu_item_id')::uuid and m.venue_id = t.venue_id and m.available;
  if v_items is null then raise exception 'Pedido vacío'; end if;

  insert into orders (venue_id, table_id, table_number, customer_id, customer_name, items, total, note)
  values (t.venue_id, t.id, t.number, c.id, c.name, v_items, v_total, left(p_note, 300))
  returning * into o;
  return o;
end $$;

create or replace function call_service(p_table uuid, p_customer uuid, p_token uuid, p_type text, p_payment text)
returns void language plpgsql security definer set search_path = public as $$
declare t tables; v_name text;
begin
  select * into t from tables where id = p_table;
  if t.id is null then raise exception 'Mesa inválida'; end if;
  select name into v_name from customers where id = p_customer and token = p_token;
  update service_requests set created_at = now(), payment = coalesce(p_payment, payment)
   where table_id = t.id and type = p_type and status = 'abierto';
  if not found then
    insert into service_requests (venue_id, table_id, table_number, customer_name, type, payment)
    values (t.venue_id, t.id, t.number, v_name, p_type, p_payment);
  end if;
end $$;

create or replace function my_orders(p_customer uuid, p_token uuid)
returns setof orders language sql stable security definer set search_path = public as $$
  select o.* from orders o join customers c on c.id = o.customer_id
   where c.id = p_customer and c.token = p_token and o.created_at > now() - interval '12 hours'
   order by o.created_at desc;
$$;

grant execute on function register_customer, place_order, call_service, my_orders to anon, authenticated;

-- ───────── Tiempo real para los paneles ─────────
alter publication supabase_realtime add table orders, service_requests;
