import { useMemo, useState } from 'react'
import { api, featuresOf, toApiError } from '../lib/api'
import { useLive } from '../lib/useVenue'
import { ago, money, useNewIdsBeep, useTick } from '../lib/util'
import { printBill } from '../lib/print'
import { useStaffVenue } from '../components/StaffGate'
import { errorText, useConfirm, useToast } from '../components/Feedback'
import { AgotadosSheet, CancelSheet, ConnectionBanner, ReasonSheet, StaffOrderSheet, useHeartbeat } from '../components/StaffKit'
import Sheet from '../components/Sheet'
import type { Occupancy, Order, Payment, PaymentMethod, PaymentPart, ServiceRequest, Table } from '../lib/types'

const PAY: Record<PaymentMethod, string> = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', mercadopago: 'Mercado Pago' }
const STATUS: Record<string, string> = { por_pagar: 'Por pagar', pendiente: 'Nuevo', preparando: 'En preparación', listo: 'Para servir', entregado: 'Entregado', cancelado: 'Cancelado' }
const COMP_REASONS = ['Cumpleaños', 'Demora de cocina', 'Cliente frecuente', 'Error nuestro', 'Prueba del chef']
const discountOf = (o: Occupancy | undefined, sub: number) => !o?.discount_kind ? 0
  : o.discount_kind === 'percent' ? Math.round(sub * Math.min(o.discount_value ?? 0, 100) / 100) : Math.min(o.discount_value ?? 0, sub)

/** Qué se está cobrando: una mesa o un retiro. */
type ChargeTarget = { kind: 'mesa'; table: Table } | { kind: 'retiro'; occ: Occupancy }

/** Panel del salón: llamados, retiros, mesas por confirmar, para servir, mesas (comandas, cargar, mover, descuentos, cobrar) y caja. */
export default function Mozo() {
  useTick()
  const { bundle, role, reload } = useStaffVenue()
  const { venue } = bundle
  const tables = bundle.tables.filter((t) => (t.kind ?? 'mesa') === 'mesa')
  const features = featuresOf(venue)
  useHeartbeat(venue.id, 'mozo')
  const requestsLive = useLive<ServiceRequest[]>(venue.id, api.listRequests, [])
  // "Voy" / "Visto" sacan el llamado de la lista al instante; si falla, vuelve.
  const [attended, setAttended] = useState<Set<string>>(() => new Set())
  const requests = requestsLive.filter((r) => !attended.has(r.id))
  // "Cobré" / "A cocina" sacan el pedido de "Por pagar" al instante (y evitan el doble toque).
  const [settled, setSettled] = useState<Set<string>>(() => new Set())
  const settle = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setSettled((s) => new Set(s).add(id))
    if (!(await act(fn, ok))) setSettled((s) => { const n = new Set(s); n.delete(id); return n })
  }
  const attend = async (id: string) => {
    setAttended((s) => new Set(s).add(id))
    if (!(await act(() => api.resolveRequest(id)))) setAttended((s) => { const n = new Set(s); n.delete(id); return n })
  }
  const orders = useLive<Order[]>(venue.id, api.listOrders, [])
  const occs = useLive<Occupancy[]>(venue.id, api.listOccupancies, [])
  const payments = useLive<Payment[]>(venue.id, api.listPayments, [])
  const [tableOpen, setTableOpen] = useState<Table | null>(null)
  const [charging, setCharging] = useState<ChargeTarget | null>(null)
  const [ordering, setOrdering] = useState<Table | null>(null)
  const [cancelling, setCancelling] = useState<Order | null>(null)
  const [comping, setComping] = useState<{ order: Order; index: number } | null>(null)
  const [discounting, setDiscounting] = useState<Occupancy | null>(null)
  const [moving, setMoving] = useState<Table | null>(null)
  const [rejecting, setRejecting] = useState<Occupancy | null>(null)
  const [agotados, setAgotados] = useState(false)
  const [shift, setShift] = useState(false)
  const { confirm, node: confirmNode } = useConfirm()
  const { toast, node: toastNode } = useToast()

  const takeaways = occs.filter((o) => o.kind === 'retiro' && !o.closed_at)
  // Suena una vez por llamado o retiro nuevo (no vuelve a sonar por el mismo).
  useNewIdsBeep([...requests.map((r) => r.id), ...takeaways.filter((o) => !o.confirmed_at).map((o) => o.id)], 2)
  useNewIdsBeep(orders.filter((o) => o.status === 'listo' && !o.paid).map((o) => o.id))

  const occOf = (t: Table) => occs.find((o) => o.table_id === t.id && !o.closed_at && (o.kind ?? 'mesa') === 'mesa')
  const ordersOfOcc = (oc?: Occupancy) => oc ? orders.filter((o) => o.occupancy_id === oc.id) : []
  const subOf = (oc?: Occupancy) => ordersOfOcc(oc).filter((o) => !o.paid && o.status !== 'cancelado').reduce((s, o) => s + o.total, 0)
  const totalOf = (oc?: Occupancy) => { const s = subOf(oc); return s - discountOf(oc, s) }
  const tableTotal = (t: Table) => totalOf(occOf(t))
  const ready = orders.filter((o) => o.status === 'listo' && o.table_number !== 0)
  // cobro anticipado: pedidos que esperan el pago (no están en cocina). Un pedido = su parte de cocina + barra.
  const porPagar = orders.filter((o) => o.status === 'por_pagar')
  const batches = Object.values(porPagar.reduce<Record<string, Order[]>>((acc, o) => {
    const k = `${o.session_id ?? ''}|${(o as Order & { client_request_id?: string }).client_request_id ?? o.id}`; (acc[k] ??= []).push(o); return acc
  }, {})).sort((a, b) => a[0].created_at.localeCompare(b[0].created_at)).filter((b) => !settled.has(b[0].id))
  const prepayOccs = new Set(porPagar.map((o) => o.occupancy_id))
  useNewIdsBeep(batches.map((b) => b[0].id), 2)
  const toConfirm = venue.prepay ? [] : occs.filter((o) => !o.confirmed_at && !o.closed_at && o.opened_via === 'qr' && (o.kind ?? 'mesa') === 'mesa'
    && orders.some((x) => x.occupancy_id === o.id && x.status !== 'cancelado'))
  const recent = payments.filter((p) => !p.voided_at).slice(0, 6)
  const unclosed = payments.filter((p) => !p.voided_at && !p.closing_id)
  const tableById = (id: string) => bundle.tables.find((t) => t.id === id)!

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast(ok, { icon: 'check' }); return true }
    catch (e) { const a = toApiError(e); toast(errorText(a.code, a.detail), { tone: 'bad', ms: 5000 }); return false }
  }

  /** Cobrar: total esperado (si entró algo nuevo, el servidor avisa), comandas sin entregar, promo, partes, y deshacer. */
  const charge = async (target: ChargeTarget, method: PaymentMethod | null, expected: number, promo: string, parts: PaymentPart[]) => {
    const label = target.kind === 'mesa' ? `Mesa ${target.table.number}` : `Retiro ${target.occ.pickup_code}`
    const run = async (force: boolean): Promise<void> => {
      try {
        const id = target.kind === 'mesa'
          ? await api.closeTable(target.table.id, method, force, expected, promo || undefined, parts)
          : await api.closeTakeaway(target.occ.id, method, force, expected, parts)
        setCharging(null); setTableOpen(null)
        toast(`${label} cobrada · ${money(expected, venue.currency)}`, {
          icon: 'check', action: { label: 'Deshacer', run: () => act(() => api.undoPayment(id), `Cobro de ${label} deshecho`) },
        })
      } catch (e) {
        const a = toApiError(e)
        if (a.code === 'PENDIENTES' && !force) {
          const n = Number(a.detail) || 1
          if (await confirm({ title: `${label} tiene ${n} ${n === 1 ? 'comanda' : 'comandas'} sin entregar`,
            message: 'Se cobra igual y se cierra sola cuando entregues lo que falta. ¿Cobrar?', ok: 'Cobrar igual', cancel: 'Esperar' })) return run(true)
          return
        }
        toast(errorText(a.code, a.detail), { tone: 'bad', ms: 6000 })
      }
    }
    await run(false)
  }

  const reject = async (oc: Occupancy) => {
    const t = tableById(oc.table_id)
    if (!(await confirm({ title: `¿Rechazar los pedidos de la mesa ${t.number}?`, message: 'Usalo si en esa mesa no hay nadie (alguien pidió desde afuera). Se cancelan sus comandas y la mesa queda libre.', ok: 'Rechazar', danger: true }))) return
    const os = orders.filter((o) => o.occupancy_id === oc.id && !o.paid && o.status !== 'cancelado')
    for (const o of os) if (!(await act(() => api.cancelOrder(o.id, 'Mesa vacía: pedido no confirmado')))) return
    act(() => api.releaseTable(t.id, 'liberada', 'Pedido no confirmado'), `Mesa ${t.number} liberada`)
  }

  const chargeTarget = charging
  const chargeOcc = chargeTarget ? (chargeTarget.kind === 'mesa' ? occOf(chargeTarget.table) : chargeTarget.occ) : undefined

  return (
    <main className="panel">
      <ConnectionBanner venueId={venue.id} watch={features.orders ? ['cocina'] : []} />
      <div className="panel-tools">
        {venue.ordering_paused && <span className="pill warn">Pedidos por QR en pausa</span>}
        <button className="btn small" onClick={() => setAgotados(true)}>Agotados</button>
        <button className="btn small" onClick={() => setShift(true)}>Cerrar turno{unclosed.length ? ` (${unclosed.length})` : ''}</button>
      </div>

      {(venue.prepay || batches.length > 0) && (
        <section>
          <h2>Por pagar <span className="count">{batches.length}</span></h2>
          <p className="muted small">Pedidos desde la mesa que todavía no entraron a cocina. Cobrá y confirmá, o mandalo a cocina y que pague al final.</p>
          {!batches.length && <p className="empty">Nada esperando pago.</p>}
          <div className="cards">
            {batches.map((b) => {
              const o = b[0]
              const total = b.reduce((x, y) => x + y.total, 0)
              const req = requests.find((r) => r.occupancy_id === o.occupancy_id && r.type === 'cuenta')
              const m = req?.payment ?? null
              return (
                <div key={o.id} className="req prepay">
                  <div className="req-num">{o.table_number}</div>
                  <div className="req-body">
                    <b>{o.customer_name ?? 'Mesa ' + o.table_number} · {money(total, venue.currency)}</b>
                    <span>{b.flatMap((x) => x.items.map((i) => `${i.qty}× ${i.name}${i.comp ? ' (premio)' : ''}`)).join(', ')}</span>
                    <span className="req-bill">{m ? <span className="pill">Paga con {PAY[m].toLowerCase()}</span> : <span className="muted small">Todavía eligiendo cómo pagar</span>} <span className="muted small">{ago(o.created_at)}</span></span>
                  </div>
                  <div className="req-actions">
                    {total > 0 && (m === 'tarjeta'
                      ? <button className="btn primary" onClick={() => settle(o.id, () => api.confirmPrepay(o.id, 'tarjeta'), `Mesa ${o.table_number}: cobrado con tarjeta, a cocina`)}>Cobré · tarjeta</button>
                      : <button className="btn primary" onClick={() => settle(o.id, () => api.confirmPrepay(o.id, 'efectivo'), `Mesa ${o.table_number}: cobrado en efectivo, a cocina`)}>Cobré · efectivo</button>)}
                    {total > 0 && <button className="btn small" onClick={() => settle(o.id, () => api.confirmPrepay(o.id, m === 'tarjeta' ? 'efectivo' : 'tarjeta'), `Mesa ${o.table_number}: cobrado, a cocina`)}>{m === 'tarjeta' ? 'Fue efectivo' : 'Fue tarjeta'}</button>}
                    <button className="btn small" onClick={() => settle(o.id, () => api.confirmPrepay(o.id, null), `Mesa ${o.table_number}: a cocina, se cobra al final`)}>{total > 0 ? 'A cocina, paga al final' : 'A cocina'}</button>
                    <button className="btn small" onClick={async () => {
                      if (!(await confirm({ title: `¿Cancelar el pedido de la mesa ${o.table_number}?`, message: 'No entró a cocina. Si traía el premio del club, los sellos vuelven.', ok: 'Cancelar pedido', cancel: 'Volver', danger: true }))) return
                      for (const x of b) if (!(await act(() => api.cancelOrder(x.id, 'No se pagó')))) return
                      toast(`Pedido de la mesa ${o.table_number} cancelado`, { icon: 'check' })
                    }}>Cancelar</button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section>
        <h2>Llamados <span className="count">{requests.filter((r) => !(r.type === 'cuenta' && prepayOccs.has(r.occupancy_id ?? null))).length}</span></h2>
        {!requests.some((r) => !(r.type === 'cuenta' && prepayOccs.has(r.occupancy_id ?? null))) && <p className="empty">Sin llamados. Todo tranqui.</p>}
        <div className="cards">
          {[...requests].filter((r) => !(r.type === 'cuenta' && prepayOccs.has(r.occupancy_id ?? null))).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => {
            const t = tableById(r.table_id)
            const total = t ? tableTotal(t) : 0
            const tip = Math.round(total * (r.tip_percent ?? 0) / 100)
            return (
              <div key={r.id} className={`req ${r.type}`}>
                <div className="req-num">{r.table_number}</div>
                <div className="req-body">
                  <b>{r.type === 'cuenta' ? 'Pide la cuenta' : 'Llama al mozo'}</b>
                  <span>{r.customer_name ?? 'Mesa ' + r.table_number} · {ago(r.created_at)}</span>
                  {r.type === 'cuenta' && (
                    <span className="req-bill">
                      {r.payment && <span className="pill">{PAY[r.payment]}</span>}
                      {r.split && r.split > 1 && <span className="pill">En {r.split} partes</span>}
                      {r.tip_percent ? <span className="pill">Propina {r.tip_percent}%</span> : null}
                      {total > 0 && <span>Total <b>{money(total + tip, venue.currency)}</b>{r.split && r.split > 1 ? ` · ${money((total + tip) / r.split, venue.currency)} c/u` : ''}</span>}
                    </span>
                  )}
                </div>
                <div className="req-actions">
                  {r.type === 'cuenta' && total > 0 && <button className="btn primary" onClick={() => setCharging({ kind: 'mesa', table: t })}>Cobrar</button>}
                  <button className={`btn ${r.type === 'cuenta' && total > 0 ? '' : 'primary'}`} onClick={() => attend(r.id)}>{r.type === 'cuenta' && total > 0 ? 'Visto' : 'Voy'}</button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {(venue.takeaway_enabled || takeaways.length > 0) && (
        <section>
          <h2>Para retirar <span className="count">{takeaways.length}</span></h2>
          {!takeaways.length && <p className="empty">Sin pedidos para retirar. Link para compartir: <b>/{venue.slug}/retirar</b></p>}
          <div className="cards">
            {takeaways.map((oc) => {
              const os = ordersOfOcc(oc).filter((o) => o.status !== 'cancelado')
              const allReady = os.length > 0 && os.every((o) => ['listo', 'entregado'].includes(o.status))
              const total = totalOf(oc)
              return (
                <div key={oc.id} className={`req retiro ${!oc.confirmed_at ? 'confirm' : allReady ? 'ready' : ''}`}>
                  <div className="req-num code">{oc.pickup_code}</div>
                  <div className="req-body">
                    <b>{oc.pickup_name} · {money(total || os.reduce((s, o) => s + o.total, 0), venue.currency)}{oc.paid_at ? ' · pagado' : ''}</b>
                    <span>{os.map((o) => o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')).join(' + ') || 'Armando el pedido…'}</span>
                    <span className="muted small">{ago(oc.opened_at)}{oc.pickup_phone ? <> · <a href={`https://wa.me/${oc.pickup_phone}`} target="_blank" rel="noreferrer">WhatsApp</a></> : null}
                      {oc.confirmed_at ? ` · ${allReady ? 'listo para entregar' : 'en cocina'}${oc.pickup_ready_at ? ` (prometido ${new Date(oc.pickup_ready_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })})` : ''}` : ' · esperando que lo aceptes'}</span>
                  </div>
                  <div className="req-actions">
                    {!oc.confirmed_at && os.length > 0 && <>
                      <div className="mini-seg">{[15, 25, 40].map((m) => <button key={m} className="btn small primary" onClick={() => act(() => api.acceptTakeaway(oc.id, m), `Retiro ${oc.pickup_code} aceptado: ${m} min`)}>{m}′</button>)}</div>
                      <button className="btn small" onClick={() => setRejecting(oc)}>Rechazar</button>
                    </>}
                    {oc.confirmed_at && !oc.paid_at && total > 0 && <button className="btn primary" onClick={() => setCharging({ kind: 'retiro', occ: oc })}>Cobrar</button>}
                    {oc.confirmed_at && oc.paid_at && allReady && <button className="btn primary" onClick={async () => {
                      for (const o of os.filter((x) => x.status === 'listo')) await act(() => api.setOrderStatus(o.id, 'entregado'))
                      toast(`Retiro ${oc.pickup_code} entregado`, { icon: 'check' })
                    }}>Entregado</button>}
                    {oc.confirmed_at && !oc.paid_at && <button className="btn small" onClick={() => setRejecting(oc)}>No vino</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {toConfirm.length > 0 && (
        <section>
          <h2>Mesas por confirmar <span className="count">{toConfirm.length}</span></h2>
          <p className="muted small">Pidieron por QR y nadie del salón pasó todavía. Confirmá que hay gente sentada: hasta entonces solo pueden mandar 2 pedidos.</p>
          <div className="cards">
            {toConfirm.map((oc) => {
              const t = tableById(oc.table_id)
              const os = orders.filter((o) => o.occupancy_id === oc.id && o.status !== 'cancelado')
              return (
                <div key={oc.id} className="req confirm">
                  <div className="req-num">{t.number}</div>
                  <div className="req-body">
                    <b>{os.length} {os.length === 1 ? 'pedido' : 'pedidos'} · {money(os.reduce((s, o) => s + o.total, 0), venue.currency)}</b>
                    <span>{os[0]?.customer_name ?? 'Sin nombre'} · {ago(oc.opened_at)}</span>
                  </div>
                  <div className="req-actions">
                    <button className="btn primary" onClick={() => act(() => api.confirmTable(t.id), `Mesa ${t.number} confirmada`)}>Hay gente</button>
                    <button className="btn" onClick={() => reject(oc)}>Rechazar</button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {features.orders && (
        <section>
          <h2>Para servir <span className="count">{ready.length}</span></h2>
          {!ready.length && <p className="empty">Nada esperando en el pase.</p>}
          <div className="cards">
            {ready.map((o) => (
              <div key={o.id} className="req ready">
                <div className="req-num">{o.table_number}</div>
                <div className="req-body">
                  <b>{o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}</b>
                  <span>{o.station === 'barra' ? 'Barra' : 'Cocina'} · {o.customer_name ?? 'Mesa'} · {ago(o.created_at)}{o.paid ? ' · ya cobrada' : ''}</span>
                </div>
                <button className="btn primary" onClick={() => act(() => api.setOrderStatus(o.id, 'entregado'))}>Entregado</button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>Mesas</h2>
        <div className="tables-grid">
          {tables.filter((t) => !t.archived_at).map((t) => {
            const oc = occOf(t)
            const os = ordersOfOcc(oc).filter((o) => !o.paid && o.status !== 'cancelado')
            const req = requests.find((r) => r.table_id === t.id)
            const cooking = ordersOfOcc(oc).some((o) => ['pendiente', 'preparando', 'listo'].includes(o.status))
            const cls = req ? 'alert' : oc && !oc.confirmed_at && os.length ? 'alert' : cooking ? 'busy' : os.length ? 'open' : oc?.paid_at ? 'paid' : oc ? 'open' : ''
            return (
              <button key={t.id} className={`tcell ${cls}`} onClick={() => setTableOpen(t)}
                aria-label={`Mesa ${t.number}${os.length ? `, ${money(tableTotal(t), venue.currency)}` : oc ? ', ocupada' : ', libre'}`}>
                <b>{t.number}</b>
                <small>{os.length ? money(tableTotal(t), venue.currency) : oc?.paid_at ? 'cobrada' : oc ? 'ocupada' : 'libre'}</small>
                {oc?.discount_kind && <i className="tcell-tag">−{oc.discount_kind === 'percent' ? `${oc.discount_value}%` : '$'}</i>}
              </button>
            )
          })}
        </div>
        <p className="muted small">Tocá una mesa para ver sus comandas, cargar un pedido, moverla, hacer un descuento, cobrar o liberarla.</p>
      </section>

      {recent.length > 0 && (
        <section>
          <h2>Últimos cobros</h2>
          <div className="card list">
            {recent.map((p) => {
              const mins = (Date.now() - Date.parse(p.created_at)) / 60000
              const canUndo = !p.closing_id && !p.online_intent && (role === 'owner' ? mins < 60 : mins < 15)
              return (
                <div key={p.id} className="pay-row">
                  <span><b>{p.table_number ? `Mesa ${p.table_number}` : 'Retiro'}</b> · {p.parts?.length ? (p.parts.length > 1 ? `${p.parts.length} partes` : PAY[p.parts[0].method]) : p.method ? PAY[p.method] : 'Sin método'}
                    {p.online_intent ? ' · online' : ''} · {ago(p.created_at)}{p.promo_send_id ? ' · con promo' : ''}{p.discount ? ` · desc. ${money(p.discount, venue.currency)}` : ''}</span>
                  <span><b>{money(p.amount + p.tip, venue.currency)}</b>{p.tip ? <small className="muted"> (propina {money(p.tip, venue.currency)})</small> : null}</span>
                  {canUndo && (
                    <button className="btn small" onClick={async () => {
                      if (await confirm({ title: `¿Deshacer el cobro de la mesa ${p.table_number}?`, message: 'La mesa vuelve a quedar abierta con lo que había consumido.', ok: 'Deshacer' }))
                        act(() => api.undoPayment(p.id), 'Cobro deshecho')
                    }}>Deshacer</button>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {tableOpen && (() => {
        const oc = occOf(tableOpen)
        const sub = subOf(oc)
        return (
          <TableSheet table={tableOpen} occ={oc} orders={ordersOfOcc(oc)} subtotal={sub} discount={discountOf(oc, sub)}
            currency={venue.currency} role={role} ordersEnabled={features.orders}
            onClose={() => setTableOpen(null)}
            onAdd={() => { setOrdering(tableOpen); setTableOpen(null) }}
            onCharge={() => { setCharging({ kind: 'mesa', table: tableOpen }); setTableOpen(null) }}
            onCancel={setCancelling}
            onComp={(order, index) => setComping({ order, index })}
            onDeliver={(o) => act(() => api.setOrderStatus(o.id, 'entregado'))}
            onConfirm={() => act(() => api.confirmTable(tableOpen.id), 'Mesa confirmada')}
            onMove={() => { setMoving(tableOpen); setTableOpen(null) }}
            onDiscount={() => oc && setDiscounting(oc)}
            onPrint={() => printBill(venue.name, `Mesa ${tableOpen.number}`, ordersOfOcc(oc).filter((o) => !o.paid), sub, discountOf(oc, sub), oc?.discount_reason)}
            onRelease={async (reason) => {
              const t = tableOpen
              const ok = reason === 'liberada'
                ? await confirm({ title: `¿Liberar la mesa ${t.number}?`, message: 'Los teléfonos de esa mesa dejan de poder pedir. El próximo que escanee abre una mesa nueva.', ok: 'Liberar' })
                : await confirm({ title: `¿Marcar la mesa ${t.number} como incobrable?`, message: `Se fueron sin pagar ${money(tableTotal(t), venue.currency)}. Queda registrado en el resumen del dueño.`, ok: 'Marcar incobrable', danger: true })
              if (ok && await act(() => api.releaseTable(t.id, reason, reason === 'incobrable' ? 'Se fueron sin pagar' : undefined), `Mesa ${t.number} liberada`)) setTableOpen(null)
            }} />
        )
      })()}
      {ordering && (
        <StaffOrderSheet bundle={bundle} tableNumber={ordering.number} onClose={() => setOrdering(null)}
          onSend={async (lines, note, reqId) => {
            if (await act(() => api.staffPlaceOrder(ordering.id, lines, note, reqId), `Pedido enviado a la mesa ${ordering.number}`)) setOrdering(null)
          }} />
      )}
      {cancelling && (
        <CancelSheet title={`Cancelar comanda · mesa ${cancelling.table_number}`} onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { if (await act(() => api.cancelOrder(cancelling.id, reason), 'Comanda cancelada')) setCancelling(null) }} />
      )}
      {comping && (
        <ReasonSheet title={`Invita la casa: ${comping.order.items[comping.index].name}`} reasons={COMP_REASONS} button="Invita la casa" danger={false}
          onClose={() => setComping(null)}
          onConfirm={async (reason) => { if (await act(() => api.compItem(comping.order.id, comping.index, reason), 'Cortesía registrada')) setComping(null) }} />
      )}
      {rejecting && (
        <ReasonSheet title={`Retiro ${rejecting.pickup_code} · ${rejecting.pickup_name}`} reasons={['No vino a retirar', 'Pedido falso', 'No llegamos con la cocina', 'Se agotó']} button="Cancelar retiro"
          onClose={() => setRejecting(null)}
          onConfirm={async (reason) => { if (await act(() => api.releaseTakeaway(rejecting.id, reason), 'Retiro cancelado')) setRejecting(null) }} />
      )}
      {discounting && (
        <DiscountSheet occ={discounting} subtotal={subOf(discounting)} currency={venue.currency} max={role === 'owner' ? 100 : venue.staff_max_discount ?? 15}
          onClose={() => setDiscounting(null)}
          onSave={async (kind, value, reason) => { if (await act(() => api.setDiscount(discounting.id, kind, value, reason), kind ? 'Descuento aplicado' : 'Descuento quitado')) setDiscounting(null) }} />
      )}
      {moving && (
        <MoveSheet from={moving} tables={tables} busy={(t) => !!occOf(t)} onClose={() => setMoving(null)}
          onPick={async (to, merge) => {
            const ok = await act(() => (merge ? api.mergeTables(moving.id, to.id) : api.moveTable(moving.id, to.id)),
              merge ? `Mesa ${moving.number} unida a la ${to.number}` : `Mesa ${moving.number} pasó a la ${to.number}`)
            if (ok) setMoving(null)
          }} />
      )}
      {chargeTarget && (
        <ChargeDialog label={chargeTarget.kind === 'mesa' ? `mesa ${chargeTarget.table.number}` : `retiro ${chargeTarget.occ.pickup_code}`}
          orders={ordersOfOcc(chargeOcc).filter((o) => !o.paid && o.status !== 'cancelado')}
          subtotal={subOf(chargeOcc)} discount={discountOf(chargeOcc, subOf(chargeOcc))} currency={venue.currency} venueId={venue.id}
          request={chargeTarget.kind === 'mesa' ? requests.find((r) => r.table_id === chargeTarget.table.id && r.type === 'cuenta') : undefined}
          pending={ordersOfOcc(chargeOcc).filter((o) => ['pendiente', 'preparando', 'listo'].includes(o.status)).length}
          promosEnabled={features.customers && chargeTarget.kind === 'mesa'}
          onCancel={() => setCharging(null)} onCharge={(m, exp, promo, parts) => charge(chargeTarget, m, exp, promo, parts)} />
      )}
      {agotados && (
        <AgotadosSheet bundle={bundle} onClose={() => setAgotados(false)}
          onToggle={async (i, v) => { if (await act(() => api.setItemAvailable(i.id, v), v ? `${i.name} disponible` : `${i.name} agotado`)) reload() }} />
      )}
      {shift && (
        <ShiftSheet payments={unclosed} currency={venue.currency} onClose={() => setShift(false)}
          onConfirm={async (declared, note) => { if (await act(() => api.closeShift(venue.id, declared, note), 'Turno cerrado')) setShift(false) }} />
      )}
      {confirmNode}
      {toastNode}
    </main>
  )
}

/** Detalle de una mesa: comandas con su estado, cortesías, cancelar, cargar, mover, descuento, imprimir, cobrar y liberar. */
function TableSheet({ table, occ, orders, subtotal, discount, currency, role, ordersEnabled, onClose, onAdd, onCharge, onCancel, onComp, onDeliver, onConfirm, onMove, onDiscount, onPrint, onRelease }: {
  table: Table; occ?: Occupancy; orders: Order[]; subtotal: number; discount: number; currency: string; role: string; ordersEnabled: boolean
  onClose: () => void; onAdd: () => void; onCharge: () => void; onCancel: (o: Order) => void; onComp: (o: Order, i: number) => void; onDeliver: (o: Order) => void
  onConfirm: () => void; onMove: () => void; onDiscount: () => void; onPrint: () => void; onRelease: (reason: 'liberada' | 'incobrable') => void
}) {
  const canCancel = (o: Order) => !o.paid && (role === 'owner' ? o.status !== 'cancelado' && o.status !== 'entregado' : ['pendiente', 'preparando'].includes(o.status))
  const total = subtotal - discount
  return (
    <div className="ios-layer">
      <Sheet title={`Mesa ${table.number}`} onClose={onClose}>
        <p className="lead">
          {!occ ? 'Libre.' : occ.paid_at ? 'Cobrada: se libera sola cuando se entrega lo que falta.' : `Abierta ${ago(occ.opened_at)} ${occ.opened_via === 'qr' ? 'por QR' : 'por el mozo'}${occ.confirmed_at ? '' : ' · sin confirmar'}.`}
        </p>
        {orders.map((o) => (
          <div key={o.id} className={`group order-block ${o.status === 'cancelado' ? 'struck' : ''}`}>
            <div className="staff-row head">
              <div className="row-txt"><b>{STATUS[o.status]}{o.paid ? ' · cobrada' : ''}</b>
                <span className="row-meta">{o.station === 'barra' ? 'Barra' : 'Cocina'} · {ago(o.created_at)}{o.source === 'mozo' ? ' · cargó el mozo' : ` · ${o.customer_name ?? ''}`}{o.cancel_reason ? ` · ${o.cancel_reason}` : ''}</span></div>
              {o.status === 'listo' && <button className="btn small primary" onClick={() => onDeliver(o)}>Entregado</button>}
              {canCancel(o) && <button className="btn small" onClick={() => onCancel(o)}>Cancelar</button>}
            </div>
            {o.items.map((it, i) => (
              <div key={i} className={`staff-row line ${it.comp ? 'comp' : ''}`}>
                <div className="row-txt">
                  <span>{it.qty}× {it.name}</span>
                  {(it.options?.length || it.note || it.comp) ? <span className="row-meta">{[...(it.options ?? []).map((x) => x.name), it.note, it.comp ? `invita la casa (${it.comp_reason})` : ''].filter(Boolean).join(' · ')}</span> : null}
                </div>
                <span className="row-price">{it.comp ? <s>{money(it.price * it.qty, currency)}</s> : money(it.price * it.qty, currency)}</span>
                {!o.paid && !it.comp && o.status !== 'cancelado' && <button className="btn tiny" onClick={() => onComp(o, i)} aria-label={`Invita la casa: ${it.name}`}>Invita</button>}
              </div>
            ))}
          </div>
        ))}
        {subtotal > 0 && (
          <div className="totals-box">
            {discount > 0 && <><div className="row"><span>Subtotal</span><span>{money(subtotal, currency)}</span></div>
              <div className="row"><span>Descuento {occ?.discount_kind === 'percent' ? `${occ.discount_value}%` : ''} · {occ?.discount_reason}</span><span>−{money(discount, currency)}</span></div></>}
            <div className="row big"><span>A cobrar</span><b>{money(total, currency)}</b></div>
          </div>
        )}
        <div className="stack pad-x">
          {ordersEnabled && <button className="btn-primary block" onClick={onAdd}>Agregar pedido</button>}
          {total > 0 && <button className="btn-primary block" onClick={onCharge}>Cobrar {money(total, currency)}</button>}
          <div className="btn-grid">
            {occ && !occ.paid_at && <button className="list-btn" onClick={onMove}>Mover / unir mesa</button>}
            {occ && !occ.paid_at && subtotal > 0 && <button className="list-btn" onClick={onDiscount}>{occ.discount_kind ? 'Cambiar descuento' : 'Descuento'}</button>}
            {subtotal > 0 && <button className="list-btn" onClick={onPrint}>Imprimir cuenta</button>}
            {occ && !occ.confirmed_at && <button className="list-btn" onClick={onConfirm}>Confirmar que hay gente</button>}
            {occ && total === 0 && <button className="list-btn" onClick={() => onRelease('liberada')}>Liberar mesa</button>}
            {occ && total > 0 && <button className="list-btn danger" onClick={() => onRelease('incobrable')}>Se fueron sin pagar…</button>}
          </div>
        </div>
      </Sheet>
    </div>
  )
}

/** Descuento a la mesa: porcentaje o monto fijo, siempre con motivo. El mozo tiene un tope. */
function DiscountSheet({ occ, subtotal, currency, max, onClose, onSave }: {
  occ: Occupancy; subtotal: number; currency: string; max: number; onClose: () => void
  onSave: (kind: 'percent' | 'amount' | null, value: number, reason: string) => void
}) {
  const [kind, setKind] = useState<'percent' | 'amount'>(occ.discount_kind ?? 'percent')
  const [value, setValue] = useState(String(occ.discount_value ?? ''))
  const [reason, setReason] = useState(occ.discount_reason ?? '')
  const v = Number(value) || 0
  const disc = kind === 'percent' ? Math.round(subtotal * Math.min(v, 100) / 100) : Math.min(v, subtotal)
  const pct = subtotal ? disc * 100 / subtotal : 0
  const over = pct > max + 0.001
  return (
    <div className="ios-layer">
      <Sheet title="Descuento a la mesa" onClose={onClose}>
        <div className="segmented" role="radiogroup">
          <button role="radio" aria-checked={kind === 'percent'} className={kind === 'percent' ? 'on' : ''} onClick={() => setKind('percent')}>Porcentaje</button>
          <button role="radio" aria-checked={kind === 'amount'} className={kind === 'amount' ? 'on' : ''} onClick={() => setKind('amount')}>Monto fijo</button>
        </div>
        <div className="chips pad-x" style={{ marginTop: 12 }}>
          {(kind === 'percent' ? [5, 10, 15, 20] : [1000, 2000, 5000]).map((x) => <button key={x} className={`chip-btn ${v === x ? 'on' : ''}`} onClick={() => setValue(String(x))}>{kind === 'percent' ? `${x}%` : money(x, currency)}</button>)}
        </div>
        <div className="group" style={{ marginTop: 12 }}>
          <label className="field"><span>{kind === 'percent' ? 'Porcentaje' : 'Monto'}</span><input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} /></label>
          <label className="field"><span>Motivo</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Demora, amigo de la casa, promo…" maxLength={200} /></label>
        </div>
        <p className={`footnote ${over ? 'warn' : ''}`}>{money(subtotal, currency)} − {money(disc, currency)} = <b>{money(subtotal - disc, currency)}</b>{over ? ` · tu tope es ${max}%: pedíselo al dueño.` : ''}</p>
        <button className="btn-primary block" disabled={!v || over || reason.trim().length < 3} onClick={() => onSave(kind, v, reason)}>Aplicar descuento</button>
        {occ.discount_kind && <button className="list-btn danger" onClick={() => onSave(null, 0, '')}>Quitar descuento</button>}
      </Sheet>
    </div>
  )
}

/** Mover la mesa a otra libre, o unirla a una ocupada (se juntan las cuentas). */
function MoveSheet({ from, tables, busy, onClose, onPick }: { from: Table; tables: Table[]; busy: (t: Table) => boolean; onClose: () => void; onPick: (to: Table, merge: boolean) => void }) {
  return (
    <div className="ios-layer">
      <Sheet title={`Mover o unir la mesa ${from.number}`} onClose={onClose}>
        <p className="lead">Libre: la mesa (comandas, cuenta y teléfonos) pasa ahí. Ocupada: se unen y queda una sola cuenta.</p>
        <div className="tables-grid pick pad-x">
          {tables.filter((t) => t.id !== from.id && !t.archived_at).map((t) => (
            <button key={t.id} className={`tcell ${busy(t) ? 'open' : ''}`} onClick={() => onPick(t, busy(t))}>
              <b>{t.number}</b><small>{busy(t) ? 'unir' : 'mover'}</small>
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  )
}

/** Cobro: método, total con descuento, propina, promo, y pago dividido (iguales, por plato o mixto). */
type SplitMode = 'uno' | 'iguales' | 'plato' | 'mixto'
function ChargeDialog({ label, orders, subtotal, discount, currency, venueId, request, pending, promosEnabled, onCancel, onCharge }: {
  label: string; orders: Order[]; subtotal: number; discount: number; currency: string; venueId: string; request?: ServiceRequest; pending: number; promosEnabled: boolean
  onCancel: () => void; onCharge: (m: PaymentMethod | null, expected: number, promo: string, parts: PaymentPart[]) => void
}) {
  const total = subtotal - discount
  const [method, setMethod] = useState<PaymentMethod | null>(request?.payment ?? null)
  const [code, setCode] = useState('')
  const [promo, setPromo] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // el total que el mozo está viendo: si cambia mientras el cartel está abierto, el servidor rechaza el cobro.
  const [seen] = useState(total)
  const tip = Math.round(seen * (request?.tip_percent ?? 0) / 100)
  const grand = seen + tip
  const changed = total !== seen
  const [mode, setMode] = useState<SplitMode>(request?.split && request.split > 1 ? 'iguales' : 'uno')
  const [n, setN] = useState(Math.max(2, request?.split ?? 2))
  const [methods, setMethods] = useState<PaymentMethod[]>(Array.from({ length: 30 }, () => request?.payment ?? 'efectivo'))
  const [mixed, setMixed] = useState<PaymentPart[]>([{ method: 'efectivo', amount: grand }])
  // por plato: a qué persona va cada línea (las compartidas se dividen)
  const lines = useMemo(() => orders.flatMap((o) => o.items.map((it, i) => ({ key: `${o.id}:${i}`, it }))).filter((l) => !l.it.comp), [orders])
  const [owner, setOwner] = useState<Record<string, number[]>>({})

  const parts: PaymentPart[] = useMemo(() => {
    if (mode === 'uno') return []
    if (mode === 'iguales') {
      const base = Math.floor(grand / n)
      return Array.from({ length: n }, (_, i) => ({ method: methods[i], amount: i === n - 1 ? grand - base * (n - 1) : base, label: `Parte ${i + 1}` }))
    }
    if (mode === 'plato') {
      const ratio = subtotal ? grand / subtotal : 1
      const per = Array.from({ length: n }, () => 0)
      lines.forEach((l) => { const who = owner[l.key]?.length ? owner[l.key] : []; who.forEach((w) => { per[w] += (l.it.price * l.it.qty) / who.length }) })
      const amounts = per.map((x) => Math.round(x * ratio))
      // lo no asignado (y el redondeo) va a la última persona para que cierre exacto
      amounts[n - 1] += grand - amounts.reduce((s, x) => s + x, 0)
      return amounts.map((a, i) => ({ method: methods[i], amount: a, label: `Persona ${i + 1}` })).filter((p) => p.amount > 0)
    }
    return mixed.filter((p) => p.amount > 0)
  }, [mode, n, methods, grand, subtotal, lines, owner, mixed])
  const partsSum = parts.reduce((s, p) => s + p.amount, 0)
  const partsOk = mode === 'uno' ? !!method : partsSum === grand && parts.length > 0
  const unassigned = mode === 'plato' ? lines.filter((l) => !owner[l.key]?.length).length : 0

  const check = async () => {
    try {
      const r = await api.checkPromo(venueId, code)
      setPromo(r.used ? { ok: false, text: `Ya se usó (era de ${r.name}).` } : { ok: true, text: `${r.name}: ${r.message}` })
    } catch (e) { setPromo({ ok: false, text: errorText(toApiError(e).code) }) }
  }
  const MethodPick = ({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) => (
    <select value={value} onChange={(e) => onChange(e.target.value as PaymentMethod)} aria-label="Medio de pago">
      {(Object.keys(PAY) as PaymentMethod[]).map((m) => <option key={m} value={m}>{PAY[m]}</option>)}
    </select>
  )
  return (
    <div className="alert-scrim" onClick={onCancel}>
      <div className="alert wide charge" role="dialog" aria-modal="true" aria-label={`Cobrar ${label}`} onClick={(e) => e.stopPropagation()}>
        <div className="alert-body">
          <h3>Cobrar {label}</h3>
          <p className="charge-total">{money(grand, currency)}</p>
          {discount > 0 && <p className="alert-msg">Incluye descuento de {money(discount, currency)}</p>}
          {tip > 0 && <p className="alert-msg">Incluye propina del {request?.tip_percent}% ({money(tip, currency)})</p>}
          {pending > 0 && <p className="alert-msg warn">Hay {pending} {pending === 1 ? 'comanda' : 'comandas'} sin entregar.</p>}
          {changed && <p className="alert-msg warn">Entró algo nuevo: el total ahora es {money(total, currency)}. Cerrá y volvé a abrir para cobrar el total nuevo.</p>}

          <div className="seg small" role="radiogroup" aria-label="Cómo pagan">
            {([['uno', 'Un pago'], ['iguales', 'Partes iguales'], ['plato', 'Por plato'], ['mixto', 'Mixto']] as [SplitMode, string][]).map(([k, l]) => (
              <button key={k} role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>
            ))}
          </div>

          {mode === 'uno' && (
            <div className="seg" role="radiogroup" aria-label="Forma de pago">
              {(Object.keys(PAY) as PaymentMethod[]).map((m) => (
                <button key={m} role="radio" aria-checked={method === m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{PAY[m]}</button>
              ))}
            </div>
          )}
          {(mode === 'iguales' || mode === 'plato') && (
            <div className="split-n">
              <span>Personas</span>
              <button className="btn small" onClick={() => setN(Math.max(2, n - 1))}>−</button><b>{n}</b><button className="btn small" onClick={() => setN(Math.min(20, n + 1))}>+</button>
            </div>
          )}
          {mode === 'plato' && (
            <div className="plate-assign">
              {lines.map((l) => (
                <div key={l.key} className="pa-row">
                  <span>{l.it.qty}× {l.it.name} <small>{money(l.it.price * l.it.qty, currency)}</small></span>
                  <span className="pa-who">{Array.from({ length: n }, (_, i) => {
                    const on = owner[l.key]?.includes(i)
                    return <button key={i} className={`chip-btn tiny ${on ? 'on' : ''}`} onClick={() => setOwner({ ...owner, [l.key]: on ? owner[l.key].filter((x) => x !== i) : [...(owner[l.key] ?? []), i] })}>{i + 1}</button>
                  })}</span>
                </div>
              ))}
              {unassigned > 0 && <p className="alert-msg warn">{unassigned} {unassigned === 1 ? 'plato sin asignar va' : 'platos sin asignar van'} a la persona {n}.</p>}
            </div>
          )}
          {(mode === 'iguales' || mode === 'plato') && (
            <div className="parts">
              {parts.map((p, i) => (
                <div key={i} className="part-row"><span>{p.label}</span><b>{money(p.amount, currency)}</b>
                  <MethodPick value={methods[Number(p.label!.split(' ')[1]) - 1]} onChange={(m) => { const x = [...methods]; x[Number(p.label!.split(' ')[1]) - 1] = m; setMethods(x) }} /></div>
              ))}
            </div>
          )}
          {mode === 'mixto' && (
            <div className="parts">
              {mixed.map((p, i) => (
                <div key={i} className="part-row">
                  <MethodPick value={p.method} onChange={(m) => setMixed(mixed.map((x, k) => (k === i ? { ...x, method: m } : x)))} />
                  <input inputMode="numeric" value={p.amount || ''} aria-label="Monto" onChange={(e) => setMixed(mixed.map((x, k) => (k === i ? { ...x, amount: Number(e.target.value.replace(/\D/g, '')) } : x)))} />
                  {mixed.length > 1 && <button className="btn tiny" onClick={() => setMixed(mixed.filter((_, k) => k !== i))} aria-label="Quitar">×</button>}
                </div>
              ))}
              <div className="part-row">
                <button className="btn small" onClick={() => setMixed([...mixed, { method: 'tarjeta', amount: Math.max(0, grand - mixed.reduce((s, x) => s + x.amount, 0)) }])}>+ Otro medio</button>
                <span className={partsSum === grand ? 'ok' : 'warn'}>{partsSum === grand ? 'Cierra justo' : partsSum < grand ? `Faltan ${money(grand - partsSum, currency)}` : `Sobran ${money(partsSum - grand, currency)}`}</span>
              </div>
            </div>
          )}

          {promosEnabled && (
            <div className="promo-check">
              <input value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setPromo(null) }} placeholder="Código promo" maxLength={12} aria-label="Código de promo" />
              <button className="btn small" disabled={code.trim().length < 4} onClick={check}>Verificar</button>
              {promo && <p className={`alert-msg ${promo.ok ? '' : 'warn'}`}>{promo.text}{promo.ok ? ' · aplicá el beneficio con "Descuento".' : ''}</p>}
            </div>
          )}
        </div>
        <div className="alert-btns">
          <button onClick={onCancel}>Volver</button>
          <button className="strong" disabled={!partsOk || busy || changed || (!!code.trim() && !promo?.ok)}
            onClick={async () => { setBusy(true); try { await onCharge(mode === 'uno' ? method : null, seen, promo?.ok ? code.trim() : '', mode === 'uno' ? [] : parts) } finally { setBusy(false) } }}>Confirmar cobro</button>
        </div>
      </div>
    </div>
  )
}

/** Cierre de turno: lo que dice el sistema vs. lo que hay en la caja. Cuenta los pagos mixtos por medio. */
function ShiftSheet({ payments, currency, onClose, onConfirm }: {
  payments: Payment[]; currency: string; onClose: () => void; onConfirm: (declared: Record<string, number>, note: string) => void
}) {
  const by = (m: string) => payments.reduce((s, p) => s + (p.parts?.length ? p.parts.filter((x) => x.method === m).reduce((a, x) => a + x.amount, 0)
    : (p.method ?? 'sin_metodo') === m ? p.amount + p.tip : 0), 0)
  const methods: [string, string][] = [['efectivo', 'Efectivo'], ['tarjeta', 'Tarjeta'], ['mercadopago', 'Mercado Pago'], ['sin_metodo', 'Sin método']]
  const [declared, setDeclared] = useState<Record<string, string>>({ efectivo: '' })
  const [note, setNote] = useState('')
  const cash = Number(declared.efectivo || 0)
  const diff = declared.efectivo ? cash - by('efectivo') : null
  return (
    <div className="ios-layer">
      <Sheet title="Cerrar turno" onClose={onClose}>
        <p className="lead">{payments.length} {payments.length === 1 ? 'cobro' : 'cobros'} desde el último cierre (propinas incluidas).</p>
        <ul className="group">
          {methods.map(([m, l]) => by(m) > 0 || m === 'efectivo' ? (
            <li key={m} className="field"><span>{l}</span><b>{money(by(m), currency)}</b></li>
          ) : null)}
        </ul>
        <div className="group" style={{ marginTop: 12 }}>
          <label className="field"><span>Efectivo contado</span>
            <input inputMode="numeric" value={declared.efectivo} onChange={(e) => setDeclared({ ...declared, efectivo: e.target.value.replace(/\D/g, '') })} placeholder="Lo que hay en la caja" /></label>
          <label className="field"><span>Nota</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: faltante de cambio" maxLength={300} /></label>
        </div>
        {diff != null && <p className={`footnote ${diff ? 'warn' : ''}`}>{diff === 0 ? 'Cierra justo.' : diff > 0 ? `Sobran ${money(diff, currency)}.` : `Faltan ${money(-diff, currency)}.`}</p>}
        <button className="btn-primary block" disabled={!payments.length} onClick={() => onConfirm(declared.efectivo ? { efectivo: cash } : {}, note)}>
          {payments.length ? 'Cerrar turno' : 'No hay cobros para cerrar'}
        </button>
        <p className="footnote">Después de cerrar, esos cobros ya no se pueden deshacer desde el salón.</p>
      </Sheet>
    </div>
  )
}
