import type { Category, MenuItem, OptionGroup, Table, Venue } from './types'

/**
 * Local de la demo: CHE HOT DOGS (Viedma). Carta, fotos y estética tomadas de @chehotdogs.
 * Las fotos están en /public/media/che/ (cada una con su versión liviana "-sm"). Para cambiarlas,
 * guardá el archivo nuevo con el mismo nombre. Precios de ejemplo: se ajustan con la carta real.
 */
const M = `${(import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'}media/che`
const img = (n: string | null) => (n ? `${M}/${n}.webp` : null)

const V = 'v-demo'

export const seedVenue: Venue = {
  id: V,
  slug: 'che',
  name: 'CHE HOT DOGS',
  tagline: 'Cute pero con calle · Viedma',
  color: '#e2357b',
  currency: 'ARS',
  logo_url: null,
  cover_image_url: img('local'),
  cover_video_url: null,
  features: { orders: true, customers: true },
  legal_name: 'CHE HOT DOGS (local de ejemplo)',
  privacy_contact: 'Instagram @chehotdogs',
  address: 'Av. Villarino 882, Local 3, Viedma',
  languages: ['es'],
  happy_hour: null,
  google_review_url: 'https://search.google.com/local/writereview?placeid=EJEMPLO',
  takeaway_enabled: true,
  online_payments: true,
  mp_connected: true,
  staff_max_discount: 15,
  prepay: true,
  club: { enabled: true, name: 'CHE Club', goal: 5, reward: 'El próximo CHE lo invita la casa', category_ids: ['c-dogs'] },
  theme: {
    style: 'che',
    accent: '#4b5a2a',
    background: '#fbf7f8',
    display_font: 'Allura',
    body_font: 'Poppins',
    place_title: 'Costanera de Viedma',
    place_subtitle: 'Street food & antojos · Cute pero con calle',
    hours: 'Todos los días · de 12 a 00 hs',
    instagram: 'chehotdogs',
    perks: [{ title: 'Pet friendly', text: 'Venís con tu perro y lo atendemos también.', action: 'agua' }],
    splash: true,
    filters: [
      { label: 'Novedades', tags: ['Nuevo', 'Muy pronto'] },
      { label: 'Veggie', tags: ['Veggie'] },
      { label: 'Para compartir', tags: ['Para compartir', 'Para dos'] },
      { label: 'Los más pedidos', tags: ['Favorito', 'El más pedido'] },
    ],
    promos: [
      { id: 'p-bariloche', kicker: 'Nuevo', title: 'De la cordillera a la Costanera', text: 'Llegó el CHE Bariloche: roquefort, nueces y alioli patagónico.', image_url: img('bariloche'), item_id: 'i-dogs-che-bariloche', gradient: 'linear-gradient(120deg,#e2357b,#f46c9f)', active: true },
      { id: 'p-mango', kicker: 'Nuevo', title: 'CHE Pink Mango', text: 'Mango, frutilla y yogur. Fruta real, sabor real.', image_url: img('mango'), item_id: 'i-bebidas-che-pink-mango', gradient: 'linear-gradient(120deg,#f39b3d,#f46c9f)', active: true },
      { id: 'p-dos', kicker: 'Oferta', title: 'Con vos sí comparto', text: '2 CHE, tequeños y 2 bebidas para compartir.', image_url: img('stack'), item_id: 'i-combos-antojo-para-dos', gradient: 'linear-gradient(120deg,#2b2023,#6b3550)', active: true },
      { id: 'p-paris', kicker: 'Muy pronto', title: 'Se viene el CHE París', text: 'Crema de verdeo, papitas noisette y queso gratinado.', image_url: null, item_id: null, gradient: 'linear-gradient(120deg,#4b5a2a,#7c8c4a)', active: true },
    ],
  },
}

export const seedTables: Table[] = [
  ...Array.from({ length: 12 }, (_, i): Table => ({ id: `t-${i + 1}`, venue_id: V, number: i + 1, label: null, kind: 'mesa' })),
  // mesa virtual de los pedidos para retirar
  { id: 't-retiro', venue_id: V, number: 0, label: 'Para retirar', kind: 'retiro' },
]

const cat = (slug: string, name: string, position: number, description: string, image: string, station: Category['station'] = 'cocina'): Category => ({
  id: `c-${slug}`, venue_id: V, slug, name, position, description, station, image_url: img(image), video_url: null,
})

export const seedCategories: Category[] = [
  cat('dogs', 'Dogs', 1, 'Pan brioche de manteca y salsitas de elaboración propia.', 'stack'),
  cat('antojos', 'Antojos', 2, 'Para picar, compartir o darte un gusto.', 'nachos'),
  cat('bebidas', 'Bebidas', 3, 'Licuados, shakes y la bebida del mes.', 'mango', 'barra'),
  cat('combos', 'Para dos', 4, 'Combos para compartir.', 'stack'),
]

/** El id sale del nombre: "CHE Americano" → i-dogs-che-americano */
export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

type Row = { name: string; sub?: string; price: number; desc: string; img: string | null; tags?: string[]; featured?: boolean; was?: number; available?: boolean }

const menu: Record<string, Row[]> = {
  dogs: [
    { name: 'CHE Clásico', sub: 'El de siempre', price: 6500, img: 'stack', desc: 'Salchicha en nuestro pan brioche de manteca con las salsitas de elaboración propia. Simple, como tiene que ser.' },
    { name: 'CHE Americano', sub: 'Cheddar y panceta', price: 11500, img: 'americano', tags: ['Favorito'], featured: true, desc: 'Salchicha a la parrilla, cheddar cremoso y panceta ahumada bien crocante, en nuestro pan brioche de manteca.' },
    { name: 'CHE Tijuana', sub: 'Sabor mexicano', price: 11500, img: 'tijuana', tags: ['El más pedido'], featured: true, desc: 'El sabor de México en un CHE. El más vendido de la semana desde que abrimos.' },
    { name: 'CHE Chicago', sub: 'Inspirado en Chicago', price: 11500, img: 'chicago', desc: 'Un clásico de la ciudad del viento con nuestro toque. Pedilo con la limonada de arándanos del mes.' },
    { name: 'CHE Bariloche', sub: 'Roquefort y nueces', price: 12900, img: 'bariloche', tags: ['Nuevo'], featured: true, desc: 'Salchicha alemana en pan brioche calentito, roquefort intenso, nueces crocantes, rúcula fresca, cebollitas moradas encurtidas y alioli patagónico. Con chips crocantes de batata.' },
    { name: 'CHE Veggie', sub: 'Palta y salsa César', price: 11000, img: 'veggie', tags: ['Veggie'], desc: 'Pan de manteca calentito, salchicha veggie, quesito gratinado y ensaladita fresca de vegetales y palta con salsa César. Arriba, lluvia de batatitas crocantes.' },
    { name: 'CHE París', sub: 'Muy pronto', price: 12500, img: null, tags: ['Muy pronto'], available: false, desc: 'Crema de verdeo, papitas noisette y queso gratinado. Muy pronto en nuestra carta.' },
  ],
  antojos: [
    { name: 'Nachos CHE', sub: 'Cheddar y guacamole', price: 9500, img: 'nachos', tags: ['Para compartir'], desc: 'Primero el crunch. Después el cheddar fundido, el pomodoro de la casa y el toque fresco del guacamole.' },
    { name: 'Tequeños x6', sub: 'Tártara y guasacaca', price: 8500, img: null, tags: ['Para compartir'], desc: '6 tequeños de queso con salsa tártara y guasacaca. Hay cosas que no se comparten; los tequeños, con vos sí.' },
    { name: 'Waffles londinenses', sub: 'Almendras y frutillas', price: 9900, img: 'waffles', desc: 'Waffles de almendras con frutillas, chocolate y esas combinaciones que dan ganas de probar de a dos.' },
    { name: 'CHE Frutillas', sub: 'Chocolate y Oreo', price: 8900, img: 'frutillas', desc: 'Frutillas con nuestro chocolate que traemos de Bariloche y lluvia de Oreo.' },
  ],
  bebidas: [
    { name: 'CHE Pink Mango', sub: 'Mango, frutilla, yogur', price: 6900, was: 7900, img: 'mango', tags: ['Nuevo'], desc: 'Mango, frutilla y yogur en una combinación cremosa y fresca. Fruta real, sabor real, mucho verano.' },
    { name: 'CHE Teddy', sub: 'Banana y Oreo', price: 7500, img: 'teddy', featured: true, desc: 'Banana, Oreo, leche, dulce de leche y crema. Bien cremoso, con nuestro osito como toque final.' },
    { name: 'Licuado de frutilla', sub: 'Para el Tijuana', price: 5900, img: 'licuado', desc: 'El compañero ideal del CHE Tijuana.' },
    { name: 'Limonada de arándanos', sub: 'Bebida del mes', price: 5500, img: 'chicago', tags: ['Bebida del mes'], desc: 'Ella es la bebida del mes, pero puede quedarse. Probala y contanos: ¿la dejamos en la carta?' },
  ],
  combos: [
    { name: 'Antojo para dos', sub: '2 CHE + tequeños + 2 bebidas', price: 34000, was: 39800, img: 'stack', tags: ['Para dos'], featured: true, desc: '2 CHE a elección, tequeños x6 y 2 bebidas. Elegí tu favorito; el otro se lo pedís a quien venga con vos.' },
  ],
}

const ch = (id: string, name: string, price = 0) => ({ id, name, price })
const grp = (id: string, name: string, min: number, max: number, choices: ReturnType<typeof ch>[]): OptionGroup => ({ id, name, min, max, choices })
const picante = () => grp('picante', 'Picante', 1, 1, [ch('sin', 'Sin picante'), ch('suave', 'Suave'), ch('media', 'Media'), ch('picante', 'Picante'), ch('fuego', 'Fuego')])
const extras = () => grp('extras', 'Extras', 0, 3, [ch('panceta', 'Panceta crocante', 1500), ch('viena', 'Salchicha Viena ahumada', 1800), ch('batata', 'Chips de batata', 2500)])
const dogChoice = (id: string, name: string) => grp(id, name, 1, 1, ['Clásico', 'Americano', 'Tijuana', 'Chicago', 'Veggie'].map((x) => ch(slugify(x), `CHE ${x}`)))
const drinkChoice = (id: string, name: string) => grp(id, name, 1, 1, ['Licuado de frutilla', 'Limonada de arándanos', 'CHE Pink Mango'].map((x) => ch(slugify(x), x)))

/** Al agregar un CHE siempre se ofrecen picante y extras (suma ticket). */
const OPTIONS: Record<string, OptionGroup[]> = {
  'Nachos CHE': [grp('extras', 'Extras', 0, 2, [ch('panceta', 'Extra panceta', 1500), ch('viena', 'Salchicha Viena ahumada sin piel', 1800)])],
  'Antojo para dos': [dogChoice('che1', 'Tu CHE'), dogChoice('che2', 'El CHE de quien viene con vos'), drinkChoice('beb1', 'Bebida 1'), drinkChoice('beb2', 'Bebida 2')],
}

export const seedItems: MenuItem[] = Object.entries(menu).flatMap(([catSlug, rows]) =>
  rows.map((r) => ({
    id: `i-${catSlug}-${slugify(r.name)}`,
    venue_id: V,
    category_id: `c-${catSlug}`,
    section: null,
    name: r.name,
    subtitle: r.sub ?? null,
    price: r.price,
    compare_at_price: r.was ?? null,
    description: r.desc,
    tags: r.tags ?? [],
    featured: !!r.featured,
    available: r.available ?? true,
    position: 0,
    image_url: img(r.img),
    options: catSlug === 'dogs' ? [picante(), extras()] : OPTIONS[r.name] ?? [],
    model_url: null,
    video_url: null,
  })),
).map((m, i) => ({ ...m, position: i }))
