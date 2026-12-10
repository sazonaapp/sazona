import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, featuresOf, toApiError } from '../../lib/api'
import { useVenue } from '../../lib/useVenue'
import { cartHash, loadRemembered, loadSession, loadThemeFonts, saveRemembered, saveSession, dropSession, money, tr, uid, venueStyle } from '../../lib/util'
import type { CartLine, ContactData, CustomerSession, Lang, MenuItem, MyStatus, PaymentMethod } from '../../lib/types'
import { errorText, useToast } from '../../components/Feedback'
import HomeView from './HomeView'
import CheApp, { type CheTab } from './CheApp'
import CategoryView from './CategoryView'
import BottomBar from './BottomBar'
import { BillSheet, CartSheet, ClubSheet, ContactSheet, FeedbackSheet, ItemSheet, OrdersSheet, PaySheet, PrivacySheet } from './Sheets'
import { LangCtx, initialLang, makeT, saveLang, sellos } from './i18n'

type SheetName = null | 'cart' | 'contact' | 'bill' | 'orders' | 'item' | 'privacy' | 'feedback' | 'pay' | 'club'

export type CartApi = {
  /** false si el local no toma pedidos desde la mesa (plan carta + mozo + cuenta) */
  enabled: boolean
  qtyOf: (itemId: string) => number
  add: (item: MenuItem, delta?: number, note?: string, options?: string[], reward?: boolean) => void
  openItem: (item: MenuItem) => void
}

/** Carta del cliente. Con `takeaway`, es la página de pedidos para retirar (link de Instagram / QR del mostrador). */
export default function Mesa({ takeaway = false }: { takeaway?: boolean }) {
  const { number = '', cat } = useParams()
  const { bundle, reload } = useVenue({ live: true })
  const [cart, setCart] = useState<CartLine[]>([])
  const [sheet, setSheet] = useState<SheetName>(null)
  const [session, setSessionState] = useState<CustomerSession | null>(null)
  // ref además del estado: los callbacks que quedan "guardados" (enviar después de pedir el nombre) ven siempre la sesión actual
  const sessionRef = useRef<CustomerSession | null>(null)
  const setSession = (s: CustomerSession | null) => { sessionRef.current = s; setSessionState(s) }
  const [status, setStatus] = useState<MyStatus | null>(null)
  const [detail, setDetail] = useState<MenuItem | null>(null)
  const [contactMode, setContactMode] = useState<'order' | 'promos' | 'takeaway'>('order')
  const afterContact = useRef<null | (() => void)>(null)
  /** id del pedido que se está mandando: si se corta el wifi y se reintenta, el servidor no lo duplica.
   *  Va atado a la huella del carrito: si el cliente cambia algo, es un pedido nuevo (no se pierden platos). */
  const requestId = useRef<{ id: string; hash: string } | null>(null)
  /** la mesa se cerró (se cobró y se entregó todo): mostramos "gracias" */
  const [thanks, setThanks] = useState(false)
  const { toast, node: toastNode } = useToast()
  /** cobro anticipado: cómo dijo que paga (para el aviso "esperando al mozo") */
  const [payMethod, setPayMethod] = useState<string | null>(null)
  /** el detalle del plato se abrió para canjear el premio del club */
  const [rewardMode, setRewardMode] = useState(false)
  /** la hoja del club se abrió como invitación después de la reseña */
  const [clubInvite, setClubInvite] = useState(false)
  /** estética che: pestaña actual y cartel de "¡Pedido enviado!" */
  const [cheTab, setCheTab] = useState<CheTab>('carta')
  const [done, setDone] = useState<null | { t: string; p: string }>(null)

  const venue = bundle?.venue
  useEffect(() => { if (venue) loadThemeFonts(venue) }, [venue?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const langs: Lang[] = ['es', ...((venue?.languages ?? []).filter((l) => l !== 'es') as Lang[])]
  const [lang, setLangState] = useState<Lang>('es')
  useEffect(() => { if (venue) setLangState(initialLang(langs)) }, [venue?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = useMemo(() => makeT(lang), [lang])
  const langCtx = useMemo(() => ({ lang, t, setLang: (l: Lang) => { setLangState(l); saveLang(l) } }), [lang, t])

  const table = takeaway ? bundle?.tables.find((x) => x.kind === 'retiro') : bundle?.tables.find((x) => String(x.number) === number && (x.kind ?? 'mesa') === 'mesa')
  const category = bundle?.categories.find((c) => (c.slug ?? c.id) === cat)
  const features = venue ? featuresOf(venue) : { orders: true, customers: true }

  useEffect(() => { if (venue && table) setSession(loadSession(venue.id, table.id)) }, [venue?.id, table?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.scrollTo(0, 0) }, [cat])

  // ───────── Estado de mi mesa (cada 6 s; en la demo, al instante) ─────────
  const prevRequests = useRef<MyStatus['requests'] | null>(null)
  const prevPorPagar = useRef<string[]>([])
  const askedFeedback = useRef(false)
  const refresh = useCallback(async () => {
    if (!session || !venue || !table) return
    try {
      const s = await api.myStatus(session.token)
      if (!s) { dropSession(venue.id, table.id); setSession(null); setStatus(null); return }
      if (s.closed) {
        if (s.orders.length || s.requests.length) setThanks(true)
        // la mesa terminó: invitamos a puntuar una vez (la sesión se guarda hasta que conteste o cierre)
        if (!s.feedbackDone && !askedFeedback.current && s.orders.length) { askedFeedback.current = true; setSheet('feedback'); setStatus(s); return }
        if (!s.feedbackDone && askedFeedback.current) { setStatus(s); return }
        dropSession(venue.id, table.id); setSession(null); setStatus(null); return
      }
      // El mozo tocó "Voy": avisamos en el teléfono.
      const before = prevRequests.current
      if (before) {
        for (const r of s.requests) {
          const was = before.find((b) => b.id === r.id)
          if (was?.status === 'abierto' && r.status === 'atendido') {
            toast(r.type === 'mozo' ? t('mozoViene') : t('cuentaCerrada'), { icon: r.type === 'mozo' ? 'bell' : 'check' })
          }
        }
      }
      prevRequests.current = s.requests
      // cobro anticipado: el mozo confirmó el pago → avisamos que ya está en cocina
      const wasPending = prevPorPagar.current
      if (wasPending.length && s.orders.some((o) => wasPending.includes(o.id) && o.status !== 'por_pagar' && o.status !== 'cancelado')) {
        toast(t('pagadoACocina'), { icon: 'check', ms: 4000 }); setPayMethod(null)
      }
      prevPorPagar.current = s.orders.filter((o) => o.status === 'por_pagar').map((o) => o.id)
      // cobro anticipado: la mesa sigue abierta; la reseña se pide cuando entregaron todo lo mío
      if (s.prepay && s.done && !s.feedbackDone && !askedFeedback.current) { askedFeedback.current = true; setTimeout(() => setSheet((x) => (x === null || x === 'orders' ? 'feedback' : x)), 1500) }
      if (s.paid && !s.feedbackDone && !askedFeedback.current && s.kind !== 'retiro') { askedFeedback.current = true; setTimeout(() => setSheet((x) => (x === null || x === 'bill' || x === 'orders' ? 'feedback' : x)), 1500) }
      setStatus(s)
    } catch { /* sin conexión: reintenta en el próximo ciclo */ }
  }, [session, venue, table, toast, t])
  // Consulta adaptativa: cada 3 s si hay algo en curso, cada 12 s si no, y en pausa con la pantalla apagada.
  const busy = !!status && (status.orders.some((o) => !['entregado', 'cancelado'].includes(o.status)) || status.requests.some((r) => r.status === 'abierto'))
  useEffect(() => {
    if (!session || !venue) return
    refresh()
    const iv = setInterval(() => { if (document.visibilityState === 'visible') refresh() }, busy ? 3000 : 12000)
    const onVis = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onVis)
    const off = api.mode === 'demo' ? api.subscribe(venue.id, refresh) : () => {}
    // después de una acción propia (pedir, llamar, pagar) se refresca al instante
    window.addEventListener('sazona:changed', refresh)
    window.addEventListener('online', refresh)
    return () => {
      clearInterval(iv); document.removeEventListener('visibilitychange', onVis); off()
      window.removeEventListener('sazona:changed', refresh); window.removeEventListener('online', refresh)
    }
  }, [session, venue, refresh, busy])

  // ───────── Agotados en vivo: si un plato del carrito se agota, se saca y se avisa ─────────
  useEffect(() => {
    if (!bundle) return
    const gone = cart.filter((l) => !bundle.items.find((i) => i.id === l.item.id && i.available))
    if (gone.length) {
      setCart((c) => c.filter((l) => !gone.includes(l)))
      toast(t('agotado', { x: [...new Set(gone.map((l) => tr(l.item, 'name', lang)))].join(', ') }), { icon: 'close', tone: 'bad', ms: 5000 })
    }
  }, [bundle]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => setSheet(null), [])

  const cartApi: CartApi = useMemo(() => ({
    enabled: features.orders && !status?.paid && !venue?.ordering_paused && (!takeaway || !!venue?.takeaway_enabled),
    qtyOf: (id) => cart.filter((l) => l.item.id === id && !l.reward).reduce((s, l) => s + l.qty, 0),
    // Cada combinación de opciones + aclaración es su propia línea: "sin sal" y "bien cocida" no se pisan.
    add: (item, delta = 1, note, options, reward) => {
      if (reward) {
        // premio del club: una sola línea, una unidad, sin cargo
        setCart((c) => [...c.filter((l) => !l.reward), { key: uid(), item, qty: 1, note: note?.trim() || undefined, options, reward: true }])
        return
      }
      // platos con opciones obligatorias: el "+" de la lista abre el detalle para elegirlas
      if (delta > 0 && !options && (item.options ?? []).some((g) => g.min > 0)) { setRewardMode(false); setDetail(item); setSheet('item'); return }
      setCart((c) => {
        const n = note?.trim() || undefined
        const key = (options ?? []).slice().sort().join(',')
        if (delta > 0) {
          const same = c.find((l) => !l.reward && l.item.id === item.id && (l.note ?? '') === (n ?? '') && (l.options ?? []).slice().sort().join(',') === key)
          return same ? c.map((l) => (l === same ? { ...l, qty: l.qty + delta } : l)) : [...c, { key: uid(), item, qty: delta, note: n, options }]
        }
        // quitar: primero de la línea sin aclaración, si no de la última que tenga ese plato
        const lines = c.filter((l) => l.item.id === item.id && !l.reward)
        const target = lines.find((l) => !l.note && !l.options?.length) ?? lines[lines.length - 1]
        if (!target) return c
        return c.map((l) => (l === target ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0)
      })
    },
    openItem: (item) => { setRewardMode(false); setDetail(item); setSheet('item') },
  }), [cart, features.orders, status?.paid, venue?.ordering_paused, venue?.takeaway_enabled, takeaway])

  if (bundle === undefined) return <div className="ios splash"><div className="spinner" /></div>
  if (!bundle || !venue) return <div className="ios center-msg">No encontramos este local.</div>
  if (!table) return <div className="ios center-msg">{takeaway ? t('retiroOff') : 'Esta mesa no existe. Pedile ayuda al mozo.'}</div>

  const openOrders = (status?.orders ?? []).filter((o) => !o.paid && o.status !== 'cancelado')
  const base = takeaway ? `/${venue.slug}/retirar` : `/${venue.slug}/mesa/${table.number}`
  const che = venue.theme?.style === 'che'
  const prepay = !!venue.prepay && !takeaway
  const porPagar = (status?.orders ?? []).filter((o) => o.status === 'por_pagar' && !o.paid)
  const porPagarTotal = porPagar.reduce((x, o) => x + o.total, 0)
  const waitingWaiter = porPagar.length > 0 && (status?.requests ?? []).some((r) => r.type === 'cuenta' && r.status === 'abierto')
  const payLabel = payMethod === 'tarjeta' ? t('pagarTarjeta').toLowerCase() : t('pagarEfectivo').toLowerCase()
  const payState = prepay && porPagar.length ? { kind: waitingWaiter ? 'waiting' as const : 'pay' as const, total: porPagarTotal, method: payLabel } : null
  const clubCfg = venue.club?.enabled ? venue.club : null
  /** mostrar "mis pedidos": en la estética che es la pestaña Pedido */
  const showOrders = () => { if (che) { setSheet(null); setCheTab('pedido') } else setSheet('orders') }
  const rewardItems = clubCfg ? bundle.items.filter((i) => i.available && clubCfg.category_ids.includes(i.category_id)) : []

  const ensureSession = async (): Promise<CustomerSession> => {
    if (sessionRef.current) return sessionRef.current
    const s = await api.openSession(venue.id, table.id)
    const cs = { ...s, tableId: table.id }
    saveSession(venue.id, cs); setSession(cs); setThanks(false); askedFeedback.current = false
    return cs
  }
  const fail = (e: unknown) => {
    const err = toApiError(e)
    if (err.code === 'SESION_INVALIDA') { dropSession(venue.id, table.id); setSession(null) }
    if (err.code === 'MESA_CERRADA') refresh()
    toast(errorText(err.code, err.detail), { icon: 'close', tone: 'bad', ms: 4500 })
    return err
  }

  const sendOrder = async (note: string, named = false) => {
    try {
      if (takeaway && !sessionRef.current) {
        // retiro: primero nombre + WhatsApp, eso abre el pedido y da el código
        if (!named) { afterContact.current = () => sendOrder(note, true); setContactMode('takeaway'); setSheet('contact'); return }
      }
      const s = await ensureSession()
      if (!named && !status?.name && !takeaway) {
        // Primera vez: solo pedimos el nombre (lo demás es opcional).
        afterContact.current = () => sendOrder(note, true)
        setContactMode('order'); setSheet('contact'); return
      }
      const hash = cartHash(cart) + '#' + note
      if (requestId.current?.hash !== hash) requestId.current = { id: uid(), hash }
      const out = await api.createOrder(s.token, cart.map((l) => ({ menu_item_id: l.item.id, qty: l.qty, note: l.note ?? null, options: l.options ?? [], ...(l.reward ? { reward: true } : {}) })), note, requestId.current.id)
      requestId.current = null
      setCart([])
      if (out.some((o) => o.status === 'por_pagar')) {
        await refresh()
        // solo el premio (sin cargo): entra directo
        if (out.every((o) => o.total === 0)) { await api.payMyOrders(s.token, 'efectivo'); prevPorPagar.current = []; showOrders(); if (che) setDone({ t: '¡Pedido enviado!', p: 'Ya lo está viendo la cocina.' }); else toast(t('pagadoACocina'), { icon: 'check' }); refresh(); return }
        if (che) setCheTab('pedido')
        setSheet('pay'); return
      }
      showOrders()
      if (che) setDone(takeaway ? { t: '¡Encargado!', p: 'Te avisamos cuando lo acepten.' } : { t: '¡Pedido enviado!', p: 'Ya lo está viendo la cocina.' })
      else toast(t('pedidoEnviado'), { icon: 'check' })
      refresh()
    } catch (e) {
      const err = toApiError(e)
      if (err.code === 'A_CONFIRMAR' && !takeaway) {
        // mesa abierta por QR que ningún mozo vio todavía: lo llamamos solos para que la confirme
        try { const s = await ensureSession(); await api.createRequest(s.token, 'mozo') } catch { /* ya avisado */ }
      }
      fail(err)
      if (err.code === 'AGOTADO') { requestId.current = null; reload() }
    }
  }
  const callWaiter = async () => {
    try { const s = await ensureSession(); await api.createRequest(s.token, 'mozo'); toast(t('avisamosMozo'), { icon: 'bell' }); refresh() }
    catch (e) { fail(e) }
  }
  const openBill = async () => {
    if (prepay && porPagar.length && !waitingWaiter) { setSheet('pay'); return }
    try { await ensureSession(); setSheet('bill'); refresh() } catch (e) { fail(e) }
  }
  const payMine = async (m: PaymentMethod) => {
    try {
      const s = await ensureSession()
      const r = await api.payMyOrders(s.token, m)
      if (r.redirect) { location.href = r.redirect; return }
      if (r.waiting) { setPayMethod(m); showOrders(); toast(t('avisamosMozo'), { icon: 'bell' }) }
      else { prevPorPagar.current = []; showOrders(); if (che) setDone({ t: '¡Pagado!', p: 'Ya está en la cocina.' }); else toast(t('pagadoACocina'), { icon: 'check', ms: 4000 }) }
      refresh()
    } catch (e) { fail(e) }
  }
  const joinClub = async (name: string, phone: string, optIn: boolean, consent: string) => {
    const s = await ensureSession()
    await api.saveContact(s.token, { name, phone, opt_in: optIn, consent_text: optIn ? consent : undefined })
    saveRemembered(venue.id, { name, phone })
    const r = await api.joinClub(s.token)
    toast(t('clubBienvenida', { x: clubCfg?.name ?? '', y: sellos(r.stamps, lang) }), { icon: 'sparkle', ms: 4500 })
    await refresh()
    if (che) { setClubInvite(false); if (sheet === 'club') close() } else closeClub()
  }
  /** estética che: el nombre (y WhatsApp opcional) se carga en la pestaña Pedido */
  const cheSend = async (name: string, phone: string) => {
    try {
      if (takeaway && !sessionRef.current) {
        const s = await api.openTakeaway(venue.id, name, phone)
        const cs = { id: s.id, token: s.token, tableId: table.id }
        saveSession(venue.id, cs); setSession(cs); setThanks(false)
      } else if (name !== status?.name || (phone && !status?.hasContact)) {
        const s = await ensureSession()
        await api.saveContact(s.token, { name, phone: phone || undefined, opt_in: false })
      }
      saveRemembered(venue.id, { name, phone: phone || undefined })
      await refresh()
      await sendOrder('', true)
    } catch (e) { fail(e) }
  }
  const redeem = (item: MenuItem) => { setRewardMode(true); setDetail(item); setSheet('item') }
  const closeClub = () => {
    close(); setClubInvite(false)
    if (status?.closed) { dropSession(venue.id, table.id); setSession(null) }
  }
  /** después de la reseña: si no es socio y este pedido suma sellos, lo invitamos al club */
  const afterFeedback = () => {
    if (clubCfg && status?.club && !status.club.member && status.club.earnedNow > 0) {
      setClubInvite(true)
      if (che) { setSheet(null); setCheTab('club'); return }
      setSheet('club'); return
    }
    close(); if (status?.closed) { dropSession(venue.id, table.id); setSession(null) }
  }
  const askBill = async (o: { payment?: PaymentMethod; split?: number; tip?: number }) => {
    try {
      const s = await ensureSession()
      await api.createRequest(s.token, 'cuenta', o); setSheet(null); toast(t('pidioCuenta'), { icon: 'receipt' }); refresh()
    } catch (e) { fail(e) }
  }
  const payOnline = async (tip: number) => {
    try {
      const s = await ensureSession()
      const r = await api.payOnline(s.token, tip)
      if (r.redirect) { location.href = r.redirect; return }
      // demo: el pago se aprueba en el momento
      setSheet(null); toast(t('pagado', { x: money(r.total, venue.currency) }), { icon: 'check', ms: 4000 }); refresh()
    } catch (e) { fail(e) }
  }
  const saveContact = async (d: ContactData, remember: boolean) => {
    if (contactMode === 'takeaway' && !sessionRef.current) {
      const s = await api.openTakeaway(venue.id, d.name, d.phone ?? '')
      const cs = { id: s.id, token: s.token, tableId: table.id }
      saveSession(venue.id, cs); setSession(cs); setThanks(false)
    } else {
      const s = await ensureSession()
      await api.saveContact(s.token, d).then((r) => {
        if (contactMode === 'promos') toast(r.optIn ? `${t('sumarme')} ✓` : 'OK', { icon: 'check' })
      })
    }
    saveRemembered(venue.id, remember ? { name: d.name, phone: d.phone, email: d.email } : null)
    await refresh()
    setSheet(null)
    const next = afterContact.current; afterContact.current = null
    if (next) next()
  }
  const optOut = async () => {
    try { await api.optOut(sessionRef.current!.token); await refresh(); toast(t('noMas') + ' ✓', { icon: 'check' }) }
    catch (e) { fail(e) }
  }
  const sendFeedback = async (rating: number, comment: string) => {
    const tok = sessionRef.current?.token
    if (!tok) return null
    try {
      const r = await api.leaveFeedback(tok, rating, comment)
      if (status?.closed) { dropSession(venue.id, table.id); setSession(null) }
      return r.google
    } catch (e) { fail(e); return null }
  }

  const notice = thanks ? 'thanks' : status?.paid && !takeaway ? 'paid' : venue.ordering_paused && features.orders ? 'paused'
    : status && !status.confirmed && status.orders.length > 0 && !takeaway && !venue.prepay ? 'unconfirmed' : null

  return (
    <LangCtx.Provider value={langCtx}>
      <div className={`ios mesa ${che ? 'theme-che' : ''}`} style={venueStyle(venue)} lang={lang}>
        {category && !che
          ? <CategoryView bundle={bundle} category={category} base={base} cart={cartApi} />
          : che ? <CheApp bundle={bundle} table={table} takeaway={takeaway} status={status} cart={cart} setCart={setCart} cartApi={cartApi}
              tab={cheTab} setTab={(x) => { setCheTab(x); if (x !== 'club') setClubInvite(false) }} notice={notice} payState={payState} clubInvite={clubInvite}
              done={done} clearDone={() => setDone(null)} onSend={cheSend} onWaiter={callWaiter} onBill={openBill} onPay={() => setSheet('pay')}
              onJoin={joinClub} onPrivacy={() => setSheet('privacy')} toast={toast} />
          : <HomeView bundle={bundle} table={table} base={base} cart={cartApi} openOrders={openOrders} takeaway={takeaway} langs={langs}
              pickup={status?.pickup ?? null} notice={notice}
              onOrders={() => setSheet('orders')} onPrivacy={() => setSheet('privacy')} />}

        {category && !che && (thanks || (status?.paid && !takeaway) || (venue.ordering_paused && features.orders)) && (
          <div className="dock-note" role="status">{thanks || status?.paid ? t('dockPaid') : t('dockPaused')}</div>
        )}
        {!che && <BottomBar cart={cart} venue={venue} ordersEnabled={cartApi.enabled || (takeaway && !!status?.orders.length)} hasOrders={(status?.orders.length ?? 0) > 0}
          takeaway={takeaway} onWaiter={callWaiter} onBill={openBill}
          onCart={() => setSheet(cart.length ? 'cart' : 'orders')} />}

        {toastNode}

        {sheet === 'item' && detail && (
          <ItemSheet item={detail} venue={venue} inCart={cartApi.qtyOf(detail.id)} ordersEnabled={cartApi.enabled} reward={rewardMode}
            illustrative={!!venue.photos_illustrative} onClose={close}
            onAdd={(qty, note, options) => {
              cartApi.add(detail, rewardMode ? 1 : qty, note, options, rewardMode); close()
              toast(rewardMode ? t('clubPremioLinea', { x: clubCfg?.name ?? '' }) + ': ' + tr(detail, 'name', lang) : t('alPedido', { x: `${qty > 1 ? qty + '× ' : ''}${tr(detail, 'name', lang)}` }), { icon: rewardMode ? 'gift' : 'bag' })
              setRewardMode(false)
            }} />
        )}
        {sheet === 'cart' && (
          <CartSheet cart={cart} venue={venue} prepay={prepay} onClose={close}
            onQty={(key, d) => setCart((c) => c.map((l) => (l.key === key ? { ...l, qty: l.qty + d } : l)).filter((l) => l.qty > 0))}
            onNote={(key, note) => setCart((c) => c.map((l) => (l.key === key ? { ...l, note: note || undefined } : l)))}
            onSend={sendOrder} />
        )}
        {sheet === 'contact' && (
          <ContactSheet venue={venue} mode={contactMode} askContact={features.customers && !takeaway} initialName={status?.name ?? ''}
            remembered={loadRemembered(venue.id)}
            onClose={() => { afterContact.current = null; close() }} onPrivacy={() => setSheet('privacy')} onDone={saveContact} />
        )}
        {sheet === 'bill' && (
          <BillSheet tableTotal={status?.tableTotal ?? 0} subtotal={status?.tableSubtotal ?? status?.tableTotal ?? 0} discount={status?.discount ?? 0}
            tableOrders={openOrders} myOrders={openOrders} currency={venue.currency} allowWithoutTotal={!features.orders} online={!!status?.onlinePayments}
            onClose={close} onWaiter={() => { close(); callWaiter() }} onAsk={askBill} onPayOnline={payOnline} />
        )}
        {sheet === 'orders' && (
          <OrdersSheet orders={(status?.orders ?? []).filter((o) => takeaway || prepay || !o.paid)} currency={venue.currency} venueName={venue.name}
            showPromo={features.customers && !takeaway && !!status?.name && !status.hasContact} optIn={!!status?.optIn}
            pickup={status?.pickup ? { ...status.pickup, paid: !!status.paid } : null} kind={takeaway ? 'retiro' : 'mesa'}
            online={!!status?.onlinePayments} total={status?.tableTotal ?? 0} onPayOnline={() => payOnline(0)}
            prepay={prepay ? { total: porPagarTotal, waiting: waitingWaiter ? payLabel : null, onPay: () => setSheet('pay') } : null}
            onPromo={() => { setContactMode('promos'); setSheet('contact') }} onOptOut={optOut} onClose={close} />
        )}
        {sheet === 'feedback' && <FeedbackSheet onClose={afterFeedback} onSend={sendFeedback} />}
        {sheet === 'pay' && <PaySheet total={porPagarTotal} currency={venue.currency} online={!!status?.onlinePayments} onPay={payMine} onClose={close} />}
        {sheet === 'club' && clubCfg && (
          <ClubSheet venue={venue} cfg={clubCfg} club={status?.club ?? null} invite={clubInvite} initialName={status?.name ?? ''} remembered={loadRemembered(venue.id)}
            rewardItems={rewardItems} onJoin={joinClub} onRedeem={redeem} onPrivacy={() => setSheet('privacy')} onClose={closeClub} />
        )}
        {sheet === 'privacy' && <PrivacySheet venue={venue} onClose={close} />}
      </div>
    </LangCtx.Provider>
  )
}
