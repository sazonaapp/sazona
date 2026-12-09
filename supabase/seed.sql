-- Local de ejemplo. Después de crear tu usuario en Supabase Auth, corré la última línea con tu email.
with v as (
  insert into venues (slug, name, tagline) values ('demo', 'La Esquina', 'Bodegón & cervecería · Mar del Plata')
  returning id
), t as (
  insert into tables (venue_id, number) select v.id, n from v, generate_series(1, 12) n
), c as (
  insert into categories (venue_id, name, position)
  select v.id, x.name, x.pos from v, (values ('Para picar', 1), ('Principales', 2), ('Postres', 3), ('Bebidas', 4)) x(name, pos)
  returning id, name, venue_id
)
insert into menu_items (venue_id, category_id, name, description, price)
select c.venue_id, c.id, x.name, x.descr, x.price from c join (values
  ('Para picar', 'Rabas a la romana', 'Con limón y alioli casero.', 14500),
  ('Para picar', 'Provoleta', 'Con orégano y tomates confitados.', 9800),
  ('Principales', 'Milanesa napolitana', 'De ternera, con papas fritas.', 16900),
  ('Principales', 'Sorrentinos de calabaza', 'Con salsa de crema y nuez.', 13800),
  ('Postres', 'Flan casero', 'Con dulce de leche y crema.', 6200),
  ('Bebidas', 'Pinta IPA tirada', 'Cervecería local, 500 ml.', 5200)
) x(cat, name, descr, price) on x.cat = c.name;

-- Darte acceso como dueño (cambiá el email):
-- insert into venue_members (venue_id, user_id, role)
-- select v.id, u.id, 'owner' from venues v, auth.users u where v.slug = 'demo' and u.email = 'vos@tumail.com';

-- Las bebidas van a la pantalla de barra.
update categories set station = 'barra' where name = 'Bebidas' and venue_id = (select id from venues where slug = 'demo');

-- Roles del equipo: 'owner' (dueño: todo), 'staff' (mozo: salón, barra y cobros), 'kitchen' (cocina y barra).
-- insert into venue_members (venue_id, user_id, role)
-- select v.id, u.id, 'staff' from venues v, auth.users u where v.slug = 'demo' and u.email = 'mozo@tumail.com';
