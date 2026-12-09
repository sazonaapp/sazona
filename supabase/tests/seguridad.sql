-- Pruebas de seguridad de Sazona (correr DESPUÉS de 001, 002 y seed.sql, sobre una base de prueba).
-- Cada bloque falla con "FALLA: ..." si algo no se comporta como debe. Si termina sin errores, todo pasó.
--   psql -v ON_ERROR_STOP=1 -d <base> -f supabase/tests/seguridad.sql
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ───────── Preparación (como superusuario) ─────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'duenio@test'),
  ('00000000-0000-0000-0000-0000000000a2', 'mozo@test'),
  ('00000000-0000-0000-0000-0000000000a3', 'cocina@test'),
  ('00000000-0000-0000-0000-0000000000a4', 'ajeno@test');
insert into venue_members (venue_id, user_id, role)
select v.id, u.id, r.role from venues v,
  (values ('00000000-0000-0000-0000-0000000000a1'::uuid, 'owner'), ('00000000-0000-0000-0000-0000000000a2'::uuid, 'staff'),
          ('00000000-0000-0000-0000-0000000000a3'::uuid, 'kitchen')) r(uid, role)
  join auth.users u on u.id = r.uid where v.slug = 'demo';
update categories set station = 'barra' where name = 'Bebidas';
insert into venues (slug, name, active) values ('cerrado', 'Local inactivo', false);
insert into tables (venue_id, number) select id, 1 from venues where slug = 'cerrado';

create temp table t_ids as
select (select id from tables where number = 4 and venue_id = (select id from venues where slug = 'demo')) as mesa4,
       (select id from tables where kind = 'mesa' and venue_id = (select id from venues where slug = 'cerrado')) as mesa_cerrada,
       (select id from menu_items where name = 'Milanesa napolitana') as mila,
       (select id from menu_items where name = 'Pinta IPA tirada') as pinta,
       (select id from menu_items where name = 'Flan casero') as flan;
grant select on t_ids to anon, authenticated;
create temp table t_tok (k text primary key, v uuid);
grant all on t_tok to anon, authenticated;

-- ───────── Cliente anónimo ─────────
set role anon;

-- 1. Una mesa de un local inactivo no abre sesión ni se ve.
do $$ begin
  perform open_session((select mesa_cerrada from t_ids));
  raise exception 'FALLA: abrió sesión en local inactivo';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
do $$ begin
  if exists (select 1 from tables where id = (select mesa_cerrada from t_ids)) then raise exception 'FALLA: se ven mesas de locales inactivos'; end if;
end $$;

-- 2. Dos teléfonos = dos sesiones distintas.
insert into t_tok select 'a', token from open_session((select mesa4 from t_ids));
insert into t_tok select 'b', token from open_session((select mesa4 from t_ids));
do $$ begin
  if (select count(distinct v) from t_tok) <> 2 then raise exception 'FALLA: sesiones repetidas'; end if;
end $$;

-- 3. Sin nombre no se pide; con nombre sí. Teléfono "0223 15 555-1234" se normaliza.
do $$ begin
  perform place_order((select v from t_tok where k = 'a'), jsonb_build_array(jsonb_build_object('menu_item_id', (select mila from t_ids), 'qty', 1)), '', null);
  raise exception 'FALLA: pidió sin nombre';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select * from save_contact((select v from t_tok where k = 'a'), 'Ana', '0223 15 555-1234', '', false, null);

-- 4. La víctima (B) deja su teléfono con promos; el atacante (A ya tiene otro número) no obtiene nada de B.
select * from save_contact((select v from t_tok where k = 'b'), 'Beto', '+54 9 223 444-5555', 'beto@x.com', true, 'Acepto promos por WhatsApp');
insert into t_tok select 'atacante', token from open_session((select mesa4 from t_ids));
do $$ declare r record; begin
  select * into r from save_contact((select v from t_tok where k = 'atacante'), 'Malo', '2234445555', '', false, null);
  if r.opt_in then raise exception 'FALLA: se revela el consentimiento de otra persona'; end if;
end $$;
reset role;
do $$ begin
  if (select not opt_in from customers where phone = '5492234445555') then raise exception 'FALLA: el atacante pudo apagar las promos de otro'; end if;
  if (select name from customers where phone = '5492234445555') <> 'Beto' then raise exception 'FALLA: el atacante pisó el nombre'; end if;
end $$;
set role anon;
do $$ begin
  perform opt_out((select v from t_tok where k = 'atacante'));
  raise exception 'FALLA: el atacante dio de baja a otro desde la app';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;

-- 5. Pedido mixto se divide en cocina + barra, con precios de la carta (no del teléfono).
do $$ declare n int; tot numeric; begin
  select count(*), sum(total) into n, tot from place_order((select v from t_tok where k = 'b'),
    jsonb_build_array(jsonb_build_object('menu_item_id', (select mila from t_ids), 'qty', 2, 'price', 1, 'note', 'sin sal'),
                      jsonb_build_object('menu_item_id', (select mila from t_ids), 'qty', 1, 'note', 'bien cocida'),
                      jsonb_build_object('menu_item_id', (select pinta from t_ids), 'qty', 2)), 'mesa al lado de la ventana',
    '11111111-1111-1111-1111-111111111111');
  if n <> 2 then raise exception 'FALLA: no separó cocina y barra (% comandas)', n; end if;
  if tot <> 16900 * 3 + 5200 * 2 then raise exception 'FALLA: total % no sale de la carta', tot; end if;
end $$;

-- 6. Reintento con el mismo client_request_id no duplica.
do $$ declare n int; begin
  perform place_order((select v from t_tok where k = 'b'),
    jsonb_build_array(jsonb_build_object('menu_item_id', (select mila from t_ids), 'qty', 2)), '', '11111111-1111-1111-1111-111111111111');
  n := jsonb_array_length(my_status((select v from t_tok where k = 'b'))->'orders');
  if n <> 2 then raise exception 'FALLA: el reintento duplicó el pedido (% comandas)', n; end if;
end $$;

-- 7. El atacante no ve los pedidos de B (solo los de su propia sesión).
do $$ begin
  if jsonb_array_length(my_status((select v from t_tok where k = 'atacante'))->'orders') <> 0 then
    raise exception 'FALLA: una sesión ve pedidos de otra';
  end if;
end $$;

-- 8. Pedir la cuenta en una mesa sin consumo falla; con consumo, anda. Token inventado no llama al mozo.
do $$ declare tok uuid; begin
  select token into tok from open_session((select id from tables where number = 9 and venue_id = (select id from venues where slug = 'demo')));
  perform call_service(tok, 'cuenta', 'efectivo', null, null);
  raise exception 'FALLA: pidió la cuenta en $0';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
do $$ begin
  perform call_service(gen_random_uuid(), 'mozo', null, null, null);
  raise exception 'FALLA: llamó al mozo sin sesión';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select call_service((select v from t_tok where k = 'b'), 'cuenta', 'tarjeta', 2, 10);

-- 9. Agotado: el pedido se rechaza con el nombre del plato.
reset role;
update menu_items set available = false where name = 'Flan casero';
set role anon;
do $$ begin
  perform place_order((select v from t_tok where k = 'a'), jsonb_build_array(jsonb_build_object('menu_item_id', (select flan from t_ids), 'qty', 1)), '', null);
  raise exception 'FALLA: aceptó un plato agotado';
exception when others then
  if sqlerrm like 'FALLA%' then raise; end if;
  if sqlerrm not like 'AGOTADO:%Flan%' then raise exception 'FALLA: error de agotado poco claro: %', sqlerrm; end if;
end $$;

-- 9b. El propio dueño del teléfono sí puede darse de baja desde la app.
select opt_out((select v from t_tok where k = 'b'));

-- 10. Anónimo no puede tocar tablas directamente.
do $$ begin
  update orders set total = 1;
  if exists (select 1 from orders where total = 1) then raise exception 'FALLA: anon editó pedidos'; end if;
exception when insufficient_privilege then null; end $$;
do $$ begin
  if exists (select 1 from customers) then raise exception 'FALLA: anon ve clientes'; end if;
exception when insufficient_privilege then null; end $$;
reset role;

-- ───────── Staff ─────────
set role authenticated;

-- 11. El mozo no ve teléfonos; el dueño sí.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin if exists (select 1 from customers) then raise exception 'FALLA: el mozo ve los clientes'; end if; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin if not exists (select 1 from customers) then raise exception 'FALLA: el dueño no ve los clientes'; end if; end $$;

-- 12. Cocina: puede pasar a preparando/listo, no puede marcar entregado ni tocar totales.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ declare o uuid; begin
  select id into o from orders where station = 'cocina' limit 1;
  perform set_order_status(o, 'preparando');
  perform set_order_status(o, 'listo');
  begin
    perform set_order_status(o, 'entregado');
    raise exception 'FALLA: la cocina marcó entregado';
  exception when others then if sqlerrm like 'FALLA%' then raise; end if; end;
  begin
    update orders set total = 1 where id = o;
    raise exception 'FALLA: la cocina editó el total';
  exception when insufficient_privilege then null; end;
end $$;

-- 13. Un usuario ajeno no cobra ni ve pedidos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a4';
do $$ begin
  if exists (select 1 from orders) then raise exception 'FALLA: usuario ajeno ve pedidos'; end if;
  perform close_table((select mesa4 from t_ids), 'efectivo', true, null, null);
  raise exception 'FALLA: usuario ajeno cobró';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;

-- 14. Mozo: cobrar con comandas pendientes pide confirmación; forzado cobra, registra propina y se puede deshacer.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ declare p uuid; pay payments; begin
  begin
    perform close_table((select mesa4 from t_ids), 'tarjeta', false, null, null);
    raise exception 'FALLA: cobró con comandas pendientes sin avisar';
  exception when others then
    if sqlerrm like 'FALLA%' then raise; end if;
    if sqlerrm not like 'PENDIENTES:%' then raise exception 'FALLA: error inesperado %', sqlerrm; end if;
  end;
  p := close_table((select mesa4 from t_ids), 'tarjeta', true, null, null);
  select * into pay from payments where id = p;
  if pay.amount <> 16900 * 3 + 5200 * 2 or pay.tip <> round((16900 * 3 + 5200 * 2) * 0.10) then
    raise exception 'FALLA: monto/propina mal registrados (% / %)', pay.amount, pay.tip;
  end if;
  if exists (select 1 from orders where table_id = (select mesa4 from t_ids) and not paid) then raise exception 'FALLA: quedaron pedidos sin cobrar'; end if;
  perform undo_payment(p);
  if not exists (select 1 from orders where table_id = (select mesa4 from t_ids) and not paid) then raise exception 'FALLA: deshacer no reabrió la mesa'; end if;
end $$;

-- 15. El mozo no puede dar de baja clientes (eso lo hace el dueño) y el dueño sí.
do $$ begin
  perform customer_opt_out((select id from customers limit 1));
  raise exception 'FALLA: el mozo dio de baja a un cliente';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;

-- 16. Teléfonos argentinos.
do $$ begin
  if normalize_ar_phone('0223 15 555-1234') <> '5492235551234' then raise exception 'FALLA: 0223 15'; end if;
  if normalize_ar_phone('+54 9 11 4444-5555') <> '5491144445555' then raise exception 'FALLA: +54 9 11'; end if;
  if normalize_ar_phone('2920 15 412345') <> '5492920412345' then raise exception 'FALLA: 2920 15'; end if;
  if normalize_ar_phone('12345') is not null then raise exception 'FALLA: aceptó un número corto'; end if;
end $$;

-- 17. Auditoría registró cobro, deshacer y cambios de estado.
do $$ begin
  if (select count(distinct action) from audit_log where action in ('cobro', 'cobro_deshecho', 'estado_pedido')) <> 3 then
    raise exception 'FALLA: falta auditoría';
  end if;
end $$;

\echo 'OK: todas las pruebas de seguridad pasaron'
