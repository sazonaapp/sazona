import { lazy, Suspense, useMemo, useState } from 'react'
import Sheet from '../../components/Sheet'
import Media from '../../components/Media'
import Icon from '../../components/Icon'
import Stepper from '../../components/Stepper'
import { errorText } from '../../components/Feedback'
import { toApiError } from '../../lib/api'
import { choiceNames, hhPct, lineTotal, money, normalizeArPhone, optionsValid, tr, unitPrice } from '../../lib/util'
import type { CartLine, ClubConfig, ContactData, MenuItem, MyStatus, Order, PaymentMethod, Venue } from '../../lib/types'
import type { Remembered } from '../../lib/util'
import { STATUS_T, faltan, sellos, trTag, useT } from './i18n'

const Viewer3D = lazy(() => import('./Viewer3D'))
const STEPS = ['pendiente', 'preparando', 'listo', 'entregado'] as const

/* ───────── Detalle de un plato: opciones, aclaración, 3D ───────── */
export function ItemSheet({ item, venue, inCart, ordersEnabled, illustrative, reward = false, onClose, onAdd }: {
  item: MenuItem; venue: Venue; inCart: number; ordersEnabled: boolean; illustrative: boolean; reward?: boolean; onClose: () => void
  onAdd: (qty: number, note: string | undefined, options: string[]) => void
}) {
  const { t, lang } = useT()
  const [qty, setQty] = useState(1)
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<string[]>(() =>
    // preselecciona la primera opción de los grupos obligatorios de una sola elección
    (item.options ?? []).filter((g) => g.min === 1 && g.max === 1).map((g) => g.choices[0]?.id).filter(Boolean) as string[])
  const [show3d, setShow3d] = useState(false)
  const hh = hhPct(venue, item.category_id)
  const unit = unitPrice(item, venue, picked)
  const valid = optionsValid(item.options, picked)
  const toggle = (gid: string, cid: string) => {
    const g = item.options!.find((x) => x.id === gid)!
    setPicked((p) => {
      const inG = g.choices.map((c) => c.id)
      if (g.max === 1) return [...p.filter((x) => !inG.includes(x)), cid]
      if (p.includes(cid)) return p.filter((x) => x !== cid)
      if (p.filter((x) => inG.includes(x)).length >= g.max) return p
      return [...p, cid]
    })
  }
  const name = tr(item, 'name', lang)
  return (
    <Sheet onClose={onClose} flush label={name}>
      <div className="item-media-wrap">
        <Media className="item-media" image={item.image_url} fallback={item.fallback_image_url} video={item.video_url} label={item.name} eager />
        {item.model_url && <button className="btn-3d" onClick={() => setShow3d(true)}><Icon name="cube" size={18} /> {t('ver3d')}</button>}
      </div>
      <div className="item-body">
        <h2>{name}</h2>
        {item.description && <p className="item-desc">{tr(item, 'description', lang)}</p>}
        {!!item.tags?.length && <div className="chips">{item.tags.map((x) => <span key={x} className="chip">{trTag(x, lang)}</span>)}</div>}
        <p className="item-price">
          {hh > 0 && <><s className="was">{money(item.price, venue.currency)}</s> <span className="hh-badge">{t('happyHour')} −{hh}%</span><br /></>}
          {!hh && item.compare_at_price ? <><s className="was">{money(item.compare_at_price, venue.currency)}</s>{' '}</> : null}
          {money(unitPrice(item, venue), venue.currency)}
        </p>

        {(item.options ?? []).map((g) => {
          const n = g.choices.filter((c) => picked.includes(c.id)).length
          return (
            <div key={g.id} className="opt-group">
              <h3 className="group-h">{tr(g, 'name', lang)}
                <span className={`opt-rule ${g.min > 0 && n < g.min ? 'need' : ''}`}>
                  {g.min > 0 ? (g.max === g.min ? t('elegi', { n: g.min }) : `${t('obligatorio')} · ${t('hasta', { n: g.max })}`) : `${t('opcional')} · ${t('hasta', { n: g.max })}`}
                </span>
              </h3>
              <ul className="group" role={g.max === 1 ? 'radiogroup' : 'group'} aria-label={tr(g, 'name', lang)}>
                {g.choices.map((c) => {
                  const on = picked.includes(c.id)
                  return (
                    <li key={c.id}>
                      <button className={`list-btn opt ${on ? 'picked' : ''}`} role={g.max === 1 ? 'radio' : 'checkbox'} aria-checked={on}
                        disabled={!ordersEnabled} onClick={() => toggle(g.id, c.id)}>
                        <span className={`opt-mark ${g.max === 1 ? 'radio' : 'check'} ${on ? 'on' : ''}`} />
                        <span className="list-txt"><b>{tr(c, 'name', lang)}</b></span>
                        {c.price > 0 && <span className="row-price">+{money(c.price, venue.currency)}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}

        {ordersEnabled && (
          <div className="group inset">
            <label className="field">
              <span>{t('aclaracion')}</span>
              <input placeholder={t('aclaracionPh')} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
        )}
        {ordersEnabled && inCart > 0 && <p className="footnote">{t('yaTenes', { n: inCart })}</p>}
        <p className="footnote">{t('alergias')}{illustrative ? ' ' + t('imagenIlus') : ''}</p>
      </div>
      {ordersEnabled && (
        <div className="sheet-footer">
          {!reward && <Stepper size="lg" qty={qty} onAdd={() => setQty(Math.min(qty + 1, 50))} onRemove={() => setQty(Math.max(1, qty - 1))} />}
          <button className="btn-primary grow" disabled={!valid} onClick={() => onAdd(reward ? 1 : qty, note.trim() || undefined, picked)}>
            {!valid ? t('completaOpciones') : reward ? `${t('clubPremioLinea', { x: venue.club?.name ?? '' })} · ${money(0, venue.currency)}` : `${t('agregar')} · ${money(unit * qty, venue.currency)}`}
          </button>
        </div>
      )}
      {show3d && item.model_url && (
        <Suspense fallback={null}><Viewer3D src={item.model_url} poster={item.image_url ?? undefined} name={name} onClose={() => setShow3d(false)} /></Suspense>
      )}
    </Sheet>
  )
}

/* ───────── Carrito: una línea por plato + opciones + aclaración ───────── */
export function CartSheet({ cart, venue, prepay = false, onClose, onQty, onNote, onSend }: {
  cart: CartLine[]; venue: Venue; prepay?: boolean; onClose: () => void
  onQty: (key: string, d: number) => void; onNote: (key: string, n: string) => void; onSend: (note: string) => Promise<void>
}) {
  const { t, lang } = useT()
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const total = cart.reduce((s, l) => s + lineTotal(l, venue), 0)
  return (
    <Sheet title={t('tuPedido')} onClose={onClose}>
      {!cart.length && <p className="lead">{t('vacio')}</p>}
      <ul className="group">
        {cart.map((l) => {
          const opts = choiceNames(l.item, l.options, lang)
          return (
            <li key={l.key} className="cart-row">
              <Media className="thumb sm" image={l.item.image_url} fallback={l.item.fallback_image_url} label={l.item.name} small />
              <div className="row-txt">
                <b>{tr(l.item, 'name', lang)}</b>
                {opts.length > 0 && <small className="opts">{opts.join(' · ')}</small>}
                {l.reward && <small className="reward-tag">{t('clubPremioLinea', { x: venue.club?.name ?? '' })}</small>}
                <span className="row-price">{money(lineTotal(l, venue), venue.currency)}</span>
                <input className="inline-note" placeholder={t('agregarAcl')} value={l.note ?? ''} maxLength={200}
                  aria-label={`${t('aclaracion')}: ${l.item.name}`} onChange={(e) => onNote(l.key, e.target.value)} />
              </div>
              <Stepper qty={l.qty} onAdd={() => { if (!l.reward) onQty(l.key, 1) }} onRemove={() => onQty(l.key, -1)} />
            </li>
          )
        })}
      </ul>
      <h3 className="group-h">{t('paraCocina')}</h3>
      <div className="group">
        <textarea className="plain" rows={2} maxLength={300} placeholder={t('algoMas')} value={note}
          aria-label={t('paraCocina')} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="totals"><span>{t('total')}</span><b>{money(total, venue.currency)}</b></div>
      <button className="btn-primary block" disabled={sending || !cart.length}
        onClick={async () => { setSending(true); try { await onSend(note) } finally { setSending(false) } }}>
        {sending ? t('enviando') : prepay && total > 0 ? `${t('enviarYPagar')} · ${money(total, venue.currency)}` : t('enviarPedido')}
      </button>
    </Sheet>
  )
}

/* ───────── Nombre (obligatorio) + contacto y promos (opcionales); en retiro, WhatsApp obligatorio ───────── */
export function ContactSheet({ venue, mode, askContact, initialName, remembered, onClose, onPrivacy, onDone }: {
  venue: Venue; mode: 'order' | 'promos' | 'takeaway'; askContact: boolean; initialName: string; remembered: Remembered | null
  onClose: () => void; onPrivacy: () => void; onDone: (d: ContactData, remember: boolean) => Promise<void>
}) {
  const { t } = useT()
  const [name, setName] = useState(initialName || remembered?.name || '')
  const [phone, setPhone] = useState(remembered?.phone ?? '')
  const [email, setEmail] = useState(remembered?.email ?? '')
  const [remember, setRemember] = useState(!!remembered)
  const [optIn, setOptIn] = useState(false)          // SIEMPRE apagado: el consentimiento tiene que ser expreso
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const phoneOk = !phone.trim() || !!normalizeArPhone(phone)
  const needPhone = mode === 'takeaway'
  const valid = name.trim().length >= 2 && phoneOk && (!needPhone || !!phone.trim()) && (mode !== 'promos' || (!!phone.trim() && optIn))
  const consentText = t('consent', { v: venue.name })
  const showPhone = askContact || needPhone

  return (
    <Sheet title={mode === 'promos' ? t('promosDe', { v: venue.name }) : mode === 'takeaway' ? t('retiroDatos') : t('aNombre')} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault(); if (!valid) return
        setBusy(true); setErr('')
        try {
          await onDone({ name: name.trim(), phone: phone.trim() || undefined, email: email.trim() || undefined,
            opt_in: optIn && !!phone.trim(), consent_text: optIn ? consentText : undefined }, remember)
        } catch (x) { const a = toApiError(x); setErr(errorText(a.code, a.detail)); setBusy(false) }
      }}>
        <p className="lead">{mode === 'order' ? t('paraQue') : mode === 'takeaway' ? t('retiroLead') : t('dejaWa')}</p>
        <div className="group">
          <label className="field"><span>{t('nombre')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('tuNombre')} autoComplete="given-name" maxLength={60} required /></label>
          {showPhone && (
            <label className="field"><span>WhatsApp</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder={mode === 'order' ? t('opcionalPh') : '223 555 1234'}
                autoComplete="tel" aria-invalid={!phoneOk} required={needPhone} /></label>
          )}
          {askContact && phone.trim() && mode !== 'takeaway' && (
            <label className="field"><span>Email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('opcionalPh')} autoComplete="email" /></label>
          )}
        </div>
        {!phoneOk && <p className="error">{t('telInvalido')}</p>}
        {askContact && (
          <label className={`consent ${phone.trim() ? '' : 'off'}`}>
            <input type="checkbox" checked={optIn} disabled={!phone.trim()} onChange={(e) => setOptIn(e.target.checked)} />
            <span>{consentText}</span>
          </label>
        )}
        <label className="consent">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>{t('recordar')}</span>
        </label>
        <p className="footnote">
          {askContact || needPhone ? <>{t('guardaLocal', { v: venue.legal_name || venue.name })} </> : <>{t('soloNombre')} </>}
          <button type="button" className="text-link" onClick={onPrivacy}>{t('comoUsamos')}</button>
        </p>
        {err && <p className="error">{err}</p>}
        <button className="btn-primary block" disabled={!valid || busy}>
          {busy ? t('unSegundo') : mode === 'promos' ? (optIn ? t('sumarme') : t('marcaCasilla')) : t('continuarEnviar')}
        </button>
      </form>
    </Sheet>
  )
}

/* ───────── Pedir la cuenta: método, dividir (iguales o por plato), propina, pagar online ───────── */
const TIPS = [0, 10, 15]

export function BillSheet({ tableTotal, subtotal, discount, tableOrders, myOrders, currency, allowWithoutTotal, online, onClose, onWaiter, onAsk, onPayOnline }: {
  tableTotal: number; subtotal: number; discount: number; tableOrders: Order[]; myOrders: Order[]; currency: string; allowWithoutTotal: boolean; online: boolean
  onClose: () => void; onWaiter: () => void
  onAsk: (o: { payment?: PaymentMethod; split?: number; tip?: number }) => Promise<void>
  onPayOnline: (tip: number) => Promise<void>
}) {
  const { t, lang } = useT()
  const PAYMENTS: { id: PaymentMethod; label: string; icon: string; hint: string }[] = [
    { id: 'efectivo', label: t('efectivo'), icon: 'cash', hint: t('efectivoH') },
    { id: 'tarjeta', label: t('tarjeta'), icon: 'card', hint: t('tarjetaH') },
    { id: 'mercadopago', label: t('mp'), icon: 'phone', hint: t('mpH') },
  ]
  const [payment, setPayment] = useState<PaymentMethod | null>(null)
  const [split, setSplit] = useState(1)
  const [tip, setTip] = useState<number | null>(null)     // sin propina preseleccionada
  const [busy, setBusy] = useState(false)
  const [byPlate, setByPlate] = useState(false)
  const [mine, setMine] = useState<string[]>([])           // líneas que marcó como suyas: `${orderId}:${idx}`
  const [shares, setShares] = useState<Record<string, number>>({})   // entre cuántos se comparte esa línea
  const myTotal = myOrders.reduce((s, o) => s + o.total, 0)
  const withTip = tableTotal * (1 + (tip ?? 0) / 100)
  const lines = useMemo(() => tableOrders.filter((o) => o.status !== 'cancelado').flatMap((o) => o.items.map((it, i) => ({ key: `${o.id}:${i}`, it }))).filter((l) => !l.it.comp), [tableOrders])
  // mi parte por plato: lo marcado, dividido entre los que lo comparten, con el descuento proporcional y la propina
  const myPlates = lines.filter((l) => mine.includes(l.key)).reduce((s, l) => s + (l.it.price * l.it.qty) / (shares[l.key] ?? 1), 0)
  const ratio = subtotal > 0 ? (subtotal - discount) / subtotal : 1
  const myShare = Math.round(myPlates * ratio * (1 + (tip ?? 0) / 100))

  if (tableTotal <= 0 && !allowWithoutTotal) return (
    <Sheet title={t('pedirCuenta')} onClose={onClose}>
      <p className="lead">{t('sinConsumo')}</p>
      <button className="btn-primary block" onClick={onWaiter}>{t('llamarMozo')}</button>
    </Sheet>
  )

  return (
    <Sheet title={t('pedirCuenta')} onClose={onClose}>
      {tableTotal > 0 ? (
        <div className="bill-total">
          <small>{t('totalMesa')}</small><b>{money(tableTotal, currency)}</b>
          {discount > 0 && <small>{t('descuento')}: −{money(discount, currency)}</small>}
          {myTotal > 0 && myTotal !== subtotal && <small>{t('loTuyo', { x: money(myTotal, currency) })}</small>}
        </div>
      ) : <p className="lead">{t('elegiComo')}</p>}

      {online && tableTotal > 0 && (
        <button className="pay-online" disabled={busy} onClick={async () => { setBusy(true); try { await onPayOnline(tip ?? 0) } finally { setBusy(false) } }}>
          <span className="list-icon mp"><Icon name="phone" size={20} /></span>
          <span className="list-txt"><b>{busy ? t('pagando') : t('pagarAhora')}</b><small>{money(withTip, currency)} · {t('pagarAhoraH')}</small></span>
          <Icon name="chevron" size={16} />
        </button>
      )}

      <h3 className="group-h">{t('comoPagan')}</h3>
      <ul className="group" role="radiogroup" aria-label={t('comoPagan')}>
        {PAYMENTS.map((p) => (
          <li key={p.id}>
            <button className={`list-btn ${payment === p.id ? 'picked' : ''}`} role="radio" aria-checked={payment === p.id} onClick={() => setPayment(p.id)}>
              <span className="list-icon"><Icon name={p.icon} size={20} /></span>
              <span className="list-txt"><b>{p.label}</b><small>{p.hint}</small></span>
              {payment === p.id && <Icon name="check" size={18} stroke={2.4} />}
            </button>
          </li>
        ))}
      </ul>

      <h3 className="group-h">{t('dividen')}</h3>
      <div className="group split-row">
        <span className="list-txt"><b>{split === 1 ? t('todoJunto') : t('enPartes', { n: split })}</b>
          {split > 1 && tableTotal > 0 && <small>{t('cadaUno', { x: money(withTip / split, currency) })}</small>}</span>
        <Stepper qty={split} onAdd={() => setSplit(Math.min(split + 1, 30))} onRemove={() => setSplit(Math.max(1, split - 1))} />
      </div>
      {lines.length > 1 && (
        <button className="text-link pad-x" onClick={() => setByPlate(!byPlate)}>{t('porPlato')}</button>
      )}
      {byPlate && (
        <div className="plate-split">
          <p className="footnote">{t('porPlatoH')}</p>
          <ul className="group">
            {lines.map(({ key, it }) => {
              const on = mine.includes(key)
              return (
                <li key={key} className="plate-row">
                  <button className={`list-btn ${on ? 'picked' : ''}`} role="checkbox" aria-checked={on}
                    onClick={() => setMine(on ? mine.filter((x) => x !== key) : [...mine, key])}>
                    <span className={`opt-mark check ${on ? 'on' : ''}`} />
                    <span className="list-txt"><b>{it.qty}× {it.name}</b>{(it.options?.length ?? 0) > 0 && <small>{it.options!.map((o) => o.name).join(' · ')}</small>}</span>
                    <span className="row-price">{money(it.price * it.qty, currency)}</span>
                  </button>
                  {on && (
                    <div className="share-step">
                      <small>{lang === 'es' ? 'Entre' : lang === 'en' ? 'Shared by' : 'Entre'}</small>
                      <Stepper qty={shares[key] ?? 1} onAdd={() => setShares({ ...shares, [key]: Math.min((shares[key] ?? 1) + 1, 20) })}
                        onRemove={() => setShares({ ...shares, [key]: Math.max(1, (shares[key] ?? 1) - 1) })} />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <div className="totals"><span>{t('tuParte')}{tip ? ` (${t('conPropina')})` : ''}</span><b>{money(myShare, currency)}</b></div>
        </div>
      )}

      <h3 className="group-h">{t('propina')}</h3>
      <div className="segmented tip" role="radiogroup" aria-label={t('propina')}>
        {TIPS.map((x) => (
          <button key={x} role="radio" aria-checked={tip === x} className={tip === x ? 'on' : ''} onClick={() => setTip(x)}>
            {x === 0 ? t('sinPropina') : `${x}%`}
          </button>
        ))}
      </div>
      {tip && tableTotal > 0 ? <p className="footnote">{t('totalConPropina', { x: money(withTip, currency) })}</p> : null}

      <button className="btn-primary block" disabled={!payment || busy}
        onClick={async () => { setBusy(true); try { await onAsk({ payment: payment!, split: split > 1 ? split : undefined, tip: tip ?? undefined }) } finally { setBusy(false) } }}>
        {busy ? t('avisando') : payment ? t('pedirCuenta') : t('elegiPago')}
      </button>
      <p className="footnote">{t('pagoConMozo')}</p>
    </Sheet>
  )
}

/* ───────── Seguimiento ───────── */
export function OrdersSheet({ orders, currency, venueName, showPromo, optIn, pickup, kind, online, total, prepay, onPayOnline, onPromo, onOptOut, onClose }: {
  orders: Order[]; currency: string; venueName: string; showPromo: boolean; optIn: boolean
  prepay?: { total: number; waiting: string | null; onPay: () => void } | null
  pickup?: { code: string; ready_at: string | null; paid: boolean } | null; kind: 'mesa' | 'retiro'; online: boolean; total: number
  onPayOnline: () => void; onPromo: () => void; onOptOut: () => void; onClose: () => void
}) {
  const { t, lang } = useT()
  const live = orders.filter((o) => o.status !== 'cancelado')
  const sum = live.reduce((s, o) => s + o.total, 0)
  const allReady = live.length > 0 && live.every((o) => ['listo', 'entregado'].includes(o.status))
  return (
    <Sheet title={kind === 'retiro' ? t('retiro') : t('tusPedidos')} onClose={onClose}>
      {pickup && (
        <div className={`pickup-card ${allReady ? 'ready' : ''}`}>
          <small>{t('retiroCodigo')}</small>
          <b>{pickup.code}</b>
          <span>{allReady ? t('retiroListo') : pickup.ready_at
            ? t('retiroListoA', { x: new Date(pickup.ready_at).toLocaleTimeString(lang === 'en' ? 'en-US' : 'es-AR', { hour: '2-digit', minute: '2-digit' }) })
            : t('retiroEsperando')}</span>
          {pickup.paid && <span className="pill ok">{t('retiroPagado')}</span>}
        </div>
      )}
      {!orders.length && <p className="lead">{t('sinPedidos')}</p>}
      <div className="stack">
        {orders.map((o) => {
          const idx = STEPS.indexOf(o.status as typeof STEPS[number])
          const [title, hint] = STATUS_T[o.status]
          return (
            <div key={o.id} className={`group order-card s-${o.status}`}>
              <div className="order-head">
                <span className={`status-dot s-${o.status}`} />
                <span className="list-txt"><b>{title[lang]}{o.station === 'barra' ? ` · ${t('barra')}` : ''}</b>
                  <small>{o.station === 'barra' && o.status === 'pendiente' ? t('barraTiene') : o.station === 'barra' && o.status === 'preparando' ? t('preparandoBarra') : hint[lang]}</small></span>
                <span className="row-price">{money(o.total, currency)}</span>
              </div>
              {o.status !== 'cancelado' && <div className="track">{STEPS.map((s, i) => <span key={s} className={i <= idx ? 'on' : ''} />)}</div>}
              <p className="order-items">{o.items.map((i) => `${i.qty}× ${i.name}${i.options?.length ? ` (${i.options.map((x) => x.name).join(', ')})` : ''}${i.note ? ` · ${i.note}` : ''}${i.comp ? ` · ${t('invitaCasa')}` : ''}`).join(' · ')}</p>
            </div>
          )
        })}
      </div>
      {live.length > 0 && <div className="totals"><span>{t('loQuePediste')}</span><b>{money(sum, currency)}</b></div>}
      {prepay && prepay.total > 0 && !prepay.waiting && (
        <button className="btn-primary block" onClick={prepay.onPay}>{t('pagarPedido')} · {money(prepay.total, currency)}</button>
      )}
      {prepay?.waiting && <p className="footnote center"><b>{t('esperandoMozo')}.</b> {t('esperandoMozoH', { x: prepay.waiting })}</p>}
      {kind === 'retiro' && !pickup?.paid && total > 0 && (
        <>
          <p className="footnote">{t('pagarAlRetirar')}</p>
          {online && <button className="btn-primary block" onClick={onPayOnline}>{t('pagarAhora')} · {money(total, currency)}</button>}
        </>
      )}
      {kind === 'mesa' && orders.length > 0 && <p className="footnote">{t('cambiarAlgo')}</p>}
      {showPromo && (
        <button className="promo-card" onClick={onPromo}>
          <Icon name="sparkle" size={20} />
          <span><b>{t('sumasPromos', { v: venueName })}</b><small>{t('sumasPromosH')}</small></span>
          <Icon name="chevron" size={16} />
        </button>
      )}
      {optIn && <p className="footnote">{t('suscripto')} <button className="text-link" onClick={onOptOut}>{t('noMas')}</button></p>}
    </Sheet>
  )
}

/* ───────── Reseña: estrellas + comentario (opcional). 4-5 → se invita a Google; 1-3 → queda en privado para el dueño ───────── */
export function FeedbackSheet({ onClose, onSend }: { onClose: () => void; onSend: (rating: number, comment: string) => Promise<string | null> }) {
  const { t } = useT()
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [step, setStep] = useState<'rate' | 'google' | 'done'>('rate')
  const [google, setGoogle] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const labels = t('calif').split('|')
  const send = async () => {
    setBusy(true)
    try {
      const g = await onSend(rating, comment.trim())
      // si dejó un comentario lindo, lo copiamos para que lo pegue en Google sin volver a escribirlo
      if (g && comment.trim()) { try { await navigator.clipboard.writeText(comment.trim()); setCopied(true) } catch { /* sin permiso de portapapeles */ } }
      setGoogle(g); setStep(g ? 'google' : 'done')
    } finally { setBusy(false) }
  }
  return (
    <Sheet title={t('comoEstuvo')} onClose={onClose}>
      {step === 'rate' && (
        <>
          <p className="lead">{t('comoEstuvoH')}</p>
          <div className="stars" role="radiogroup" aria-label={t('comoEstuvo')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={rating === n} aria-label={labels[n - 1]} className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>
            ))}
          </div>
          <p className="stars-label">{rating ? labels[rating - 1] : t('tocaEstrellas')}</p>
          {rating > 0 && (
            <>
              <div className="group"><textarea className="plain" rows={3} maxLength={600} value={comment} onChange={(e) => setComment(e.target.value)}
                placeholder={rating >= 4 ? t('queTeGusto') : t('queMejorar')} aria-label={t('comentarioOpc')} autoFocus /></div>
              <button className="btn-primary block" disabled={busy} onClick={send}>{t('enviar')}</button>
            </>
          )}
          <button className="text-link pad-x" onClick={onClose}>{t('ahoraNo')}</button>
        </>
      )}
      {step === 'google' && google && (
        <>
          <p className="lead">{t('graciasGoogle')}</p>
          {copied && <p className="footnote ok-note">{t('copiado')}</p>}
          <a className="btn-primary block google" href={google} target="_blank" rel="noreferrer" onClick={() => setTimeout(onClose, 300)}>{t('irGoogle')}</a>
          <button className="text-link pad-x" onClick={onClose}>{t('ahoraNo')}</button>
        </>
      )}
      {step === 'done' && (
        <>
          <p className="lead">{t('graciasOpinion')}</p>
          <button className="btn-primary block" onClick={onClose}>OK</button>
        </>
      )}
    </Sheet>
  )
}

/* ───────── Cobro anticipado: elegir cómo pagar lo que pedí (entra a cocina al confirmarse) ───────── */
export function PaySheet({ total, currency, online, onPay, onClose }: {
  total: number; currency: string; online: boolean; onPay: (m: PaymentMethod) => Promise<void>; onClose: () => void
}) {
  const { t } = useT()
  const [busy, setBusy] = useState<PaymentMethod | null>(null)
  const go = async (m: PaymentMethod) => { setBusy(m); try { await onPay(m) } finally { setBusy(null) } }
  return (
    <Sheet title={t('pagarTitulo')} onClose={onClose}>
      <p className="lead">{t('pagarSub')}</p>
      <div className="pay-total"><span>{t('total')}</span><b>{money(total, currency)}</b></div>
      {online && (
        <button className="btn-primary block pay-mp" disabled={!!busy} onClick={() => go('mercadopago')}>
          {busy === 'mercadopago' ? t('unSegundo') : <><b>{t('pagarMP')}</b><small>{t('pagarMPsub')}</small></>}
        </button>
      )}
      <div className="pay-alt">
        <button className="pay-opt" disabled={!!busy} onClick={() => go('efectivo')}>
          <Icon name="cash" size={22} /><span><b>{t('pagarEfectivo')}</b><small>{t('pagarMozoSub')}</small></span>
        </button>
        <button className="pay-opt" disabled={!!busy} onClick={() => go('tarjeta')}>
          <Icon name="card" size={22} /><span><b>{t('pagarTarjeta')}</b><small>{t('pagarMozoSub')}</small></span>
        </button>
      </div>
    </Sheet>
  )
}

/* ───────── Club de sellos: tarjeta, alta con WhatsApp y canje del premio ───────── */
export function ClubSheet({ venue, cfg, club, invite, initialName, remembered, rewardItems, onJoin, onRedeem, onPrivacy, onClose }: {
  venue: Venue; cfg: ClubConfig; club: MyStatus['club'] | null; invite: boolean; initialName: string; remembered: Remembered | null
  rewardItems: MenuItem[]; onJoin: (name: string, phone: string, optIn: boolean, consent: string) => Promise<void>
  onRedeem: (item: MenuItem) => void; onPrivacy: () => void; onClose: () => void
}) {
  const { t, lang } = useT()
  const [name, setName] = useState(initialName || remembered?.name || '')
  const [phone, setPhone] = useState(remembered?.phone ?? '')
  const [optIn, setOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const member = !!club?.member
  const stamps = club?.stamps ?? 0
  const phoneOk = !!normalizeArPhone(phone)
  const consentText = t('consent', { v: venue.name })
  return (
    <Sheet title={cfg.name} onClose={onClose}>
      <div className="club-card">
        <div className="club-card-top"><b>{cfg.name}</b><span>{member ? t('clubSellos', { x: Math.min(stamps, cfg.goal), y: cfg.goal }) : t('clubSoloSocios')}</span></div>
        <div className="club-stamps">
          {Array.from({ length: cfg.goal }, (_, i) => (
            <span key={i} className={member && i < stamps ? 'on' : ''}>{member && i < stamps ? <Icon name="check" size={18} stroke={3} /> : i === cfg.goal - 1 ? <Icon name="gift" size={18} /> : null}</span>
          ))}
        </div>
        <small>{cfg.reward}</small>
      </div>

      {!member && (
        <form className="stack" onSubmit={async (e) => {
          e.preventDefault(); if (!phoneOk || name.trim().length < 2) return
          setBusy(true); setErr('')
          try { await onJoin(name.trim(), phone.trim(), optIn, consentText) }
          catch (x) { const a = toApiError(x); setErr(errorText(a.code, a.detail)) } finally { setBusy(false) }
        }}>
          <h3 className="club-h">{invite ? t('clubSumaPedido') : t('clubSumate', { x: cfg.name })}</h3>
          <p className="lead">{invite && (club?.earnedNow ?? 0) > 0 ? t('clubSumaPedidoH', { x: sellos(club!.earnedNow, lang) }) : t('clubSumateH')}</p>
          <div className="group">
            <label className="field"><span>{t('nombre')}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('tuNombre')} autoComplete="given-name" maxLength={60} required /></label>
            <label className="field"><span>WhatsApp</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="2920 555 123" autoComplete="tel" required /></label>
          </div>
          {phone.trim() && !phoneOk && <p className="error">{t('telInvalido')}</p>}
          <label className="consent">
            <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
            <span>{consentText}</span>
          </label>
          <p className="footnote">{t('guardaLocal', { v: venue.legal_name || venue.name })} <button type="button" className="text-link" onClick={onPrivacy}>{t('comoUsamos')}</button></p>
          {err && <p className="error">{err}</p>}
          <button className="btn-primary block" disabled={busy || !phoneOk || name.trim().length < 2}>{busy ? t('unSegundo') : t('clubAnotarme')}</button>
          {invite && <button type="button" className="text-link pad-x" onClick={onClose}>{t('ahoraNo')}</button>}
        </form>
      )}

      {member && club?.canRedeem && (
        <>
          <h3 className="club-h">{t('clubCanjear')}</h3>
          <p className="lead">{t('clubCanjearH')}</p>
          <ul className="group">
            {rewardItems.map((i) => (
              <li key={i.id}>
                <button className="list-btn club-pick" onClick={() => onRedeem(i)}>
                  <Media className="thumb sm" image={i.image_url} fallback={i.fallback_image_url} label={i.name} small />
                  <span className="list-txt"><b>{tr(i, 'name', lang)}</b><small><s>{money(i.price, venue.currency)}</s> {money(0, venue.currency)}</small></span>
                  <Icon name="plus" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {member && !club?.canRedeem && <p className="lead center">{t('clubFalta', { x: faltan(Math.max(0, cfg.goal - stamps), lang) })}</p>}
    </Sheet>
  )
}

/* ───────── Privacidad (Ley 25.326, art. 6) ───────── */
export function PrivacySheet({ venue, onClose }: { venue: Venue; onClose: () => void }) {
  const who = venue.legal_name || venue.name
  return (
    <Sheet title="Cómo usamos tus datos" onClose={onClose}>
      <div className="legal">
        <p><b>Quién los guarda.</b> {who}{venue.address ? ` (${venue.address})` : ''} es responsable de la base de datos de sus clientes. Sazona le da el sistema y guarda los datos por cuenta del local, sin usarlos para nada más.</p>
        <p><b>Qué datos y para qué.</b> Tu nombre, para identificar tu pedido. Si lo dejás, tu WhatsApp y email, para avisarte de promos y novedades de {venue.name} <i>solo si marcaste que querés recibirlas</i>. En los pedidos para retirar, el WhatsApp se usa solo para avisarte por el pedido. Dar estos datos es optativo: podés pedir solo con tu nombre.</p>
        <p><b>Reseñas.</b> Si puntuás tu visita, la nota y el comentario los ve solo el local. Nada se publica sin que vos lo hagas.</p>
        <p><b>Pagos.</b> Si pagás online, lo procesa Mercado Pago: el local y Sazona no ven los datos de tu tarjeta.</p>
        <p><b>Baja.</b> Respondé BAJA a cualquier mensaje, o tocá "No quiero recibir más" en tus pedidos.</p>
        <p><b>Tus derechos.</b> Podés pedir acceso, corrección o eliminación de tus datos{venue.privacy_contact ? <> escribiendo a <b>{venue.privacy_contact}</b></> : ' pidiéndoselo al local'}. El acceso es gratuito cada seis meses salvo interés legítimo (Ley 25.326, art. 14).</p>
        <p><b>Cuánto tiempo.</b> Mientras sigas viniendo y no pidas la baja. Si pasan 2 años sin visitas, el local puede borrar tus datos. Si te das de baja de promos, no te volvemos a escribir aunque vuelvas a dejar tu número.</p>
        <p><b>Dónde.</b> En servidores de Supabase (proveedor de base de datos en la nube), con acceso restringido al local y cifrado en tránsito. No se venden ni se ceden a terceros.</p>
        <p className="muted">La Agencia de Acceso a la Información Pública, órgano de control de la Ley 25.326, atiende denuncias y reclamos por incumplimiento de las normas de protección de datos personales.</p>
      </div>
    </Sheet>
  )
}
