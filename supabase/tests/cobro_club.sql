-- Pruebas de 006: cobro anticipado, club de sellos, premio, reseña al entregar.
-- Corre después de modelos3d.sql (usuarios a1 dueño, a2 mozo, a3 cocina sobre el local 'demo').
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table k_ids as
select (select id from venues where slug = 'demo') as venue,
       (select id from tables where number = 5 and venue_id = (select id from venues where slug = 'demo')) as m5,
       (select id from tables where number = 6 and venue_id = (select id from venues where slug = 'demo')) as m6,
       (select id from menu_items where name = 'Milanesa napolitana') as mila,
       (select id from menu_items where name = 'Pinta IPA tirada') as pinta,
       (select id from menu_items where name = 'Flan casero') as flan,
       (select category_id from menu_items where name = 'Milanesa napolitana') as cat_mila;
grant select on k_ids to anon, authenticated;
create temp table k_tok (k text primary key, v uuid);
grant all on k_tok to anon, authenticated;

-- liberar mesas usadas antes y preparar el local: cobro anticipado + club (5 sellos, categoría de la milanesa)
update table_occupancies set closed_at = now(), close_reason = 'liberada' where table_id in ((select m5 from k_ids), (select m6 from k_ids)) and closed_at is null;
update menu_items set price = 10000, options = '[]', available = true where id = (select mila from k_ids);
update menu_items set price = 5000, available = true where id = (select pinta from k_ids);
update venues set prepay = true, club = jsonb_build_object('enabled', true, 'name', 'Club Esquina', 'goal', 3, 'reward', 'Una invita la casa',
  'category_ids', jsonb_build_array((select cat_mila from k_ids))) where id = (select venue from k_ids);
do $$ begin
  update venues set club = '{"enabled":true,"goal":1,"category_ids":[]}' where slug = 'demo';
  raise exception 'FALLA: aceptó un club con meta 1';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;

create or replace function pg_temp.lines(n_mila int, n_pinta int, reward boolean default false) returns jsonb language sql as $$
  select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('menu_item_id', (select mila from k_ids), 'qty', n_mila, 'reward', reward) x where n_mila > 0
    union all select jsonb_build_object('menu_item_id', (select pinta from k_ids), 'qty', n_pinta) where n_pinta > 0) q $$;
grant execute on function pg_temp.lines(int, int, boolean) to anon, authenticated;

-- ───────── 1. Cobro anticipado: el pedido no llega a cocina sin pagar ─────────
set role anon;
insert into k_tok select 'a', token from open_session((select m5 from k_ids));
select * from save_contact((select v from k_tok where k = 'a'), 'Sofi', '2234567890', '', false, null);
select count(*) from place_order((select v from k_tok where k = 'a'), pg_temp.lines(2, 1), '', gen_random_uuid());
reset role;
do $$ begin
  if (select count(*) from orders where table_id = (select m5 from k_ids) and status = 'por_pagar') <> 2 then raise exception 'FALLA: no quedó por pagar (cocina + barra)'; end if;
end $$;
-- la cocina no lo puede mover
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  perform set_order_status((select id from orders where table_id = (select m5 from k_ids) and station = 'cocina' and status = 'por_pagar' limit 1), 'preparando');
  raise exception 'FALLA: la cocina movió un pedido sin pagar';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
-- un tercer pedido sin pagar no se acepta
set role anon;
select count(*) from place_order((select v from k_tok where k = 'a'), pg_temp.lines(0, 1), '', gen_random_uuid());
do $$ begin
  perform place_order((select v from k_tok where k = 'a'), pg_temp.lines(0, 1), '', gen_random_uuid());
  raise exception 'FALLA: aceptó 3 pedidos sin pagar';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'POR_PAGAR%' then raise exception 'FALLA: esperaba POR_PAGAR, vino %', sqlerrm; end if; end $$;
-- paga en efectivo: avisa al mozo
select pay_my_orders((select v from k_tok where k = 'a'), 'efectivo');
reset role;
do $$ begin
  if not exists (select 1 from service_requests where table_id = (select m5 from k_ids) and type = 'cuenta' and payment = 'efectivo' and status = 'abierto') then
    raise exception 'FALLA: no avisó al mozo del pago en efectivo'; end if;
end $$;
-- un cliente no puede confirmar su propio pedido
set role anon;
do $$ begin
  perform confirm_prepay((select id from orders where table_id = (select m5 from k_ids) and status = 'por_pagar' limit 1), 'efectivo');
  raise exception 'FALLA: anon confirmó un pedido';
exception when insufficient_privilege then null; end $$;
-- el mozo cobra el primer pedido (cocina + barra juntos) en efectivo
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select confirm_prepay((select id from orders where table_id = (select m5 from k_ids) and station = 'cocina' and status = 'por_pagar' limit 1), 'efectivo');
reset role;
do $$ declare p payments; begin
  if (select count(*) from orders where table_id = (select m5 from k_ids) and status = 'pendiente' and paid) <> 2 then raise exception 'FALLA: no pasó a cocina pago'; end if;
  select * into p from payments where table_id = (select m5 from k_ids) and voided_at is null order by created_at desc limit 1;
  if p.amount <> 25000 or p.method <> 'efectivo' then raise exception 'FALLA: cobro anticipado %/%', p.amount, p.method; end if;
  if (select paid_at from table_occupancies where table_id = (select m5 from k_ids) and closed_at is null) is not null then raise exception 'FALLA: cerró la mesa'; end if;
end $$;
-- el segundo (una pinta) lo confirma sin cobrar: entra a barra y se cobra al final
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select confirm_prepay((select id from orders where table_id = (select m5 from k_ids) and status = 'por_pagar' limit 1), null);
reset role;
do $$ begin
  if exists (select 1 from orders where table_id = (select m5 from k_ids) and status = 'por_pagar') then raise exception 'FALLA: quedó algo por pagar'; end if;
  if (select count(*) from orders where table_id = (select m5 from k_ids) and status = 'pendiente' and not paid) <> 1 then raise exception 'FALLA: confirmar sin cobrar'; end if;
  if exists (select 1 from service_requests where table_id = (select m5 from k_ids) and type = 'cuenta' and status = 'abierto') then raise exception 'FALLA: el aviso de pago siguió abierto'; end if;
end $$;

-- ───────── 2. Club: alta, sellos y premio ─────────
set role anon;
select join_club((select v from k_tok where k = 'a'));
reset role;
do $$ begin
  -- 2 milanesas pagas = 2 sellos (la pinta no es del club y el pedido sin cobrar todavía no suma)
  if (select stamps from customers where phone = '5492234567890') <> 2 then raise exception 'FALLA: sellos al anotarse = %', (select stamps from customers where phone = '5492234567890'); end if;
end $$;
set role anon;
do $$ begin
  perform place_order((select v from k_tok where k = 'a'), pg_temp.lines(1, 0, true), '', gen_random_uuid());
  raise exception 'FALLA: canjeó sin sellos suficientes';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'SIN_SELLOS%' then raise exception 'FALLA: esperaba SIN_SELLOS, vino %', sqlerrm; end if; end $$;
select count(*) from place_order((select v from k_tok where k = 'a'), pg_temp.lines(1, 0), '', gen_random_uuid());
reset role;
-- el mozo cobra la mesa entera al final (lo por pagar entra a cocina y suma sellos)
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select close_table((select m5 from k_ids), 'tarjeta', true, null, null, null);
reset role;
do $$ begin
  if (select stamps from customers where phone = '5492234567890') <> 3 then raise exception 'FALLA: sellos después de cobrar la mesa'; end if;
  if exists (select 1 from orders where table_id = (select m5 from k_ids) and status = 'por_pagar') then raise exception 'FALLA: el cobro de mesa no mandó a cocina'; end if;
  if not (select stamps_credited from orders where table_id = (select m5 from k_ids) and station = 'cocina' order by created_at desc limit 1) then raise exception 'FALLA: no marcó sellos'; end if;
end $$;
-- nueva visita en la mesa 6: canjea el premio (3 sellos) con una pinta
set role anon;
insert into k_tok select 'b', token from open_session((select m6 from k_ids));
select * from save_contact((select v from k_tok where k = 'b'), 'Sofi', '2234567890', '', false, null);
do $$ begin
  perform place_order((select v from k_tok where k = 'b'), pg_temp.lines(2, 0, true), '', gen_random_uuid());
  raise exception 'FALLA: canjeó 2 unidades';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
do $$ declare st jsonb; begin
  st := my_status((select v from k_tok where k = 'b'));
  if not (st->'club'->>'can_redeem')::boolean then raise exception 'FALLA: my_status no ofrece el premio'; end if;
end $$;
select count(*) from place_order((select v from k_tok where k = 'b'), pg_temp.lines(1, 1, true), '', gen_random_uuid());
reset role;
do $$ declare o orders; begin
  select * into o from orders where table_id = (select m6 from k_ids) and station = 'cocina' order by created_at desc limit 1;
  if o.total <> 0 or not (o.items->0->>'comp')::boolean then raise exception 'FALLA: el premio no salió sin cargo (%)', o.total; end if;
  if (select stamps from customers where phone = '5492234567890') <> 0 then raise exception 'FALLA: no descontó los sellos'; end if;
end $$;
-- el mozo cancela ese pedido: los sellos vuelven
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select cancel_order((select id from orders where table_id = (select m6 from k_ids) and station = 'cocina' order by created_at desc limit 1), 'se fue');
select cancel_order((select id from orders where table_id = (select m6 from k_ids) and station = 'barra' and status = 'por_pagar' order by created_at desc limit 1), 'se fue');
reset role;
do $$ begin
  if (select stamps from customers where phone = '5492234567890') <> 3 then raise exception 'FALLA: no devolvió los sellos al cancelar'; end if;
end $$;

-- ───────── 3. Pago online de MIS pedidos y reseña al entregar ─────────
insert into venue_secrets (venue_id, mp_access_token) values ((select venue from k_ids), 'TEST') on conflict (venue_id) do update set mp_access_token = 'TEST';
update venues set online_payments = true where id = (select venue from k_ids);
set role anon;
select count(*) from place_order((select v from k_tok where k = 'b'), pg_temp.lines(1, 0), '', gen_random_uuid());
create temp table k_int as select (pay_my_orders((select v from k_tok where k = 'b'), 'mercadopago')->>'intent')::uuid as intent;
do $$ begin
  perform leave_feedback((select v from k_tok where k = 'b'), 5, '');
  raise exception 'FALLA: dejó reseña antes de comer';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
select confirm_online_payment((select intent from k_int), 'mp-k1', 10000);
do $$ begin
  if not exists (select 1 from orders where table_id = (select m6 from k_ids) and status = 'pendiente' and paid) then raise exception 'FALLA: el pago online no mandó a cocina'; end if;
  if (select stamps from customers where phone = '5492234567890') <> 4 then raise exception 'FALLA: el pago online no sumó sello'; end if;
end $$;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select set_order_status((select id from orders where table_id = (select m6 from k_ids) and status = 'pendiente' and paid limit 1), 'entregado');
reset role;
set role anon;
do $$ declare st jsonb; begin
  st := my_status((select v from k_tok where k = 'b'));
  if not (st->>'done')::boolean then raise exception 'FALLA: my_status no marcó "terminado"'; end if;
  if (st->>'paid')::boolean then raise exception 'FALLA: la mesa figura cobrada'; end if;
end $$;
select leave_feedback((select v from k_tok where k = 'b'), 5, 'Riquísimo');
reset role;

-- ───────── 4. Sellos a mano: solo el dueño ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform set_stamps((select id from customers where phone = '5492234567890'), 9);
  raise exception 'FALLA: el mozo cambió sellos';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select set_stamps((select id from customers where phone = '5492234567890'), 1);
reset role;

-- dejar el local como estaba
update venues set prepay = false, club = null, online_payments = false where id = (select venue from k_ids);
\echo 'OK: todas las pruebas de cobro anticipado y club pasaron'
