import { ApiError, type Api, type OrderLineInput } from './api'
import type {
  MyStatus, Billing, CashClosing, Category, Customer, Feedback, ModelRequest, PaymentPart, PaymentMethod, MenuItem, Occupancy, Order, OrderItem, Payment, PlatformVenue,
  SalesReport, ServiceRequest, StaffRole, Station, Table, Venue,
} from './types'
import { seedCategories, seedItems, seedTables, seedVenue } from './seed'
import { buildSample, randomOrderLines } from './sample'
import { hhPct, normalizeArPhone } from './util'

/**
 * Modo demo: una "base" guardada en localStorage con las MISMAS reglas que las funciones de Supabase
 * (003_operacion.sql): ciclo de mesa, cobro con monto esperado, límites, roles, caja, promos.
 * Sincroniza entre pestañas del mismo navegador (BroadcastChannel): el modo presentación muestra todo en una pantalla.
 */
type Session = {
  id: string; token: string; venue_id: string; table_id: string; occupancy_id: string; name: string | null
  customer_id: string | null; can_opt_out: boolean; created_at: string; calls_window: string | null; calls_count: number; contacts_count: number
}
type PromoSend = { id: string; venue_id: string; customer_id: string | null; code: string; message: string; created_at: string; redeemed_at: string | null; redeemed_table: number | null }
export type DemoDB = {
  venues: Venue[]; tables: Table[]; categories: Category[]; items: MenuItem[]
  customers: Customer[]; sessions: Session[]; occupancies: Occupancy[]
  orders: (Order & { client_request_id?: string | null; created_by?: string | null })[]
  requests: (ServiceRequest & { session_id?: string | null })[]; payments: Payment[]
  closings: CashClosing[]; promos: PromoSend[]; heartbeats: Record<string, string>; billing: Billing
  feedback: (Feedback & { session_id: string })[]
  modelRequests?: ModelRequest[]
  audit: { at: string; action: string; detail: unknown }[]
  seededAt?: number
}

const KEY = 'sazona-demo-db-v7'
const ROLE_KEY = 'sazona-demo-rol'
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sazona-demo') : null
const listeners = new Set<() => void>()
channel?.addEventListener('message', () => listeners.forEach((l) => l()))
window.addEventListener('storage', (e) => { if (e.key === KEY) listeners.forEach((l) => l()) })

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
const now = () => new Date().toISOString()
const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 100))
const minsAgo = (iso: string) => (Date.now() - Date.parse(iso)) / 60000
const tableIds = (tables: Table[]) => Object.fromEntries(tables.map((t) => [t.number, t.id]))
const defaultBilling = (): Billing => ({ plan: 'completo', allowed_features: { orders: true, customers: true }, status: 'prueba',
  trial_ends_at: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), paid_until: null })
const empty = () => ({ customers: [], sessions: [], occupancies: [], orders: [], requests: [], payments: [], closings: [], promos: [], heartbeats: {}, audit: [], feedback: [] })

/** mode: 'movimiento' = salón a media noche; 'visita' = pocas mesas, para que el pedido del dueño se vea; 'vacia' = sin nada. */
export type DemoMode = 'movimiento' | 'visita' | 'vacia'
const fresh = (mode: DemoMode = 'movimiento'): DemoDB => {
  const base = { venues: [seedVenue], tables: seedTables, categories: seedCategories, items: seedItems }
  const sample = mode === 'vacia' ? {} : buildSample(seedVenue.id, tableIds(seedTables), seedItems, seedCategories, mode === 'visita')
  // opiniones de ejemplo (las bajas solo las ve el dueño)
  const fb = mode === 'vacia' ? [] : ([[5, null, 2, 3], [4, null, 7, 9], [2, 'Tardaron bastante con los dogs y nadie avisó.', 5, 20], [5, 'El Bariloche, un espectáculo. Volvemos seguro.', 9, 26], [3, 'Muy rico todo, pero faltaban servilletas en las mesas.', 11, 30]] as const)
    .map(([rating, comment, mesa, h], k) => ({ id: `fb-${k}`, venue_id: seedVenue.id, session_id: `fb-s-${k}`, table_number: mesa, rating, comment, created_at: new Date(Date.now() - h * 3600_000).toISOString() }))
  return { ...base, ...empty(), ...sample, feedback: fb, billing: defaultBilling(), seededAt: mode === 'vacia' ? undefined : Date.now() }
}

/** Si la demo tiene más de 8 h, el movimiento de ejemplo ya "venció": lo regeneramos y conservamos la carta. */
function refreshIfStale(db: DemoDB): DemoDB {
  if (!db.seededAt || Date.now() - db.seededAt < 8 * 3600_000) return db
  const next = { ...db, ...empty(), ...buildSample(seedVenue.id, tableIds(db.tables), db.items, db.categories, false), seededAt: Date.now() }
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* ignorar */ }
  return next
}

let memory: DemoDB | null = null
function load(): DemoDB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return refreshIfStale(JSON.parse(raw) as DemoDB)
  } catch { /* storage bloqueado: seguimos en memoria */ }
  return memory ?? (memory = fresh())
}
function save(db: DemoDB) {
  memory = db
  try { localStorage.setItem(KEY, JSON.stringify(db)) } catch {
    // sin lugar (fotos subidas muy pesadas): guardamos sin la auditoría vieja y reintentamos
    db.audit = db.audit.slice(-30)
    try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* sigue en memoria */ }
  }
  channel?.postMessage('changed')
  listeners.forEach((l) => l())
}

function audit(db: DemoDB, action: string, detail: unknown) { db.audit.push({ at: now(), action, detail }); db.audit = db.audit.slice(-300) }
const featuresOf = (v: Venue) => ({ orders: v.features?.orders ?? true, customers: v.features?.customers ?? true })
const stationOf = (db: DemoDB, item: MenuItem): Station => db.categories.find((c) => c.id === item.category_id)?.station ?? 'cocina'
const occOf = (db: DemoDB, id: string | null | undefined) => db.occupancies.find((o) => o.id === id)
const openOcc = (db: DemoDB, tableId: string) => db.occupancies.find((o) => o.table_id === tableId && !o.closed_at && (o.kind ?? 'mesa') === 'mesa')
const tableOfOcc = (db: DemoDB, o: Occupancy) => db.tables.find((t) => t.id === o.table_id)!
/** sigue las mesas unidas hasta la ocupación vigente */
const liveOcc = (db: DemoDB, id: string | null | undefined) => { let o = occOf(db, id); while (o?.merged_into) o = occOf(db, o.merged_into); return o }
const discountOf = (o: Occupancy | undefined, sub: number) => !o?.discount_kind ? 0 : o.discount_kind === 'percent' ? Math.round(sub * Math.min(o.discount_value ?? 0, 100) / 100) : Math.min(o.discount_value ?? 0, sub)
const subOf = (db: DemoDB, occId: string) => db.orders.filter((o) => o.occupancy_id === occId && !o.paid && o.status !== 'cancelado').reduce((x, o) => x + o.total, 0)
const orderTotal = (items: OrderItem[]) => items.reduce((x, i) => x + (i.comp ? 0 : i.price * i.qty), 0)
const businessDay = (iso: string, cutoff = 6) => new Date(Date.parse(iso) - cutoff * 3600_000 - 3 * 3600_000).toISOString().slice(0, 10)

function currentOcc(db: DemoDB, table: Table, via: 'qr' | 'mozo', confirm: boolean): Occupancy {
  let o = openOcc(db, table.id)
  if (!o) {
    o = { id: uid(), venue_id: table.venue_id, table_id: table.id, opened_at: now(), opened_via: via, confirmed_at: confirm ? now() : null, paid_at: null, closed_at: null, close_reason: null }
    db.occupancies.push(o)
  } else if (confirm && !o.confirmed_at) o.confirmed_at = now()
  return o
}
/** Sesión válida para actuar: local activo, mesa abierta y sin cobrar. */
function sessionFor(db: DemoDB, token: string) {
  const s = db.sessions.find((x) => x.token === token)
  const v = s && db.venues.find((x) => x.id === s.venue_id)
  const o = s && occOf(db, s.occupancy_id)
  if (!s || !v || v.active === false || minsAgo(s.created_at) > 12 * 60 || !o || o.closed_at || o.paid_at) return null
  return s
}
/** todos los pedidos de esta sesión están pagos y entregados (o la mesa se cobró y cerró) */
const doneOf = (db: DemoDB, sessionId: string, occ: Occupancy | undefined) => {
  const mine = db.orders.filter((o) => o.session_id === sessionId && o.status !== 'cancelado')
  if (!mine.length) return false
  return mine.every((o) => o.status === 'entregado' && (o.paid || !!occ?.paid_at))
}
function clubStatus(db: DemoDB, v: Venue | undefined, c: Customer | undefined, mine: Order[]): MyStatus['club'] {
  if (!v?.club?.enabled) return null
  const stamps = c?.stamps ?? 0
  return { member: !!c?.club_member, stamps, goal: v.club.goal, canRedeem: !!c?.club_member && stamps >= v.club.goal, earnedNow: stampsOf(db, mine) }
}
const batches = (os: { client_request_id?: string | null; id: string }[]) => new Set(os.map((o) => o.client_request_id ?? o.id)).size

function closeIfDone(db: DemoDB, occId: string | null | undefined) {
  const o = occOf(db, occId)
  if (!o || o.closed_at || !o.paid_at) return
  const mine = db.orders.filter((x) => x.occupancy_id === o.id)
  if (mine.some((x) => ['pendiente', 'preparando', 'listo'].includes(x.status))) return
  if (mine.some((x) => !x.paid && x.status !== 'cancelado')) return
  o.closed_at = now(); o.close_reason = 'cobrada'
}

/** Club de sellos: suma un sello por cada unidad de las categorías del club en pedidos pagos (una sola vez por pedido). */
function creditStamps(db: DemoDB, orders: Order[]) {
  for (const o of orders) {
    const od = o as Order
    if (!od.paid || od.stamps_credited || !od.customer_id || od.status === 'cancelado') continue
    const v = db.venues.find((x) => x.id === od.venue_id)
    const club = v?.club
    const c = db.customers.find((x) => x.id === od.customer_id)
    if (!club?.enabled || !c?.club_member) continue
    const n = od.items.filter((i) => !i.comp && club.category_ids.includes(db.items.find((m) => m.id === i.menu_item_id)?.category_id ?? '')).reduce((x, i) => x + i.qty, 0)
    c.stamps = (c.stamps ?? 0) + n
    od.stamps_credited = true
  }
}
/** sellos que suma un pedido (para mostrar "sumá X sellos") */
const stampsOf = (db: DemoDB, os: Order[]) => {
  const club = db.venues.find((v) => v.id === os[0]?.venue_id)?.club
  if (!club?.enabled) return 0
  return os.filter((o) => o.status !== 'cancelado').flatMap((o) => o.items)
    .filter((i) => !i.comp && club.category_ids.includes(db.items.find((m) => m.id === i.menu_item_id)?.category_id ?? '')).reduce((x, i) => x + i.qty, 0)
}
/** Cobro anticipado: cobra estos pedidos (no la mesa entera) y los manda a cocina. */
function chargeOrders(db: DemoDB, occ: Occupancy, os: Order[], method: PaymentMethod, by: string | null, intent: string | null) {
  const t = tableOfOcc(db, occ)
  const amount = os.reduce((x, o) => x + o.total, 0)
  const p: Payment = { id: uid(), venue_id: t.venue_id, table_id: t.id, table_number: t.number, occupancy_id: occ.id, order_ids: os.map((o) => o.id),
    subtotal: amount, discount: 0, amount, tip: 0, method, parts: [{ method, amount, label: 'Pedido' }], created_by: by, created_at: now(),
    voided_at: null, closing_id: null, business_day: businessDay(now()), promo_send_id: null, online_intent: intent }
  db.payments.push(p)
  releaseToKitchen(os, true)
  occ.confirmed_at ??= now()
  creditStamps(db, os)
  if (!db.orders.some((o) => o.occupancy_id === occ.id && o.status === 'por_pagar'))
    db.requests.forEach((r) => { if (r.occupancy_id === occ.id && r.type === 'cuenta' && r.status === 'abierto') { r.status = 'atendido'; r.attended_at = now() } })
  audit(db, 'cobro_anticipado', { payment: p.id, mesa: t.number, monto: amount, medio: method })
  return p.id
}
/** "por pagar" → cocina: entra ahora (la hora del pedido pasa a ser la de entrada a cocina, así no aparece atrasado). */
function releaseToKitchen(os: Order[], paid: boolean) {
  os.forEach((o) => { if (paid) o.paid = true; if (o.status === 'por_pagar') { o.status = 'pendiente'; o.created_at = now() } })
}

/** Inserta un pedido dividido por estación (cocina / barra), igual que insert_orders() de la base. */
function insertOrders(db: DemoDB, venueId: string, table: Table, occId: string, sessionId: string | null, name: string, customerId: string | null,
  lines: OrderLineInput[], note: string | null, reqId: string | null, source: 'qr' | 'mozo', by: string | null, opts: { prepay?: boolean; reward?: string } = {}) {
  if (!lines.length) throw new ApiError('PEDIDO_VACIO')
  if (lines.length > 30) throw new ApiError('LIMITE')
  if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 50)) throw new ApiError('PEDIDO_INVALIDO')
  const found = lines.map((l) => db.items.find((i) => i.id === l.menu_item_id && i.venue_id === venueId))
  const bad = found.map((m, k) => (!m || !m.available ? m?.name ?? lines[k].menu_item_id : null)).filter(Boolean)
  if (bad.length) throw new ApiError('AGOTADO', bad.join(', '))
  const venue = db.venues.find((v) => v.id === venueId)
  const items: OrderItem[] = lines.map((l, k) => {
    const m = found[k]!; const ids = l.options ?? []
    const all = (m.options ?? []).flatMap((g) => g.choices)
    if (ids.length > 20 || ids.some((id) => !all.some((c) => c.id === id))) throw new ApiError('OPCION_INVALIDA', m.name)
    const picked: { group: string; name: string; price: number }[] = []
    for (const g of m.options ?? []) {
      const sel = g.choices.filter((c) => ids.includes(c.id))
      if (sel.length < (g.min ?? 0) || sel.length > (g.max ?? 99)) throw new ApiError('OPCION_INVALIDA', `${m.name} (${g.name})`)
      sel.forEach((c) => picked.push({ group: g.name, name: c.name, price: c.price || 0 }))
    }
    const hh = hhPct(venue, m.category_id)
    const unit = Math.round(m.price * (1 - hh / 100)) + picked.reduce((x, c) => x + c.price, 0)
    // premio del club: solo si place_order lo validó (opts.reward = nombre del club)
    const reward = !!l.reward && !!opts.reward
    return { menu_item_id: l.menu_item_id, name: m.name, price: unit, base: m.price, hh, options: picked, qty: l.qty, note: l.note?.trim().slice(0, 200) || null,
      ...(reward ? { comp: true, comp_reason: `Premio ${opts.reward}` } : {}) }
  })
  const out: Order[] = []
  for (const st of ['cocina', 'barra'] as Station[]) {
    const mine = items.filter((l) => stationOf(db, db.items.find((i) => i.id === l.menu_item_id)!) === st)
    if (!mine.length) continue
    const o = { id: uid(), venue_id: venueId, table_id: table.id, table_number: table.number, occupancy_id: occId, customer_id: customerId,
      customer_name: name, session_id: sessionId, client_request_id: reqId, station: st, status: (opts.prepay ? 'por_pagar' : 'pendiente') as Order['status'], paid: false,
      note: note?.trim().slice(0, 300) || null, total: orderTotal(mine), items: mine, created_at: now(),
      source, created_by: by, cancel_reason: null }
    db.orders.push(o); out.push(o)
  }
  return out
}

// ───────── Herramientas solo de la demo ─────────
export function resetDemo(mode: DemoMode | boolean = 'movimiento') {
  save(fresh(mode === true ? 'movimiento' : mode === false ? 'vacia' : mode))
}
/** Rol con el que se ven los paneles en la demo (para mostrar qué ve el mozo o la cocina). */
export function demoRole(): StaffRole { try { return (localStorage.getItem(ROLE_KEY) as StaffRole) || 'owner' } catch { return 'owner' } }
export function setDemoRole(r: StaffRole) { try { localStorage.setItem(ROLE_KEY, r) } catch { /* ignorar */ } listeners.forEach((l) => l()) }
/** En la demo, el "usuario" del staff es el rol (sirve para "solo deshacer tus propios cobros"). */
const me = () => `demo-${demoRole()}`

/** Simula que otra mesa pide: reparte entre mesas libres (nunca la 4, que es la del dueño). */
export function simulateOrder(venueId: string) {
  const db = load()
  const tables = db.tables.filter((t) => t.venue_id === venueId && t.number !== 4 && (t.kind ?? 'mesa') === 'mesa')
  const free = tables.filter((t) => !openOcc(db, t.id))
  const pool = free.length ? free : tables.filter((t) => !openOcc(db, t.id)?.paid_at)
  const table = pool[Math.floor(Math.random() * pool.length)] ?? tables[0]
  const occ = currentOcc(db, table, 'qr', true)
  const c = db.customers[Math.floor(Math.random() * db.customers.length)]
  insertOrders(db, venueId, table, occ.id, null, c?.name ?? 'Cliente', c?.id ?? null,
    randomOrderLines(db.items.filter((i) => i.venue_id === venueId && i.available)), null, null, 'qr', null)
  save(db)
}
/** Simula un pedido para retirar de alguien que pidió por el link de Instagram. */
export function simulateTakeaway(venueId: string) {
  const db = load()
  const t = db.tables.find((x) => x.venue_id === venueId && x.kind === 'retiro')
  if (!t) return
  const names = ['Sofía', 'Mateo', 'Valen', 'Tomás', 'Abril', 'Bauti']
  const name = names[Math.floor(Math.random() * names.length)]
  const o: Occupancy = { id: uid(), venue_id: venueId, table_id: t.id, opened_at: now(), opened_via: 'qr', confirmed_at: null, paid_at: null, closed_at: null,
    close_reason: null, kind: 'retiro', pickup_name: name, pickup_phone: '5492235550' + Math.floor(100 + Math.random() * 899), pickup_code: String(Math.floor(100 + Math.random() * 899)) }
  db.occupancies.push(o)
  insertOrders(db, venueId, t, o.id, null, name, null, randomOrderLines(db.items.filter((i) => i.venue_id === venueId && i.available && !(i.options ?? []).some((g) => g.min > 0))), null, null, 'qr', null)
  save(db)
}
/** Simula que otra mesa llama al mozo o pide la cuenta. */
export function simulateCall(venueId: string) {
  const db = load()
  const eating = db.occupancies.filter((o) => o.venue_id === venueId && !o.closed_at && !o.paid_at
    && db.orders.some((x) => x.occupancy_id === o.id && x.status === 'entregado' && !x.paid)
    && (o.kind ?? 'mesa') === 'mesa' && db.tables.find((t) => t.id === o.table_id)?.number !== 4)
  const occ = eating[Math.floor(Math.random() * eating.length)]
  const t = occ ? db.tables.find((x) => x.id === occ.table_id)! : db.tables.filter((x) => x.number !== 4 && (x.kind ?? 'mesa') === 'mesa')[Math.floor(Math.random() * 11)]
  const o = occ ?? currentOcc(db, t, 'qr', true)
  const type = occ ? 'cuenta' : 'mozo'
  db.requests = db.requests.filter((r) => !(r.table_id === t.id && r.status === 'abierto' && r.type === type))
  db.requests.push({ id: uid(), venue_id: venueId, table_id: t.id, table_number: t.number, occupancy_id: o.id,
    customer_name: db.orders.find((x) => x.occupancy_id === o.id)?.customer_name ?? null,
    type, payment: type === 'cuenta' ? (['efectivo', 'tarjeta', 'mercadopago'] as const)[Math.floor(Math.random() * 3)] : null,
    split: type === 'cuenta' && Math.random() < 0.4 ? 2 + Math.floor(Math.random() * 3) : null,
    tip_percent: type === 'cuenta' ? [null, 10, 15][Math.floor(Math.random() * 3)] : null, status: 'abierto', created_at: now() })
  save(db)
}

function canMove(db: DemoDB, role: StaffRole, o: Order, to: Order['status']) {
  const v = db.venues.find((x) => x.id === o.venue_id)!
  const kitchenMoves = (o.status === 'pendiente' && (to === 'preparando' || to === 'listo')) || (o.status === 'preparando' && to === 'listo')
    || (o.status === 'listo' && to === 'preparando')
  if (role === 'owner') return true
  if (role === 'kitchen') return kitchenMoves
  return (o.status === 'listo' && to === 'entregado')
    || (o.station === 'barra' && v.staff_runs_bar !== false && (kitchenMoves || (['pendiente', 'preparando'].includes(o.status) && to === 'entregado')))
}
const demoJobs = new Map<string, number>()
async function shrinkToDataUrl(b: Blob, max: number) {
  const bmp = await createImageBitmap(b); const s = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8)
}
const needRole = (...roles: StaffRole[]) => { if (!roles.includes(demoRole())) throw new ApiError('SIN_PERMISO') }

/** Exportación cruda (para el botón "Exportar todo" en la demo). */
export function demoSnapshot() { return load() }

/** Cobro (igual que charge_occupancy): descuento, partes (pago mixto/dividido), promo. */
function chargeOcc(db: DemoDB, occ: Occupancy, method: PaymentMethod | null, force: boolean, expected: number | null, promoCode: string | null,
  parts: PaymentPart[] | null, by: string | null, tipOverride?: number, intent?: string) {
  const t = tableOfOcc(db, occ)
  const unpaid = db.orders.filter((o) => o.occupancy_id === occ.id && !o.paid)
  const pending = unpaid.filter((o) => ['pendiente', 'preparando', 'listo'].includes(o.status)).length
  if (pending && !force) throw new ApiError('PENDIENTES', String(pending))
  const os = unpaid.filter((o) => o.status !== 'cancelado')
  if (!os.length) throw new ApiError('SIN_CONSUMO')
  const sub = os.reduce((s, o) => s + o.total, 0)
  const disc = discountOf(occ, sub)
  const amount = sub - disc
  if (expected != null && expected !== amount) throw new ApiError('MONTO_CAMBIO', String(amount))
  const req = db.requests.filter((r) => r.occupancy_id === occ.id && r.type === 'cuenta' && r.status === 'abierto').pop()
  const tip = tipOverride ?? Math.round(amount * (req?.tip_percent ?? 0) / 100)
  let m: PaymentMethod | null = method ?? req?.payment ?? null
  if (parts?.length) {
    if (parts.some((p) => !(p.amount > 0) || !['efectivo', 'tarjeta', 'mercadopago'].includes(p.method))) throw new ApiError('PEDIDO_INVALIDO')
    const sum = parts.reduce((s, p) => s + p.amount, 0)
    if (Math.round(sum) !== Math.round(amount + tip)) throw new ApiError('PARTES_NO_SUMAN', String(amount + tip))
    const ms = [...new Set(parts.map((p) => p.method))]; m = ms.length === 1 ? ms[0] : null
  }
  let promo: PromoSend | undefined
  if (promoCode?.trim()) {
    promo = db.promos.find((p) => p.venue_id === t.venue_id && p.code === promoCode.trim().toUpperCase())
    if (!promo) throw new ApiError('CODIGO_INVALIDO')
    if (promo.redeemed_at) throw new ApiError('CODIGO_USADO')
  }
  const p: Payment = { id: uid(), venue_id: t.venue_id, table_id: t.id, table_number: t.number, occupancy_id: occ.id, order_ids: os.map((o) => o.id),
    subtotal: sub, discount: disc, amount, tip, method: m, parts: parts?.length ? parts : null, created_by: by, created_at: now(),
    voided_at: null, closing_id: null, business_day: businessDay(now()), promo_send_id: promo?.id ?? null, online_intent: intent ?? null }
  db.payments.push(p)
  if (promo) { promo.redeemed_at = now(); promo.redeemed_table = t.number }
  os.forEach((o) => { o.paid = true })
  releaseToKitchen(os, true)
  creditStamps(db, os)
  db.requests.forEach((r) => { if (r.occupancy_id === occ.id && r.status === 'abierto') { r.status = 'atendido'; r.attended_at = now() } })
  occ.paid_at = now(); occ.confirmed_at ??= now()
  closeIfDone(db, occ.id)
  audit(db, 'cobro', { payment: p.id, mesa: t.number, monto: amount, descuento: disc, partes: parts, forzado: pending > 0 })
  return p.id
}
const byMethod = (p: Payment): [string, number][] => p.parts?.length ? p.parts.map((x) => [x.method, x.amount]) : [[p.method ?? 'sin_metodo', p.amount + p.tip]]

export const demoApi: Api = {
  mode: 'demo',

  async listVenues() { return wait(load().venues.map((v) => ({ slug: v.slug, name: v.name }))) },
  async getVenue(slug) {
    const db = load()
    const venue = db.venues.find((v) => v.slug === slug)
    if (!venue) return wait(null)
    const by = <T extends { venue_id: string }>(xs: T[]) => xs.filter((x) => x.venue_id === venue.id)
    return wait({
      venue,
      tables: by(db.tables).filter((t) => !t.archived_at).sort((a, b) => a.number - b.number),
      categories: by(db.categories).sort((a, b) => a.position - b.position),
      items: by(db.items).sort((a, b) => a.position - b.position),
    })
  },

  // ───────── Cliente ─────────
  async openSession(venueId, tableId) {
    const db = load()
    const t = db.tables.find((x) => x.id === tableId && x.venue_id === venueId && !x.archived_at && (x.kind ?? 'mesa') === 'mesa')
    if (!t) throw new ApiError('MESA_INVALIDA')
    const occ = currentOcc(db, t, 'qr', false)
    if (db.sessions.filter((s) => s.occupancy_id === occ.id && minsAgo(s.created_at) < 10).length >= 40) throw new ApiError('LIMITE')
    const s: Session = { id: uid(), token: uid(), venue_id: venueId, table_id: tableId, occupancy_id: occ.id, name: null, customer_id: null,
      can_opt_out: false, created_at: now(), calls_window: null, calls_count: 0, contacts_count: 0 }
    db.sessions.push(s); db.sessions = db.sessions.slice(-500); save(db)
    return wait({ id: s.id, token: s.token })
  },

  async saveContact(token, d) {
    const db = load(); const s = db.sessions.find((x) => x.token === token && minsAgo(x.created_at) < 720)
    if (!s) throw new ApiError('SESION_INVALIDA')
    if (d.name.trim().length < 2) throw new ApiError('FALTA_NOMBRE')
    s.name = d.name.trim().slice(0, 60)
    const venue = db.venues.find((v) => v.id === s.venue_id)!
    const phone = normalizeArPhone(d.phone)
    if (d.phone?.trim() && !phone) throw new ApiError('TELEFONO_INVALIDO')
    if (!phone || !featuresOf(venue).customers) { save(db); return wait({ hasContact: false, optIn: false }) }
    if (s.contacts_count >= 3) throw new ApiError('LIMITE')
    s.contacts_count += 1
    let c = db.customers.find((x) => x.venue_id === s.venue_id && x.phone === phone)
    const existed = !!c
    if (c) {
      if (Date.now() - Date.parse(c.last_visit_at) > 4 * 3600_000) c.visits += 1
      c.last_visit_at = now()
      // una baja no se revierte desde un teléfono
      if (d.opt_in && !c.opt_in && !c.opt_out_at) { c.opt_in = true; c.consent_at = now() }
    } else {
      c = { id: uid(), venue_id: s.venue_id, name: s.name, phone, email: d.email?.trim() || null, opt_in: d.opt_in,
        consent_at: d.opt_in ? now() : null, opt_out_at: null, visits: 1, created_at: now(), last_visit_at: now() }
      db.customers.push(c)
    }
    s.customer_id = c.id
    s.can_opt_out = s.can_opt_out || !existed || (d.opt_in && c.opt_in)
    audit(db, 'contacto', { customer: c.id, opt_in: c.opt_in })
    save(db)
    return wait({ hasContact: true, optIn: c.opt_in && (!existed || d.opt_in) })
  },

  async optOut(token) {
    const db = load(); const s = db.sessions.find((x) => x.token === token)
    if (!s?.customer_id) throw new ApiError('SESION_INVALIDA')
    if (!s.can_opt_out) throw new ApiError('SIN_PERMISO')
    const c = db.customers.find((x) => x.id === s.customer_id)!
    c.opt_in = false; c.opt_out_at = now(); audit(db, 'baja_promos', { customer: c.id, via: 'app' }); save(db)
    await wait(null)
  },

  async createOrder(token, lines, note, reqId) {
    const db = load(); const s = sessionFor(db, token)
    if (!s) {
      const old = db.sessions.find((x) => x.token === token)
      const o = old && occOf(db, old.occupancy_id)
      throw new ApiError(o && (o.paid_at || o.closed_at) ? 'MESA_CERRADA' : 'SESION_INVALIDA')
    }
    const venue = db.venues.find((v) => v.id === s.venue_id)!
    if (!featuresOf(venue).orders) throw new ApiError('DESACTIVADO')
    if (venue.ordering_paused) throw new ApiError('PAUSADO')
    if (!s.name) throw new ApiError('FALTA_NOMBRE')
    const again = db.orders.filter((o) => o.session_id === s.id && o.client_request_id === reqId)
    if (again.length) return wait(again)
    const occ = occOf(db, s.occupancy_id)!
    const mine = db.orders.filter((o) => o.occupancy_id === occ.id && o.status !== 'cancelado')
    // con cobro anticipado nada entra a cocina sin pagar: no hace falta que un mozo confirme la mesa, pero se limitan los pedidos sin pagar
    const prepay = !!venue.prepay && (occ.kind ?? 'mesa') === 'mesa'
    if (prepay) { if (batches(mine.filter((o) => o.status === 'por_pagar' && o.session_id === s.id)) >= 2) throw new ApiError('POR_PAGAR') }
    else if (!occ.confirmed_at && batches(mine) >= (occ.kind === 'retiro' ? 1 : 2)) throw new ApiError('A_CONFIRMAR')
    if (batches(db.orders.filter((o) => o.occupancy_id === occ.id && minsAgo(o.created_at) < 2)) >= 6) throw new ApiError('LIMITE')
    // premio del club: una unidad de una categoría del club, si al socio le alcanzan los sellos
    const rewards = lines.filter((l) => l.reward)
    const club = venue.club
    const cust = db.customers.find((c) => c.id === s.customer_id)
    if (rewards.length) {
      if (!club?.enabled) throw new ApiError('DESACTIVADO')
      const item = db.items.find((i) => i.id === rewards[0].menu_item_id)
      if (rewards.length > 1 || rewards[0].qty !== 1 || !item || !club.category_ids.includes(item.category_id)) throw new ApiError('PREMIO_INVALIDO')
      if (!cust?.club_member || (cust.stamps ?? 0) < club.goal) throw new ApiError('SIN_SELLOS')
    }
    const table = tableOfOcc(db, occ)
    const out = insertOrders(db, s.venue_id, table, occ.id, s.id, s.name, s.customer_id, lines, note, reqId, 'qr', null,
      { prepay, reward: rewards.length ? club!.name : undefined })
    if (rewards.length && cust) { cust.stamps = (cust.stamps ?? 0) - club!.goal; cust.rewards_redeemed = (cust.rewards_redeemed ?? 0) + 1; audit(db, 'premio_club', { customer: cust.id }) }
    save(db)
    return wait(out)
  },

  async createRequest(token, type, o = {}) {
    const db = load(); const s = sessionFor(db, token)
    if (!s) throw new ApiError('SESION_INVALIDA')
    if (s.calls_window && minsAgo(s.calls_window) < 1) {
      if (s.calls_count >= 4) throw new ApiError('LIMITE')
      s.calls_count += 1
    } else { s.calls_window = now(); s.calls_count = 1 }
    const occ0 = occOf(db, s.occupancy_id)!
    if (occ0.kind === 'retiro') throw new ApiError('DESACTIVADO')
    const t = tableOfOcc(db, occ0)
    const venue = db.venues.find((v) => v.id === s.venue_id)!
    if (type === 'cuenta' && featuresOf(venue).orders && !db.orders.some((x) => x.occupancy_id === s.occupancy_id && !x.paid && x.status !== 'cancelado')) {
      save(db); throw new ApiError('SIN_CONSUMO')
    }
    const open = db.requests.find((r) => r.table_id === t.id && r.type === type && r.status === 'abierto')
    if (open) Object.assign(open, { session_id: s.id, payment: o.payment ?? open.payment, split: o.split ?? open.split, tip_percent: o.tip ?? open.tip_percent,
      created_at: minsAgo(open.created_at) > 0.5 ? now() : open.created_at })
    else db.requests.push({ id: uid(), venue_id: s.venue_id, table_id: t.id, table_number: t.number, occupancy_id: s.occupancy_id, customer_name: s.name,
      session_id: s.id, type, payment: o.payment ?? null, split: o.split ?? null, tip_percent: o.tip ?? null, status: 'abierto', created_at: now() })
    save(db); await wait(null)
  },

  async myStatus(token) {
    const db = load(); const s = db.sessions.find((x) => x.token === token && minsAgo(x.created_at) < 720)
    if (!s) return wait(null)
    const c = db.customers.find((x) => x.id === s.customer_id)
    const occ = liveOcc(db, s.occupancy_id)
    const v = db.venues.find((x) => x.id === s.venue_id)
    const sub = occ ? subOf(db, occ.id) : 0
    const disc = discountOf(occ, sub)
    return wait({
      closed: !occ || !!occ.closed_at, paid: !!occ?.paid_at, confirmed: !!occ?.confirmed_at,
      kind: occ?.kind ?? 'mesa', tableNumber: occ ? tableOfOcc(db, occ).number : undefined,
      pickup: occ?.kind === 'retiro' ? { code: occ.pickup_code ?? '', ready_at: occ.pickup_ready_at ?? null } : null,
      tableSubtotal: sub, discount: disc, feedbackDone: db.feedback.some((f) => f.session_id === s.id),
      onlinePayments: !!v?.online_payments && !!v?.mp_connected,
      name: s.name, hasContact: !!c, optIn: !!c?.opt_in && s.can_opt_out,
      orders: db.orders.filter((o) => o.session_id === s.id).sort((a, b) => b.created_at.localeCompare(a.created_at)),
      requests: db.requests.filter((r) => r.occupancy_id === occ?.id)
        .map(({ id, type, status, attended_at, created_at }) => ({ id, type, status, attended_at, created_at })),
      tableTotal: sub - disc,
      prepay: !!v?.prepay,
      done: doneOf(db, s.id, occ),
      club: clubStatus(db, v, c, db.orders.filter((o) => o.session_id === s.id)),
    })
  },

  async openTakeaway(venueId, name, phone) {
    const db = load(); const v = db.venues.find((x) => x.id === venueId)
    if (!v || v.active === false) throw new ApiError('MESA_INVALIDA')
    if (!v.takeaway_enabled || !featuresOf(v).orders) throw new ApiError('DESACTIVADO')
    if (v.ordering_paused) throw new ApiError('PAUSADO')
    if (name.trim().length < 2) throw new ApiError('FALTA_NOMBRE')
    const ph = normalizeArPhone(phone)
    if (!ph) throw new ApiError('TELEFONO_INVALIDO')
    const t = db.tables.find((x) => x.venue_id === venueId && x.kind === 'retiro')!
    if (db.occupancies.filter((o) => o.venue_id === venueId && o.kind === 'retiro' && !o.closed_at && !o.confirmed_at).length >= 15) throw new ApiError('LIMITE')
    let code = ''
    do { code = String(Math.floor(Math.random() * 1000)).padStart(3, '0') } while (db.occupancies.some((o) => o.kind === 'retiro' && !o.closed_at && o.pickup_code === code))
    const o: Occupancy = { id: uid(), venue_id: venueId, table_id: t.id, opened_at: now(), opened_via: 'qr', confirmed_at: null, paid_at: null, closed_at: null,
      close_reason: null, kind: 'retiro', pickup_name: name.trim().slice(0, 60), pickup_phone: ph, pickup_code: code }
    db.occupancies.push(o)
    const s: Session = { id: uid(), token: uid(), venue_id: venueId, table_id: t.id, occupancy_id: o.id, name: name.trim().slice(0, 60), customer_id: null,
      can_opt_out: false, created_at: now(), calls_window: null, calls_count: 0, contacts_count: 0 }
    db.sessions.push(s); save(db)
    return wait({ id: s.id, token: s.token, pickupCode: code })
  },

  async leaveFeedback(token, rating, comment) {
    const db = load(); const s = db.sessions.find((x) => x.token === token && minsAgo(x.created_at) < 1440)
    if (!s) throw new ApiError('SESION_INVALIDA')
    const o = liveOcc(db, s.occupancy_id)
    if (!o) throw new ApiError('TODAVIA_NO')
    if (!o.paid_at && !o.closed_at && !doneOf(db, s.id, o)) throw new ApiError('TODAVIA_NO')
    if (!(rating >= 1 && rating <= 5)) throw new ApiError('PEDIDO_INVALIDO')
    if (db.feedback.some((f) => f.session_id === s.id)) throw new ApiError('YA_ENVIADO')
    const v = db.venues.find((x) => x.id === s.venue_id)!
    db.feedback.unshift({ id: uid(), venue_id: v.id, session_id: s.id, table_number: tableOfOcc(db, o).number, rating, comment: comment.trim().slice(0, 600) || null, created_at: now() })
    save(db)
    return wait({ google: rating >= 4 ? v.google_review_url ?? null : null })
  },

  // En la demo el pago online se aprueba al instante (simula volver de Mercado Pago con el pago aprobado).
  async payOnline(token, tipPercent) {
    const db = load(); const s = sessionFor(db, token)
    if (!s) throw new ApiError('SESION_INVALIDA')
    const v = db.venues.find((x) => x.id === s.venue_id)!
    if (!v.online_payments || !v.mp_connected) throw new ApiError('DESACTIVADO')
    const occ = occOf(db, s.occupancy_id)!
    const sub = subOf(db, occ.id)
    if (sub <= 0) throw new ApiError('SIN_CONSUMO')
    const amount = sub - discountOf(occ, sub)
    const tip = Math.round(amount * Math.min(Math.max(tipPercent, 0), 30) / 100)
    chargeOcc(db, occ, 'mercadopago', true, amount, null, [{ method: 'mercadopago', amount: amount + tip, label: 'Online' }], null, tip, 'online-' + uid())
    save(db)
    return wait({ total: amount + tip, redirect: null })
  },

  async payMyOrders(token, method) {
    const db = load(); const s = sessionFor(db, token)
    if (!s) throw new ApiError('SESION_INVALIDA')
    const v = db.venues.find((x) => x.id === s.venue_id)!
    if (!v.prepay) throw new ApiError('DESACTIVADO')
    if (!['efectivo', 'tarjeta', 'mercadopago'].includes(method)) throw new ApiError('PEDIDO_INVALIDO')
    const occ = occOf(db, s.occupancy_id)!
    const mine = db.orders.filter((o) => o.session_id === s.id && o.status === 'por_pagar' && !o.paid)
    if (!mine.length) throw new ApiError('SIN_CONSUMO')
    const total = mine.reduce((x, o) => x + o.total, 0)
    if (method === 'mercadopago') {
      if (!v.online_payments || !v.mp_connected) throw new ApiError('DESACTIVADO')
      // demo: vuelve de Mercado Pago con el pago aprobado
      chargeOrders(db, occ, mine, 'mercadopago', null, 'online-' + uid())
      save(db); return wait({ total, redirect: null, waiting: false })
    }
    if (total === 0) { releaseToKitchen(mine, true); creditStamps(db, mine); save(db); return wait({ total, redirect: null, waiting: false }) }
    // efectivo o tarjeta: el mozo pasa a cobrar y lo confirma desde el salón
    const t = tableOfOcc(db, occ)
    const open = db.requests.find((r) => r.occupancy_id === occ.id && r.type === 'cuenta' && r.status === 'abierto')
    if (open) Object.assign(open, { payment: method, session_id: s.id, customer_name: s.name })
    else db.requests.push({ id: uid(), venue_id: s.venue_id, table_id: t.id, table_number: t.number, occupancy_id: occ.id, customer_name: s.name,
      session_id: s.id, type: 'cuenta', payment: method, split: null, tip_percent: null, status: 'abierto', created_at: now() })
    save(db); return wait({ total, redirect: null, waiting: true })
  },

  async joinClub(token) {
    const db = load(); const s = db.sessions.find((x) => x.token === token && minsAgo(x.created_at) < 1440)
    if (!s) throw new ApiError('SESION_INVALIDA')
    const v = db.venues.find((x) => x.id === s.venue_id)!
    if (!v.club?.enabled) throw new ApiError('DESACTIVADO')
    const c = db.customers.find((x) => x.id === s.customer_id)
    if (!c?.phone) throw new ApiError('FALTA_TELEFONO')
    if (!c.club_member) { c.club_member = true; c.club_joined_at = now(); c.stamps ??= 0 }
    // lo que ya pidió en esta visita suma (aunque se haya anotado después de pagar)
    const mine = db.orders.filter((o) => o.session_id === s.id)
    mine.forEach((o) => { o.customer_id ??= c.id })
    const before = c.stamps ?? 0
    creditStamps(db, mine.filter((o) => o.customer_id === c.id))
    audit(db, 'club_alta', { customer: c.id }); save(db)
    return wait({ stamps: c.stamps ?? 0, earned: (c.stamps ?? 0) - before })
  },

  // ───────── Staff (en la demo entra cualquiera; el rol se elige en el menú Demo) ─────────
  async staffSignIn() { await wait(null) },
  async staffSignOut() { await wait(null) },
  async staffRole() { return wait(demoRole()) },
  async listOrders(venueId) { return wait(load().orders.filter((o) => o.venue_id === venueId && minsAgo(o.created_at) < 36 * 60)) },
  async listOccupancies(venueId) { return wait(load().occupancies.filter((o) => o.venue_id === venueId && !o.closed_at)) },

  async staffPlaceOrder(tableId, lines, note, reqId) {
    needRole('owner', 'staff')
    const db = load(); const t = db.tables.find((x) => x.id === tableId)!
    const again = db.orders.filter((o) => o.table_id === tableId && o.created_by === me() && o.client_request_id === reqId)
    if (again.length) return wait(again)
    const occ = currentOcc(db, t, 'mozo', true)
    if (occ.paid_at) occ.paid_at = null
    const out = insertOrders(db, t.venue_id, t, occ.id, null, 'Mozo', null, lines, note, reqId, 'mozo', me())
    save(db); return wait(out)
  },
  async confirmTable(tableId) {
    needRole('owner', 'staff')
    const db = load(); const o = openOcc(db, tableId); if (o && !o.confirmed_at) o.confirmed_at = now(); save(db); await wait(null)
  },
  async confirmPrepay(orderId, method) {
    needRole('owner', 'staff')
    const db = load(); const o = db.orders.find((x) => x.id === orderId)
    if (!o) throw new ApiError('NO_EXISTE')
    if (o.status !== 'por_pagar') throw new ApiError('YA_CONFIRMADO')
    // el pedido completo: la parte de cocina y la de barra viajan juntas
    const batch = db.orders.filter((x) => x.status === 'por_pagar' && x.occupancy_id === o.occupancy_id
      && (o.client_request_id ? x.client_request_id === o.client_request_id && x.session_id === o.session_id : x.id === o.id))
    const occ = occOf(db, o.occupancy_id)!
    if (method) chargeOrders(db, occ, batch, method, me(), null)
    else {
      releaseToKitchen(batch, false); occ.confirmed_at ??= now()
      if (!db.orders.some((x) => x.occupancy_id === occ.id && x.status === 'por_pagar'))
        db.requests.forEach((r) => { if (r.occupancy_id === occ.id && r.type === 'cuenta' && r.status === 'abierto') { r.status = 'atendido'; r.attended_at = now() } })
      audit(db, 'pedido_confirmado_sin_cobrar', { mesa: o.table_number, pedidos: batch.map((x) => x.id) })
    }
    save(db); await wait(null)
  },
  async setOrderStatus(id, status) {
    const db = load(); const o = db.orders.find((x) => x.id === id)
    if (!o) throw new ApiError('NO_EXISTE')
    if (status === 'cancelado') throw new ApiError('FALTA_MOTIVO')
    if (o.status === 'por_pagar') throw new ApiError('POR_PAGAR')
    if (!canMove(db, demoRole(), o, status)) throw new ApiError('SIN_PERMISO')
    audit(db, 'estado_pedido', { order: id, de: o.status, a: status }); o.status = status
    if (demoRole() !== 'kitchen') { const occ = occOf(db, o.occupancy_id); if (occ && !occ.confirmed_at) occ.confirmed_at = now() }
    if (status === 'entregado') closeIfDone(db, o.occupancy_id)
    save(db); await wait(null)
  },
  async cancelOrder(id, reason) {
    if (reason.trim().length < 3) throw new ApiError('FALTA_MOTIVO')
    const db = load(); const o = db.orders.find((x) => x.id === id)
    if (!o) throw new ApiError('NO_EXISTE')
    if (o.paid) throw new ApiError('YA_COBRADO')
    const r = demoRole()
    const ok = r === 'owner' || (r === 'kitchen' && ['pendiente', 'preparando', 'listo'].includes(o.status)) || (r === 'staff' && ['por_pagar', 'pendiente', 'preparando'].includes(o.status))
    if (!ok) throw new ApiError('SIN_PERMISO')
    o.status = 'cancelado'; o.cancel_reason = reason.trim().slice(0, 200)
    // si el pedido traía el premio del club, los sellos vuelven
    const v = db.venues.find((x) => x.id === o.venue_id); const c = db.customers.find((x) => x.id === o.customer_id)
    if (v?.club && c && o.items.some((i) => i.comp && i.comp_reason?.startsWith('Premio'))) { c.stamps = (c.stamps ?? 0) + v.club.goal; c.rewards_redeemed = Math.max(0, (c.rewards_redeemed ?? 1) - 1) }
    closeIfDone(db, o.occupancy_id)
    audit(db, 'cancelado', { order: id, mesa: o.table_number, motivo: reason, total: o.total }); save(db); await wait(null)
  },
  async setItemAvailable(id, available) {
    const db = load(); const m = db.items.find((x) => x.id === id)
    if (!m) throw new ApiError('NO_EXISTE')
    m.available = available; audit(db, 'disponible', { item: id, nombre: m.name, disponible: available }); save(db); await wait(null)
  },
  async listRequests(venueId) { return wait(load().requests.filter((r) => r.venue_id === venueId && r.status === 'abierto')) },
  async resolveRequest(id) {
    needRole('owner', 'staff')
    const db = load(); const r = db.requests.find((x) => x.id === id)
    if (r) { r.status = 'atendido'; r.attended_at = now(); const o = occOf(db, r.occupancy_id); if (o && !o.confirmed_at) o.confirmed_at = now() }
    save(db); await wait(null)
  },
  async closeTable(tableId, method, force, expected, promoCode, parts) {
    needRole('owner', 'staff')
    const db = load()
    const occ = openOcc(db, tableId)
    if (!occ) throw new ApiError('SIN_CONSUMO')
    const id = chargeOcc(db, occ, method, force, expected, promoCode ?? null, parts ?? null, me())
    save(db); return wait(id)
  },
  async closeTakeaway(occId, method, force, expected, parts) {
    needRole('owner', 'staff')
    const db = load(); const occ = db.occupancies.find((o) => o.id === occId && o.kind === 'retiro' && !o.closed_at)
    if (!occ) throw new ApiError('NO_EXISTE')
    const id = chargeOcc(db, occ, method, force, expected, null, parts ?? null, me())
    save(db); return wait(id)
  },
  async acceptTakeaway(occId, minutes) {
    needRole('owner', 'staff')
    const db = load(); const o = db.occupancies.find((x) => x.id === occId && x.kind === 'retiro')
    if (!o) throw new ApiError('NO_EXISTE')
    o.confirmed_at ??= now(); o.pickup_ready_at = new Date(Date.now() + Math.min(Math.max(minutes, 5), 120) * 60000).toISOString()
    save(db); await wait(null)
  },
  async releaseTakeaway(occId, reason) {
    needRole('owner', 'staff')
    if (reason.trim().length < 3) throw new ApiError('FALTA_MOTIVO')
    const db = load(); const o = db.occupancies.find((x) => x.id === occId && x.kind === 'retiro' && !x.closed_at)
    if (!o) return wait(undefined)
    db.orders.forEach((x) => { if (x.occupancy_id === o.id && !x.paid && ['pendiente', 'preparando', 'listo'].includes(x.status)) { x.status = 'cancelado'; x.cancel_reason = reason.trim() } })
    o.closed_at = now(); o.close_reason = o.paid_at ? 'cobrada' : 'liberada'
    audit(db, 'retiro_liberado', { codigo: o.pickup_code, motivo: reason }); save(db); await wait(null)
  },
  async setDiscount(occId, kind, value, reason) {
    needRole('owner', 'staff')
    const db = load(); const o = db.occupancies.find((x) => x.id === occId && !x.closed_at && !x.paid_at)
    if (!o) throw new ApiError('NO_EXISTE')
    if (!kind) { o.discount_kind = null; o.discount_value = null; o.discount_reason = null; save(db); return wait(undefined) }
    if (!(value > 0)) throw new ApiError('PEDIDO_INVALIDO')
    if (reason.trim().length < 3) throw new ApiError('FALTA_MOTIVO')
    const v = db.venues.find((x) => x.id === o.venue_id)!
    const max = v.staff_max_discount ?? 15
    const sub = subOf(db, o.id)
    if (demoRole() !== 'owner' && ((kind === 'percent' && value > max) || (kind === 'amount' && sub > 0 && value * 100 / sub > max))) throw new ApiError('TOPE_DESCUENTO', String(max))
    if (kind === 'percent' && value > 100) throw new ApiError('PEDIDO_INVALIDO')
    o.discount_kind = kind; o.discount_value = value; o.discount_reason = reason.trim().slice(0, 200)
    audit(db, 'descuento', { ocupacion: o.id, kind, value, reason }); save(db); await wait(null)
  },
  async compItem(orderId, index, reason) {
    needRole('owner', 'staff')
    if (reason.trim().length < 3) throw new ApiError('FALTA_MOTIVO')
    const db = load(); const o = db.orders.find((x) => x.id === orderId)
    if (!o) throw new ApiError('NO_EXISTE')
    if (o.paid) throw new ApiError('YA_COBRADO')
    const it = o.items[index]; if (!it) throw new ApiError('NO_EXISTE')
    it.comp = true; it.comp_reason = reason.trim().slice(0, 120); o.total = orderTotal(o.items)
    audit(db, 'cortesia', { order: o.id, plato: it.name, motivo: reason }); save(db); await wait(null)
  },
  async moveTable(fromId, toId) {
    needRole('owner', 'staff')
    const db = load(); const a = db.tables.find((t) => t.id === fromId); const b = db.tables.find((t) => t.id === toId)
    if (!a || !b || (b.kind ?? 'mesa') !== 'mesa') throw new ApiError('MESA_INVALIDA')
    const o = openOcc(db, a.id); if (!o) throw new ApiError('SIN_CONSUMO')
    if (openOcc(db, b.id)) throw new ApiError('MESA_OCUPADA')
    o.table_id = b.id; o.confirmed_at ??= now()
    db.orders.forEach((x) => { if (x.occupancy_id === o.id) { x.table_id = b.id; x.table_number = b.number } })
    db.requests.forEach((x) => { if (x.occupancy_id === o.id) { x.table_id = b.id; x.table_number = b.number } })
    db.sessions.forEach((x) => { if (x.occupancy_id === o.id) x.table_id = b.id })
    audit(db, 'mesa_movida', { de: a.number, a: b.number }); save(db); await wait(null)
  },
  async mergeTables(fromId, intoId) {
    needRole('owner', 'staff')
    const db = load(); const a = db.tables.find((t) => t.id === fromId); const b = db.tables.find((t) => t.id === intoId)
    if (!a || !b || a.id === b.id) throw new ApiError('MESA_INVALIDA')
    const oa = openOcc(db, a.id); const ob = openOcc(db, b.id)
    if (!oa) throw new ApiError('SIN_CONSUMO')
    if (!ob) return demoApi.moveTable(fromId, intoId)
    if (oa.paid_at || ob.paid_at) throw new ApiError('YA_COBRADO')
    db.orders.forEach((x) => { if (x.occupancy_id === oa.id) { x.occupancy_id = ob.id; x.table_id = b.id; x.table_number = b.number } })
    db.requests.forEach((x) => { if (x.occupancy_id === oa.id && x.status === 'abierto') { x.occupancy_id = ob.id; x.table_id = b.id; x.table_number = b.number } })
    db.sessions.forEach((x) => { if (x.occupancy_id === oa.id) { x.occupancy_id = ob.id; x.table_id = b.id } })
    ob.confirmed_at ??= now()
    oa.closed_at = now(); oa.close_reason = 'unida'; oa.merged_into = ob.id
    audit(db, 'mesas_unidas', { de: a.number, a: b.number }); save(db); await wait(null)
  },
  async releaseTable(tableId, reason, note) {
    needRole('owner', 'staff')
    const db = load(); const occ = openOcc(db, tableId)
    if (!occ) return wait(undefined)
    if (reason === 'liberada' && db.orders.some((o) => o.occupancy_id === occ.id && !o.paid && o.status !== 'cancelado')) throw new ApiError('TIENE_CONSUMO')
    occ.closed_at = now(); occ.close_reason = occ.paid_at ? 'cobrada' : reason
    db.requests.forEach((r) => { if (r.occupancy_id === occ.id && r.status === 'abierto') { r.status = 'atendido'; r.attended_at = now() } })
    audit(db, 'mesa_' + reason, { mesa: db.tables.find((t) => t.id === tableId)?.number, nota: note }); save(db); await wait(null)
  },
  async undoPayment(id) {
    const db = load(); const p = db.payments.find((x) => x.id === id && !x.voided_at)
    if (!p) throw new ApiError('NO_EXISTE')
    const r = demoRole()
    if (!((r === 'owner' && minsAgo(p.created_at) < 60) || (r === 'staff' && p.created_by === me() && minsAgo(p.created_at) < 15))) throw new ApiError('SIN_PERMISO')
    if (p.closing_id) throw new ApiError('CAJA_CERRADA')
    if (p.online_intent) throw new ApiError('PAGO_ONLINE')
    const occ = occOf(db, p.occupancy_id)
    if (occ && (occ.kind ?? 'mesa') === 'mesa' && db.occupancies.some((o) => o.table_id === p.table_id && (o.kind ?? 'mesa') === 'mesa' && o.opened_at > occ.opened_at)) throw new ApiError('MESA_REABIERTA')
    p.voided_at = now()
    db.orders.forEach((o) => { if (p.order_ids.includes(o.id)) o.paid = false })
    const promo = db.promos.find((x) => x.id === p.promo_send_id); if (promo) { promo.redeemed_at = null; promo.redeemed_table = null }
    if (occ) { occ.paid_at = null; occ.closed_at = null; occ.close_reason = null }
    audit(db, 'cobro_deshecho', { payment: p.id, mesa: p.table_number }); save(db); await wait(null)
  },
  async listPayments(venueId) {
    return wait(load().payments.filter((p) => p.venue_id === venueId && minsAgo(p.created_at) < 36 * 60).sort((a, b) => b.created_at.localeCompare(a.created_at)))
  },
  async closeShift(venueId, declared, note) {
    needRole('owner', 'staff')
    const db = load(); const ps = db.payments.filter((p) => p.venue_id === venueId && !p.closing_id && !p.voided_at)
    const sum = (m: string) => ps.flatMap(byMethod).filter(([k]) => k === m).reduce((s, [, v]) => s + v, 0)
    const c: CashClosing = { id: uid(), venue_id: venueId, business_day: businessDay(now()), closed_at: now(), note,
      expected: { efectivo: sum('efectivo'), tarjeta: sum('tarjeta'), mercadopago: sum('mercadopago'), sin_metodo: sum('sin_metodo'),
        propinas: ps.reduce((s, p) => s + p.tip, 0), descuentos: ps.reduce((s, p) => s + (p.discount ?? 0), 0), mesas: ps.length }, declared }
    db.closings.unshift(c); ps.forEach((p) => { p.closing_id = c.id })
    audit(db, 'cierre_caja', { closing: c.id }); save(db); return wait(c.id)
  },
  async listClosings(venueId) { return wait(load().closings.filter((c) => c.venue_id === venueId).slice(0, 30)) },
  async checkPromo(venueId, code) {
    const db = load(); const p = db.promos.find((x) => x.venue_id === venueId && x.code === code.trim().toUpperCase())
    if (!p) throw new ApiError('CODIGO_INVALIDO')
    return wait({ code: p.code, name: db.customers.find((c) => c.id === p.customer_id)?.name ?? 'Cliente', message: p.message, used: !!p.redeemed_at })
  },
  async heartbeat(_v, screen) { const db = load(); db.heartbeats[screen] = now(); memory = db; try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* */ } },
  async listHeartbeats() { const db = load(); return wait(Object.entries(db.heartbeats).map(([screen, last_seen]) => ({ screen: screen as 'cocina', last_seen }))) },

  // ───────── Dueño ─────────
  async listCustomers(venueId) {
    if (demoRole() !== 'owner') return wait([])
    return wait(load().customers.filter((c) => c.venue_id === venueId).sort((a, b) => b.last_visit_at.localeCompare(a.last_visit_at)))
  },
  async customerOptOut(id) {
    needRole('owner')
    const db = load(); const c = db.customers.find((x) => x.id === id)
    if (c) { c.opt_in = false; c.opt_out_at = now(); audit(db, 'baja_promos', { customer: id, via: 'local' }) }
    save(db); await wait(null)
  },
  async setStamps(id, stamps) {
    needRole('owner')
    if (!(Number.isInteger(stamps) && stamps >= 0 && stamps <= 999)) throw new ApiError('PEDIDO_INVALIDO')
    const db = load(); const c = db.customers.find((x) => x.id === id)
    if (!c) throw new ApiError('NO_EXISTE')
    audit(db, 'sellos', { customer: id, de: c.stamps ?? 0, a: stamps }); c.stamps = stamps; c.club_member = true; c.club_joined_at ??= now()
    save(db); await wait(null)
  },
  async customerDelete(id) {
    needRole('owner')
    const db = load(); db.customers = db.customers.filter((c) => c.id !== id)
    db.orders.forEach((o) => { if (o.customer_id === id) o.customer_id = null })
    audit(db, 'cliente_borrado', { customer: id }); save(db); await wait(null)
  },
  async preparePromo(customerId, message) {
    needRole('owner')
    const db = load(); const c = db.customers.find((x) => x.id === customerId)
    if (!c?.opt_in || !c.phone) throw new ApiError('SIN_CONSENTIMIENTO')
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    let code = ''
    do { code = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('') } while (db.promos.some((p) => p.code === code))
    db.promos.push({ id: uid(), venue_id: c.venue_id, customer_id: c.id, code, message, created_at: now(), redeemed_at: null, redeemed_table: null })
    save(db); return wait({ code, phone: c.phone })
  },
  async salesReport(venueId, from, to) {
    needRole('owner')
    const db = load()
    const inRange = (iso: string) => { const d = businessDay(iso); return d >= from && d <= to }
    const ps = db.payments.filter((p) => p.venue_id === venueId && !p.voided_at && inRange(p.created_at))
    const days = new Map<string, { day: string; cobrado: number; propinas: number; mesas: number }>()
    ps.forEach((p) => { const d = businessDay(p.created_at); const x = days.get(d) ?? { day: d, cobrado: 0, propinas: 0, mesas: 0 }
      x.cobrado += p.amount; x.propinas += p.tip; x.mesas += 1; days.set(d, x) })
    const by_method: Record<string, number> = {}
    ps.flatMap(byMethod).forEach(([k, v]) => { by_method[k] = (by_method[k] ?? 0) + v })
    const os = db.orders.filter((o) => o.venue_id === venueId && inRange(o.created_at))
    const cancelled = os.filter((o) => o.status === 'cancelado')
    const top = new Map<string, number>()
    os.filter((o) => o.status !== 'cancelado').forEach((o) => o.items.forEach((i) => top.set(i.name, (top.get(i.name) ?? 0) + i.qty)))
    const resp = db.requests.filter((r) => r.venue_id === venueId && r.attended_at && inRange(r.created_at))
    const incob = db.occupancies.filter((o) => o.venue_id === venueId && o.close_reason === 'incobrable' && o.closed_at && inRange(o.closed_at))
    const promos = db.promos.filter((p) => p.venue_id === venueId && inRange(p.created_at))
    const r: SalesReport = {
      days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), by_method,
      cancelled: { count: cancelled.length, total: cancelled.reduce((s, o) => s + o.total, 0) },
      incobrable: db.orders.filter((o) => incob.some((x) => x.id === o.occupancy_id) && !o.paid && o.status !== 'cancelado').reduce((s, o) => s + o.total, 0),
      avg_response_s: resp.length ? Math.round(resp.reduce((s, x) => s + (Date.parse(x.attended_at!) - Date.parse(x.created_at)) / 1000, 0) / resp.length) : null,
      promos: { enviadas: promos.length, canjeadas: promos.filter((p) => p.redeemed_at).length },
      top: [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, qty]) => ({ name, qty })),
      discounts: ps.reduce((s, p) => s + (p.discount ?? 0), 0),
      comps: os.filter((o) => o.status !== 'cancelado').flatMap((o) => o.items).filter((i) => i.comp).reduce((s, i) => s + i.price * i.qty, 0),
      takeaway: (() => { const x = ps.filter((p) => occOf(db, p.occupancy_id)?.kind === 'retiro'); return { count: x.length, total: x.reduce((s, p) => s + p.amount, 0) } })(),
      online: ps.filter((p) => p.online_intent).reduce((s, p) => s + p.amount + p.tip, 0),
      rating: (() => { const f = db.feedback.filter((x) => x.venue_id === venueId && inRange(x.created_at)); return { count: f.length, avg: f.length ? Math.round(f.reduce((s, x) => s + x.rating, 0) / f.length * 10) / 10 : null } })(),
    }
    return wait(r)
  },
  async getBilling() { return wait(load().billing ?? defaultBilling()) },
  async listFeedback(venueId) { needRole('owner'); return wait(load().feedback.filter((f) => f.venue_id === venueId).slice(0, 100)) },
  async setMpToken(venueId, token) {
    needRole('owner')
    const db = load(); const v = db.venues.find((x) => x.id === venueId)!
    v.mp_connected = !!token.trim(); audit(db, 'mp_token', { cargado: !!token.trim() }); save(db); await wait(null)
  },
  // En la demo el video se procesa de verdad en el teléfono (se sacan las 4 vistas), pero el modelo 3D lo genera
  // un servicio en la nube que solo corre en la versión real: acá se muestra el avance y se avisa.
  async start3d(_venueId, _itemId, frames) {
    needRole('owner')
    if (!load().billing.allowed_features.modelos_3d) throw new ApiError('NO_INCLUIDO')
    if (!frames.length || frames.length > 4) throw new ApiError('PEDIDO_INVALIDO')
    const id = uid(); demoJobs.set(id, Date.now()); return wait({ jobId: id })
  },
  async job3d(jobId) {
    const t0 = demoJobs.get(jobId); if (!t0) throw new ApiError('NO_EXISTE')
    const p = Math.min(100, Math.round((Date.now() - t0) / 120))
    return wait(p < 100 ? { status: 'procesando' as const, progress: p } : { status: 'demo' as const, progress: 100 })
  },
  async requestModel(venueId, itemId, frames, note) {
    needRole('owner')
    if (!frames.length || frames.length > 4) throw new ApiError('PEDIDO_INVALIDO')
    // en la demo las vistas quedan en el navegador como data URL (chicas: 480 px)
    const urls = await Promise.all(frames.map((b) => shrinkToDataUrl(b, 480)))
    const db = load(); db.modelRequests ??= []
    db.modelRequests.forEach((r) => { if (r.item_id === itemId && r.status === 'pendiente') { r.status = 'rechazado'; r.reply = 'Reemplazado por un video nuevo' } })
    const r: ModelRequest = { id: uid(), venue_id: venueId, item_id: itemId, frame_urls: urls, note: note.trim() || null, status: 'pendiente', created_at: now() }
    db.modelRequests.unshift(r); db.modelRequests = db.modelRequests.slice(0, 30); save(db)
    return wait(r.id)
  },
  async listModelRequests(venueId) { return wait((load().modelRequests ?? []).filter((r) => r.venue_id === venueId)) },
  async platformModelRequests() {
    const db = load()
    return wait((db.modelRequests ?? []).filter((r) => r.status === 'pendiente').map((r) => ({ ...r,
      venue: db.venues.find((v) => v.id === r.venue_id)?.name, item: db.items.find((i) => i.id === r.item_id)?.name })))
  },
  async completeModelRequest(req, glb, reply) {
    const db = load(); const r = (db.modelRequests ?? []).find((x) => x.id === req.id)
    if (!r) throw new ApiError('NO_EXISTE')
    if (glb) {
      const url = await new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = () => rej(new ApiError('RED')); f.readAsDataURL(glb) })
      const it = db.items.find((i) => i.id === r.item_id); if (it) it.model_url = url
      r.status = 'listo'; r.result_url = url.slice(0, 40)
    } else r.status = 'rechazado'
    r.reply = reply || null; save(db); await wait(null)
  },
  async setAddon(_venueId, key, value) {
    const db = load(); db.billing.allowed_features = { ...db.billing.allowed_features, [key]: value }; save(db); await wait(null)
  },
  async uploadFile(_venueId, _name, file) {
    return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new ApiError('RED')); r.readAsDataURL(file) })
  },
  async setFeature(venueId, key, value) {
    needRole('owner')
    const db = load(); const v = db.venues.find((x) => x.id === venueId)!
    if (value && !db.billing.allowed_features[key]) throw new ApiError('NO_INCLUIDO')
    v.features = { ...featuresOf(v), [key]: value }; audit(db, 'funcion', { [key]: value }); save(db); await wait(null)
  },
  async saveVenue({ id, ...v }) {
    needRole('owner')
    const allowed = ['name', 'tagline', 'color', 'logo_url', 'cover_image_url', 'legal_name', 'privacy_contact', 'address',
      'ordering_paused', 'photos_illustrative', 'staff_runs_bar', 'timezone', 'day_cutoff',
      'languages', 'happy_hour', 'google_review_url', 'takeaway_enabled', 'online_payments', 'staff_max_discount', 'prepay', 'club', 'theme']
    const db = load(); const ex = db.venues.find((x) => x.id === id)
    if (ex) Object.assign(ex, Object.fromEntries(Object.entries(v).filter(([k]) => allowed.includes(k))))
    save(db); await wait(null)
  },
  async saveItem({ fallback_image_url: _f, ...item }) {
    needRole('owner')
    if (item.price != null && Number(item.price) <= 0) throw new ApiError('PRECIO_INVALIDO')
    if (item.compare_at_price != null && item.price != null && Number(item.compare_at_price) <= Number(item.price)) item.compare_at_price = null
    const db = load()
    const existing = item.id ? db.items.find((x) => x.id === item.id) : undefined
    if (existing) {
      if (item.price != null && item.price !== existing.price) audit(db, 'precio', { item: existing.id, nombre: existing.name, de: existing.price, a: item.price })
      Object.assign(existing, item)
    } else db.items.push({ id: uid(), name: '', price: 0, available: true, position: db.items.length, description: '', tags: [], image_url: null, ...item } as MenuItem)
    save(db); await wait(null)
  },
  async deleteItem(id) { needRole('owner'); const db = load(); db.items = db.items.filter((x) => x.id !== id); save(db); await wait(null) },
  async bulkPrice(venueId, percent, categoryId, round) {
    needRole('owner')
    if (!(percent > -50 && percent <= 200)) throw new ApiError('PEDIDO_INVALIDO')
    const db = load(); const r = round || 1; let n = 0
    db.items.forEach((i) => { if (i.venue_id === venueId && (!categoryId || i.category_id === categoryId)) {
      i.price = Math.max(r, Math.round(i.price * (1 + percent / 100) / r) * r); n++ } })
    audit(db, 'aumento_masivo', { porcentaje: percent, categoria: categoryId, platos: n }); save(db); return wait(n)
  },
  async saveCategory(cat) {
    needRole('owner')
    const db = load()
    const existing = cat.id ? db.categories.find((x) => x.id === cat.id) : undefined
    if (existing) Object.assign(existing, cat)
    else db.categories.push({ id: uid(), position: db.categories.length + 1, station: 'cocina', ...cat } as Category)
    save(db); await wait(null)
  },
  async addTable(venueId, number) {
    needRole('owner')
    const db = load()
    const t: Table = { id: uid(), venue_id: venueId, number, label: null }
    db.tables.push(t); save(db)
    return wait(t)
  },
  // En la demo la foto queda guardada en el navegador (como data URL, ya achicada a WebP).
  async uploadImage(_venueId, _name, full) {
    return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new ApiError('RED')); r.readAsDataURL(full) })
  },

  async platformOverview() {
    const db = load()
    return wait(db.venues.map((v): PlatformVenue => ({
      id: v.id, slug: v.slug, name: v.name, active: v.active !== false, plan: db.billing.plan, status: db.billing.status,
      trial_ends_at: db.billing.trial_ends_at ?? null, paid_until: db.billing.paid_until ?? null,
      last_order: db.orders.filter((o) => o.venue_id === v.id).map((o) => o.created_at).sort().pop() ?? null,
      orders_7d: db.orders.filter((o) => o.venue_id === v.id && minsAgo(o.created_at) < 7 * 1440).length,
      cobrado_7d: db.payments.filter((p) => p.venue_id === v.id && !p.voided_at && minsAgo(p.created_at) < 7 * 1440).reduce((s, p) => s + p.amount, 0),
      contactos: db.customers.filter((c) => c.venue_id === v.id).length,
      promos_canjeadas_30d: db.promos.filter((p) => p.venue_id === v.id && p.redeemed_at && minsAgo(p.redeemed_at) < 30 * 1440).length,
      cocina_visto: db.heartbeats.cocina ?? null, addons: { modelos_3d: !!db.billing.allowed_features.modelos_3d },
    })))
  },

  subscribe(_venueId, onChange) {
    listeners.add(onChange)
    return () => { listeners.delete(onChange) }
  },
}
