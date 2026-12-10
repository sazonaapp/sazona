import { useEffect, useRef, useState } from 'react'
import { api, toApiError } from '../lib/api'
import { useLive } from '../lib/useVenue'
import { ago, useNewIdsBeep, useTick, useWakeLock } from '../lib/util'
import { useStaffVenue } from '../components/StaffGate'
import { errorText, useToast } from '../components/Feedback'
import { AgotadosSheet, CancelSheet, ConnectionBanner, useHeartbeat } from '../components/StaffKit'
import type { Occupancy, Order, OrderStatus, Station } from '../lib/types'
import { paperWidth, printOrder, setPaperWidth } from '../lib/print'

const COLS: { status: OrderStatus; title: string; next?: OrderStatus; action?: string; back?: OrderStatus }[] = [
  { status: 'pendiente', title: 'Nuevos', next: 'preparando', action: 'Empezar' },
  { status: 'preparando', title: 'En preparación', next: 'listo', action: 'Listo', back: 'pendiente' },
  { status: 'listo', title: 'En el pase', back: 'preparando' },
]

/** Pantalla de cocina o de barra (tablet o TV): comandas por columna, la más vieja primero. */
export default function Cocina({ station }: { station: Station }) {
  useTick(15000)
  useWakeLock()
  const { bundle, role, reload } = useStaffVenue()
  const { venue } = bundle
  useHeartbeat(venue.id, station)
  const allLive = useLive<Order[]>(venue.id, api.listOrders, [])
  // Al tocar un botón la comanda se mueve al instante; el servidor confirma por atrás.
  const [moved, setMoved] = useState<Record<string, Order['status']>>({})
  useEffect(() => {
    setMoved((m) => {
      const next = { ...m }
      for (const o of allLive) if (next[o.id] && next[o.id] === o.status) delete next[o.id]
      return Object.keys(next).length === Object.keys(m).length ? m : next
    })
  }, [allLive])
  const all = allLive.map((o) => (moved[o.id] ? { ...o, status: moved[o.id] } : o))
  const move = async (o: Order, to: Order['status']) => {
    setMoved((m) => ({ ...m, [o.id]: to }))
    if (!(await act(() => api.setOrderStatus(o.id, to)))) setMoved((m) => { const n = { ...m }; delete n[o.id]; return n })
  }
  const occs = useLive<Occupancy[]>(venue.id, api.listOccupancies, [])
  const occ = (o: Order) => occs.find((x) => x.id === o.occupancy_id)
  // Un retiro entra a cocina recién cuando el local lo acepta (así no se cocinan pedidos falsos).
  const hiddenTakeaway = (o: Order) => o.table_number === 0 && !occ(o)?.confirmed_at && !o.paid
  // Las comandas se cocinan aunque la mesa ya haya pagado: lo que manda es el estado, no el cobro.
  const orders = all.filter((o) => (o.station ?? 'cocina') === station && ['pendiente', 'preparando', 'listo'].includes(o.status) && !hiddenTakeaway(o))
  const labelOf = (o: Order) => o.table_number === 0 ? `Retiro ${occ(o)?.pickup_code ?? ''}` : `Mesa ${o.table_number}`
  const [autoPrint, setAutoPrint] = useState(() => { try { return localStorage.getItem(`sazona-autoprint-${station}`) === '1' } catch { return false } })
  const [paper, setPaper] = useState(paperWidth())
  const [cancelling, setCancelling] = useState<Order | null>(null)
  const [agotados, setAgotados] = useState(false)
  const { toast, node: toastNode } = useToast()
  const seen = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<string[]>([])

  useNewIdsBeep(orders.filter((o) => o.status === 'pendiente').map((o) => o.id), 2)

  // Resalta las comandas nuevas unos segundos y lleva la vista hasta la primera.
  useEffect(() => {
    const ids = orders.map((o) => o.id)
    if (!seen.current) { seen.current = new Set(ids); return }
    const nuevos = ids.filter((id) => !seen.current!.has(id))
    ids.forEach((id) => seen.current!.add(id))
    if (!nuevos.length) return
    setFresh((f) => [...f, ...nuevos])
    // comandera: imprime cada comanda nueva (en Chrome con --kiosk-printing sale sin preguntar)
    if (autoPrint) nuevos.forEach((id, k) => { const o = orders.find((x) => x.id === id); if (o) setTimeout(() => printOrder(o, labelOf(o)), k * 1200) })
    requestAnimationFrame(() => document.getElementById(`t-${nuevos[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    const t = setTimeout(() => setFresh((f) => f.filter((x) => !nuevos.includes(x))), 12000)
    return () => clearTimeout(t)
  }, [orders.map((o) => o.id).join()]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<void>, ok?: string) => {
    try { await fn(); if (ok) toast(ok, { icon: 'check' }); return true }
    catch (e) { const a = toApiError(e); toast(errorText(a.code, a.detail), { tone: 'bad' }); return false }
  }
  const canMove = role === 'owner' || role === 'kitchen' || (station === 'barra' && role === 'staff' && !!venue.staff_runs_bar)

  return (
    <>
      <ConnectionBanner venueId={venue.id} />
      <div className={`kitchen-bar st-${station}`}>
        <b>{station === 'barra' ? 'Barra' : 'Cocina'}</b>
        {venue.ordering_paused && <span className="pill warn">Pedidos por QR en pausa</span>}
        <label className="kb-toggle" title="Imprime cada comanda nueva en la impresora térmica">
          <input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); try { localStorage.setItem(`sazona-autoprint-${station}`, e.target.checked ? '1' : '0') } catch { /* */ } }} />
          Imprimir comandas
        </label>
        {autoPrint && <select className="kb-select" value={paper} onChange={(e) => { const w = e.target.value as '80' | '58'; setPaper(w); setPaperWidth(w) }} aria-label="Ancho del papel">
          <option value="80">80 mm</option><option value="58">58 mm</option></select>}
        {(role !== 'staff' || canMove) && <button className="btn small" onClick={() => setAgotados(true)}>Agotados</button>}
      </div>
      {station === 'barra' && role === 'staff' && !venue.staff_runs_bar && (
        <p className="muted small pad">Solo lectura: la barra la maneja el barman. El dueño puede activar "el mozo hace la barra" en Ajustes.</p>
      )}
      <main className={`kitchen st-${station}`}>
        {COLS.map((col) => {
          const list = orders.filter((o) => o.status === col.status).sort((a, b) => a.created_at.localeCompare(b.created_at))
          return (
            <section key={col.status} className={`kcol k-${col.status}`}>
              <h2>{col.title} <span className="count">{list.length}</span></h2>
              {list.map((o) => {
                const late = col.status !== 'listo' && Date.now() - Date.parse(o.created_at) > 20 * 60000
                return (
                  <article key={o.id} id={`t-${o.id}`} className={`ticket ${late ? 'late' : ''} ${fresh.includes(o.id) ? 'fresh' : ''}`}>
                    <header><b>{labelOf(o)}</b><span>{late ? '⚠ ' : ''}{ago(o.created_at)}</span>
                      <button className="tk-print" onClick={() => printOrder(o, labelOf(o))} aria-label="Imprimir comanda">🖨</button></header>
                    {o.table_number === 0 && <p className="tk-takeaway">PARA LLEVAR · {occ(o)?.pickup_name}{occ(o)?.pickup_ready_at ? ` · ${new Date(occ(o)!.pickup_ready_at!).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : ''}</p>}
                    <ul>
                      {o.items.map((i, k) => (
                        <li key={k}><b>{i.qty}×</b> {i.name}
                          {(i.options ?? []).map((x, j) => <span key={j} className="tk-opt">· {x.name}</span>)}
                          {i.note && <em>→ {i.note}</em>}</li>
                      ))}
                    </ul>
                    {o.note && <p className="tnote">📝 {o.note}</p>}
                    <footer>
                      <span className="small">{o.customer_name ?? (o.source === 'mozo' ? 'Cargó el mozo' : '')}{o.paid ? ' · ya pagó' : ''}</span>
                      {col.back && canMove && (
                        <button className="btn small" onClick={() => move(o, col.back!)} aria-label="Volver un paso atrás">↶</button>
                      )}
                      {col.next && canMove && (
                        <button className="btn primary" onClick={() => move(o, col.next!)}>{col.action}</button>
                      )}
                      {col.status === 'listo' && <span className="small muted">Esperando al mozo</span>}
                    </footer>
                    {canMove && (
                      <button className="ticket-cancel" onClick={() => setCancelling(o)}>Cancelar comanda…</button>
                    )}
                  </article>
                )
              })}
              {!list.length && <p className="empty">{col.status === 'pendiente' ? 'Sin comandas nuevas' : '—'}</p>}
            </section>
          )
        })}
      </main>
      {cancelling && (
        <CancelSheet title={`Cancelar comanda · mesa ${cancelling.table_number}`} onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { if (await act(() => api.cancelOrder(cancelling.id, reason), 'Comanda cancelada. Avisale al mozo.')) setCancelling(null) }} />
      )}
      {agotados && (
        <AgotadosSheet bundle={bundle} onClose={() => setAgotados(false)}
          onToggle={async (i, v) => { if (await act(() => api.setItemAvailable(i.id, v), v ? `${i.name} disponible` : `${i.name} agotado`)) reload() }} />
      )}
      {toastNode}
    </>
  )
}
