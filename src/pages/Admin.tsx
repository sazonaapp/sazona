import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { api, featuresOf, toApiError } from '../lib/api'
import { useLive } from '../lib/useVenue'
import { addDays, appUrl, businessDayOf, downloadCsv, money, prettyPhone, resizeToWebp, toCsv } from '../lib/util'
import { useStaffVenue } from '../components/StaffGate'
import { errorText, useConfirm, useToast } from '../components/Feedback'
import { ConnectionBanner } from '../components/StaffKit'
import { extractFrames, type Frames } from '../lib/frames'
import Viewer3D from './mesa/Viewer3D'
import Sheet from '../components/Sheet'
import type { Billing, CashClosing, Category, ClubConfig, Promo, Customer, Feedback, HappyHour, Lang, MenuItem, OptionGroup, Order, SalesReport } from '../lib/types'

type Tab = 'resumen' | 'carta' | 'mesas' | 'clientes' | 'ajustes'
const TAB_LABEL: Record<Tab, string> = { resumen: 'Resumen', carta: 'Carta', mesas: 'Mesas y QR', clientes: 'Clientes', ajustes: 'Ajustes' }
const PAY: Record<string, string> = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', mercadopago: 'Mercado Pago', sin_metodo: 'Sin método' }

export default function Admin() {
  const [tab, setTab] = useState<Tab>('resumen')
  const { bundle } = useStaffVenue()
  const { toast, node } = useToast()
  const { confirm, node: confirmNode } = useConfirm()
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast(ok, { icon: 'check' }); return true }
    catch (e) { const a = toApiError(e); toast(errorText(a.code, a.detail), { tone: 'bad' }); return false }
  }
  return (
    <main className="panel admin">
      <ConnectionBanner venueId={bundle.venue.id} watch={featuresOf(bundle.venue).orders ? ['cocina'] : []} />
      <div className="subtabs" role="tablist">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>
        ))}
      </div>
      {tab === 'resumen' && <Resumen />}
      {tab === 'carta' && <Carta run={run} confirm={confirm} />}
      {tab === 'mesas' && <Mesas run={run} />}
      {tab === 'clientes' && <Clientes run={run} confirm={confirm} toast={toast} />}
      {tab === 'ajustes' && <Ajustes run={run} />}
      {node}{confirmNode}
    </main>
  )
}
type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>
type Confirm = ReturnType<typeof useConfirm>['confirm']

/* ───────── Resumen: jornada, ayer, 7 y 30 días; caja; promos ───────── */
type Range = 'hoy' | 'ayer' | '7' | '30'
const RANGE_LABEL: Record<Range, string> = { hoy: 'Jornada', ayer: 'Ayer', '7': '7 días', '30': '30 días' }

function Resumen() {
  const { bundle } = useStaffVenue()
  const { venue } = bundle
  const orders = useLive<Order[]>(venue.id, api.listOrders, [])
  const [range, setRange] = useState<Range>('hoy')
  const [rep, setRep] = useState<SalesReport | null>(null)
  const [closings, setClosings] = useState<CashClosing[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const today = businessDayOf(new Date(), venue.day_cutoff ?? 6)
  const [from, to] = range === 'hoy' ? [today, today] : range === 'ayer' ? [addDays(today, -1), addDays(today, -1)]
    : [addDays(today, -(Number(range) - 1)), today]
  const paidCount = orders.filter((o) => o.paid).length
  useEffect(() => { api.salesReport(venue.id, from, to).then(setRep).catch(() => setRep(null)) }, [venue.id, from, to, paidCount])
  useEffect(() => { api.listClosings(venue.id).then(setClosings).catch(() => {}) }, [venue.id, paidCount])
  useEffect(() => { api.listCustomers(venue.id).then(setCustomers).catch(() => {}) }, [venue.id])

  const open = orders.filter((o) => !o.paid && o.status !== 'cancelado')
  const toCollect = open.reduce((s, o) => s + o.total, 0)
  const sales = rep?.days.reduce((s, d) => s + d.cobrado, 0) ?? 0
  const tips = rep?.days.reduce((s, d) => s + d.propinas, 0) ?? 0
  const tablesN = rep?.days.reduce((s, d) => s + d.mesas, 0) ?? 0
  const optIn = customers.filter((c) => c.opt_in).length
  const newC = customers.filter((c) => businessDayOf(new Date(c.created_at), venue.day_cutoff ?? 6) >= from).length
  // barras: por día en rangos largos; en la jornada, por hora
  const bars = useMemo(() => {
    if (!rep) return []
    if (range === '7' || range === '30') {
      const n = Number(range)
      return Array.from({ length: n }, (_, k) => { const d = addDays(from, k); return { label: d.slice(8), v: rep.days.find((x) => x.day === d)?.cobrado ?? 0 } })
    }
    return rep.days.map((d) => ({ label: d.day.slice(5), v: d.cobrado }))
  }, [rep, range, from])
  const maxB = Math.max(1, ...bars.map((b) => b.v))
  const maxTop = Math.max(1, ...(rep?.top ?? []).map((t) => t.qty))

  return (
    <>
      <div className="seg range" role="radiogroup" aria-label="Período">
        {(['hoy', 'ayer', '7', '30'] as Range[]).map((r) => (
          <button key={r} role="radio" aria-checked={range === r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}>{RANGE_LABEL[r]}</button>
        ))}
      </div>
      <p className="muted small">La jornada va de {String(venue.day_cutoff ?? 6).padStart(2, '0')}:00 a {String(venue.day_cutoff ?? 6).padStart(2, '0')}:00: lo que se cobra a la 1 AM cuenta para la noche anterior.</p>
      <div className="kpis">
        <div className="kpi main"><span>Cobrado · {RANGE_LABEL[range].toLowerCase()}</span><b>{money(sales, venue.currency)}</b><small>{tablesN} mesas · propinas {money(tips, venue.currency)}</small></div>
        <div className="kpi"><span>Ticket promedio por mesa</span><b>{money(tablesN ? sales / tablesN : 0, venue.currency)}</b></div>
        {range === 'hoy'
          ? <div className="kpi"><span>Por cobrar ahora</span><b>{money(toCollect, venue.currency)}</b><small>{new Set(open.map((o) => o.table_id)).size} mesas abiertas</small></div>
          : <div className="kpi"><span>Cancelado / incobrable</span><b>{money((rep?.cancelled.total ?? 0) + (rep?.incobrable ?? 0), venue.currency)}</b><small>{rep?.cancelled.count ?? 0} comandas canceladas</small></div>}
        <div className="kpi"><span>Contactos nuevos</span><b>{newC}</b><small>{optIn} aceptan promos en total</small></div>
        {rep?.avg_response_s != null && <div className="kpi"><span>Tiempo de respuesta al llamado</span><b>{Math.max(1, Math.round(rep.avg_response_s / 60))} min</b><small>promedio del período</small></div>}
        {rep && rep.promos.enviadas > 0 && <div className="kpi"><span>Promos por WhatsApp</span><b>{rep.promos.canjeadas} / {rep.promos.enviadas}</b><small>canjeadas / enviadas</small></div>}
        {!!rep?.rating?.count && <div className="kpi"><span>Calificación de los clientes</span><b>★ {rep.rating.avg}</b><small>{rep.rating.count} opiniones</small></div>}
        {!!rep?.takeaway?.count && <div className="kpi"><span>Pedidos para retirar</span><b>{money(rep.takeaway.total, venue.currency)}</b><small>{rep.takeaway.count} retiros</small></div>}
        {!!rep?.online && <div className="kpi"><span>Cobrado online</span><b>{money(rep.online, venue.currency)}</b><small>con Mercado Pago</small></div>}
        {!!(rep?.discounts || rep?.comps) && <div className="kpi"><span>Descuentos y cortesías</span><b>{money((rep?.discounts ?? 0) + (rep?.comps ?? 0), venue.currency)}</b><small>desc. {money(rep?.discounts ?? 0, venue.currency)} · invitó la casa {money(rep?.comps ?? 0, venue.currency)}</small></div>}
      </div>
      <div className="admin-grid">
        <section className="card">
          <h3>{range === '7' || range === '30' ? 'Cobrado por día' : 'Cobrado por jornada'}</h3>
          {!bars.length && <p className="empty">Todavía no hay cobros en este período.</p>}
          {bars.length > 0 && (
            <div className="bars" role="img" aria-label="Cobrado por día">
              {bars.map((h, k) => (
                <div key={k} className="bar"><span style={{ height: `${(h.v / maxB) * 100}%` }} title={money(h.v, venue.currency)} /><small>{h.label}</small></div>
              ))}
            </div>
          )}
          <div className="methods">
            {Object.entries(rep?.by_method ?? {}).map(([m, v]) => <span key={m}><small>{PAY[m] ?? m}</small><b>{money(v, venue.currency)}</b></span>)}
          </div>
        </section>
        <section className="card">
          <h3>Lo más pedido</h3>
          {!rep?.top.length && <p className="empty">Todavía no hay pedidos.</p>}
          <ol className="top">{(rep?.top ?? []).slice(0, 8).map((t) => (
            <li key={t.name}><span>{t.name}</span><span className="top-bar"><i style={{ width: `${(t.qty / maxTop) * 100}%` }} /></span><b>{t.qty}</b></li>
          ))}</ol>
        </section>
        <FeedbackCard venueId={venue.id} />
        <section className="card">
          <h3>Cierres de caja</h3>
          {!closings.length && <p className="empty">Todavía no se cerró ningún turno. Se cierra desde la pantalla del salón.</p>}
          {closings.slice(0, 8).map((c) => {
            const exp = Object.entries(c.expected).filter(([k]) => k in PAY).reduce((s, [, v]) => s + Number(v), 0)
            const diff = c.declared?.efectivo != null ? c.declared.efectivo - (c.expected.efectivo ?? 0) : null
            return (
              <div key={c.id} className="pay-row">
                <span><b>{new Date(c.closed_at).toLocaleString('es-AR', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</b> · {c.expected.mesas ?? 0} mesas</span>
                <span><b>{money(exp, venue.currency)}</b>{diff != null && diff !== 0 && <small className={diff < 0 ? 'bad' : ''}> · efectivo {diff > 0 ? '+' : '−'}{money(Math.abs(diff), venue.currency)}</small>}</span>
                {c.note && <span className="muted small">{c.note}</span>}
              </div>
            )
          })}
        </section>
      </div>
    </>
  )
}

/* ───────── Carta ───────── */
function Carta({ run, confirm }: { run: Run; confirm: Confirm }) {
  const { bundle, reload } = useStaffVenue()
  const { venue, categories, items } = bundle
  const [editing, setEditing] = useState<Partial<MenuItem> | null>(null)
  const [newCat, setNewCat] = useState('')
  const [bulk, setBulk] = useState(false)
  const [q, setQ] = useState('')
  const shown = items.filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase()))

  return (
    <>
      <div className="row wrap gap">
        <button className="btn primary" onClick={() => setEditing({ category_id: categories[0]?.id, available: true, price: 0 })}>Nuevo plato</button>
        <button className="btn" onClick={() => setBulk(true)}>Aumentar precios…</button>
        <input className="grow" placeholder="Buscar plato" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar plato" />
        <form className="row gap" onSubmit={async (e) => {
          e.preventDefault(); if (!newCat.trim()) return
          if (await run(() => api.saveCategory({ venue_id: venue.id, name: newCat.trim(), position: categories.length + 1 }), 'Categoría creada')) { setNewCat(''); reload() }
        }}>
          <input placeholder="Nueva categoría" value={newCat} onChange={(e) => setNewCat(e.target.value)} aria-label="Nueva categoría" />
          <button className="btn">Agregar</button>
        </form>
      </div>

      {categories.map((c) => {
        const list = shown.filter((i) => i.category_id === c.id)
        if (q && !list.length) return null
        return (
          <section key={c.id} className="card">
            <CategoryHeader cat={c} run={run} onSaved={reload} />
            {list.map((i) => (
              <div key={i.id} className={`admin-item ${i.available ? '' : 'off'}`}>
                {i.image_url ? <img className="admin-thumb" src={i.image_url} alt="" loading="lazy" /> : <span className="admin-thumb empty" aria-hidden>Sin foto</span>}
                <div><b>{i.name}</b>{i.featured && <span className="pill">Recomendado</span>}{!!i.compare_at_price && <span className="pill">Oferta</span>}{i.section && <span className="muted small"> · {i.section}</span>}
                  {i.tags?.length ? <span className="muted small"> · {i.tags.join(', ')}</span> : null}</div>
                <span>{money(i.price, venue.currency)}</span>
                <label className="switch">
                  <input type="checkbox" role="switch" checked={i.available} aria-label={`${i.name} disponible`} onChange={async (e) => {
                    if (await run(() => api.setItemAvailable(i.id, e.target.checked), e.target.checked ? `${i.name} disponible` : `${i.name} agotado`)) reload()
                  }} /><span>{i.available ? 'Disponible' : 'Agotado'}</span>
                </label>
                <button className="btn small" onClick={() => setEditing(i)}>Editar</button>
              </div>
            ))}
            {!list.length && <p className="empty">Sin platos en esta categoría.</p>}
          </section>
        )
      })}

      {editing && (
        <EditItemSheet item={editing} categories={categories} venueId={venue.id} onClose={() => setEditing(null)}
          onSave={async (it) => {
            if (await run(() => api.saveItem({ ...it, name: it.name!.trim(), price: Number(it.price) || 0, venue_id: venue.id, category_id: it.category_id! }), 'Plato guardado')) { setEditing(null); reload() }
          }}
          onDelete={async () => {
            if (await confirm({ title: `¿Borrar "${editing.name}"?`, message: 'Si solo se terminó por hoy, mejor marcalo como agotado.', ok: 'Borrar', danger: true })
              && await run(() => api.deleteItem(editing.id!), 'Plato borrado')) { setEditing(null); reload() }
          }} />
      )}
      {bulk && <BulkPriceSheet categories={categories} onClose={() => setBulk(false)} onApply={async (p, cat, round) => {
        let n = 0
        if (await run(async () => { n = await api.bulkPrice(venue.id, p, cat, round) })) { setBulk(false); reload(); await confirm({ title: 'Precios actualizados', message: `Se actualizaron ${n} platos. Revisá la carta.`, ok: 'Listo' }) }
      }} />}
    </>
  )
}

/** Edición de un plato en hoja modal (no queda fuera de la pantalla en el celular), con subida de foto. */
function EditItemSheet({ item, categories, venueId, onClose, onSave, onDelete }: {
  item: Partial<MenuItem>; categories: Category[]; venueId: string; onClose: () => void
  onSave: (it: Partial<MenuItem>) => void; onDelete: () => void
}) {
  const [e, setE] = useState(item)
  const [busy, setBusy] = useState('')
  const [recording, setRecording] = useState(false)
  const [pending, setPending] = useState(false)
  useEffect(() => { if (item.id) api.listModelRequests(venueId).then((rs) => setPending(rs.some((r) => r.item_id === item.id && r.status === 'pendiente'))).catch(() => {}) }, [item.id, venueId, recording])
  const tacc = (e.tags ?? []).some((t) => /sin tacc|sin gluten|cel[ií]ac/i.test(t))
  const upload = async (f?: File) => {
    if (!f) return
    setBusy('Subiendo foto…')
    try {
      const { full, small } = await resizeToWebp(f)
      const url = await api.uploadImage(venueId, (e.name || 'plato').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40), full, small)
      setE((x) => ({ ...x, image_url: url }))
      setBusy('')
    } catch (err) { setBusy(errorText(toApiError(err).code)) }
  }
  return (
    <div className="ios-layer">
      <Sheet title={item.id ? 'Editar plato' : 'Nuevo plato'} onClose={onClose}>
        <div className="photo-pick pad-x">
          {e.image_url ? <img src={e.image_url} alt="" /> : <div className="photo-empty">Sin foto</div>}
          <label className="btn small">{e.image_url ? 'Cambiar foto' : 'Subir foto'}
            <input type="file" accept="image/*" hidden onChange={(x) => upload(x.target.files?.[0])} /></label>
          {e.image_url && <button className="btn small" onClick={() => setE({ ...e, image_url: null })}>Quitar</button>}
          {busy && <span className="muted small">{busy}</span>}
        </div>
        <div className="group">
          <label className="field"><span>Nombre</span><input value={e.name ?? ''} onChange={(x) => setE({ ...e, name: x.target.value })} maxLength={80} /></label>
          <label className="field"><span>Bajada</span><input placeholder="Corta, va debajo del nombre (ej. Cheddar y panceta)" value={e.subtitle ?? ''} maxLength={60} onChange={(x) => setE({ ...e, subtitle: x.target.value || null })} /></label>
          <label className="field"><span>Precio</span><input inputMode="numeric" value={e.price ?? ''} onChange={(x) => setE({ ...e, price: Number(x.target.value.replace(/\D/g, '')) })} /></label>
          <label className="field"><span>Precio anterior</span><input inputMode="numeric" placeholder="Para mostrarlo tachado (oferta)" value={e.compare_at_price ?? ''}
            onChange={(x) => { const v = Number(x.target.value.replace(/\D/g, '')); setE({ ...e, compare_at_price: v || null }) }} /></label>
          {!!e.compare_at_price && !!e.price && e.compare_at_price <= e.price && <p className="error pad-x">El precio anterior tiene que ser mayor al actual (si no, no se muestra).</p>}
          <label className="field"><span>Categoría</span>
            <select value={e.category_id} onChange={(x) => setE({ ...e, category_id: x.target.value })}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="field"><span>Sección</span><input placeholder="Cervezas, Pastas…" value={e.section ?? ''} onChange={(x) => setE({ ...e, section: x.target.value || null })} /></label>
        </div>
        <div className="group" style={{ marginTop: 12 }}>
          <textarea className="plain" rows={3} placeholder="Descripción: ingredientes, tamaño, acompañamiento" value={e.description ?? ''} onChange={(x) => setE({ ...e, description: x.target.value })} maxLength={300} />
        </div>
        <div className="group" style={{ marginTop: 12 }}>
          <label className="field"><span>Etiquetas</span><input placeholder="Veggie, Picante, Para compartir" value={(e.tags ?? []).join(', ')}
            onChange={(x) => setE({ ...e, tags: x.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} /></label>
          <label className="field toggle-row"><span>Recomendado al inicio</span>
            <input type="checkbox" role="switch" className="ios-switch" checked={!!e.featured} onChange={(x) => setE({ ...e, featured: x.target.checked })} /></label>
        </div>
        <OptionsEditor groups={e.options ?? []} currency="ARS" onChange={(options) => setE({ ...e, options })} />
        <TranslationsEditor item={e} onChange={(i18n) => setE({ ...e, i18n })} />
        <div className="group" style={{ marginTop: 12 }}>
          <div className="field model-row">
            <span>Plato en 3D</span>
            <span className="muted small">{e.model_url ? 'Listo: el cliente lo gira con el dedo y lo ve sobre su mesa.' : pending ? 'Pedido a Sazona: lo estamos armando.' : 'Grabá el plato dando una vuelta con el celular.'}</span>
            <button className="btn small primary" onClick={() => setRecording(true)}>{e.model_url ? 'Volver a grabar' : 'Grabar el plato'}</button>
            <label className="btn small">Subir .glb<input type="file" accept=".glb,model/gltf-binary" hidden onChange={async (x) => {
              const f = x.target.files?.[0]; if (!f) return
              if (f.size > 15 * 1024 * 1024) { setBusy('El modelo pesa más de 15 MB: pedilo más liviano.'); return }
              setBusy('Subiendo modelo…')
              try { setE({ ...e, model_url: await api.uploadFile(venueId, f.name, f) }); setBusy('') } catch (err) { setBusy(errorText(toApiError(err).code)) }
            }} /></label>
            {e.model_url && <button className="btn small" onClick={() => setE({ ...e, model_url: null })}>Quitar</button>}
          </div>
        </div>
        {recording && <Record3DSheet item={e} venueId={venueId} onClose={() => setRecording(false)} onReady={(url) => { setE({ ...e, model_url: url }); setRecording(false) }} />}
        {tacc && <p className="footnote warn">"Sin TACC" es una declaración con peso legal: solo usala si el plato está certificado y se cocina sin contaminación cruzada. Si no, poné "Consultá por alérgenos".</p>}
        <button className="btn-primary block" disabled={!e.name?.trim() || !e.category_id || !(Number(e.price) > 0) || !!busy && busy.endsWith('…')} onClick={() => onSave(e)}>Guardar</button>
        {item.id && <button className="list-btn danger" onClick={onDelete}>Borrar plato</button>}
      </Sheet>
    </div>
  )
}

/** Aumento masivo: la inflación obliga a tocar precios seguido. */
function BulkPriceSheet({ categories, onClose, onApply }: {
  categories: Category[]; onClose: () => void; onApply: (percent: number, cat: string | null, round: number) => void
}) {
  const [p, setP] = useState('10')
  const [cat, setCat] = useState<string>('')
  const [round, setRound] = useState(100)
  const n = Number(p)
  return (
    <div className="ios-layer">
      <Sheet title="Aumentar precios" onClose={onClose}>
        <p className="lead">Aplica un porcentaje a toda la carta o a una categoría, y redondea.</p>
        <div className="group">
          <label className="field"><span>Porcentaje</span><input inputMode="decimal" value={p} onChange={(e) => setP(e.target.value.replace(/[^\d.-]/g, ''))} /></label>
          <label className="field"><span>Dónde</span>
            <select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Toda la carta</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="field"><span>Redondear a</span>
            <select value={round} onChange={(e) => setRound(Number(e.target.value))}>
              {[1, 10, 50, 100, 500].map((r) => <option key={r} value={r}>$ {r}</option>)}
            </select></label>
        </div>
        <p className="footnote">Ej.: $ 12.000 + {n || 0}% → {money(Math.max(round, Math.round(12000 * (1 + (n || 0) / 100) / round) * round), 'ARS')}</p>
        <button className="btn-primary block" disabled={!(n > -50 && n <= 200) || !n} onClick={() => onApply(n, cat || null, round)}>Aplicar {n > 0 ? '+' : ''}{n || 0}%</button>
      </Sheet>
    </div>
  )
}

function CategoryHeader({ cat, run, onSaved }: { cat: Category; run: Run; onSaved: () => void }) {
  const [edit, setEdit] = useState<Category | null>(null)
  if (!edit) return (
    <div className="row"><h3>{cat.name} <span className="pill">{cat.station === 'barra' ? 'Va a barra' : 'Va a cocina'}</span></h3>
      <button className="btn small" onClick={() => setEdit(cat)}>Editar categoría</button></div>
  )
  return (
    <div className="card edit">
      <div className="grid2">
        <label>Nombre<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
        <label>Descripción<input value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
        <label>Los pedidos van a
          <select value={edit.station ?? 'cocina'} onChange={(e) => setEdit({ ...edit, station: e.target.value as Category['station'] })}>
            <option value="cocina">Pantalla de cocina</option><option value="barra">Pantalla de barra</option>
          </select>
        </label>
      </div>
      <div className="row gap">
        <button className="btn primary" onClick={async () => { if (await run(() => api.saveCategory(edit), 'Categoría guardada')) { setEdit(null); onSaved() } }}>Guardar</button>
        <button className="btn" onClick={() => setEdit(null)}>Cancelar</button>
      </div>
    </div>
  )
}

/* ───────── Mesas y QR ───────── */
function Mesas({ run }: { run: Run }) {
  const { bundle, reload } = useStaffVenue()
  const { venue, tables } = bundle
  const [qrs, setQrs] = useState<Record<string, string>>({})
  const base = appUrl(`/${venue.slug}/mesa/`)
  const active = tables.filter((t) => !t.archived_at && (t.kind ?? 'mesa') === 'mesa')

  useEffect(() => {
    Promise.all(active.map(async (t) => [t.id, await QRCode.toDataURL(base + t.number, { margin: 1, width: 360 })] as const))
      .then((e) => setQrs(Object.fromEntries(e)))
  }, [tables, base]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="row gap wrap no-print">
        <button className="btn primary" onClick={async () => {
          if (await run(() => api.addTable(venue.id, Math.max(0, ...tables.map((t) => t.number)) + 1), 'Mesa agregada')) reload()
        }}>Agregar mesa</button>
        <Link className="btn" to={`/${venue.slug}/kit`}>Kit imprimible (carteles de mesa)</Link>
        <span className="muted small">El mismo link sirve para grabar los stickers NFC. Si una mesa deja de usarse, se archiva (no se borra) para no perder su historial.</span>
      </div>
      <div className="qr-grid">
        {active.map((t) => (
          <div key={t.id} className="qr-card">
            <p className="qr-venue">{venue.name}</p>
            {qrs[t.id] && <img src={qrs[t.id]} alt={`QR mesa ${t.number}`} />}
            <b>Mesa {t.number}</b>
            <p className="small">Escaneá para ver la carta, pedir y llamar al mozo</p>
            <a className="small muted no-print" href={base + t.number} target="_blank" rel="noreferrer">{base + t.number}</a>
          </div>
        ))}
      </div>
    </>
  )
}

/* ───────── Clientes (solo el dueño) ───────── */
const BAJA = 'Respondé BAJA si no querés recibir más mensajes.'

function Clientes({ run, confirm, toast }: { run: Run; confirm: Confirm; toast: ReturnType<typeof useToast>['toast'] }) {
  const { bundle } = useStaffVenue()
  const { venue } = bundle
  const [list, setList] = useState<Customer[]>([])
  const [promo, setPromo] = useState(`¡Hola {nombre}! Te extrañamos en ${venue.name}. Esta semana tenés 15% off mostrando este código al mozo: {codigo}`)
  const [q, setQ] = useState('')
  const load = () => api.listCustomers(venue.id).then(setList).catch(() => {})
  useEffect(() => { load() }, [venue.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Solo se puede escribir a quien dio su consentimiento. La leyenda de baja va siempre (Ley 25.326, art. 27).
  const match = (c: Customer) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || (c.phone ?? '').includes(q.replace(/\D/g, '') || '§')
  const reachable = list.filter((c) => c.opt_in && c.phone)
  const shown = [...reachable, ...list.filter((c) => !c.opt_in || !c.phone)].filter(match)
  const send = async (c: Customer) => {
    try {
      const { code, phone } = await api.preparePromo(c.id, promo)
      let body = promo.replace(/\{nombre\}/g, c.name.split(' ')[0])
      body = body.includes('{codigo}') ? body.replace(/\{codigo\}/g, code) : `${body}\nCódigo: ${code}`
      const url = `https://wa.me/${phone}?text=${encodeURIComponent(`${body}\n\n${BAJA}`)}`
      const w = window.open(url, '_blank', 'noopener')
      if (!w) { await navigator.clipboard?.writeText(`${body}\n\n${BAJA}`).catch(() => {}); toast(`Código ${code} generado. El visor bloqueó WhatsApp: copiamos el mensaje.`, { icon: 'check', ms: 6000 }) }
      else toast(`Código ${code} generado: cuando lo muestren, el mozo lo carga al cobrar.`, { icon: 'check', ms: 5000 })
    } catch (e) { const a = toApiError(e); toast(errorText(a.code, a.detail), { tone: 'bad' }) }
  }
  const rows = () => [['Nombre', 'WhatsApp', 'Email', 'Acepta promos', 'Fecha de consentimiento', 'Baja', 'Visitas', 'Primera visita', 'Última visita', 'Socio del club', 'Sellos', 'Premios canjeados'],
    ...list.map((c) => [c.name, c.phone ? prettyPhone(c.phone) : '', c.email, c.opt_in ? 'sí' : 'no', c.consent_at?.slice(0, 10) ?? '', c.opt_out_at?.slice(0, 10) ?? '', c.visits, c.created_at.slice(0, 10), c.last_visit_at.slice(0, 10),
      c.club_member ? 'sí' : 'no', c.stamps ?? 0, c.rewards_redeemed ?? 0])]

  return (
    <>
      <section className="card">
        <h3>Mensaje de promo</h3>
        <textarea rows={3} value={promo} onChange={(e) => setPromo(e.target.value)} aria-label="Mensaje de promo" />
        <p className="muted small">{'{nombre}'} pone el nombre y {'{codigo}'} un código único por cliente: el mozo lo carga al cobrar y en el Resumen ves cuántas promos se canjearon. Siempre se agrega al final: <i>{BAJA}</i></p>
        <p className="muted small">El envío es desde tu WhatsApp, uno por uno: así no te bloquean el número. Si alguien responde BAJA, tocá "Dar de baja".</p>
      </section>
      <div className="row gap wrap">
        <input className="grow" placeholder="Buscar por nombre o teléfono" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" />
        <span className="muted small">{reachable.length} aceptan promos · {list.length} contactos</span>
        <button className="btn" onClick={async () => {
          if (!downloadCsv(`clientes-${venue.slug}.csv`, rows())) {
            try { await navigator.clipboard.writeText(toCsv(rows())); toast('No se pudo descargar acá: copiamos la planilla. Pegala en Excel o Google Sheets.', { icon: 'check', ms: 5000 }) }
            catch { toast('Este navegador no deja descargar ni copiar. Abrilo fuera del visor.', { tone: 'bad' }) }
          }
        }}>Exportar todo</button>
      </div>
      <div className="card table-wrap">
        <table className="clients">
          <thead><tr><th>Nombre</th><th>WhatsApp</th><th>Visitas</th>{venue.club?.enabled && <th>{venue.club.name}</th>}<th>Última</th><th /></tr></thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id} className={c.opt_in ? '' : 'muted-row'}>
                <td data-l="Nombre">{c.name}{c.email && <div className="muted small">{c.email}</div>}</td>
                <td data-l="WhatsApp">{c.phone ? prettyPhone(c.phone) : '—'}{!c.opt_in && <div className="muted small">{c.opt_out_at ? 'Se dio de baja' : 'No aceptó promos'}</div>}</td>
                <td data-l="Visitas">{c.visits}</td>
                {venue.club?.enabled && <td data-l={venue.club.name}>{c.club_member
                  ? <button className="btn small" title="Corregir sellos" onClick={async () => {
                      const v = prompt(`Sellos de ${c.name} (meta: ${venue.club!.goal})`, String(c.stamps ?? 0))
                      if (v == null) return
                      const n = Number(v); if (!Number.isInteger(n) || n < 0) return
                      if (await run(() => api.setStamps(c.id, n), 'Sellos actualizados')) load()
                    }}>{c.stamps ?? 0}/{venue.club.goal}{(c.stamps ?? 0) >= venue.club.goal ? ' 🎁' : ''}</button>
                  : <span className="muted small">—</span>}</td>}
                <td data-l="Última">{new Date(c.last_visit_at).toLocaleDateString('es-AR')}</td>
                <td className="actions">
                  {c.opt_in && c.phone && <>
                    <button className="btn small primary" onClick={() => send(c)}>Enviar promo</button>
                    <button className="btn small" onClick={async () => {
                      if (await confirm({ title: `¿Dar de baja a ${c.name}?`, message: 'No va a aparecer más para enviarle promos. No se puede volver a dar de alta desde acá.', ok: 'Dar de baja' })
                        && await run(() => api.customerOptOut(c.id), 'Dado de baja')) load()
                    }}>Dar de baja</button>
                  </>}
                  <button className="btn small" aria-label={`Borrar datos de ${c.name}`} onClick={async () => {
                    if (await confirm({ title: `¿Borrar los datos de ${c.name}?`, message: 'Usalo si la persona pide que borren sus datos. Se elimina el contacto; las ventas quedan sin nombre. No se puede deshacer.', ok: 'Borrar datos', danger: true })
                      && await run(() => api.customerDelete(c.id), 'Datos borrados')) load()
                  }}>Borrar</button>
                </td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="empty">{list.length ? 'Nadie coincide con la búsqueda.' : 'Todavía no hay clientes registrados.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}

/* ───────── Ajustes del local ───────── */
function Ajustes({ run }: { run: Run }) {
  const { bundle, reload } = useStaffVenue()
  const { venue } = bundle
  const f = featuresOf(venue)
  const [billing, setBilling] = useState<Billing | null>(null)
  useEffect(() => { api.getBilling(venue.id).then(setBilling).catch(() => {}) }, [venue.id])
  const [brand, setBrand] = useState({ name: venue.name, tagline: venue.tagline ?? '', color: venue.color, logo_url: venue.logo_url ?? null, cover_image_url: venue.cover_image_url ?? null })
  const [legal, setLegal] = useState(venue.legal_name ?? '')
  const [contact, setContact] = useState(venue.privacy_contact ?? '')
  const [address, setAddress] = useState(venue.address ?? '')
  const [cutoff, setCutoff] = useState(venue.day_cutoff ?? 6)
  const [upl, setUpl] = useState('')
  const save = async (v: Parameters<typeof api.saveVenue>[0], ok = 'Guardado') => { if (await run(() => api.saveVenue(v), ok)) reload() }
  const upload = async (key: 'logo_url' | 'cover_image_url', file?: File) => {
    if (!file) return
    setUpl(key)
    try { const { full, small } = await resizeToWebp(file); const url = await api.uploadImage(venue.id, key === 'logo_url' ? 'logo' : 'portada', full, small); setBrand((b) => ({ ...b, [key]: url })) }
    catch (e) { await run(() => Promise.reject(e)) }
    finally { setUpl('') }
  }
  const allowed = billing?.allowed_features
  const STATUS: Record<string, string> = { prueba: 'Período de prueba', activo: 'Activo', moroso: 'Pago pendiente', suspendido: 'Suspendido' }

  return (
    <>
      <section className="card">
        <h3>Marca</h3>
        <div className="brand-edit">
          <div className="brand-preview" style={{ ['--accent' as string]: brand.color, backgroundImage: brand.cover_image_url ? `url(${brand.cover_image_url})` : undefined }}>
            {brand.logo_url ? <img src={brand.logo_url} alt="" /> : <span className="brand-initial">{brand.name.slice(0, 1)}</span>}
            <b>{brand.name}</b><small>{brand.tagline}</small>
          </div>
          <div className="grid2">
            <label>Nombre<input value={brand.name} onChange={(e) => setBrand({ ...brand, name: e.target.value })} maxLength={60} /></label>
            <label>Bajada<input value={brand.tagline} onChange={(e) => setBrand({ ...brand, tagline: e.target.value })} placeholder="Cocina de puerto desde 1987" maxLength={80} /></label>
            <label>Color<input type="color" value={brand.color} onChange={(e) => setBrand({ ...brand, color: e.target.value })} /></label>
            <span className="row gap wrap">
              <label className="btn small">{upl === 'logo_url' ? 'Subiendo…' : 'Subir logo'}<input type="file" accept="image/*" hidden onChange={(e) => upload('logo_url', e.target.files?.[0])} /></label>
              <label className="btn small">{upl === 'cover_image_url' ? 'Subiendo…' : 'Subir portada'}<input type="file" accept="image/*" hidden onChange={(e) => upload('cover_image_url', e.target.files?.[0])} /></label>
              {brand.logo_url && <button className="btn small" onClick={() => setBrand({ ...brand, logo_url: null })}>Quitar logo</button>}
            </span>
          </div>
        </div>
        <button className="btn primary" disabled={!brand.name.trim() || !!upl} onClick={() => save({ id: venue.id, ...brand, name: brand.name.trim(), tagline: brand.tagline.trim() || null })}>Guardar marca</button>
      </section>

      <section className="card">
        <h3>Operación</h3>
        <label className="setting">
          <span><b>Pausar pedidos por QR</b><small>Para cuando la cocina está saturada: la carta se sigue viendo y se puede llamar al mozo, pero no pedir.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.ordering_paused} onChange={(e) => save({ id: venue.id, ordering_paused: e.target.checked }, e.target.checked ? 'Pedidos en pausa' : 'Pedidos reactivados')} />
        </label>
        <label className="setting">
          <span><b>El mozo también hace la barra</b><small>El mozo puede marcar las bebidas como listas desde la pantalla de barra.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.staff_runs_bar} onChange={(e) => save({ id: venue.id, staff_runs_bar: e.target.checked })} />
        </label>
        <label className="setting">
          <span><b>"Las imágenes son ilustrativas"</b><small>Muestra la aclaración al pie de la carta y en cada plato.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.photos_illustrative} onChange={(e) => save({ id: venue.id, photos_illustrative: e.target.checked })} />
        </label>
        <label className="setting">
          <span><b>Hora de corte de la jornada</b><small>Lo que se cobra antes de esta hora cuenta para la noche anterior.</small></span>
          <select value={cutoff} onChange={(e) => { const v = Number(e.target.value); setCutoff(v); save({ id: venue.id, day_cutoff: v }) }}>
            {[0, 3, 4, 5, 6, 7, 8, 10, 12].map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </select>
        </label>
      </section>

      <section className="card">
        <h3>Plan</h3>
        {billing && <p className="muted small">{billing.plan === 'completo' ? 'Plan completo' : 'Plan carta + mozo + cuenta'} · {STATUS[billing.status] ?? billing.status}
          {billing.trial_ends_at && billing.status === 'prueba' ? ` hasta el ${new Date(billing.trial_ends_at).toLocaleDateString('es-AR')}` : ''}
          {billing.paid_until && billing.status === 'activo' ? ` · pago hasta el ${new Date(billing.paid_until).toLocaleDateString('es-AR')}` : ''}</p>}
        <div className="setting">
          <span><b>Platos en 3D</b><small>{allowed?.modelos_3d ? 'Adicional "3D al instante": grabás el plato y el modelo se arma solo en minutos.' : 'Incluido: grabás el plato y te lo armamos nosotros en 24-48 h. Con el adicional "3D al instante" lo hacés vos en minutos.'}</small></span>
          <span className={`pill ${allowed?.modelos_3d ? 'ok' : ''}`}>{allowed?.modelos_3d ? 'Al instante' : 'Lo hace Sazona'}</span>
        </div>
        <label className="setting">
          <span><b>Pedidos desde la mesa</b><small>{allowed && !allowed.orders ? 'No incluido en tu plan. Escribinos para sumarlo.' : 'El cliente arma el pedido y llega a cocina y barra. Apagado: carta, llamar al mozo y pedir la cuenta.'}</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={f.orders} disabled={!!allowed && !allowed.orders && !f.orders}
            onChange={async (e) => { if (await run(() => api.setFeature(venue.id, 'orders', e.target.checked), 'Guardado')) reload() }} />
        </label>
        <label className="setting">
          <span><b>Base de clientes</b><small>{allowed && !allowed.customers ? 'No incluido en tu plan.' : 'Se ofrece dejar WhatsApp y aceptar promos (siempre opcional). Apagado: solo se pide el nombre.'}</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={f.customers} disabled={!!allowed && !allowed.customers && !f.customers}
            onChange={async (e) => { if (await run(() => api.setFeature(venue.id, 'customers', e.target.checked), 'Guardado')) reload() }} />
        </label>
      </section>

      <ServiceSettings run={run} />

      <section className="card">
        <h3>Datos personales (Ley 25.326)</h3>
        <p className="muted small">Aparecen en "Cómo usamos tus datos" de la carta. El local es responsable de su base; Sazona la guarda por su cuenta. Podés exportar todo y borrar a cualquier cliente desde Clientes.</p>
        <div className="grid2">
          <label>Razón social del local<input value={legal} onChange={(e) => setLegal(e.target.value)} placeholder="Ej.: La Esquina S.R.L." /></label>
          <label>Contacto para consultas de datos<input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email o WhatsApp" /></label>
          <label>Domicilio legal<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Calle 123, Mar del Plata" /></label>
        </div>
        <button className="btn primary" onClick={() => save({ id: venue.id, legal_name: legal.trim() || null, privacy_contact: contact.trim() || null, address: address.trim() || null })}>Guardar</button>
      </section>
    </>
  )
}




/* ───────── Opiniones de los clientes (las 1-3 estrellas solo las ve el dueño) ───────── */
function FeedbackCard({ venueId }: { venueId: string }) {
  const [list, setList] = useState<Feedback[]>([])
  const [filter, setFilter] = useState<'todas' | 'bajas'>('todas')
  useEffect(() => { api.listFeedback(venueId).then(setList).catch(() => {}) }, [venueId])
  const shown = list.filter((f) => (filter === 'bajas' ? f.rating <= 3 : true) && (f.comment || filter === 'bajas'))
  const avg = list.length ? Math.round(list.reduce((s, f) => s + f.rating, 0) / list.length * 10) / 10 : 0
  return (
    <section className="card">
      <h3>Lo que dicen los clientes</h3>
      {!list.length && <p className="empty">Todavía no hay opiniones. Se piden solas después de pagar.</p>}
      {list.length > 0 && <>
        <p className="muted small">★ {avg} promedio · {list.length} opiniones · {list.filter((f) => f.rating >= 4).length} con 4-5 ★ invitadas a Google · las de 1-3 ★ solo las ves vos.</p>
        <div className="seg small" role="radiogroup" style={{ margin: '8px 0' }}>
          <button role="radio" aria-checked={filter === 'todas'} className={filter === 'todas' ? 'on' : ''} onClick={() => setFilter('todas')}>Comentarios</button>
          <button role="radio" aria-checked={filter === 'bajas'} className={filter === 'bajas' ? 'on' : ''} onClick={() => setFilter('bajas')}>A mejorar (1-3 ★)</button>
        </div>
      </>}
      {shown.slice(0, 8).map((f) => (
        <div key={f.id} className={`fb-row ${f.rating <= 3 ? 'low' : ''}`}>
          <span className="fb-stars">{'★'.repeat(f.rating)}{'☆'.repeat(5 - f.rating)}</span>
          <span>{f.comment || <i className="muted">sin comentario</i>}</span>
          <small className="muted">{f.table_number ? `Mesa ${f.table_number}` : 'Retiro'} · {new Date(f.created_at).toLocaleDateString('es-AR')}</small>
        </div>
      ))}
      {list.length > 0 && !shown.length && <p className="empty">Nada por acá.</p>}
    </section>
  )
}

/* ───────── Editor de opciones del plato (guarnición, punto, extras…) ───────── */
function OptionsEditor({ groups, currency, onChange }: { groups: OptionGroup[]; currency: string; onChange: (g: OptionGroup[]) => void }) {
  const id = () => Math.random().toString(36).slice(2, 8)
  const set = (i: number, g: Partial<OptionGroup>) => onChange(groups.map((x, k) => (k === i ? { ...x, ...g } : x)))
  return (
    <div className="opt-editor">
      <h3 className="group-h">Opciones <span className="muted small">guarnición, punto de la carne, extras con precio</span></h3>
      {groups.map((g, i) => (
        <div key={g.id} className="group oe-group">
          <div className="field oe-head">
            <input value={g.name} placeholder="Ej.: Guarnición" onChange={(e) => set(i, { name: e.target.value })} aria-label="Nombre del grupo" />
            <select value={`${g.min}-${g.max}`} aria-label="Regla" onChange={(e) => { const [mn, mx] = e.target.value.split('-').map(Number); set(i, { min: mn, max: mx }) }}>
              <option value="1-1">Elegir 1 (obligatorio)</option>
              <option value="0-1">Hasta 1 (opcional)</option>
              <option value="0-2">Hasta 2 (opcional)</option>
              <option value="0-5">Hasta 5 (opcional)</option>
              <option value="1-2">1 o 2 (obligatorio)</option>
            </select>
            <button className="btn tiny" onClick={() => onChange(groups.filter((_, k) => k !== i))} aria-label="Quitar grupo">×</button>
          </div>
          {g.choices.map((c, j) => (
            <div key={c.id} className="field oe-choice">
              <input value={c.name} placeholder="Opción" onChange={(e) => set(i, { choices: g.choices.map((x, k) => (k === j ? { ...x, name: e.target.value } : x)) })} aria-label="Opción" />
              <input inputMode="numeric" value={c.price || ''} placeholder={`+ ${currency === 'ARS' ? '$' : ''} 0`} aria-label="Precio extra"
                onChange={(e) => set(i, { choices: g.choices.map((x, k) => (k === j ? { ...x, price: Number(e.target.value.replace(/\D/g, '')) } : x)) })} />
              <button className="btn tiny" onClick={() => set(i, { choices: g.choices.filter((_, k) => k !== j) })} aria-label="Quitar opción">×</button>
            </div>
          ))}
          <button className="text-link pad-x" onClick={() => set(i, { choices: [...g.choices, { id: id(), name: '', price: 0 }] })}>+ Agregar opción</button>
        </div>
      ))}
      <button className="btn small" onClick={() => onChange([...groups, { id: id(), name: '', min: 1, max: 1, choices: [{ id: id(), name: '', price: 0 }] }])}>+ Grupo de opciones</button>
    </div>
  )
}

/* ───────── Traducciones del plato (inglés y portugués) ───────── */
function TranslationsEditor({ item, onChange }: { item: Partial<MenuItem>; onChange: (i18n: MenuItem['i18n']) => void }) {
  const [open, setOpen] = useState(false)
  const i18n = item.i18n ?? {}
  const set = (l: 'en' | 'pt', k: 'name' | 'description', v: string) => onChange({ ...i18n, [l]: { ...(i18n[l] ?? {}), [k]: v } })
  return (
    <div className="tr-editor">
      <button className="text-link pad-x" onClick={() => setOpen(!open)}>{open ? 'Ocultar' : 'Traducciones'} (inglés y portugués){(i18n.en?.name || i18n.pt?.name) ? ' ✓' : ''}</button>
      {open && (['en', 'pt'] as const).map((l) => (
        <div key={l} className="group" style={{ marginTop: 8 }}>
          <label className="field"><span>{l === 'en' ? 'Inglés' : 'Portugués'}</span><input value={i18n[l]?.name ?? ''} placeholder={item.name} onChange={(e) => set(l, 'name', e.target.value)} /></label>
          <textarea className="plain" rows={2} value={i18n[l]?.description ?? ''} placeholder="Descripción" onChange={(e) => set(l, 'description', e.target.value)} />
        </div>
      ))}
    </div>
  )
}

/* ───────── Servicio: idiomas, happy hour, retiro, pagos online, reseñas, descuentos ───────── */
function ServiceSettings({ run }: { run: Run }) {
  const { bundle, reload } = useStaffVenue()
  const { venue } = bundle
  const [hh, setHh] = useState<HappyHour>(venue.happy_hour ?? { enabled: false, from: '18:00', to: '21:00', percent: 20, category_ids: [], days: [0, 1, 2, 3, 4, 5, 6] })
  const [review, setReview] = useState(venue.google_review_url ?? '')
  const [mpToken, setMpToken] = useState('')
  const [maxDisc, setMaxDisc] = useState(venue.staff_max_discount ?? 15)
  const [qr, setQr] = useState('')
  const retiroUrl = appUrl(`/${venue.slug}/retirar`)
  useEffect(() => { QRCode.toDataURL(retiroUrl, { margin: 1, width: 300 }).then(setQr).catch(() => {}) }, [retiroUrl])
  const save = async (v: Parameters<typeof api.saveVenue>[0], ok = 'Guardado') => { if (await run(() => api.saveVenue(v), ok)) reload() }
  const langs = (venue.languages ?? ['es']) as Lang[]
  const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  return (
    <>
      <section className="card">
        <h3>Cobro anticipado</h3>
        <label className="setting">
          <span><b>El pedido entra a cocina recién cuando se paga</b><small>El cliente pide desde la mesa y paga con Mercado Pago (entra solo) o elige efectivo / tarjeta: le aparece al mozo en "Por pagar", cobra y confirma. El mozo también puede mandarlo a cocina y cobrar al final.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.prepay} onChange={(e) => save({ id: venue.id, prepay: e.target.checked }, e.target.checked ? 'Cobro anticipado activado' : 'Cobro anticipado apagado')} />
        </label>
      </section>

      <ClubSettings run={run} />
      <PromosSettings run={run} />

      <section className="card">
        <h3>Idiomas de la carta</h3>
        <p className="muted small">El cliente elige el idioma arriba a la derecha (o se pone solo según su teléfono). Los platos se traducen desde "Traducciones" en cada plato.</p>
        {(['en', 'pt'] as const).map((l) => (
          <label key={l} className="setting">
            <span><b>{l === 'en' ? 'Inglés' : 'Portugués'}</b><small>{l === 'en' ? 'Turistas de todo el mundo.' : 'Turistas de Brasil, que en verano son muchos.'}</small></span>
            <input type="checkbox" role="switch" className="ios-switch" checked={langs.includes(l)}
              onChange={(e) => save({ id: venue.id, languages: e.target.checked ? [...new Set([...langs, l])] : langs.filter((x) => x !== l) })} />
          </label>
        ))}
      </section>

      <section className="card">
        <h3>Happy hour</h3>
        <label className="setting">
          <span><b>Activado</b><small>El precio baja solo en el horario elegido y la carta lo muestra tachado. Lo calcula el servidor.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={hh.enabled} onChange={(e) => setHh({ ...hh, enabled: e.target.checked })} />
        </label>
        <div className="grid2">
          <label>Desde<input type="time" value={hh.from ?? '18:00'} onChange={(e) => setHh({ ...hh, from: e.target.value })} /></label>
          <label>Hasta<input type="time" value={hh.to ?? '21:00'} onChange={(e) => setHh({ ...hh, to: e.target.value })} /></label>
          <label>Descuento (%)<input inputMode="numeric" value={hh.percent ?? ''} onChange={(e) => setHh({ ...hh, percent: Number(e.target.value.replace(/\D/g, '')) })} /></label>
        </div>
        <div className="chips wrap" style={{ margin: '8px 0' }}>
          {DAYS.map((d, i) => { const on = (hh.days ?? []).includes(i); return <button key={d} className={`chip-btn ${on ? 'on' : ''}`} onClick={() => setHh({ ...hh, days: on ? (hh.days ?? []).filter((x) => x !== i) : [...(hh.days ?? []), i] })}>{d}</button> })}
        </div>
        <div className="chips wrap" style={{ margin: '8px 0' }}>
          <span className="muted small">En:</span>
          {bundle.categories.map((c) => { const on = (hh.category_ids ?? []).includes(c.id); return <button key={c.id} className={`chip-btn ${on ? 'on' : ''}`} onClick={() => setHh({ ...hh, category_ids: on ? (hh.category_ids ?? []).filter((x) => x !== c.id) : [...(hh.category_ids ?? []), c.id] })}>{c.name}</button> })}
          {!(hh.category_ids ?? []).length && <span className="muted small">toda la carta</span>}
        </div>
        <button className="btn primary" disabled={hh.enabled && !(hh.percent && hh.percent > 0 && hh.percent <= 90)} onClick={() => save({ id: venue.id, happy_hour: hh }, 'Happy hour guardado')}>Guardar happy hour</button>
      </section>

      <section className="card">
        <h3>Pedidos para retirar</h3>
        <label className="setting">
          <span><b>Tomar pedidos para retirar</b><small>Link para la bio de Instagram, WhatsApp o un QR en la vidriera. El cliente deja nombre y WhatsApp, vos lo aceptás con el tiempo de espera y entra a cocina. Sin comisión.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.takeaway_enabled} onChange={(e) => save({ id: venue.id, takeaway_enabled: e.target.checked })} />
        </label>
        {venue.takeaway_enabled && (
          <div className="retiro-share">
            {qr && <img src={qr} alt="QR para pedir para retirar" />}
            <div>
              <p><b>{retiroUrl}</b></p>
              <button className="btn small" onClick={async () => { try { await navigator.clipboard.writeText(retiroUrl); await run(async () => {}, 'Link copiado') } catch { /* */ } }}>Copiar link</button>
              <a className="btn small" href={`https://wa.me/?text=${encodeURIComponent(`Pedí para retirar en ${venue.name}: ${retiroUrl}`)}`} target="_blank" rel="noreferrer">Compartir por WhatsApp</a>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h3>Pago desde el celular (Mercado Pago)</h3>
        <label className="setting">
          <span><b>Dejar pagar desde la mesa</b><small>El cliente paga la cuenta con Mercado Pago sin esperar al mozo. La plata entra directo a tu cuenta; la mesa queda cobrada sola.</small></span>
          <input type="checkbox" role="switch" className="ios-switch" checked={!!venue.online_payments} onChange={(e) => save({ id: venue.id, online_payments: e.target.checked })} />
        </label>
        <p className="muted small">{venue.mp_connected ? '✓ Cuenta de Mercado Pago conectada.' : 'Falta conectar tu cuenta: pegá el Access Token de producción (Mercado Pago → Tus integraciones → Credenciales).'} El token se guarda cifrado en el servidor y no se puede volver a leer.</p>
        <div className="row gap wrap">
          <input className="grow" type="password" value={mpToken} onChange={(e) => setMpToken(e.target.value)} placeholder="APP_USR-…" autoComplete="off" aria-label="Access token de Mercado Pago" />
          <button className="btn" disabled={mpToken.trim().length < 10} onClick={async () => { if (await run(() => api.setMpToken(venue.id, mpToken.trim()), 'Mercado Pago conectado')) { setMpToken(''); reload() } }}>Conectar</button>
          {venue.mp_connected && <button className="btn small" onClick={async () => { if (await run(() => api.setMpToken(venue.id, ''), 'Mercado Pago desconectado')) reload() }}>Desconectar</button>}
        </div>
      </section>

      <section className="card">
        <h3>Reseñas de Google</h3>
        <p className="muted small">Después de pagar se le pregunta al cliente cómo la pasó. Si pone 4 o 5 estrellas, se lo invita a dejar la reseña en Google; si pone 1 a 3, el comentario te llega solo a vos (en Resumen).</p>
        <div className="row gap wrap">
          <input className="grow" value={review} onChange={(e) => setReview(e.target.value)} placeholder="https://g.page/r/…/review" aria-label="Link de reseñas de Google" />
          <button className="btn" onClick={() => save({ id: venue.id, google_review_url: review.trim() || null })}>Guardar</button>
        </div>
        <p className="muted small">Lo sacás de tu Perfil de Empresa de Google → "Pedir reseñas" → copiar link.</p>
      </section>

      <section className="card">
        <h3>Descuentos</h3>
        <label className="setting">
          <span><b>Tope de descuento del mozo</b><small>Hasta cuánto puede descontar sin vos. Siempre con motivo; queda registrado. Vos no tenés tope.</small></span>
          <select value={maxDisc} onChange={(e) => { const v = Number(e.target.value); setMaxDisc(v); save({ id: venue.id, staff_max_discount: v }) }}>
            {[0, 5, 10, 15, 20, 30].map((x) => <option key={x} value={x}>{x}%</option>)}
          </select>
        </label>
      </section>
    </>
  )
}

/* ───────── Club de sellos ───────── */
function ClubSettings({ run }: { run: Run }) {
  const { bundle, reload } = useStaffVenue()
  const { venue } = bundle
  const [c, setC] = useState<ClubConfig>(venue.club ?? { enabled: false, name: `${venue.name.split(' ')[0]} Club`, goal: 5, reward: 'El próximo lo invita la casa', category_ids: [] })
  const ok = c.name.trim().length >= 2 && c.goal >= 2 && c.goal <= 50 && c.category_ids.length > 0
  return (
    <section className="card">
      <h3>Club de sellos</h3>
      <label className="setting">
        <span><b>Activado</b><small>Cada producto de las categorías elegidas suma un sello cuando se paga. Al llegar a la meta, el cliente canjea uno sin cargo desde la app. Para sumarse deja su WhatsApp: queda en tu base.</small></span>
        <input type="checkbox" role="switch" className="ios-switch" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
      </label>
      <div className="grid2">
        <label>Nombre<input value={c.name} maxLength={30} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
        <label>Sellos para el premio<input inputMode="numeric" value={c.goal} onChange={(e) => setC({ ...c, goal: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
      </div>
      <label className="block-label">Premio (como lo ve el cliente)<input value={c.reward} maxLength={80} onChange={(e) => setC({ ...c, reward: e.target.value })} /></label>
      <div className="chips wrap" style={{ margin: '8px 0' }}>
        <span className="muted small">Suman sello y se canjean:</span>
        {bundle.categories.map((x) => { const on = c.category_ids.includes(x.id); return <button key={x.id} className={`chip-btn ${on ? 'on' : ''}`} onClick={() => setC({ ...c, category_ids: on ? c.category_ids.filter((y) => y !== x.id) : [...c.category_ids, x.id] })}>{x.name}</button> })}
      </div>
      <button className="btn primary" disabled={!ok} onClick={async () => { if (await run(() => api.saveVenue({ id: venue.id, club: { ...c, name: c.name.trim(), reward: c.reward.trim() } }), 'Club guardado')) reload() }}>Guardar club</button>
      {!ok && <p className="muted small">Poné un nombre, una meta entre 2 y 50 y al menos una categoría.</p>}
    </section>
  )
}

/* ───────── Promos del carrusel del inicio (estética "che") ───────── */
function PromosSettings({ run }: { run: Run }) {
  const { bundle, reload } = useStaffVenue()
  const { venue } = bundle
  const [list, setList] = useState<Promo[]>(venue.theme?.promos ?? [])
  if (venue.theme?.style !== 'che') return null
  const upd = (i: number, p: Partial<Promo>) => setList((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)))
  return (
    <section className="card">
      <h3>Promos del inicio</h3>
      <p className="muted small">El carrusel de arriba de la carta. Si elegís un producto, al tocarla se abre ese producto (y usa su foto).</p>
      {list.map((p, i) => (
        <div key={p.id} className="promo-edit">
          <label className="setting"><span><b>{p.title || 'Promo nueva'}</b><small>{p.kicker}</small></span>
            <input type="checkbox" role="switch" className="ios-switch" checked={p.active} onChange={(e) => upd(i, { active: e.target.checked })} /></label>
          <div className="grid2">
            <label>Etiqueta<input value={p.kicker} maxLength={20} onChange={(e) => upd(i, { kicker: e.target.value })} /></label>
            <label>Producto<select value={p.item_id ?? ''} onChange={(e) => { const it = bundle.items.find((x) => x.id === e.target.value); upd(i, { item_id: it?.id ?? null, image_url: it?.image_url ?? p.image_url }) }}>
              <option value="">Ninguno</option>
              {bundle.items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
            </select></label>
          </div>
          <label className="block-label">Título<input value={p.title} maxLength={50} onChange={(e) => upd(i, { title: e.target.value })} /></label>
          <label className="block-label">Texto<input value={p.text} maxLength={110} onChange={(e) => upd(i, { text: e.target.value })} /></label>
          <div className="row gap">
            <button className="btn small" disabled={i === 0} onClick={() => setList((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })}>Subir</button>
            <button className="btn small" onClick={() => setList((l) => l.filter((_, k) => k !== i))}>Quitar</button>
          </div>
        </div>
      ))}
      <div className="row gap wrap">
        <button className="btn" onClick={() => setList((l) => [...l, { id: `p-${Date.now().toString(36)}`, kicker: 'Nuevo', title: '', text: '', image_url: null, item_id: null, gradient: 'linear-gradient(120deg,var(--brand),#f46c9f)', active: true }])}>Agregar promo</button>
        <button className="btn primary" onClick={async () => { if (await run(() => api.saveVenue({ id: venue.id, theme: { ...(venue.theme ?? {}), promos: list } }), 'Promos guardadas')) reload() }}>Guardar promos</button>
      </div>
    </section>
  )
}

/* ───────── Grabar el plato con el celular → modelo 3D ───────── */
function Record3DSheet({ item, venueId, onClose, onReady }: { item: Partial<MenuItem>; venueId: string; onClose: () => void; onReady: (url: string) => void }) {
  type Step = 'tips' | 'extrayendo' | 'vistas' | 'generando' | 'listo' | 'demo' | 'enviado' | 'error'
  const [step, setStep] = useState<Step>('tips')
  const [instant, setInstant] = useState<boolean | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => { api.getBilling(venueId).then((b) => setInstant(!!b?.allowed_features.modelos_3d)).catch(() => setInstant(false)) }, [venueId])
  const [pct, setPct] = useState(0)
  const [frames, setFrames] = useState<Frames | null>(null)
  const [err, setErr] = useState('')
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState(false)
  const pick = async (files: File[]) => {
    if (!files.length) return
    if (files[0].size > 300 * 1024 * 1024) { setErr('El video es muy largo: con 10 a 20 segundos alcanza.'); setStep('error'); return }
    setStep('extrayendo'); setPct(0)
    try { const f = await extractFrames(files, setPct); setFrames(f); setStep('vistas') }
    catch (x) { setErr(String((x as Error).message) === 'VIDEO_CORTO' ? 'El video es muy corto: grabá al menos 5 segundos dando la vuelta al plato.' : 'No pudimos leer ese video. Probá grabarlo de nuevo con la cámara del celular.'); setStep('error') }
  }
  // sin el adicional: se le manda el pedido a Sazona con las 4 vistas
  const send = async () => {
    if (!frames || !item.id) return
    setStep('generando'); setPct(0.5)
    try { await api.requestModel(venueId, item.id, frames.blobs, note); setStep('enviado') }
    catch (x) { setErr(errorText(toApiError(x).code)); setStep('error') }
  }
  const generate = async () => {
    if (!frames || !item.id) return
    setStep('generando'); setPct(0)
    try {
      const { jobId } = await api.start3d(venueId, item.id, frames.blobs)
      for (;;) {
        await new Promise((r) => setTimeout(r, api.mode === 'demo' ? 400 : 5000))
        const j = await api.job3d(jobId)
        setPct(j.progress / 100)
        if (j.status === 'listo' && j.url) { setUrl(j.url); setStep('listo'); return }
        if (j.status === 'demo') { setStep('demo'); return }
        if (j.status === 'error') { setErr(j.error ?? 'No se pudo armar el modelo.'); setStep('error'); return }
      }
    } catch (x) { setErr(errorText(toApiError(x).code)); setStep('error') }
  }
  return (
    <div className="ios-layer">
      <Sheet title={`3D: ${item.name ?? 'plato'}`} onClose={onClose}>
        {!item.id && <p className="lead">Primero guardá el plato; después grabalo para el 3D.</p>}
        {item.id && step === 'tips' && (
          <>
            <ol className="rec-tips">
              <li><b>El plato solo</b>, en una mesa despejada (sin manos ni cubiertos encima).</li>
              <li><b>Buena luz</b>, sin sombras fuertes. Cerca de una ventana es ideal.</li>
              <li><b>Dá una vuelta completa</b> alrededor, despacio, con el celular a la altura de los ojos de alguien sentado (unos 45°).</li>
              <li><b>10 a 20 segundos</b> alcanzan. Que el plato entre entero en la pantalla todo el tiempo.</li>
            </ol>
            <label className="btn-primary block rec-btn">Grabar video
              <input type="file" accept="video/*" capture="environment" hidden onChange={(x) => pick([...(x.target.files ?? [])])} /></label>
            <label className="list-btn center">o elegir un video o 1 a 4 fotos de la galería
              <input type="file" accept="video/*,image/*" multiple hidden onChange={(x) => pick([...(x.target.files ?? [])])} /></label>
            <p className="footnote">El video se procesa en tu celular: solo se suben 4 fotos del plato. {instant ? 'Tarda unos 3 a 5 minutos en armarse.' : 'Lo armamos nosotros y te avisamos en 24 a 48 h.'}</p>
          </>
        )}
        {step === 'extrayendo' && <div className="rec-progress"><p className="lead">Eligiendo las 4 mejores vistas del video…</p><progress value={pct} max={1} /></div>}
        {(step === 'vistas' || step === 'generando') && frames && (
          <>
            <p className="lead">{step === 'vistas' ? 'Estas son las vistas que vamos a usar. Si alguna salió movida o tapada, volvé a grabar.' : 'Armando el modelo 3D… podés seguir usando el panel.'}</p>
            <div className="rec-frames">{frames.previews.map((p, i) => <img key={i} src={p} alt={`Vista ${i + 1}`} />)}</div>
            {step === 'vistas' && !instant && (
              <div className="group" style={{ marginBottom: 10 }}>
                <textarea className="plain" rows={2} maxLength={300} value={note} onChange={(x) => setNote(x.target.value)} placeholder="Algo que tengamos que saber (opcional): 'la salsa va aparte', 'es para compartir'…" />
              </div>
            )}
            {step === 'vistas' && <div className="row gap">
              <button className="btn-primary grow" onClick={instant ? generate : send}>{instant ? 'Crear el plato en 3D' : 'Mandar a Sazona'}</button>
              <button className="btn" onClick={() => { setFrames(null); setStep('tips') }}>Volver a grabar</button>
            </div>}
            {step === 'vistas' && !instant && <p className="footnote">Incluido en tu plan: lo armamos nosotros. ¿Lo querés al instante, sin esperar? Pedí el adicional "3D al instante".</p>}
            {step === 'generando' && <div className="rec-progress"><progress value={pct} max={1} /><span>{Math.round(pct * 100)}%</span></div>}
          </>
        )}
        {step === 'listo' && (
          <>
            <p className="lead">¡Listo! Ya está en la carta. Revisalo antes de guardar.</p>
            <button className="btn" onClick={() => setPreview(true)}>Ver el modelo</button>
            <button className="btn-primary block" style={{ marginTop: 12 }} onClick={() => onReady(url)}>Usar este modelo</button>
          </>
        )}
        {step === 'enviado' && (
          <>
            <p className="lead">¡Listo, lo recibimos! Armamos el modelo y te avisamos en 24 a 48 h. Aparece solo en el plato cuando esté.</p>
            <button className="btn-primary block" onClick={onClose}>Entendido</button>
          </>
        )}
        {step === 'demo' && (
          <>
            <p className="lead">Las 4 vistas salieron bien. En la demo el modelo no se arma: lo genera el servicio 3D en la nube, que se activa con la cuenta real del local (tarda 3 a 5 minutos y queda en la carta solo).</p>
            <p className="footnote">Los platos que ya tienen 3D en la demo (volcán, milanesa y flan) se hicieron así, a partir de una imagen.</p>
            <button className="btn-primary block" onClick={onClose}>Entendido</button>
          </>
        )}
        {step === 'error' && (
          <>
            <p className="error">{err}</p>
            <button className="btn-primary block" onClick={() => { setErr(''); setFrames(null); setStep('tips') }}>Probar de nuevo</button>
          </>
        )}
      </Sheet>
      {preview && url && <Viewer3D src={url} name={item.name ?? ''} onClose={() => setPreview(false)} />}
    </div>
  )
}
