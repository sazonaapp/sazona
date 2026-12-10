# Sazona

> **v7 · edición CHE HOT DOGS.** La demo arranca con la carta, las fotos y la estética de CHE (Viedma):
> `/che/mesa/4` (cliente), `/che/mozo`, `/che/cocina`, `/che/barra`, `/che/admin`, `/che/presentacion`.
> Novedades: **cobro anticipado**, **CHE Club con sellos**, **reseña al entregar**, **precio tachado** y **estética por local**. Ver "Novedades v7" al final.

Carta digital + pedidos a cocina + llamar al mozo + pedir la cuenta + base de clientes para promos.
Pensado para venderse a bares y restaurantes con **abono mensual y sin costo de instalación**.

## Cómo funciona

| Quién | Dónde | Qué hace |
|---|---|---|
| Cliente | `/{local}/mesa/{n}` (QR o NFC en la mesa) | Ve la carta, arma el pedido (cada aclaración es su propia línea), lo manda, sigue el estado, llama al mozo y pide la cuenta eligiendo forma de pago, en cuántas partes dividir y propina. **Para pedir alcanza con el nombre.** WhatsApp/email son opcionales y las promos arrancan **apagadas**; se puede dar de baja desde la app. |
| Cocina | `/{local}/cocina` (tablet o TV) | Comandas de comida en 3 columnas, letra grande, bip con cada pedido nuevo, rojo pasados 20 min, pantalla siempre encendida. |
| Barra | `/{local}/barra` | Igual que cocina, pero con las categorías marcadas "va a barra" (bebidas, cafetería). Un pedido mixto se divide solo. |
| Mozo | `/{local}/mozo` (celular) | Llamados (con forma de pago, división y propina), platos listos, mapa de mesas. **Cobrar siempre pide confirmación**, avisa si hay comandas sin entregar y se puede **deshacer**. |
| Dueño | `/{local}/admin` | Cobrado del día por hora y por medio de pago, ticket promedio, lo más pedido · carta y agotados (se actualizan solos en los teléfonos) · mesas + QR · clientes con consentimiento y baja · ajustes (funciones activas, datos para la política de privacidad). |

**Roles:** `owner` (dueño: todo), `staff` (mozo: salón, barra y cobros), `kitchen` (cocina y barra). Cada uno ve solo sus pantallas; el mozo no ve teléfonos de clientes y la cocina no toca montos.

**Funciones por local:** desde *Ajustes* se puede vender solo "carta + mozo + cuenta" (sin pedidos a cocina) y/o apagar la base de clientes.

## Correrlo

```bash
npm install
npm run dev
```

Abrí `http://localhost:5173`. **Sin configurar nada arranca en modo demo**: los datos viven en el navegador y se sincronizan entre pestañas. Para una visita a un local: abrí la mesa en una pestaña y la cocina/salón en otra, y mostrás todo en vivo desde un solo teléfono. En el inicio hay un botón para reiniciar la demo.

Con `npm run dev` también lo podés abrir desde el celular en la misma red wifi (la IP que muestra la consola).

## Para mostrarla en una visita

- **Modo presentación** (`/demo/presentacion`, botón en el inicio): en una notebook o tablet ves a la izquierda el teléfono del cliente (mesa 4) y a la derecha la cocina y el salón, todo en vivo. El dueño pide desde el "teléfono" y ve la comanda llegar a la cocina con el bip.
- **Movimiento de ejemplo:** la demo arranca con un salón a media noche: 28 clientes en la base, ventas del día, comandas en cada columna (una atrasada en rojo), un pedido de cuenta con Mercado Pago y un llamado al mozo. La mesa 4 queda libre para pedir en vivo. Si la demo tiene más de 8 h, el movimiento se regenera solo.
- **Botones de demo** en la barra del staff: *+ Pedido de otra mesa* y *+ Llamado* simulan otras mesas, para mostrar el bip con un solo dispositivo.
- En el inicio: *Reiniciar con movimiento* o *Reiniciar vacía* (para arrancar de cero frente al dueño).

## Estética y fotos

La vista del cliente sigue el lenguaje de iOS: barras translúcidas, listas agrupadas, hojas que suben desde abajo, tipografía del sistema y modo oscuro automático. Los estilos están en `src/ios.css`. El color de cada local sale de `venues.color`.

Recorrido: **Inicio** (portada, recomendados, grilla de categorías) → **Panel de categoría** (cabecera con foto, selector de secciones como Cervezas / Vinos / Tragos, lista de platos) → **Detalle del plato** (foto o video grande, aclaración, cantidad).

Fotos y videos: ver **MEDIA.md**. `npm run media` lista qué falta y `npm run media -- --prompts` arma los prompts para Gemini.

## Build estático (sin servidor)

`VITE_HASH=1 npm run build` arma una versión con rutas `#/...` y caminos relativos: se sube tal cual a cualquier hosting (o se publica como página) sin configurar redirecciones. Las direcciones quedan como `…/index.html#/demo/presentacion`.

## Pasar a producción (Supabase)

1. Creá un proyecto en Supabase **plan Pro** (el gratuito se pausa a la semana sin uso y no tiene backups) y corré, en orden, `supabase/migrations/001_init.sql` y `002_seguridad.sql` en el SQL Editor (o con la CLI: `supabase db push`).
2. (Opcional) corré `supabase/seed.sql` para tener un local de ejemplo.
3. En *Authentication → Providers* desactivá el registro público. Creá los usuarios (dueño, mozos, cocina) en *Authentication → Users* y dales su rol con las líneas comentadas al final de `seed.sql`.
4. Copiá `.env.example` a `.env` con tu URL y anon key.
5. Deploy en Netlify: ya está `netlify.toml`. Cargá las mismas dos variables en *Site settings → Environment variables*.

**Seguridad** (`supabase/migrations/002_seguridad.sql`):
- Cada teléfono recibe su **propia sesión**; nunca se devuelve la sesión de otro aunque se escriba su número. Una sesión solo ve sus pedidos.
- El cliente no toca tablas: todo pasa por funciones (`open_session`, `save_contact`, `place_order`, `call_service`, `my_status`, `opt_out`) con **límites de frecuencia**, solo en locales activos. Los precios salen de la carta, los agotados se rechazan con aviso, y los reintentos no duplican pedidos.
- El staff tampoco edita pedidos "a mano": `set_order_status`, `close_table` (cobro atómico con tabla `payments`), `undo_payment` y `customer_opt_out` validan el rol y quedan en `audit_log`.
- Pruebas: `npm run test:db` corre 001 + 002 + seed y 17 pruebas de seguridad (`supabase/tests/seguridad.sql`) en un Postgres de prueba. GitHub Actions las corre en cada push (`.github/workflows/ci.yml`).

**Multi-local:** cada local nuevo es una fila en `venues` (con su `slug`), sus mesas y su carta. Un solo deploy sirve a todos los clientes.

## Estructura

```
src/
  lib/api.ts          interfaz única de datos (elige demo o Supabase según .env)
  lib/demoApi.ts      modo demo en el navegador
  lib/supabaseApi.ts  modo real + tiempo real
  lib/seed.ts         carta de ejemplo (La Esquina)
  pages/mesa/         vista del cliente (inicio, categoría, hojas, barra)
  components/Media    foto/video con respaldo automático
  ios.css             estética iOS del cliente
  pages/Mozo.tsx      panel del salón
  pages/Cocina.tsx    pantalla de cocina
  pages/Admin.tsx     panel del dueño
supabase/migrations/001_init.sql   tablas, permisos y funciones
```

## Legal

- La carta muestra "Cómo usamos tus datos" (Ley 25.326, art. 6) con la razón social y el contacto que el local carga en *Ajustes*.
- Cada promo lleva la leyenda de baja (art. 27). Se guarda fecha y texto exacto del consentimiento.
- `docs/contrato-modelo.md`: contrato de una página (soporte de mejor esfuerzo, Sazona como encargado del tratamiento, responsabilidad limitada) y lista de lo que no hay que prometer en la venta. **Revisarlo con un abogado.**

## Próximos pasos sugeridos

- Local demo en Supabase (con reinicio automático) para que el dueño pida desde su propio teléfono en la visita.
- Fotos de platos subidas a Supabase Storage (hoy se pega una URL).
- Cobro con link de Mercado Pago al pedir la cuenta.
- Envío masivo de promos por WhatsApp (API oficial de Meta) en vez del botón uno a uno.
- Alta de locales desde un panel tuyo (hoy es por SQL) y monitoreo de errores (Sentry).
- Juntar o mover mesas e impresión de comandas.

## Novedades v4 (segunda revisión)

- **Base de datos (`003_operacion.sql`)**: ciclo de mesa (ocupaciones), mesas sin confirmar limitadas a 2 pedidos, cobro con monto esperado y bloqueo contra cobros dobles, cobrar ≠ cerrar, liberar / incobrable, deshacer cobro con ventanas por rol, cierre de turno, jornada comercial con hora de corte, reporte de ventas, promos con código canjeable, límites por sesión, baja de promos definitiva, borrado de clientes, aumento masivo de precios, plan del local (solo plataforma), latidos de pantallas, panel interno. Pruebas: `npm run test:db` (seguridad, operación y concurrencia).
- **Salón**: mesas por confirmar, detalle de mesa (comandas, cargar pedido, cancelar con motivo, cobrar, liberar), cobro con código de promo, cierre de turno, agotados, aviso si la cocina no responde.
- **Cocina / barra**: comandas aunque la mesa ya pagó, resaltado de lo nuevo, volver un paso atrás, cancelar con motivo, agotados; el mozo puede manejar la barra si el dueño lo activa.
- **Dueño**: resumen por jornada / ayer / 7 / 30 días, cierres de caja, edición de platos en hoja con subida de foto, aumento masivo, promos con código, exportar y borrar clientes, marca (logo, portada, color), pausar pedidos, fotos ilustrativas, plan.
- **Venta**: precio y contacto en la vidriera (`src/lib/brand.ts`), `/folleto`, `/:slug/kit` (carteles de mesa imprimibles), `/santi` (panel interno), "Preparar para visita" y guion en `docs/guion-de-visita.md`.

## Novedades v5

- **Opciones de plato** (guarnición, punto de la carne, extras con precio, gustos): obligatorias u opcionales, con mínimo y máximo. El precio lo calcula el servidor (`line_price`), nunca el teléfono. Se cargan desde el panel en cada plato.
- **Carta en inglés y portugués**: selector ES/EN/PT en la carta (o automático según el idioma del teléfono). Textos de la app traducidos; cada plato se traduce desde el panel.
- **Platos en 3D y realidad aumentada**: `model_url` (GLB) por plato; el cliente lo gira con el dedo y lo ve sobre su mesa con la cámara (`<model-viewer>`, se baja solo al tocar "Ver en 3D"). Los 3 de la demo están en `public/media/demo/3d/` (generados con IA a partir de una foto, ~2 MB cada uno).
- **Happy hour**: días, horario, % y categorías; la carta muestra el precio tachado y el servidor lo aplica.
- **Pedidos para retirar** (`/:slug/retirar`): link para Instagram/WhatsApp o QR de vidriera; el cliente deja nombre y WhatsApp, recibe un código; el salón lo acepta con el tiempo de espera y recién ahí entra a cocina.
- **Mover y unir mesas**, **descuentos** (% o $, con motivo y tope para el mozo) y **cortesías** ("invita la casa").
- **Pago dividido**: partes iguales, por plato (cada plato a una persona o compartido) o mixto (efectivo + tarjeta…). El cierre de turno separa por medio. El cliente tiene la calculadora "¿cuánto pago yo?" por plato.
- **Pago desde el celular con Mercado Pago**: el monto se congela en la base (`create_payment_intent`), la Edge Function `mp-checkout` arma el pago con el token del local (que nunca llega al navegador) y `mp-webhook` lo confirma consultando a Mercado Pago. En la demo se simula aprobado.
- **Reseñas de Google**: después de pagar se pregunta cómo la pasó; 4-5 ★ → link a Google; 1-3 ★ → queda privado para el dueño (Resumen).
- **Comandera térmica**: impresión automática de cada comanda nueva en 80 o 58 mm y pre-cuenta del mozo (ver `docs/impresora-termica.md`).
- Migración `004_servicio.sql` + `supabase/tests/servicio.sql` (opciones, happy hour, descuentos, mover/unir, pago mixto, reseñas, retiro, pago online).

## Novedades v6

- **Reseñas con comentario**: el cliente elige las estrellas y puede dejar un comentario en todos los casos. Con 4-5 ★ el comentario se copia para pegarlo en Google; con 1-3 ★ queda privado. El dueño ve los comentarios y los "a mejorar" en Resumen.
- **Grabar el plato → 3D**: en el panel, cada plato tiene "Grabar el plato". El celular graba un video dando la vuelta, elige en el mismo teléfono las 4 vistas más nítidas y las sube; la Edge Function `modelo-3d` le pide el modelo a Meshy (Multi-Image to 3D), lo guarda en el Storage del local y lo pone en el plato (3 a 5 min). También acepta 1 a 4 fotos. Límite: 10 por local por día. Requiere el secreto `MESHY_API_KEY`. Migración `005_modelos_3d.sql` + `supabase/tests/modelos3d.sql`. En la demo se procesan las vistas de verdad, pero el modelo no se genera (necesita el servicio en la nube).
- **3D hecho por Sazona (incluido) o al instante (adicional)**: sin el adicional, "Grabar el plato" manda las 4 vistas a Sazona (`request_model`); en `/santi` aparecen los pedidos con las vistas para bajar, se sube el .glb y queda en el plato (`complete_model_request`) o se pide otro video. El adicional `modelos_3d` (lo prende Santi en `/santi`) habilita la generación al instante con Meshy.

## Marca Sazona

- Referencia: `docs/marca/referencia-marca-sazona.png`. Símbolo vectorial (recreación): `public/brand/sazona-simbolo.svg`, ícono `public/brand/sazona-icono.svg`, componente `src/components/SazonaLogo.tsx`.
- Colores: Verde Oliva `#1B2E1F`, Borgoña `#8B1E2B`, Crema `#F8F6EE`, Arena `#D4B996`. Tipografías: Playfair Display (títulos y logo), Montserrat (interfaz). Slogan: **Cociná. Organizá. Crecé.**
- Se usa en lo que es de Sazona (vidriera, folleto, kit, login del equipo, firma "Hecho con Sazona"). La carta de cada local usa la marca del local (`venues.theme`).

## Novedades v7 (CHE)

- **Cobro anticipado** (`venues.prepay`, Ajustes → Servicio): cada mesa tiene su QR/NFC → el cliente arma el pedido → "Confirmar y pagar".
  El pedido queda **por pagar** y **no llega a cocina ni barra** hasta que:
  - paga con **Mercado Pago** desde el celular (entra solo, ya pago), o
  - elige **efectivo / tarjeta**: le aparece al mozo en **"Por pagar"** (con bip). El mozo cobra y toca *Cobré* → entra a cocina pago.
    También puede tocar *A cocina, paga al final* (entra sin cobrar y se cobra con "Cobrar" de siempre) o *Cancelar*.
  - Se paga **lo de cada teléfono**, no la mesa entera: la mesa sigue abierta para pedir más (extras, otra ronda). Máximo 2 pedidos sin pagar por teléfono.
  - El botón **Cuenta** queda para efectivo, extras confirmados sin cobrar o lo que cargó el mozo.
- **Reseña al entregar**: cuando todo lo del teléfono está **pagado y entregado**, aparece "¿Cómo la pasaste?" (4-5 ★ → Google; 1-3 ★ → privado para el dueño).
- **Club de sellos** (`venues.club`, Ajustes → Club de sellos): nombre, meta (ej. 5), texto del premio y categorías que suman.
  - Cada unidad de esas categorías **suma un sello cuando se paga**. Después de la reseña, al que no es socio: *"¡Anotate YA y sumá este pedido!"* (nombre + WhatsApp; promos opcionales).
  - Con la meta cumplida, el socio toca la tarjeta del club → elige su premio → va al pedido a **$ 0** (el servidor valida y descuenta los sellos; si se cancela, vuelven).
  - El dueño ve los sellos en Clientes, los puede corregir y los exporta en la planilla.
- **Precio tachado** (oferta): campo "Precio anterior" en cada producto. **Destacado** ya existía ("Recomendado al inicio").
- **Estética por local** (`venues.theme`): `style: 'che'` = la app tal cual la página de CHE (`src/pages/mesa/CheApp.tsx` + `src/che-app.css`):
  pestañas Carta · Club · Pedido · Favoritos · El local, bienvenida con toldo, Mesa / Para llevar, buscador con filtros, carrusel automático, corazones,
  detalle a pantalla completa (picante con slider, extras, bebida para acompañar), seguimiento del pedido con barra, llamados flotantes y barra fucsia con la bolsa al medio.
  Salón, cocina, dueño y presentación también toman la piel fucsia. Promos, horarios, Instagram, filtros y datos del local salen de `theme` (ver `src/lib/seed.ts`).
  Un local sin `theme` sigue viendo la carta clásica iOS.
- Base: migración **`006_cobro_club.sql`** + pruebas **`supabase/tests/cobro_club.sql`** (`npm run test:db`: todo pasa).
- **`supabase/seed_che.sql`**: carga CHE en una base nueva (carta, opciones de picante y extras, club, promos y cobro anticipado).
- Fotos de CHE en `public/media/che/` (las de @chehotdogs, 300 px: **reemplazalas por fotos buenas** con el mismo nombre o subilas desde el panel).
- 3D: sigue igual ("Grabar el plato" en cada producto). La demo de CHE no trae modelos.

### Montar la demo de CHE en cuentas aparte (Supabase + GitHub + Vercel)

1. **Gmail nuevo** (ej. `sazona.demo@gmail.com`) y con ese mail: cuenta de **GitHub**, **Supabase** y **Vercel** (Vercel → "Continue with GitHub").
2. **Supabase** → New project. En SQL Editor corré en orden `supabase/migrations/001` … `006`, y después `supabase/seed_che.sql`.
   - Authentication → Providers: apagá el registro público. Users → crear `dueno@…`, `mozo@…`, `cocina@…` y correr las 3 líneas comentadas al final de `seed_che.sql`.
   - Storage: bucket público `media` (para fotos y 3D).
   - Ojo: el plan gratis **se pausa a los 7 días sin uso**. Antes de cada visita entrá al proyecto (o pasá a Pro cuando haya clientes).
3. **GitHub**: repo privado nuevo, subí esta carpeta (sin `node_modules` ni `.env`).
4. **Vercel** → Add New Project → elegí el repo → Environment Variables: `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (Supabase → Project Settings → API) → Deploy.
   `vercel.json` ya resuelve las rutas (`/che/mesa/4` etc.).
5. **QR por mesa**: `/che/kit` (como dueño) imprime los carteles con el QR de cada mesa; el NFC se graba con la misma URL (`https://tu-sitio.vercel.app/che/mesa/N`).
6. **Mercado Pago** (opcional para la demo): Ajustes → pegar Access Token y desplegar las Edge Functions `mp-checkout` y `mp-webhook`
   (`supabase functions deploy mp-checkout --no-verify-jwt`, ídem `mp-webhook`). Sin token, el cliente igual puede pagar en efectivo/tarjeta al mozo.

Con eso: el dueño pide desde **su** celular escaneando el QR, y la comanda aparece en la tablet de cocina y en el celular del mozo, en vivo.

## Instalación propia de un local

Cada cliente puede tener su propio servidor (su Supabase y su sitio) con la misma base de código.
Con la variable `VITE_VENUE_SLUG=<slug>` (por ejemplo `che`) el sitio queda como la app de ese local:
la portada es la del local, solo responde su slug y se ocultan la venta de Sazona, el folleto, la presentación y /santi.
Sin la variable, el sitio es la plataforma Sazona completa.
