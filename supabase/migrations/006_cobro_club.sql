-- Sazona v7 · Cobro anticipado, club de sellos, precio tachado y estética por local.
--
-- Cobro anticipado (venues.prepay): el pedido del teléfono entra como 'por_pagar' y NO llega a cocina/barra
--   hasta que se paga online (Mercado Pago) o un mozo lo confirma (cobrado en efectivo/tarjeta, o "paga después").
--   Se paga por pedido (lo de mi teléfono), no la mesa entera: la mesa sigue abierta para pedir más.
-- Club de sellos (venues.club): cada unidad de las categorías del club suma un sello cuando el pedido se paga.
--   Con `goal` sellos, el socio canjea una unidad sin cargo (se valida en el servidor y se descuenta al pedir).
-- Precio tachado (menu_items.compare_at_price) y estética (venues.theme): solo de presentación.

-- ───────── Columnas ─────────
alter table venues
  add column if not exists prepay boolean not null default false,
  add column if not exists club jsonb,
  add column if not exists theme jsonb;
grant update (prepay, club, theme) on venues to authenticated;

alter table menu_items add column if not exists compare_at_price numeric(12,2);
alter table menu_items add column if not exists subtitle text check (subtitle is null or length(subtitle) <= 60);
alter table menu_items drop constraint if exists menu_items_compare_price_check;
alter table menu_items add constraint menu_items_compare_price_check check (compare_at_price is null or compare_at_price > price);

alter table customers
  add column if not exists club_member boolean not null default false,
  add column if not exists club_joined_at timestamptz,
  add column if not exists stamps int not null default 0 check (stamps >= 0),
  add column if not exists rewards_redeemed int not null default 0;

alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('por_pagar', 'pendiente', 'preparando', 'listo', 'entregado', 'cancelado'));
alter table orders add column if not exists stamps_credited boolean not null default false;
create index if not exists orders_por_pagar_idx on orders (occupancy_id) where status = 'por_pagar';

alter table payment_intents add column if not exists order_ids uuid[];

-- ───────── Ayudantes ─────────
-- Valida la config del club que guarda el dueño.
create or replace function venues_club_check() returns trigger language plpgsql as $$
begin
  if new.club is not null and (
       jsonb_typeof(new.club) <> 'object'
    or coalesce((new.club->>'goal')::int, 0) not between 2 and 50
    or jsonb_typeof(coalesce(new.club->'category_ids', '[]')) <> 'array') then
    raise exception 'CLUB_INVALIDO';
  end if;
  return new;
end $$;
drop trigger if exists venues_club_check on venues;
create trigger venues_club_check before insert or update of club on venues for each row execute function venues_club_check();

-- ¿Este plato suma sello / se puede canjear?
create or replace function club_item(v venues, p_item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((v.club->>'enabled')::boolean, false)
     and exists (select 1 from menu_items m where m.id = p_item and (v.club->'category_ids') ? m.category_id::text);
$$;

-- Sellos de una lista de pedidos (sin contar premios).
create or replace function stamps_of(v venues, p_ids uuid[]) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum((i->>'qty')::int), 0)::int
    from orders o, jsonb_array_elements(o.items) i
   where o.id = any(p_ids) and o.status <> 'cancelado'
     and not coalesce((i->>'comp')::boolean, false)
     and club_item(v, (i->>'menu_item_id')::uuid);
$$;

-- Suma los sellos de pedidos pagos (una sola vez por pedido) a sus clientes socios.
create or replace function credit_stamps(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v venues; n int;
begin
  for o in select * from orders where id = any(p_ids) and paid and not stamps_credited and customer_id is not null and status <> 'cancelado' for update loop
    select * into v from venues where id = o.venue_id;
    continue when not coalesce((v.club->>'enabled')::boolean, false);
    continue when not exists (select 1 from customers where id = o.customer_id and club_member);
    n := stamps_of(v, array[o.id]);
    update customers set stamps = stamps + n where id = o.customer_id;
    update orders set stamps_credited = true where id = o.id;
  end loop;
end $$;

-- "por pagar" → cocina. La hora del pedido pasa a ser la de entrada a cocina (así no aparece atrasado en rojo).
create or replace function release_to_kitchen(p_ids uuid[], p_paid boolean) returns void
language sql security definer set search_path = public as $$
  update orders set paid = paid or p_paid,
         status = case when status = 'por_pagar' then 'pendiente' else status end,
         created_at = case when status = 'por_pagar' then now() else created_at end
   where id = any(p_ids);
$$;

-- Cobra SOLO estos pedidos (cobro anticipado): pago propio, a cocina y sellos. La mesa queda abierta.
create or replace function charge_orders(occ table_occupancies, p_ids uuid[], p_method text, p_by uuid, p_intent uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare t tables; v_amount numeric; p_id uuid; v_ids uuid[];
begin
  if p_method not in ('efectivo', 'tarjeta', 'mercadopago') then raise exception 'PEDIDO_INVALIDO'; end if;
  select array_agg(id), coalesce(sum(total), 0) into v_ids, v_amount
    from orders where id = any(p_ids) and occupancy_id = occ.id and status = 'por_pagar' and not paid;
  if v_ids is null then raise exception 'SIN_CONSUMO'; end if;
  select * into t from tables where id = occ.table_id;
  insert into payments (venue_id, table_id, table_number, occupancy_id, order_ids, subtotal, discount, amount, tip, method, parts, created_by, online_intent)
  values (t.venue_id, t.id, t.number, occ.id, v_ids, v_amount, 0, v_amount, 0, p_method,
          jsonb_build_array(jsonb_build_object('method', p_method, 'amount', v_amount, 'label', 'Pedido')), p_by, p_intent)
  returning id into p_id;
  perform release_to_kitchen(v_ids, true);
  update table_occupancies set confirmed_at = coalesce(confirmed_at, now()) where id = occ.id;
  perform credit_stamps(v_ids);
  if not exists (select 1 from orders where occupancy_id = occ.id and status = 'por_pagar') then
    update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and type = 'cuenta' and status = 'abierto';
  end if;
  perform audit(t.venue_id, 'cobro_anticipado', jsonb_build_object('payment', p_id, 'mesa', t.number, 'monto', v_amount, 'medio', p_method,
    'online', p_intent is not null));
  return p_id;
end $$;

-- ───────── Pedidos ─────────
-- insert_orders: + estado inicial ('por_pagar' con cobro anticipado) y premio del club (validado por place_order).
drop function if exists insert_orders(uuid, tables, uuid, uuid, uuid, text, jsonb, text, uuid, text, uuid);
create or replace function insert_orders(p_venue uuid, p_table tables, p_occ uuid, p_session uuid, p_customer uuid, p_name text,
  p_items jsonb, p_note text, p_req uuid, p_source text, p_by uuid, p_prepay boolean default false, p_reward text default null) returns setof orders
language plpgsql security definer set search_path = public as $$
declare v_missing text; st text; v_items jsonb; v_total numeric; o orders; v venues; x jsonb; m menu_items; lp jsonb; c categories; v_reward boolean;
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
      -- el premio solo vale si place_order lo validó (p_reward = nombre del club); el mozo no lo puede mandar
      v_reward := p_reward is not null and coalesce((x->>'reward')::boolean, false);
      v_items := v_items || (jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'price', (lp->>'unit')::numeric,
        'base', (lp->>'base')::numeric, 'hh', (lp->>'hh')::numeric, 'options', lp->'options',
        'qty', (x->>'qty')::int, 'note', nullif(left(x->>'note', 200), ''))
        || case when v_reward then jsonb_build_object('comp', true, 'comp_reason', 'Premio ' || p_reward) else '{}'::jsonb end);
      if not v_reward then v_total := v_total + (lp->>'unit')::numeric * (x->>'qty')::int; end if;
    end loop;
    insert into orders (venue_id, table_id, table_number, occupancy_id, customer_id, customer_name, session_id, client_request_id,
                        station, items, total, note, source, created_by, status)
    values (p_venue, p_table.id, p_table.number, p_occ, p_customer, p_name, p_session, p_req, st, v_items, v_total,
            nullif(left(p_note, 300), ''), p_source, p_by, case when p_prepay then 'por_pagar' else 'pendiente' end)
    returning * into o;
    return next o;
  end loop;
end $$;

create or replace function place_order(p_token uuid, p_items jsonb, p_note text, p_client_request_id uuid)
returns setof orders
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; t tables; v venues; occ table_occupancies; v_batches int; v_prepay boolean;
        v_rewards int; v_rw jsonb; c customers; v_goal int;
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

  v_prepay := v.prepay and occ.kind = 'mesa';
  if v_prepay then
    -- nada entra a cocina sin pagar: no hace falta que el mozo confirme la mesa, pero se limitan los pedidos sin pagar
    if (select count(distinct coalesce(client_request_id, id)) from orders where session_id = s.id and status = 'por_pagar') >= 2 then
      raise exception 'POR_PAGAR';
    end if;
  else
    select count(distinct coalesce(client_request_id, id)) into v_batches from orders where occupancy_id = occ.id and status <> 'cancelado';
    if occ.confirmed_at is null and v_batches >= (case when occ.kind = 'retiro' then 1 else 2 end) then raise exception 'A_CONFIRMAR'; end if;
  end if;
  if (select count(distinct coalesce(client_request_id, id)) from orders where occupancy_id = occ.id and created_at > now() - interval '2 minutes') >= 6 then
    raise exception 'LIMITE';
  end if;
  if not v_prepay and occ.confirmed_at is null and (select count(*) from orders o join table_occupancies x on x.id = o.occupancy_id
       where o.venue_id = s.venue_id and x.confirmed_at is null and x.closed_at is null and o.status = 'pendiente') >= 30 then
    raise exception 'LIMITE';
  end if;

  -- premio del club: una unidad de una categoría del club, si al socio le alcanzan los sellos
  select count(*) into v_rewards from jsonb_array_elements(p_items) e where coalesce((e->>'reward')::boolean, false);
  if v_rewards > 0 then
    if not coalesce((v.club->>'enabled')::boolean, false) then raise exception 'DESACTIVADO'; end if;
    select e into v_rw from jsonb_array_elements(p_items) e where coalesce((e->>'reward')::boolean, false) limit 1;
    if v_rewards > 1 or (v_rw->>'qty')::int <> 1 or not club_item(v, (v_rw->>'menu_item_id')::uuid) then raise exception 'PREMIO_INVALIDO'; end if;
    v_goal := (v.club->>'goal')::int;
    select * into c from customers where id = s.customer_id for update;
    if c.id is null or not c.club_member or c.stamps < v_goal then raise exception 'SIN_SELLOS'; end if;
    update customers set stamps = stamps - v_goal, rewards_redeemed = rewards_redeemed + 1 where id = c.id;
    perform audit(v.id, 'premio_club', jsonb_build_object('customer', c.id));
  end if;

  return query select * from insert_orders(s.venue_id, t, occ.id, s.id, s.customer_id, s.name, p_items, p_note, p_client_request_id, 'qr', null,
    v_prepay, case when v_rewards > 0 then coalesce(v.club->>'name', 'Club') end);
end $$;

-- Estados: un pedido "por pagar" no se mueve (se confirma con confirm_prepay).
create or replace function set_order_status(p_order uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v venues; ok boolean; kitchen_moves boolean;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if p_status = 'cancelado' then raise exception 'USAR_CANCELAR'; end if;
  if o.status = 'por_pagar' or p_status = 'por_pagar' then raise exception 'POR_PAGAR'; end if;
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

-- Cancelar: el mozo también puede cancelar un "por pagar". Si traía el premio del club, los sellos vuelven.
create or replace function cancel_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean; v venues;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if o.paid then raise exception 'YA_COBRADO'; end if;
  ok := is_member(o.venue_id, array['owner'])
     or (is_member(o.venue_id, array['kitchen']) and o.status in ('pendiente', 'preparando', 'listo'))
     or (is_member(o.venue_id, array['staff']) and o.status in ('por_pagar', 'pendiente', 'preparando'));
  if not ok then raise exception 'SIN_PERMISO'; end if;
  update orders set status = 'cancelado', cancel_reason = left(trim(p_reason), 200), cancelled_by = auth.uid() where id = p_order;
  select * into v from venues where id = o.venue_id;
  if o.customer_id is not null and v.club is not null
     and exists (select 1 from jsonb_array_elements(o.items) i where coalesce((i->>'comp')::boolean, false) and i->>'comp_reason' like 'Premio %') then
    update customers set stamps = stamps + (v.club->>'goal')::int, rewards_redeemed = greatest(rewards_redeemed - 1, 0) where id = o.customer_id;
  end if;
  perform close_if_done(o.occupancy_id);
  perform audit(o.venue_id, 'cancelado', jsonb_build_object('order', o.id, 'mesa', o.table_number, 'motivo', p_reason, 'total', o.total));
end $$;

-- ───────── Cobro de la mesa (el de siempre): ahora también manda a cocina lo "por pagar" y suma sellos ─────────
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
  perform release_to_kitchen(v_ids, true);
  perform credit_stamps(v_ids);
  update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and status = 'abierto';
  update table_occupancies set paid_at = now(), confirmed_at = coalesce(confirmed_at, now()) where id = occ.id;
  perform close_if_done(occ.id);
  perform audit(t.venue_id, 'cobro', jsonb_build_object('payment', p_id, 'mesa', t.number, 'monto', v_amount, 'descuento', v_disc,
    'partes', p_parts, 'forzado', v_pending > 0, 'online', p_intent is not null));
  return p_id;
end $$;

-- ───────── Cliente: pagar lo mío, club ─────────
-- Pagar MIS pedidos "por pagar". mercadopago → intención (la Edge Function mp-checkout arma el pago).
-- efectivo / tarjeta → aviso al mozo, que cobra y confirma con confirm_prepay.
create or replace function pay_my_orders(p_token uuid, p_method text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; o table_occupancies; v venues; v_ids uuid[]; v_total numeric; i payment_intents; t tables; r service_requests;
begin
  s := session_for(p_token);
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into o from table_occupancies where id = s.occupancy_id for update;
  select * into v from venues where id = s.venue_id;
  if not v.prepay then raise exception 'DESACTIVADO'; end if;
  if p_method not in ('efectivo', 'tarjeta', 'mercadopago') then raise exception 'PEDIDO_INVALIDO'; end if;
  select array_agg(id), coalesce(sum(total), 0) into v_ids, v_total from orders where session_id = s.id and status = 'por_pagar' and not paid;
  if v_ids is null then raise exception 'SIN_CONSUMO'; end if;
  if v_total = 0 then
    -- solo el premio del club: no hay nada que cobrar
    perform release_to_kitchen(v_ids, true); perform credit_stamps(v_ids);
    return jsonb_build_object('total', 0, 'intent', null, 'waiting', false);
  end if;
  if p_method = 'mercadopago' then
    if not v.online_payments or not exists (select 1 from venue_secrets where venue_id = v.id and mp_access_token is not null) then
      raise exception 'DESACTIVADO';
    end if;
    update payment_intents set status = 'vencido' where session_id = s.id and status = 'pendiente';
    insert into payment_intents (venue_id, occupancy_id, session_id, amount, tip, order_ids) values (v.id, o.id, s.id, v_total, 0, v_ids) returning * into i;
    return jsonb_build_object('total', v_total, 'intent', i.id, 'waiting', false);
  end if;
  select * into t from tables where id = o.table_id;
  select * into r from service_requests where occupancy_id = o.id and type = 'cuenta' and status = 'abierto' order by created_at desc limit 1 for update;
  if r.id is not null then
    update service_requests set payment = p_method, session_id = s.id, customer_name = s.name where id = r.id;
  else
    insert into service_requests (venue_id, table_id, table_number, occupancy_id, customer_name, session_id, type, payment, status)
    values (s.venue_id, t.id, t.number, o.id, s.name, s.id, 'cuenta', p_method, 'abierto');
  end if;
  return jsonb_build_object('total', v_total, 'intent', null, 'waiting', true);
end $$;

-- El webhook de Mercado Pago confirma (solo service_role). Si la intención es de pedidos, cobra esos pedidos.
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
    if i.order_ids is not null then
      p_id := charge_orders(o, i.order_ids, 'mercadopago', null, i.id);
    else
      p_id := charge_occupancy(o, 'mercadopago', true, i.amount, null,
        jsonb_build_array(jsonb_build_object('method', 'mercadopago', 'amount', i.amount + i.tip, 'label', 'Online')), null, i.id, i.tip);
    end if;
  exception when others then
    -- pagó pero el pedido cambió (lo cancelaron, ya lo cobró un mozo…): queda a favor y se avisa al salón
    update payment_intents set status = 'revisar', mp_payment_id = p_mp_payment_id where id = i.id;
    perform audit(i.venue_id, 'pago_online_revisar', jsonb_build_object('intent', i.id, 'error', sqlerrm));
    return null;
  end;
  update payment_intents set status = 'aprobado', mp_payment_id = p_mp_payment_id, payment_id = p_id where id = i.id;
  return p_id;
end $$;

-- Hacerse socio del club (necesita WhatsApp cargado). Suma lo que ya pagó en esta visita.
create or replace function join_club(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; v venues; c customers; v_before int; v_ids uuid[];
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '24 hours';
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into v from venues where id = s.venue_id;
  if not coalesce((v.club->>'enabled')::boolean, false) then raise exception 'DESACTIVADO'; end if;
  select * into c from customers where id = s.customer_id for update;
  if c.id is null or c.phone is null then raise exception 'FALTA_TELEFONO'; end if;
  if not c.club_member then update customers set club_member = true, club_joined_at = now() where id = c.id; end if;
  v_before := c.stamps;
  update orders set customer_id = c.id where session_id = s.id and customer_id is null;
  select array_agg(id) into v_ids from orders where session_id = s.id and customer_id = c.id;
  if v_ids is not null then perform credit_stamps(v_ids); end if;
  select * into c from customers where id = c.id;
  perform audit(v.id, 'club_alta', jsonb_build_object('customer', c.id));
  return jsonb_build_object('stamps', c.stamps, 'earned', c.stamps - v_before);
end $$;

-- ───────── Staff ─────────
-- Confirmar un pedido "por pagar" (con su parte de cocina y de barra). Con método: cobrado. Sin método: se cobra al final.
create or replace function confirm_prepay(p_order uuid, p_method text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; occ table_occupancies; v_ids uuid[];
begin
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'NO_EXISTE'; end if;
  if not is_member(o.venue_id, array['owner', 'staff']) then raise exception 'SIN_PERMISO'; end if;
  select * into occ from table_occupancies where id = o.occupancy_id for update;
  if o.status <> 'por_pagar' then raise exception 'YA_CONFIRMADO'; end if;
  select array_agg(id) into v_ids from orders
   where occupancy_id = o.occupancy_id and status = 'por_pagar'
     and (case when o.client_request_id is not null then client_request_id = o.client_request_id and session_id is not distinct from o.session_id else id = o.id end);
  if p_method is not null then
    perform charge_orders(occ, v_ids, p_method, auth.uid(), null);
  else
    perform release_to_kitchen(v_ids, false);
    update table_occupancies set confirmed_at = coalesce(confirmed_at, now()) where id = occ.id;
    if not exists (select 1 from orders where occupancy_id = occ.id and status = 'por_pagar') then
      update service_requests set status = 'atendido', attended_at = now() where occupancy_id = occ.id and type = 'cuenta' and status = 'abierto';
    end if;
    perform audit(o.venue_id, 'pedido_confirmado_sin_cobrar', jsonb_build_object('mesa', o.table_number, 'pedidos', v_ids));
  end if;
end $$;

-- El dueño corrige los sellos de un cliente (lo hace socio si no lo era).
create or replace function set_stamps(p_customer uuid, p_stamps int) returns void
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  select * into c from customers where id = p_customer for update;
  if c.id is null or not is_member(c.venue_id, array['owner']) then raise exception 'SIN_PERMISO'; end if;
  if p_stamps is null or p_stamps not between 0 and 999 then raise exception 'PEDIDO_INVALIDO'; end if;
  update customers set stamps = p_stamps, club_member = true, club_joined_at = coalesce(club_joined_at, now()) where id = c.id;
  perform audit(c.venue_id, 'sellos', jsonb_build_object('customer', c.id, 'de', c.stamps, 'a', p_stamps));
end $$;

-- ───────── Lo que ve el cliente: + cobro anticipado, "terminé" (para la reseña) y club ─────────
create or replace function my_status(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s customer_sessions; c customers; o table_occupancies; v venues; v_sub numeric; v_done boolean; v_mine uuid[];
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '12 hours';
  if s.id is null then return null; end if;
  select * into o from table_occupancies where id = s.occupancy_id;
  while o.merged_into is not null loop select * into o from table_occupancies where id = o.merged_into; end loop;
  select * into c from customers where id = s.customer_id;
  select * into v from venues where id = s.venue_id;
  v_sub := coalesce((select sum(total) from orders where occupancy_id = o.id and not paid and status <> 'cancelado'), 0);
  select array_agg(id) into v_mine from orders where session_id = s.id;
  v_done := exists (select 1 from orders where session_id = s.id and status <> 'cancelado')
        and not exists (select 1 from orders where session_id = s.id and status <> 'cancelado'
                         and (status <> 'entregado' or (not paid and o.paid_at is null)));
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
    'online_payments', v.online_payments and exists (select 1 from venue_secrets vs where vs.venue_id = v.id and vs.mp_access_token is not null),
    'prepay', v.prepay,
    'done', v_done,
    'club', case when coalesce((v.club->>'enabled')::boolean, false) then jsonb_build_object(
      'member', coalesce(c.club_member, false), 'stamps', coalesce(c.stamps, 0), 'goal', (v.club->>'goal')::int,
      'can_redeem', coalesce(c.club_member, false) and coalesce(c.stamps, 0) >= (v.club->>'goal')::int,
      'earned_now', case when v_mine is null then 0 else stamps_of(v, v_mine) end) end
  );
end $$;

-- Reseña: también cuando ya entregaron todo lo mío y está pago (cobro anticipado: la mesa sigue abierta).
create or replace function leave_feedback(p_token uuid, p_rating int, p_comment text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s customer_sessions; o table_occupancies; v venues;
begin
  select * into s from customer_sessions where token = p_token and created_at > now() - interval '24 hours';
  if s.id is null then raise exception 'SESION_INVALIDA'; end if;
  select * into o from table_occupancies where id = s.occupancy_id;
  if o.paid_at is null and o.closed_at is null and not (
       exists (select 1 from orders where session_id = s.id and status <> 'cancelado')
       and not exists (select 1 from orders where session_id = s.id and status <> 'cancelado' and (status <> 'entregado' or not paid))) then
    raise exception 'TODAVIA_NO';
  end if;
  if p_rating not between 1 and 5 then raise exception 'PEDIDO_INVALIDO'; end if;
  if exists (select 1 from feedback where session_id = s.id) then raise exception 'YA_ENVIADO'; end if;
  select * into v from venues where id = s.venue_id;
  insert into feedback (venue_id, occupancy_id, session_id, table_number, rating, comment)
  values (s.venue_id, o.id, s.id, (select number from tables where id = o.table_id), p_rating, nullif(left(trim(coalesce(p_comment, '')), 600), ''));
  return jsonb_build_object('google', case when p_rating >= 4 then v.google_review_url end);
end $$;

-- ───────── Grants ─────────
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function open_session(uuid), save_contact(uuid, text, text, text, boolean, text), opt_out(uuid),
  place_order(uuid, jsonb, text, uuid), call_service(uuid, text, text, int, int), my_status(uuid), health(),
  normalize_ar_phone(text), is_member(uuid, text[]), open_takeaway(uuid, text, text), leave_feedback(uuid, int, text),
  create_payment_intent(uuid, int), pay_my_orders(uuid, text), join_club(uuid)
  to anon, authenticated;
grant execute on function staff_place_order(uuid, jsonb, text, uuid), confirm_table(uuid), set_order_status(uuid, text),
  cancel_order(uuid, text), set_item_available(uuid, boolean), resolve_request(uuid),
  close_table(uuid, text, boolean, numeric, text, jsonb), close_takeaway(uuid, text, boolean, numeric, jsonb),
  release_table(uuid, text, text), release_takeaway(uuid, text), accept_takeaway(uuid, int), undo_payment(uuid),
  set_discount(uuid, text, numeric, text), set_mp_token(uuid, text), mp_connected(uuid), comp_item(uuid, int, text), move_table(uuid, uuid), merge_tables(uuid, uuid),
  customer_opt_out(uuid), customer_delete(uuid), my_role(uuid), close_shift(uuid, jsonb, text), sales_report(uuid, date, date),
  prepare_promo_send(uuid, text), check_promo_code(uuid, text), bulk_price_update(uuid, numeric, uuid, int),
  set_feature(uuid, text, boolean), heartbeat(uuid, text), platform_overview(), set_billing(uuid, text, text, date, date),
  is_platform_admin(), request_model(uuid, text[], text), platform_model_requests(), complete_model_request(uuid, text, text),
  set_addon(uuid, text, boolean), confirm_prepay(uuid, text), set_stamps(uuid, int)
  to authenticated;
-- confirm_online_payment: solo service_role (Edge Function), nunca desde la app.
