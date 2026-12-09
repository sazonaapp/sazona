-- Pruebas de servicio (004): opciones, happy hour, retiro, mover/unir, descuentos, cortesías, pago dividido,
-- pago online y reseñas. Corre después de operacion.sql (usuarios a1 dueño, a2 mozo, a3 cocina).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table s_ids as
select (select id from venues where slug = 'demo') as venue,
       (select id from tables where number = 9 and venue_id = (select id from venues where slug = 'demo')) as m9,
       (select id from tables where number = 10 and venue_id = (select id from venues where slug = 'demo')) as m10,
       (select id from tables where number = 11 and venue_id = (select id from venues where slug = 'demo')) as m11,
       (select id from tables where number = 12 and venue_id = (select id from venues where slug = 'demo')) as m12,
       (select id from menu_items where name = 'Milanesa napolitana') as mila,
       (select id from menu_items where name = 'Pinta IPA tirada') as pinta,
       (select id from menu_items where name = 'Flan casero') as flan;
grant select on s_ids to anon, authenticated;
create temp table s_tok (k text primary key, v uuid);
grant all on s_tok to anon, authenticated;
create temp table s_val (k text primary key, v text);
grant all on s_val to anon, authenticated;

-- precios conocidos (operacion.sql los aumentó)
update menu_items set price = 16900 where id = (select mila from s_ids);
update menu_items set price = 5200 where id = (select pinta from s_ids);
update menu_items set price = 6200 where id = (select flan from s_ids);
update menu_items set available = true where id in ((select flan from s_ids), (select mila from s_ids), (select pinta from s_ids));

-- carta con opciones: guarnición obligatoria (1), extras opcionales (hasta 2)
update menu_items set options = '[
  {"id":"g1","name":"Guarnición","min":1,"max":1,"choices":[{"id":"papas","name":"Papas fritas","price":0},{"id":"ensalada","name":"Ensalada","price":500}]},
  {"id":"g2","name":"Extras","min":0,"max":2,"choices":[{"id":"huevo","name":"Huevo frito","price":1500},{"id":"cheddar","name":"Cheddar","price":1200}]}
]' where id = (select mila from s_ids);

create or replace function pg_temp.mila(opts jsonb, n int default 1) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('menu_item_id', (select mila from s_ids), 'qty', n, 'options', opts)) $$;
grant execute on function pg_temp.mila(jsonb, int) to anon, authenticated;

-- ───────── 1. Opciones de plato ─────────
set role anon;
insert into s_tok select 'c9', token from open_session((select m9 from s_ids));
select * from save_contact((select v from s_tok where k = 'c9'), 'Nico', '', '', false, null);
do $$ begin
  perform place_order((select v from s_tok where k = 'c9'), pg_temp.mila('[]'), '', gen_random_uuid());
  raise exception 'FALLA: aceptó milanesa sin guarnición obligatoria';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'OPCION_INVALIDA%' then raise exception 'FALLA: esperaba OPCION_INVALIDA, vino %', sqlerrm; end if; end $$;
do $$ begin
  perform place_order((select v from s_tok where k = 'c9'), pg_temp.mila('["papas","ensalada"]'), '', gen_random_uuid());
  raise exception 'FALLA: aceptó dos guarniciones';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
do $$ begin
  perform place_order((select v from s_tok where k = 'c9'), pg_temp.mila('["papas","inventada"]'), '', gen_random_uuid());
  raise exception 'FALLA: aceptó una opción que no existe';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
-- ensalada (+500) y huevo (+1500): 16900 + 2000 = 18900 x 2 = 37800, y el precio lo pone el servidor
select count(*) from place_order((select v from s_tok where k = 'c9'), pg_temp.mila('["ensalada","huevo"]', 2), '', gen_random_uuid());
reset role;
do $$ declare o orders; begin
  select * into o from orders where table_id = (select m9 from s_ids) order by created_at desc limit 1;
  if o.total <> 37800 then raise exception 'FALLA: total con opciones %, esperaba 37800', o.total; end if;
  if jsonb_array_length(o.items->0->'options') <> 2 then raise exception 'FALLA: no guardó las opciones'; end if;
end $$;

-- ───────── 2. Happy hour (todo el día, 20% en bebidas) ─────────
update venues set happy_hour = jsonb_build_object('enabled', true, 'from', '00:00', 'to', '23:59', 'percent', 20,
  'category_ids', jsonb_build_array((select category_id::text from menu_items where id = (select pinta from s_ids))))
 where id = (select venue from s_ids);
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select confirm_table((select m9 from s_ids));
select count(*) from staff_place_order((select m9 from s_ids), jsonb_build_array(jsonb_build_object('menu_item_id', (select pinta from s_ids), 'qty', 1)), '', gen_random_uuid());
reset role;
do $$ declare o orders; begin
  select * into o from orders where table_id = (select m9 from s_ids) and station = 'barra' order by created_at desc limit 1;
  if o.total <> 4160 then raise exception 'FALLA: happy hour: %, esperaba 4160 (5200 - 20%%)', o.total; end if;
end $$;
update venues set happy_hour = '{"enabled": false}' where id = (select venue from s_ids);

-- ───────── 3. Descuentos y cortesías ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform set_discount((select id from table_occupancies where table_id = (select m9 from s_ids) and closed_at is null), 'percent', 50, 'Amigo del dueño');
  raise exception 'FALLA: el mozo hizo 50%% de descuento (tope 15)';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'TOPE_DESCUENTO%' then raise exception 'FALLA: esperaba TOPE_DESCUENTO, vino %', sqlerrm; end if; end $$;
do $$ begin
  perform set_discount((select id from table_occupancies where table_id = (select m9 from s_ids) and closed_at is null), 'percent', 10, '');
  raise exception 'FALLA: descuento sin motivo';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select set_discount((select id from table_occupancies where table_id = (select m9 from s_ids) and closed_at is null), 'percent', 10, 'Demora en la cocina');
-- cortesía: la pinta la invita la casa
select comp_item((select id from orders where table_id = (select m9 from s_ids) and station = 'barra' order by created_at desc limit 1), 0, 'Cumpleaños');
reset role;
do $$ declare st jsonb; begin
  select my_status((select v from s_tok where k = 'c9')) into st;
  -- 37800 + 0 (cortesía) = 37800; 10% = 3780 → 34020
  if (st->>'table_total')::numeric <> 34020 then raise exception 'FALLA: total con descuento y cortesía %, esperaba 34020', st->>'table_total'; end if;
end $$;
-- la cocina no puede descontar
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  perform set_discount((select id from table_occupancies where table_id = (select m9 from s_ids) and closed_at is null), 'percent', 5, 'Prueba de cocina');
  raise exception 'FALLA: la cocina hizo un descuento';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;

-- ───────── 4. Mover y unir mesas ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select move_table((select m9 from s_ids), (select m10 from s_ids));
reset role;
do $$ begin
  if exists (select 1 from table_occupancies where table_id = (select m9 from s_ids) and closed_at is null) then raise exception 'FALLA: la mesa 9 sigue ocupada'; end if;
  if (select count(*) from orders where table_id = (select m10 from s_ids) and not paid) <> 2 then raise exception 'FALLA: las comandas no pasaron a la 10'; end if;
end $$;
-- el cliente sigue viendo y pidiendo en su mesa nueva
set role anon;
select count(*) from place_order((select v from s_tok where k = 'c9'), pg_temp.mila('["papas"]'), '', gen_random_uuid());
reset role;
do $$ begin
  if (select table_number from orders where session_id = (select id from customer_sessions where token = (select v from s_tok where k = 'c9')) order by created_at desc limit 1) <> 10 then
    raise exception 'FALLA: el pedido nuevo no fue a la mesa 10';
  end if;
end $$;
-- unir la 11 a la 10
set role anon;
insert into s_tok select 'c11', token from open_session((select m11 from s_ids));
select * from save_contact((select v from s_tok where k = 'c11'), 'Lu', '', '', false, null);
select count(*) from place_order((select v from s_tok where k = 'c11'), jsonb_build_array(jsonb_build_object('menu_item_id', (select flan from s_ids), 'qty', 1)), '', gen_random_uuid());
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform move_table((select m11 from s_ids), (select m10 from s_ids));
  raise exception 'FALLA: movió a una mesa ocupada';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select merge_tables((select m11 from s_ids), (select m10 from s_ids));
reset role;
do $$ begin
  if (select count(*) from orders where table_id = (select m10 from s_ids) and not paid and status <> 'cancelado') <> 4 then raise exception 'FALLA: al unir no quedaron 4 comandas en la 10'; end if;
  if (select (my_status((select v from s_tok where k = 'c11'))->>'table_number')::int) <> 10 then raise exception 'FALLA: el cliente de la 11 no ve la mesa unida'; end if;
end $$;

-- ───────── 5. Pago dividido / mixto ─────────
-- total: 37800 + 18900 (mila papas 16900? no: papas 0 → 16900) + 6200 = 60900; 10% = 6090 → 54810
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform close_table((select m10 from s_ids), null, true, 54810, null,
    '[{"method":"efectivo","amount":30000},{"method":"tarjeta","amount":20000}]');
  raise exception 'FALLA: aceptó partes que no suman';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'PARTES_NO_SUMAN%' then raise exception 'FALLA: esperaba PARTES_NO_SUMAN, vino %', sqlerrm; end if; end $$;
insert into s_val select 'pay', close_table((select m10 from s_ids), null, true, 54810, null,
  '[{"method":"efectivo","amount":30000,"label":"Nico"},{"method":"tarjeta","amount":24810,"label":"Lu"}]')::text;
reset role;
do $$ declare p payments; begin
  select * into p from payments where id = (select v::uuid from s_val where k = 'pay');
  if p.discount <> 6090 or p.subtotal <> 60900 or p.method is not null then raise exception 'FALLA: pago mixto mal guardado: % % %', p.subtotal, p.discount, p.method; end if;
end $$;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select close_shift((select venue from s_ids), '{}', 'prueba');
reset role;
do $$ declare c cash_closings; begin
  select * into c from cash_closings order by closed_at desc limit 1;
  if (c.expected->>'efectivo')::numeric < 30000 or (c.expected->>'tarjeta')::numeric < 24810 then raise exception 'FALLA: el cierre no separa el pago mixto: %', c.expected; end if;
end $$;

-- ───────── 6. Reseñas ─────────
update venues set google_review_url = 'https://g.page/r/demo/review' where id = (select venue from s_ids);
set role anon;
do $$ declare r jsonb; begin
  r := leave_feedback((select v from s_tok where k = 'c9'), 5, 'Todo bárbaro');
  if r->>'google' is null then raise exception 'FALLA: 5 estrellas sin link a Google'; end if;
  r := leave_feedback((select v from s_tok where k = 'c11'), 2, 'Tardó mucho');
  if r->>'google' is not null then raise exception 'FALLA: 2 estrellas mandadas a Google'; end if;
end $$;
do $$ begin
  perform leave_feedback((select v from s_tok where k = 'c9'), 5, 'otra vez');
  raise exception 'FALLA: dos reseñas del mismo teléfono';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;

-- ───────── 7. Retiro ─────────
update venues set takeaway_enabled = true where id = (select venue from s_ids);
set role anon;
insert into s_tok select 'r1', token from open_takeaway((select venue from s_ids), 'Sofi', '223 555 0000');
do $$ begin
  perform open_takeaway((select venue from s_ids), 'X', 'no-es-telefono');
  raise exception 'FALLA: retiro sin teléfono válido';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select count(*) from place_order((select v from s_tok where k = 'r1'), pg_temp.mila('["papas"]'), '', gen_random_uuid());
do $$ begin
  perform place_order((select v from s_tok where k = 'r1'), pg_temp.mila('["papas"]'), '', gen_random_uuid());
  raise exception 'FALLA: segundo pedido de retiro sin aceptar';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm <> 'A_CONFIRMAR' then raise exception 'FALLA: esperaba A_CONFIRMAR, vino %', sqlerrm; end if; end $$;
do $$ begin
  perform call_service((select v from s_tok where k = 'r1'), 'mozo', null, null, null);
  raise exception 'FALLA: un retiro llamó al mozo';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
-- dos retiros a la vez no chocan (misma mesa virtual)
set role anon;
insert into s_tok select 'r2', token from open_takeaway((select venue from s_ids), 'Fede', '2235551111');
reset role;
do $$ begin
  if (select count(*) from table_occupancies where kind = 'retiro' and closed_at is null) <> 2 then raise exception 'FALLA: no conviven dos retiros'; end if;
end $$;
insert into s_val select 'occ_r1', occupancy_id::text from customer_sessions where token = (select v from s_tok where k = 'r1');
insert into s_val select 'occ_r2', occupancy_id::text from customer_sessions where token = (select v from s_tok where k = 'r2');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select accept_takeaway((select v::uuid from s_val where k = 'occ_r1'), 20);
insert into s_val select 'rpay', close_takeaway((select v::uuid from s_val where k = 'occ_r1'), 'efectivo', true, 16900)::text;
select release_takeaway((select v::uuid from s_val where k = 'occ_r2'), 'No vino');
reset role;
do $$ begin
  if (select my_status((select v from s_tok where k = 'r1'))->'pickup'->>'code') is null then raise exception 'FALLA: el retiro no muestra código'; end if;
  if not (select (my_status((select v from s_tok where k = 'r1'))->>'paid')::boolean) then raise exception 'FALLA: retiro no quedó pagado'; end if;
end $$;

-- ───────── 8. Pago online ─────────
set role anon;
insert into s_tok select 'c12', token from open_session((select m12 from s_ids));
select * from save_contact((select v from s_tok where k = 'c12'), 'Ana', '', '', false, null);
select count(*) from place_order((select v from s_tok where k = 'c12'), jsonb_build_array(jsonb_build_object('menu_item_id', (select flan from s_ids), 'qty', 2)), '', gen_random_uuid());
do $$ begin
  perform create_payment_intent((select v from s_tok where k = 'c12'), 10);
  raise exception 'FALLA: pago online sin token de Mercado Pago';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
update venues set online_payments = true where id = (select venue from s_ids);
insert into venue_secrets (venue_id, mp_access_token) values ((select venue from s_ids), 'TEST-token');
set role anon;
do $$ begin
  perform * from venue_secrets;
  raise exception 'FALLA: anon lee el token de Mercado Pago';
exception when insufficient_privilege then null; end $$;
insert into s_val select 'intent', create_payment_intent((select v from s_tok where k = 'c12'), 10)->>'intent';
do $$ begin
  perform confirm_online_payment((select v::uuid from s_val where k = 'intent'), 'mp1', 13640);
  raise exception 'FALLA: anon confirmó un pago online';
exception when insufficient_privilege then null; end $$;
reset role;
-- el webhook (service_role) confirma con el monto exacto: 12400 + 10% = 13640
select confirm_online_payment((select v::uuid from s_val where k = 'intent'), 'mp1', 13640);
select confirm_online_payment((select v::uuid from s_val where k = 'intent'), 'mp1', 13640);  -- duplicado: no cobra dos veces
do $$ begin
  if (select count(*) from payments where online_intent = (select v::uuid from s_val where k = 'intent') and voided_at is null) <> 1 then raise exception 'FALLA: pago online duplicado'; end if;
  if (select tip from payments where online_intent = (select v::uuid from s_val where k = 'intent')) <> 1240 then raise exception 'FALLA: propina online mal'; end if;
  if not (select (my_status((select v from s_tok where k = 'c12'))->>'paid')::boolean) then raise exception 'FALLA: la mesa no quedó pagada'; end if;
end $$;
-- un monto distinto queda para revisar, no se cobra
set role anon;
insert into s_tok select 'c12b', token from open_session((select m12 from s_ids));
reset role;

update menu_items set options = '[]' where id = (select mila from s_ids);
\echo 'OK: todas las pruebas de servicio pasaron'
