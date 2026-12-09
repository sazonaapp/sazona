import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { choiceNames, money, optionsValid, uid, unitPrice, useOnline } from '../lib/util'
import type { Heartbeat, MenuItem, VenueBundle } from '../lib/types'
import Sheet from './Sheet'
import Stepper from './Stepper'

/**
 * Piezas compartidas por las pantallas del staff: indicador de conexión y latido, cancelar con motivo,
 * agotados rápidos y la carta compacta para que el mozo cargue un pedido.
 */

/** Avisa cada minuto que esta pantalla está viva; el salón y el dueño ven "cocina sin conexión" si se corta. */
export function useHeartbeat(venueId: string, screen: Heartbeat['screen']) {
  useEffect(() => {
    const beat = () => { if (document.visibilityState === 'visible') api.heartbeat(venueId, screen).catch(() => {}) }
    beat()
    const t = setInterval(beat, 60_000)
    return () => clearInterval(t)
  }, [venueId, screen])
}

/** Cartel fijo cuando se corta internet o la pantalla de cocina deja de responder. */
export function ConnectionBanner({ venueId, watch }: { venueId: string; watch?: Heartbeat['screen'][] }) {
  const online = useOnline()
  const [stale, setStale] = useState<string[]>([])
  useEffect(() => {
    if (!watch?.length) return
    const check = () => api.listHeartbeats(venueId).then((hs) => {
      setStale(watch.filter((w) => { const h = hs.find((x) => x.screen === w); return h && Date.now() - Date.parse(h.last_seen) > 3 * 60_000 }))
    }).catch(() => {})
    check()
    const t = setInterval(check, 60_000)
    return () => clearInterval(t)
  }, [venueId, watch?.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  if (online && !stale.length) return null
  return (
    <div className="conn-banner" role="alert">
      {!online ? 'Sin conexión a internet: lo que ves puede estar desactualizado. Usá el plan B en papel si sigue así.'
        : `La pantalla de ${stale.join(' y ')} no responde hace más de 3 minutos. Revisá que esté prendida y con wifi.`}
    </div>
  )
}

const REASONS = ['Se agotó', 'El cliente se arrepintió', 'Pedido duplicado', 'Error de carga', 'Mesa equivocada']

/** Pedir un motivo (cancelar, cortesía, rechazar retiro…): queda en la auditoría y en el resumen del dueño. */
export function ReasonSheet({ title, reasons = REASONS, button, danger = true, onClose, onConfirm }: {
  title: string; reasons?: string[]; button: string; danger?: boolean; onClose: () => void; onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  return (
    <div className="ios-layer">
      <Sheet title={title} onClose={onClose}>
        <p className="lead">Elegí o escribí el motivo. Queda registrado.</p>
        <div className="chips pad-x">
          {reasons.map((r) => <button key={r} className={`chip-btn ${reason === r ? 'on' : ''}`} onClick={() => setReason(r)}>{r}</button>)}
        </div>
        <div className="group" style={{ marginTop: 12 }}>
          <label className="field"><span>Motivo</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Otro motivo" maxLength={200} /></label>
        </div>
        <button className={`btn-primary block ${danger ? 'danger' : ''}`} disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>{button}</button>
      </Sheet>
    </div>
  )
}
export function CancelSheet({ title, onClose, onConfirm }: { title: string; onClose: () => void; onConfirm: (reason: string) => void }) {
  return <ReasonSheet title={title} button="Cancelar comanda" onClose={onClose} onConfirm={onConfirm} />
}

/** Agotar o reponer platos al instante (cocina, barra, mozo). */
export function AgotadosSheet({ bundle, onClose, onToggle }: {
  bundle: VenueBundle; onClose: () => void; onToggle: (item: MenuItem, available: boolean) => void
}) {
  const [q, setQ] = useState('')
  const list = bundle.items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="ios-layer">
      <Sheet title="Agotados" onClose={onClose}>
        <p className="lead">Lo que apagás deja de aparecer para pedir en todas las mesas al instante.</p>
        <div className="group"><label className="field"><span>Buscar</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Milanesa, IPA…" /></label></div>
        {bundle.categories.map((c) => {
          const items = list.filter((i) => i.category_id === c.id)
          if (!items.length) return null
          return (
            <div key={c.id}>
              <h3 className="group-h">{c.name}</h3>
              <ul className="group">
                {items.map((i) => (
                  <li key={i.id} className="field toggle-row">
                    <span className={i.available ? '' : 'struck'}>{i.name}</span>
                    <input type="checkbox" role="switch" className="ios-switch" checked={i.available} aria-label={`${i.name} disponible`}
                      onChange={(e) => onToggle(i, e.target.checked)} />
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </Sheet>
    </div>
  )
}

/** Carta compacta para que el mozo cargue un pedido a una mesa (mesas sin celular, pedidos de palabra). */
type StaffLine = { key: string; item: MenuItem; qty: number; options: string[]; note: string }
export function StaffOrderSheet({ bundle, tableNumber, onClose, onSend }: {
  bundle: VenueBundle; tableNumber: number; onClose: () => void
  onSend: (lines: { menu_item_id: string; qty: number; note?: string; options?: string[] }[], note: string, reqId: string) => Promise<void>
}) {
  const { categories, items, venue } = bundle
  const [cat, setCat] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [lines, setLines] = useState<StaffLine[]>([])
  const [picking, setPicking] = useState<MenuItem | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [reqId] = useState(uid)
  const shown = useMemo(() => items.filter((i) => i.available && (!cat || i.category_id === cat)
    && (!q || i.name.toLowerCase().includes(q.toLowerCase()))), [items, cat, q])
  const count = lines.reduce((s, l) => s + l.qty, 0)
  const total = lines.reduce((s, l) => s + unitPrice(l.item, venue, l.options) * l.qty, 0)
  const qtyOf = (id: string) => lines.filter((l) => l.item.id === id).reduce((s, l) => s + l.qty, 0)
  const add = (item: MenuItem, options: string[] = []) => setLines((ls) => {
    const k = options.slice().sort().join(',')
    const same = ls.find((l) => l.item.id === item.id && l.options.slice().sort().join(',') === k && !l.note)
    return same ? ls.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { key: uid(), item, qty: 1, options, note: '' }]
  })
  const remove = (id: string) => setLines((ls) => {
    const t = [...ls].reverse().find((l) => l.item.id === id); if (!t) return ls
    return ls.map((l) => (l === t ? { ...l, qty: l.qty - 1 } : l)).filter((l) => l.qty > 0)
  })

  return (
    <div className="ios-layer">
      <Sheet title={`Pedido para ${tableNumber ? 'mesa ' + tableNumber : 'retiro'}`} onClose={onClose}>
        <div className="group"><label className="field"><span>Buscar</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Escribí parte del nombre" autoFocus /></label></div>
        <div className="chips pad-x" style={{ marginTop: 10 }}>
          <button className={`chip-btn ${!cat ? 'on' : ''}`} onClick={() => setCat(null)}>Todo</button>
          {categories.map((c) => <button key={c.id} className={`chip-btn ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>)}
        </div>
        <ul className="group" style={{ marginTop: 12 }}>
          {shown.map((i) => (
            <li key={i.id} className="staff-row">
              <div className="row-txt">
                <b>{i.name}</b><span className="row-price">{money(unitPrice(i, venue), venue.currency)}{(i.options ?? []).length ? ' · con opciones' : ''}</span>
              </div>
              <Stepper qty={qtyOf(i.id)} onAdd={() => ((i.options ?? []).length ? setPicking(i) : add(i))} onRemove={() => remove(i.id)} label={i.name} />
            </li>
          ))}
          {!shown.length && <li className="field"><span className="muted">No hay platos con ese nombre.</span></li>}
        </ul>
        {lines.length > 0 && (
          <>
            <h3 className="group-h">En este pedido</h3>
            <ul className="group">
              {lines.map((l) => (
                <li key={l.key} className="staff-row">
                  <div className="row-txt">
                    <b>{l.qty}× {l.item.name}</b>
                    {l.options.length > 0 && <span className="row-meta">{choiceNames(l.item, l.options).join(' · ')}</span>}
                    <input className="inline-note" placeholder="Aclaración" value={l.note} maxLength={200}
                      onChange={(e) => setLines(lines.map((x) => (x === l ? { ...x, note: e.target.value } : x)))} />
                  </div>
                  <span className="row-price">{money(unitPrice(l.item, venue, l.options) * l.qty, venue.currency)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="group" style={{ marginTop: 12 }}>
          <textarea className="plain" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nota para cocina (opcional)" maxLength={300} />
        </div>
        <button className="btn-primary block" disabled={!count || busy} onClick={async () => {
          setBusy(true)
          try { await onSend(lines.map((l) => ({ menu_item_id: l.item.id, qty: l.qty, note: l.note.trim() || undefined, options: l.options })), note, reqId) }
          finally { setBusy(false) }
        }}>{busy ? 'Enviando…' : count ? `Enviar ${count} · ${money(total, venue.currency)}` : 'Elegí qué pidieron'}</button>
      </Sheet>
      {picking && <OptionPicker item={picking} venue={venue} onClose={() => setPicking(null)} onPick={(ids) => { add(picking, ids); setPicking(null) }} />}
    </div>
  )
}

/** Elegir las opciones de un plato (guarnición, punto…) desde el panel del mozo. */
function OptionPicker({ item, venue, onClose, onPick }: { item: MenuItem; venue: VenueBundle['venue']; onClose: () => void; onPick: (ids: string[]) => void }) {
  const [ids, setIds] = useState<string[]>((item.options ?? []).filter((g) => g.min === 1 && g.max === 1).map((g) => g.choices[0]?.id).filter(Boolean) as string[])
  const toggle = (gid: string, cid: string) => {
    const g = item.options!.find((x) => x.id === gid)!; const inG = g.choices.map((c) => c.id)
    setIds((p) => g.max === 1 ? [...p.filter((x) => !inG.includes(x)), cid] : p.includes(cid) ? p.filter((x) => x !== cid)
      : p.filter((x) => inG.includes(x)).length >= g.max ? p : [...p, cid])
  }
  return (
    <Sheet title={item.name} onClose={onClose}>
      {(item.options ?? []).map((g) => (
        <div key={g.id}>
          <h3 className="group-h">{g.name} <span className="opt-rule">{g.min ? `elegí ${g.min === g.max ? g.min : 'hasta ' + g.max}` : `opcional, hasta ${g.max}`}</span></h3>
          <div className="chips pad-x wrap">
            {g.choices.map((c) => <button key={c.id} className={`chip-btn ${ids.includes(c.id) ? 'on' : ''}`} onClick={() => toggle(g.id, c.id)}>
              {c.name}{c.price ? ` +${money(c.price, venue.currency)}` : ''}</button>)}
          </div>
        </div>
      ))}
      <button className="btn-primary block" style={{ marginTop: 16 }} disabled={!optionsValid(item.options, ids)} onClick={() => onPick(ids)}>
        Agregar · {money(unitPrice(item, venue, ids), venue.currency)}</button>
    </Sheet>
  )
}
