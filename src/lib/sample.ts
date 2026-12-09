import type { Category, Customer, MenuItem, Occupancy, Order, OrderItem, Payment, ServiceRequest, Station } from './types'

/**
 * Movimiento de ejemplo para la demo: un salón "a media noche" con clientes, ventas del día,
 * comandas en cocina y un par de llamados. Así, cuando se lo mostrás al dueño, los paneles
 * ya cuentan una historia. La mesa 4 queda libre a propósito: es la que usás para pedir en vivo.
 * visita=true: pocas mesas en curso, para que el pedido del dueño se vea arriba de todo en la cocina.
 * Los números son de ejemplo (no prometen resultados): solo ~1 de cada 5 clientes acepta promos.
 */
const FIRST = ['Lucía', 'Martín', 'Sofía', 'Juan', 'Valentina', 'Mateo', 'Camila', 'Nicolás', 'Florencia', 'Tomás',
  'Agustina', 'Facundo', 'Julieta', 'Santiago', 'Micaela', 'Lautaro', 'Carolina', 'Joaquín', 'Paula', 'Federico',
  'Belén', 'Ignacio', 'Rocío', 'Gonzalo', 'Antonella', 'Diego', 'Milagros', 'Franco']
const LAST = ['García', 'Fernández', 'López', 'Martínez', 'Gómez', 'Díaz', 'Pérez', 'Romero', 'Sosa', 'Álvarez', 'Ruiz', 'Benítez']

// Generador con semilla: la demo sale igual cada vez que se reinicia.
function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
}

type Pending = { table: number; mins: number; status: Order['status']; picks: [string, number, string?][]; note?: string }

export function buildSample(venueId: string, tableIds: Record<number, string>, items: MenuItem[], categories: Category[], visita = false) {
  const stationOf = (id: string): Station => {
    const it = items.find((i) => i.id === id); return categories.find((c) => c.id === it?.category_id)?.station ?? 'cocina'
  }
  /** Como place_order: un pedido mixto se divide en cocina y barra. */
  const split = (base: Omit<Order, 'id' | 'station' | 'items' | 'total'>, id: string, lines: OrderItem[]): Order[] =>
    (['cocina', 'barra'] as Station[]).flatMap((st) => {
      const mine = lines.filter((l) => stationOf(l.menu_item_id) === st)
      return mine.length ? [{ ...base, id: `${id}-${st}`, station: st, items: mine, total: mine.reduce((x, l) => x + l.price * l.qty, 0) }] : []
    })
  const r = rng(42)
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const t = (minsAgo: number) => new Date(Date.now() - minsAgo * 60000).toISOString()
  const byName = (n: string) => items.find((i) => i.name === n)!
  const line = (name: string, qty: number, note?: string): OrderItem => {
    const i = byName(name); return { menu_item_id: i.id, name: i.name, price: i.price, qty, note: note ?? null }
  }

  // Clientes: algunos volvieron; ~1 de cada 5 acepta promos (realista: no prometemos más).
  const customers: Customer[] = Array.from({ length: 28 }, (_, k) => {
    const name = `${FIRST[k % FIRST.length]} ${pick(LAST)}`
    const days = k < 6 ? 0 : 1 + Math.floor(r() * 40)
    return {
      id: `cu-${k}`, venue_id: venueId, name,
      phone: `549292${String(4000000 + Math.floor(r() * 5999999))}`,
      email: r() < 0.4 ? `${name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}${k}@gmail.com` : null,
      opt_in: r() < 0.24, visits: 1 + Math.floor(r() * 4), consent_at: null, opt_out_at: null,
      // club de sellos: la mitad son socios; a uno le alcanza para el premio
      club_member: k % 2 === 0, club_joined_at: k % 2 === 0 ? t(days * 1440 + 900) : null, stamps: k % 2 === 0 ? (k === 0 ? 5 : Math.floor(r() * 5)) : 0, rewards_redeemed: k % 6 === 0 ? 1 : 0,
      created_at: t(days ? days * 1440 + 600 : 60 + k * 40), last_visit_at: t(k < 9 ? 30 + k * 25 : days * 1440 + 200),
    }
  })

  // Ventas ya cobradas en las últimas horas (alimentan "Ventas", "Ticket promedio" y "Lo más pedido").
  const popular = ['CHE Tijuana', 'CHE Americano', 'CHE Pink Mango', 'CHE Bariloche', 'Nachos CHE', 'CHE Teddy', 'CHE Clásico',
    'Licuado de frutilla', 'CHE Chicago', 'Tequeños x6', 'CHE Veggie', 'Limonada de arándanos', 'Waffles londinenses', 'CHE Frutillas']
  const orders: Order[] = []
  const payments: Payment[] = []
  const occupancies: Occupancy[] = []
  const closedOcc = (id: string, tn: number, at: string): Occupancy => ({ id, venue_id: venueId, table_id: tableIds[tn], opened_at: at,
    opened_via: 'qr', confirmed_at: at, paid_at: at, closed_at: at, close_reason: 'cobrada' })
  for (let k = 0; k < 19; k++) {
    const lines: OrderItem[] = []
    const n = 2 + Math.floor(r() * 2)
    for (let j = 0; j < n; j++) {
      // sesgo hacia los primeros de la lista para que el ranking se vea natural
      const name = popular[Math.floor(Math.pow(r(), 1.7) * popular.length)]
      const ex = lines.find((l) => l.name === name)
      if (ex) ex.qty += 1; else lines.push(line(name, 1 + (r() < 0.3 ? 1 : 0)))
    }
    const c = customers[k % 9]
    const tn = pick([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12])
    occupancies.push(closedOcc(`oc-${k}`, tn, t(25 + k * 14)))
    const done = split({ venue_id: venueId, table_id: tableIds[tn], table_number: tn, customer_id: c.id, customer_name: c.name,
      occupancy_id: `oc-${k}`, source: 'qr', status: 'entregado', paid: true, note: null, created_at: t(70 + k * 14) }, `so-${k}`, lines)
    orders.push(...done)
    const amount = done.reduce((x, o) => x + o.total, 0)
    payments.push({ id: `pay-${k}`, venue_id: venueId, table_id: tableIds[tn], table_number: tn, order_ids: done.map((o) => o.id),
      amount, tip: Math.round(amount * pick([0, 0, 0.1, 0.1, 0.15])), method: pick(['efectivo', 'tarjeta', 'mercadopago', 'mercadopago'] as const),
      created_by: 'demo', created_at: t(25 + k * 14), voided_at: null, occupancy_id: `oc-${k}`, closing_id: null })
  }

  // Días anteriores (para "Ayer", "7 días" y "Mes" del panel del dueño): de 21 a 1 h, más movimiento el fin de semana.
  const today = new Date()
  for (let d = 1; d <= 29; d++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - d, 21, 0)
    const weekend = [5, 6].includes(day.getDay())
    const n = (weekend ? 22 : 10) + Math.floor(r() * 10)
    for (let k = 0; k < n; k++) {
      const at = new Date(day.getTime() + Math.floor(r() * 270) * 60000).toISOString()
      const lines = [line(popular[Math.floor(Math.pow(r(), 1.6) * popular.length)], 1 + (r() < 0.4 ? 1 : 0)),
        line(popular[Math.floor(r() * popular.length)], 1)]
      const tn = pick([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12])
      const id = `h${d}-${k}`
      const os = split({ venue_id: venueId, table_id: tableIds[tn], table_number: tn, customer_id: null, customer_name: 'Cliente',
        occupancy_id: id, source: r() < 0.25 ? 'mozo' : 'qr', status: 'entregado', paid: true, note: null, created_at: at }, id, lines)
      orders.push(...os)
      occupancies.push(closedOcc(id, tn, at))
      const amount = os.reduce((x, o) => x + o.total, 0)
      payments.push({ id: `pay-${id}`, venue_id: venueId, table_id: tableIds[tn], table_number: tn, order_ids: os.map((o) => o.id), amount,
        tip: Math.round(amount * pick([0, 0, 0.1, 0.1, 0.15])), method: pick(['efectivo', 'tarjeta', 'mercadopago', 'mercadopago'] as const),
        created_by: 'demo', created_at: at, voided_at: null, occupancy_id: id, closing_id: `cl-${d}` })
    }
  }

  // Lo que está pasando ahora: una comanda en cada etapa, una atrasada (se ve en rojo) y mesas comiendo.
  const live: Pending[] = [
    { table: 2, mins: 3, status: 'pendiente', picks: [['CHE Americano', 2, 'uno sin panceta'], ['Nachos CHE', 1], ['Licuado de frutilla', 2]] },
    { table: 7, mins: 1, status: 'pendiente', picks: [['CHE Tijuana', 1, 'picante: fuego'], ['CHE Pink Mango', 3]], note: 'Somos 3, traer servilletas' },
    { table: 9, mins: 24, status: 'preparando', picks: [['CHE Bariloche', 1], ['CHE Veggie', 1], ['CHE Teddy', 1]] },
    { table: 5, mins: 11, status: 'preparando', picks: [['CHE Chicago', 2], ['Limonada de arándanos', 2]] },
    { table: 11, mins: 16, status: 'listo', picks: [['Tequeños x6', 1], ['CHE Clásico', 1]] },
    { table: 3, mins: 42, status: 'entregado', picks: [['Waffles londinenses', 1], ['CHE Teddy', 2]] },
    { table: 12, mins: 55, status: 'entregado', picks: [['CHE Tijuana', 2], ['CHE Frutillas', 1], ['Licuado de frutilla', 2]] },
  ]
  const shown = visita ? live.filter((p) => p.table === 11 || p.table === 12) : live
  shown.forEach((p, k) => {
    const occId = `lo-occ-${p.table}`
    if (!occupancies.some((o) => o.id === occId)) occupancies.push({ id: occId, venue_id: venueId, table_id: tableIds[p.table], opened_at: t(p.mins + 5),
      opened_via: 'qr', confirmed_at: t(p.mins), paid_at: null, closed_at: null, close_reason: null })
    const c = customers[k]
    const lines = p.picks.map(([n, q, note]) => line(n, q, note))
    orders.push(...split({ venue_id: venueId, table_id: tableIds[p.table], table_number: p.table, customer_id: c.id, customer_name: c.name,
      occupancy_id: occId, source: 'qr', status: p.status, paid: false, note: p.note ?? null, created_at: t(p.mins) }, `lo-${k}`, lines))
  })

  // cobro anticipado: la mesa 6 pidió y paga en efectivo; el pedido espera al mozo (no está en cocina)
  if (!visita) {
    const occId = 'lo-occ-6'
    occupancies.push({ id: occId, venue_id: venueId, table_id: tableIds[6], opened_at: t(4), opened_via: 'qr', confirmed_at: null, paid_at: null, closed_at: null, close_reason: null })
    orders.push(...split({ venue_id: venueId, table_id: tableIds[6], table_number: 6, customer_id: customers[8].id, customer_name: customers[8].name,
      occupancy_id: occId, source: 'qr', status: 'por_pagar', paid: false, note: null, created_at: t(2) }, 'lo-pp', [line('CHE Tijuana', 2), line('CHE Pink Mango', 1)])
      .map((o) => ({ ...o, client_request_id: 'lo-pp', session_id: 'lo-pp-s' })))
  }

  const requests: ServiceRequest[] = [
    ...(visita ? [] : [{ id: 'sr-pp', venue_id: venueId, table_id: tableIds[6], table_number: 6, occupancy_id: 'lo-occ-6', customer_name: customers[8].name,
      type: 'cuenta' as const, payment: 'efectivo' as const, split: null, tip_percent: null, status: 'abierto' as const, created_at: t(1) }]),
    { id: 'sr-1', venue_id: venueId, table_id: tableIds[12], table_number: 12, occupancy_id: 'lo-occ-12', customer_name: customers[6].name,
      type: 'cuenta', payment: 'mercadopago', split: 3, tip_percent: 10, status: 'abierto', created_at: t(2) },
    ...(visita ? [] : [{ id: 'sr-2', venue_id: venueId, table_id: tableIds[3], table_number: 3, occupancy_id: 'lo-occ-3', customer_name: customers[5].name,
      type: 'mozo' as const, payment: null, status: 'abierto' as const, created_at: t(1) }]),
  ]
  const closings = Array.from({ length: 29 }, (_, i) => {
    const d = i + 1; const ps = payments.filter((p) => p.closing_id === `cl-${d}`)
    const sum = (m: string) => ps.filter((p) => p.method === m).reduce((x, p) => x + p.amount, 0)
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() - d + 1, 2, 10).toISOString()
    return { id: `cl-${d}`, venue_id: venueId, business_day: at.slice(0, 10), closed_at: at, note: null,
      expected: { efectivo: sum('efectivo'), tarjeta: sum('tarjeta'), mercadopago: sum('mercadopago'), propinas: ps.reduce((x, p) => x + p.tip, 0), mesas: ps.length },
      declared: { efectivo: sum('efectivo'), tarjeta: sum('tarjeta'), mercadopago: sum('mercadopago') } }
  })

  return { customers, orders, requests, payments, occupancies, closings }
}

/** Un pedido al azar de otra mesa, para mostrar el "bip" de cocina sin tener dos teléfonos. */
export function randomOrderLines(items: MenuItem[]) {
  const r = Math.random
  const food = items.filter((i) => i.available && !['c-bebidas', 'c-cafeteria'].includes(i.category_id))
  const drinks = items.filter((i) => i.available && i.category_id === 'c-bebidas')
  const chosen = [food[Math.floor(r() * food.length)], food[Math.floor(r() * food.length)], drinks[Math.floor(r() * drinks.length)]]
  const lines: { menu_item_id: string; qty: number; note: null; options: string[] }[] = []
  for (const i of chosen) {
    if (!i) continue
    const ex = lines.find((l) => l.menu_item_id === i.id)
    // opciones obligatorias: elige al azar dentro de cada grupo
    const options = (i.options ?? []).flatMap((g) => [...g.choices].sort(() => r() - 0.5).slice(0, g.min ?? 0).map((c) => c.id))
    if (ex) ex.qty += 1; else lines.push({ menu_item_id: i.id, qty: 1 + (r() < 0.35 ? 1 : 0), note: null, options })
  }
  return lines
}
