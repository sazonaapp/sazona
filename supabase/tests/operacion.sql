-- Pruebas de operación (003): ciclo de mesa, cobro, límites, roles nuevos, caja, promos, plan.
-- Corre DESPUÉS de seguridad.sql (reusa sus usuarios: a1 dueño, a2 mozo, a3 cocina).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table o_ids as
select (select id from venues where slug = 'demo') as venue,
       (select id from tables where number = 5 and venue_id = (select id from venues where slug = 'demo')) as m5,
       (select id from tables where number = 6 and venue_id = (select id from venues where slug = 'demo')) as m6,
       (select id from tables where number = 7 and venue_id = (select id from venues where slug = 'demo')) as m7,
       (select id from tables where number = 8 and venue_id = (select id from venues where slug = 'demo')) as m8,
       (select id from menu_items where name = 'Milanesa napolitana') as mila,
       (select id from menu_items where name = 'Pinta IPA tirada') as pinta,
       (select id from menu_items where name = 'Provoleta') as prov;
grant select on o_ids to anon, authenticated;
create temp table o_tok (k text primary key, v uuid);
grant all on o_tok to anon, authenticated;
create or replace function pg_temp.items(n int default 1) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('menu_item_id', (select mila from o_ids), 'qty', n)) $$;
grant execute on function pg_temp.items(int) to anon, authenticated;

-- ───────── 1. Mesa abierta por QR: hasta 2 pedidos sin que el mozo la vea ─────────
set role anon;
insert into o_tok select 'c5', token from open_session((select m5 from o_ids));
select * from save_contact((select v from o_tok where k = 'c5'), 'Carla', '', '', false, null);
select count(*) from place_order((select v from o_tok where k = 'c5'), pg_temp.items(), '', gen_random_uuid());
select count(*) from place_order((select v from o_tok where k = 'c5'), pg_temp.items(), '', gen_random_uuid());
do $$ begin
  perform place_order((select v from o_tok where k = 'c5'), pg_temp.items(), '', gen_random_uuid());
  raise exception 'FALLA: tercer pedido sin confirmar aceptado (pedir desde casa)';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm <> 'A_CONFIRMAR' then raise exception 'FALLA: esperaba A_CONFIRMAR, vino %', sqlerrm; end if; end $$;
reset role;

-- el mozo confirma la mesa con un toque y ya se puede seguir pidiendo
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select confirm_table((select m5 from o_ids));
reset role; set role anon;
select count(*) from place_order((select v from o_tok where k = 'c5'), pg_temp.items(), '', gen_random_uuid());
reset role;

-- ───────── 2. Cobro con monto esperado; cobrar NO saca las comandas de cocina; teléfono en solo lectura ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform close_table((select m5 from o_ids), 'efectivo', true, 1, null);
  raise exception 'FALLA: cobró un monto distinto al que vio el mozo';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'MONTO_CAMBIO:%' then raise exception 'FALLA: esperaba MONTO_CAMBIO, vino %', sqlerrm; end if; end $$;
select close_table((select m5 from o_ids), 'efectivo', true, 16900 * 3, null);
reset role;
do $$ begin
  if (select count(*) from orders where table_id = (select m5 from o_ids) and status = 'pendiente' and paid) <> 3 then
    raise exception 'FALLA: el cobro sacó o cambió comandas de cocina';
  end if;
end $$;
set role anon;
do $$ begin
  perform place_order((select v from o_tok where k = 'c5'), pg_temp.items(), '', gen_random_uuid());
  raise exception 'FALLA: el teléfono siguió pidiendo después de cobrar';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm <> 'MESA_CERRADA' then raise exception 'FALLA: esperaba MESA_CERRADA, vino %', sqlerrm; end if; end $$;
do $$ begin
  if not (my_status((select v from o_tok where k = 'c5'))->>'paid')::boolean then raise exception 'FALLA: my_status no marca cobrada'; end if;
end $$;
reset role;

-- la cocina sigue trabajando lo cobrado; al entregar lo último, la mesa se libera sola
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ declare o uuid; begin
  for o in select id from orders where table_id = (select m5 from o_ids) and status = 'pendiente' loop
    perform set_order_status(o, 'preparando'); perform set_order_status(o, 'listo');
  end loop;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ declare o uuid; begin
  for o in select id from orders where table_id = (select m5 from o_ids) and status = 'listo' loop perform set_order_status(o, 'entregado'); end loop;
end $$;
reset role;
do $$ begin
  if exists (select 1 from table_occupancies where table_id = (select m5 from o_ids) and closed_at is null) then
    raise exception 'FALLA: la mesa no se cerró al entregar lo último';
  end if;
end $$;
set role anon;
do $$ begin
  if not (my_status((select v from o_tok where k = 'c5'))->>'closed')::boolean then raise exception 'FALLA: el teléfono no ve la mesa cerrada'; end if;
end $$;
-- un nuevo escaneo abre otra ocupación (otro grupo), sin ver lo del anterior
insert into o_tok select 'c5b', token from open_session((select m5 from o_ids));
do $$ begin
  if (my_status((select v from o_tok where k = 'c5b'))->>'table_total')::numeric <> 0 then raise exception 'FALLA: el grupo nuevo ve el total del anterior'; end if;
end $$;

-- ───────── 3. Llamados: límite real y sin bip repetido ─────────
insert into o_tok select 'c6', token from open_session((select m6 from o_ids));
select call_service((select v from o_tok where k = 'c6'), 'mozo', null, null, null);
select call_service((select v from o_tok where k = 'c6'), 'mozo', null, null, null);
select call_service((select v from o_tok where k = 'c6'), 'mozo', null, null, null);
select call_service((select v from o_tok where k = 'c6'), 'mozo', null, null, null);
do $$ begin
  perform call_service((select v from o_tok where k = 'c6'), 'mozo', null, null, null);
  raise exception 'FALLA: quinto llamado en un minuto aceptado';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
do $$ begin
  if (select count(*) from service_requests where table_id = (select m6 from o_ids)) <> 1 then raise exception 'FALLA: llamados duplicados'; end if;
end $$;

-- ───────── 4. Contactos: tope por sesión y baja que no se revierte ─────────
set role anon;
select * from save_contact((select v from o_tok where k = 'c6'), 'Dani', '223 400-0001', '', true, 'Acepto');
select * from save_contact((select v from o_tok where k = 'c6'), 'Dani', '223 400-0002', '', true, 'Acepto');
select * from save_contact((select v from o_tok where k = 'c6'), 'Dani', '223 400-0003', '', true, 'Acepto');
do $$ begin
  perform save_contact((select v from o_tok where k = 'c6'), 'Dani', '223 400-0004', '', true, 'Acepto');
  raise exception 'FALLA: cargó un cuarto contacto desde la misma sesión';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
update customers set opt_in = false, opt_out_at = now() where phone = '5492234000001';
set role anon;
insert into o_tok select 'c7', token from open_session((select m7 from o_ids));
select * from save_contact((select v from o_tok where k = 'c7'), 'Otro', '2234000001', '', true, 'Acepto');
reset role;
do $$ begin
  if (select opt_in from customers where phone = '5492234000001') then raise exception 'FALLA: un desconocido re-suscribió una baja'; end if;
end $$;

-- ───────── 5. Plan y columnas del dueño ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  update venues set slug = 'otro' where slug = 'demo';
  raise exception 'FALLA: el dueño cambió el slug (rompe los QR)';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update venues set features = '{"orders": true, "customers": true}' where slug = 'demo';
  raise exception 'FALLA: el dueño cambió su plan';
exception when insufficient_privilege then null; end $$;
update venues set tagline = 'Nuevo lema' where slug = 'demo';
do $$ begin
  delete from tables where id = (select m8 from o_ids);
  raise exception 'FALLA: el dueño borró una mesa (y su historial)';
exception when insufficient_privilege then null; end $$;
reset role;
update venue_billing set allowed_features = '{"orders": false, "customers": true}' where venue_id = (select venue from o_ids);
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select set_feature((select venue from o_ids), 'orders', false);
do $$ begin
  perform set_feature((select venue from o_ids), 'orders', true);
  raise exception 'FALLA: activó una función que su plan no incluye';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;

-- ───────── 6. Plan sin pedidos: la cuenta se pide igual; el mozo carga pedidos ─────────
set role anon;
insert into o_tok select 'c8', token from open_session((select m8 from o_ids));
select call_service((select v from o_tok where k = 'c8'), 'cuenta', 'efectivo', 2, null);
do $$ begin
  perform place_order((select v from o_tok where k = 'c8'), pg_temp.items(), '', gen_random_uuid());
  raise exception 'FALLA: pidió por QR con pedidos desactivados';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select count(*) from staff_place_order((select m8 from o_ids),
  jsonb_build_array(jsonb_build_object('menu_item_id', (select pinta from o_ids), 'qty', 2), jsonb_build_object('menu_item_id', (select mila from o_ids), 'qty', 1)), '', gen_random_uuid());
-- el mozo opera la barra (staff_runs_bar) pero no puede cancelar algo listo
do $$ declare b uuid; c uuid; begin
  select id into b from orders where table_id = (select m8 from o_ids) and station = 'barra';
  perform set_order_status(b, 'entregado');
  select id into c from orders where table_id = (select m8 from o_ids) and station = 'cocina';
  begin perform cancel_order(c, ''); raise exception 'FALLA: canceló sin motivo';
  exception when others then if sqlerrm like 'FALLA%' then raise; end if; end;
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ declare c uuid; begin
  select id into c from orders where table_id = (select m8 from o_ids) and station = 'cocina';
  perform set_order_status(c, 'preparando');
  perform set_order_status(c, 'listo');
  perform set_order_status(c, 'preparando');   -- deshacer "listo"
  perform set_item_available((select prov from o_ids), false);   -- la cocina agota
end $$;
reset role;
do $$ begin
  if (select available from menu_items where id = (select prov from o_ids)) then raise exception 'FALLA: la cocina no pudo agotar'; end if;
  if not exists (select 1 from audit_log where action = 'disponible') then raise exception 'FALLA: agotar no quedó auditado'; end if;
end $$;
update venue_billing set allowed_features = '{"orders": true, "customers": true}' where venue_id = (select venue from o_ids);
update venues set features = '{"orders": true, "customers": true}' where slug = 'demo';

-- ───────── 7. Promos con código, cobro con canje, cierre de caja ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
create temp table o_promo as select * from prepare_promo_send((select id from customers where phone = '5492234000002'), '15% off');
reset role; grant select on o_promo to authenticated;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ declare pid uuid; begin
  if (check_promo_code((select venue from o_ids), (select code from o_promo))->>'used')::boolean then raise exception 'FALLA: código nuevo figura usado'; end if;
  pid := close_table((select m8 from o_ids), 'tarjeta', true, null, (select code from o_promo));
  begin
    perform close_table((select m6 from o_ids), 'tarjeta', true, null, (select code from o_promo));
    raise exception 'FALLA: el mismo código se canjeó dos veces';
  exception when others then if sqlerrm like 'FALLA%' then raise; end if; end;
end $$;
select close_shift((select venue from o_ids), '{"efectivo": 50700, "tarjeta": 27300}', 'turno noche');
do $$ declare p uuid; begin
  select id into p from payments where table_id = (select m8 from o_ids) and voided_at is null;
  perform undo_payment(p);
  raise exception 'FALLA: deshizo un cobro de una caja ya cerrada';
exception when others then if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm <> 'CAJA_CERRADA' then raise exception 'FALLA: esperaba CAJA_CERRADA, vino %', sqlerrm; end if; end $$;
reset role;
do $$ begin
  if (select count(*) from promo_sends where redeemed_at is not null) <> 1 then raise exception 'FALLA: canje no registrado'; end if;
  if exists (select 1 from payments where closing_id is null and voided_at is null) then raise exception 'FALLA: quedaron pagos fuera del cierre'; end if;
end $$;

-- ───────── 8. Reporte, aumento masivo, borrar cliente (dueño) ─────────
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare r jsonb; n int; before numeric; begin
  r := sales_report((select venue from o_ids), current_date - 2, current_date + 1);
  if jsonb_array_length(r->'days') < 1 or (r->'promos'->>'canjeadas')::int <> 1 then raise exception 'FALLA: reporte incompleto %', r; end if;
  select price into before from menu_items where id = (select mila from o_ids);
  n := bulk_price_update((select venue from o_ids), 10, null, 100);
  if (select price from menu_items where id = (select mila from o_ids)) <> round(before * 1.1 / 100) * 100 then raise exception 'FALLA: aumento mal calculado'; end if;
  perform customer_delete((select id from customers where phone = '5492234000003'));
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform sales_report((select venue from o_ids), current_date - 2, current_date);
  raise exception 'FALLA: el mozo ve el reporte del dueño';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;

-- ───────── 9. Integridad ─────────
-- plato con categoría de otro local
insert into venues (slug, name) values ('otro-local', 'Otro');
insert into categories (venue_id, name) select id, 'Ajena' from venues where slug = 'otro-local';
do $$ begin
  insert into menu_items (venue_id, category_id, name, price)
  values ((select venue from o_ids), (select id from categories where name = 'Ajena'), 'Trampa', 100);
  raise exception 'FALLA: plato con categoría de otro local';
exception when foreign_key_violation then null; end $$;
-- una función nueva no queda ejecutable por anon
create function public.nueva_funcion() returns int language sql as $$ select 1 $$;
set role anon;
do $$ begin
  perform public.nueva_funcion();
  raise exception 'FALLA: función nueva ejecutable por anon';
exception when insufficient_privilege then null; end $$;
reset role;
-- todo local nuevo arranca con plan de prueba
do $$ begin
  if not exists (select 1 from venue_billing b join venues v on v.id = b.venue_id where v.slug = 'otro-local' and b.status = 'prueba') then
    raise exception 'FALLA: local nuevo sin plan de prueba';
  end if;
end $$;

\echo 'OK: todas las pruebas de operación pasaron'
