-- Pruebas 005: los trabajos 3D solo los escribe la Edge Function y solo los ve el dueño.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
insert into model_jobs (venue_id, item_id, provider_task_id, frame_urls)
select v.id, (select id from menu_items where name = 'Flan casero'), 'tarea-1', array['https://x/1.jpg'] from venues v where slug = 'demo';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin if (select count(*) from model_jobs) <> 1 then raise exception 'FALLA: el dueño no ve sus trabajos 3D'; end if; end $$;
do $$ begin
  insert into model_jobs (venue_id, item_id, frame_urls) select venue_id, item_id, frame_urls from model_jobs limit 1;
  raise exception 'FALLA: el dueño escribió un trabajo 3D directo (gastaría créditos sin control)';
exception when insufficient_privilege then null; end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin if (select count(*) from model_jobs) <> 0 then raise exception 'FALLA: el mozo ve los trabajos 3D'; end if; end $$;
reset role;
set role anon;
do $$ begin if (select count(*) from model_jobs) <> 0 then raise exception 'FALLA: anon ve los trabajos 3D'; end if;
exception when insufficient_privilege then null; end $$;
reset role;
-- pedido de 3D a Sazona: el dueño lo manda, el mozo no; Santi lo completa y queda en el plato
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'santi@sazona') on conflict do nothing;
insert into platform_admins values ('00000000-0000-0000-0000-0000000000f1') on conflict do nothing;
create temp table r3 (id uuid); grant all on r3 to authenticated;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  perform request_model((select id from menu_items where name = 'Provoleta'), array['https://x/1.jpg'], '');
  raise exception 'FALLA: el mozo pidió un modelo 3D';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
insert into r3 select request_model((select id from menu_items where name = 'Provoleta'), array['https://x/1.jpg','https://x/2.jpg'], 'la de la casa');
do $$ begin
  perform complete_model_request((select id from r3), 'https://x/modelo.glb', 'listo');
  raise exception 'FALLA: el dueño completó su propio pedido';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
do $$ begin
  perform set_addon((select id from venues where slug = 'demo'), 'modelos_3d', true);
  raise exception 'FALLA: el dueño se activó el adicional 3D';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ begin if jsonb_array_length(platform_model_requests()) <> 1 then raise exception 'FALLA: Santi no ve el pedido 3D'; end if; end $$;
select complete_model_request((select id from r3), 'https://x/modelo.glb', 'listo');
select set_addon((select id from venues where slug = 'demo'), 'modelos_3d', true);
select set_billing((select id from venues where slug = 'demo'), 'completo', 'activo', current_date + 30, null);
reset role;
do $$ begin
  if (select model_url from menu_items where name = 'Provoleta') <> 'https://x/modelo.glb' then raise exception 'FALLA: el modelo no quedó en el plato'; end if;
  if not (select (allowed_features->>'modelos_3d')::boolean from venue_billing b join venues v on v.id = b.venue_id where v.slug = 'demo') then
    raise exception 'FALLA: set_billing borró el adicional 3D';
  end if;
end $$;
\echo 'OK: todas las pruebas de modelos 3D pasaron'
