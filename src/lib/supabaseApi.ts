import { createClient } from '@supabase/supabase-js'
import { toApiError, type Api } from './api'
import type { Billing, CashClosing, Feedback, ModelRequest, MyStatus, Order, Payment, PlatformVenue, SalesReport } from './types'

export function createSupabaseApi(url: string, key: string): Api {
  const sb = createClient(url, key)
  const ok = <T,>({ data, error }: { data: T; error: unknown }) => { if (error) throw toApiError(error); return data }
  const num = (o: Order) => ({ ...o, total: Number(o.total) })
  const numP = (p: Payment) => ({ ...p, amount: Number(p.amount), tip: Number(p.tip), discount: Number(p.discount ?? 0), subtotal: p.subtotal == null ? null : Number(p.subtotal) })
  /** Avisa a las pantallas abiertas en este dispositivo que algo cambió, para refrescar ya (sin esperar al socket). */
  const changed = () => { try { window.dispatchEvent(new Event('sazona:changed')) } catch { /* sin window */ } }
  const READS = new Set(['my_status', 'my_role', 'health', 'sales_report', 'platform_overview', 'platform_model_requests', 'check_promo_code', 'mp_connected', 'is_platform_admin'])
  const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}) => {
    const r = ok<T>(await sb.rpc(fn, args) as { data: T; error: unknown })
    if (!READS.has(fn)) changed()
    return r
  }
  const since = () => new Date(Date.now() - 36 * 3600_000).toISOString()

  return {
    mode: 'supabase',

    async listVenues() { return ok(await sb.from('venues').select('slug,name').eq('active', true).order('name')) ?? [] },

    async getVenue(slug) {
      const venue = ok(await sb.from('venues').select('*').eq('slug', slug).maybeSingle())
      if (!venue) return null
      const [tables, categories, items] = await Promise.all([
        sb.from('tables').select('*').eq('venue_id', venue.id).is('archived_at', null).order('number'),
        sb.from('categories').select('*').eq('venue_id', venue.id).order('position'),
        sb.from('menu_items').select('*').eq('venue_id', venue.id).order('position'),
      ])
      // solo el dueño ve si Mercado Pago está conectado (el token nunca viaja)
      const mp = await sb.rpc('mp_connected', { p_venue: venue.id })
      return {
        venue: { ...venue, mp_connected: !!mp.data }, tables: ok(tables) ?? [], categories: ok(categories) ?? [],
        items: (ok(items) ?? []).map((i) => ({ ...i, price: Number(i.price), compare_at_price: i.compare_at_price == null ? null : Number(i.compare_at_price) })),
      }
    },

    // ───────── Cliente ─────────
    async openSession(_venueId, tableId) {
      const rows = await rpc<{ session_id: string; token: string }[]>('open_session', { p_table: tableId })
      return { id: rows[0].session_id, token: rows[0].token }
    },
    async saveContact(token, d) {
      const rows = await rpc<{ has_contact: boolean; opt_in: boolean }[]>('save_contact', {
        p_token: token, p_name: d.name, p_phone: d.phone ?? '', p_email: d.email ?? '', p_opt_in: d.opt_in,
        p_consent_text: d.consent_text ?? null,
      })
      return { hasContact: rows[0].has_contact, optIn: rows[0].opt_in }
    },
    async optOut(token) { await rpc('opt_out', { p_token: token }) },
    async createOrder(token, items, note, clientRequestId) {
      return ((await rpc<Order[]>('place_order', {
        p_token: token, p_note: note, p_client_request_id: clientRequestId,
        p_items: items.map((i) => ({ menu_item_id: i.menu_item_id, qty: i.qty, note: i.note ?? '', options: i.options ?? [], ...(i.reward ? { reward: true } : {}) })),
      })) ?? []).map(num)
    },
    async createRequest(token, type, o = {}) {
      await rpc('call_service', { p_token: token, p_type: type, p_payment: o.payment ?? null, p_split: o.split ?? null, p_tip: o.tip ?? null })
    },
    async myStatus(token) {
      const s = await rpc<null | { name: string | null; has_contact: boolean; opt_in: boolean; closed: boolean; paid: boolean; confirmed: boolean
        orders: Order[]; requests: MyStatus['requests']; table_total: number; table_subtotal: number; discount: number; kind: 'mesa' | 'retiro'
        table_number: number; pickup: MyStatus['pickup']; feedback_done: boolean; online_payments: boolean; prepay: boolean; done: boolean
        club: null | { member: boolean; stamps: number; goal: number; can_redeem: boolean; earned_now: number } }>('my_status', { p_token: token })
      if (!s) return null
      return { name: s.name, hasContact: s.has_contact, optIn: s.opt_in, closed: s.closed, paid: s.paid, confirmed: s.confirmed,
        orders: s.orders.map(num), requests: s.requests, tableTotal: Number(s.table_total), tableSubtotal: Number(s.table_subtotal),
        discount: Number(s.discount), kind: s.kind, tableNumber: s.table_number, pickup: s.pickup, feedbackDone: s.feedback_done,
        onlinePayments: s.online_payments, prepay: s.prepay, done: s.done,
        club: s.club ? { member: s.club.member, stamps: s.club.stamps, goal: s.club.goal, canRedeem: s.club.can_redeem, earnedNow: s.club.earned_now } : null }
    },
    async openTakeaway(venueId, name, phone) {
      const rows = await rpc<{ session_id: string; token: string; pickup_code: string }[]>('open_takeaway', { p_venue: venueId, p_name: name, p_phone: phone })
      return { id: rows[0].session_id, token: rows[0].token, pickupCode: rows[0].pickup_code }
    },
    async leaveFeedback(token, rating, comment) {
      return rpc<{ google: string | null }>('leave_feedback', { p_token: token, p_rating: rating, p_comment: comment })
    },
    // Congela el monto y la Edge Function "mp-checkout" arma la preferencia de Mercado Pago (el token nunca llega al navegador).
    async payOnline(token, tipPercent) {
      const i = await rpc<{ intent: string; total: number }>('create_payment_intent', { p_token: token, p_tip_percent: tipPercent })
      const { data, error } = await sb.functions.invoke('mp-checkout', { body: { intent: i.intent, back_url: location.href } })
      if (error) throw toApiError(error)
      return { total: Number(i.total), redirect: (data as { init_point: string }).init_point }
    },

    async payMyOrders(token, method) {
      const r = await rpc<{ total: number; intent: string | null; waiting: boolean }>('pay_my_orders', { p_token: token, p_method: method })
      if (!r.intent) return { total: Number(r.total), redirect: null, waiting: r.waiting }
      const { data, error } = await sb.functions.invoke('mp-checkout', { body: { intent: r.intent, back_url: location.href } })
      if (error) throw toApiError(error)
      return { total: Number(r.total), redirect: (data as { init_point: string }).init_point, waiting: false }
    },
    async joinClub(token) { return rpc<{ stamps: number; earned: number }>('join_club', { p_token: token }) },

    // ───────── Staff ─────────
    async staffSignIn(_slug, email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) throw error
    },
    async staffSignOut() { await sb.auth.signOut() },
    async staffRole(venueId) {
      const { data } = await sb.auth.getSession()
      if (!data.session) return null
      return (await rpc<string | null>('my_role', { p_venue: venueId })) as never
    },

    async listOrders(venueId) {
      return (ok(await sb.from('orders').select('*').eq('venue_id', venueId).gte('created_at', since()).order('created_at')) ?? []).map(num)
    },
    async listOccupancies(venueId) {
      return ok(await sb.from('table_occupancies').select('*').eq('venue_id', venueId).is('closed_at', null)) ?? []
    },
    async staffPlaceOrder(tableId, items, note, reqId) {
      return ((await rpc<Order[]>('staff_place_order', {
        p_table: tableId, p_note: note, p_client_request_id: reqId,
        p_items: items.map((i) => ({ menu_item_id: i.menu_item_id, qty: i.qty, note: i.note ?? '' })),
      })) ?? []).map(num)
    },
    async confirmTable(tableId) { await rpc('confirm_table', { p_table: tableId }) },
    async confirmPrepay(orderId, method) { await rpc('confirm_prepay', { p_order: orderId, p_method: method }) },
    async setOrderStatus(id, status) { await rpc('set_order_status', { p_order: id, p_status: status }) },
    async cancelOrder(id, reason) { await rpc('cancel_order', { p_order: id, p_reason: reason }) },
    async setItemAvailable(id, available) { await rpc('set_item_available', { p_item: id, p_available: available }) },
    async listRequests(venueId) {
      return ok(await sb.from('service_requests').select('*').eq('venue_id', venueId).eq('status', 'abierto').order('created_at')) ?? []
    },
    async resolveRequest(id) { await rpc('resolve_request', { p_id: id }) },
    async closeTable(tableId, method, force, expected, promo, parts) {
      return rpc<string>('close_table', { p_table: tableId, p_method: method, p_force: force, p_expected_total: expected, p_promo_code: promo ?? null,
        p_parts: parts?.length ? parts : null })
    },
    async closeTakeaway(occId, method, force, expected, parts) {
      return rpc<string>('close_takeaway', { p_occ: occId, p_method: method, p_force: force, p_expected_total: expected, p_parts: parts?.length ? parts : null })
    },
    async acceptTakeaway(occId, minutes) { await rpc('accept_takeaway', { p_occ: occId, p_minutes: minutes }) },
    async releaseTakeaway(occId, reason) { await rpc('release_takeaway', { p_occ: occId, p_reason: reason }) },
    async setDiscount(occId, kind, value, reason) { await rpc('set_discount', { p_occ: occId, p_kind: kind, p_value: value, p_reason: reason }) },
    async compItem(orderId, index, reason) { await rpc('comp_item', { p_order: orderId, p_index: index, p_reason: reason }) },
    async moveTable(from, to) { await rpc('move_table', { p_from: from, p_to: to }) },
    async mergeTables(from, into) { await rpc('merge_tables', { p_from: from, p_into: into }) },
    async releaseTable(tableId, reason, note) { await rpc('release_table', { p_table: tableId, p_reason: reason, p_note: note ?? null }) },
    async undoPayment(id) { await rpc('undo_payment', { p_payment: id }) },
    async listPayments(venueId) {
      return (ok(await sb.from('payments').select('*').eq('venue_id', venueId).gte('created_at', since())
        .order('created_at', { ascending: false })) ?? []).map(numP)
    },
    async closeShift(venueId, declared, note) { return rpc<string>('close_shift', { p_venue: venueId, p_declared: declared, p_note: note }) },
    async listClosings(venueId) {
      return (ok(await sb.from('cash_closings').select('*').eq('venue_id', venueId).order('closed_at', { ascending: false }).limit(30)) ?? []) as CashClosing[]
    },
    async checkPromo(venueId, code) { return rpc('check_promo_code', { p_venue: venueId, p_code: code }) },
    async heartbeat(venueId, screen) { await rpc('heartbeat', { p_venue: venueId, p_screen: screen }) },
    async listHeartbeats(venueId) { return ok(await sb.from('screen_heartbeats').select('screen,last_seen').eq('venue_id', venueId)) ?? [] },

    // ───────── Dueño ─────────
    async listCustomers(venueId) {
      // PostgREST corta en 1000 filas: traemos de a páginas
      const out = []
      for (let from = 0; ; from += 1000) {
        const page = ok(await sb.from('customers')
          .select('id,venue_id,name,phone,email,opt_in,consent_at,opt_out_at,visits,created_at,last_visit_at,club_member,club_joined_at,stamps,rewards_redeemed')
          .eq('venue_id', venueId).order('last_visit_at', { ascending: false }).range(from, from + 999)) ?? []
        out.push(...page)
        if (page.length < 1000) break
      }
      return out
    },
    async customerOptOut(id) { await rpc('customer_opt_out', { p_customer: id }) },
    async customerDelete(id) { await rpc('customer_delete', { p_customer: id }) },
    async setStamps(id, stamps) { await rpc('set_stamps', { p_customer: id, p_stamps: stamps }) },
    async preparePromo(customerId, message) {
      const rows = await rpc<{ code: string; phone: string }[]>('prepare_promo_send', { p_customer: customerId, p_message: message })
      return rows[0]
    },
    async salesReport(venueId, from, to) { return rpc<SalesReport>('sales_report', { p_venue: venueId, p_from: from, p_to: to }) },
    async listFeedback(venueId) {
      return (ok(await sb.from('feedback').select('*').eq('venue_id', venueId).order('created_at', { ascending: false }).limit(100)) ?? []) as Feedback[]
    },
    async setMpToken(venueId, token) { await rpc('set_mp_token', { p_venue: venueId, p_token: token }) },
    // Las 4 vistas se suben al Storage y la Edge Function "modelo-3d" le pide el modelo a Meshy (la API key nunca llega al navegador).
    async start3d(venueId, itemId, frames) {
      const base = `${venueId}/3d-fuente/${itemId}-${Date.now().toString(36)}`
      const urls: string[] = []
      for (let i = 0; i < frames.length; i++) {
        const { error } = await sb.storage.from('media').upload(`${base}-${i}.jpg`, frames[i], { contentType: 'image/jpeg', upsert: true })
        if (error) throw toApiError(error)
        urls.push(sb.storage.from('media').getPublicUrl(`${base}-${i}.jpg`).data.publicUrl)
      }
      const { data, error } = await sb.functions.invoke('modelo-3d', { body: { action: 'crear', item_id: itemId, frame_urls: urls } })
      if (error) throw toApiError(error)
      if ((data as { error?: string }).error) throw toApiError(new Error((data as { error: string }).error))
      return { jobId: (data as { job: string }).job }
    },
    async job3d(jobId) {
      const { data, error } = await sb.functions.invoke('modelo-3d', { body: { action: 'estado', job: jobId } })
      if (error) throw toApiError(error)
      return data as { status: 'procesando' | 'listo' | 'error'; progress: number; url?: string; error?: string }
    },
    async requestModel(venueId, itemId, frames, note) {
      const base = `${venueId}/3d-pedidos/${itemId}-${Date.now().toString(36)}`
      const urls: string[] = []
      for (let i = 0; i < frames.length; i++) {
        const { error } = await sb.storage.from('media').upload(`${base}-${i}.jpg`, frames[i], { contentType: 'image/jpeg', upsert: true })
        if (error) throw toApiError(error)
        urls.push(sb.storage.from('media').getPublicUrl(`${base}-${i}.jpg`).data.publicUrl)
      }
      return rpc<string>('request_model', { p_item: itemId, p_frames: urls, p_note: note })
    },
    async listModelRequests(venueId) {
      return (ok(await sb.from('model_requests').select('*').eq('venue_id', venueId).order('created_at', { ascending: false }).limit(50)) ?? []) as ModelRequest[]
    },
    async platformModelRequests() { return rpc<ModelRequest[]>('platform_model_requests') },
    async completeModelRequest(req, glb, reply) {
      let url: string | null = null
      if (glb) {
        const path = `${req.venue_id}/3d/${req.item_id}-${Date.now().toString(36)}.glb`
        const { error } = await sb.storage.from('media').upload(path, glb, { contentType: 'model/gltf-binary', upsert: true, cacheControl: '31536000' })
        if (error) throw toApiError(error)
        url = sb.storage.from('media').getPublicUrl(path).data.publicUrl
      }
      await rpc('complete_model_request', { p_req: req.id, p_url: url, p_reply: reply })
    },
    async setAddon(venueId, key, value) { await rpc('set_addon', { p_venue: venueId, p_key: key, p_value: value }) },
    async uploadFile(venueId, name, file) {
      const path = `${venueId}/${Date.now().toString(36)}-${name.replace(/[^a-z0-9.-]/gi, '-').toLowerCase()}`
      const { error } = await sb.storage.from('media').upload(path, file, { contentType: 'model/gltf-binary', upsert: true, cacheControl: '31536000' })
      if (error) throw toApiError(error)
      return sb.storage.from('media').getPublicUrl(path).data.publicUrl
    },
    async getBilling(venueId) { return (ok(await sb.from('venue_billing').select('*').eq('venue_id', venueId).maybeSingle()) as Billing | null) },
    async setFeature(venueId, k, v) { await rpc('set_feature', { p_venue: venueId, p_key: k, p_value: v }) },
    async saveVenue({ id, ...v }) {
      // solo las columnas que el dueño puede tocar (slug, active y features los maneja Santi)
      const allowed = ['name', 'tagline', 'color', 'logo_url', 'cover_image_url', 'legal_name', 'privacy_contact', 'address',
        'ordering_paused', 'photos_illustrative', 'staff_runs_bar', 'timezone', 'day_cutoff',
        'languages', 'happy_hour', 'google_review_url', 'takeaway_enabled', 'online_payments', 'staff_max_discount', 'prepay', 'club', 'theme'] as const
      const patch = Object.fromEntries(Object.entries(v).filter(([k]) => (allowed as readonly string[]).includes(k)))
      ok(await sb.from('venues').update(patch).eq('id', id))
    },
    async saveItem({ fallback_image_url: _f, ...item }) { ok(await sb.from('menu_items').upsert(item)) },
    async deleteItem(id) { ok(await sb.from('menu_items').delete().eq('id', id)) },
    async bulkPrice(venueId, percent, categoryId, round) {
      return rpc<number>('bulk_price_update', { p_venue: venueId, p_percent: percent, p_category: categoryId, p_round: round })
    },
    async saveCategory(cat) { ok(await sb.from('categories').upsert(cat)) },
    async addTable(venueId, number) {
      return ok(await sb.from('tables').insert({ venue_id: venueId, number }).select().single())!
    },
    async uploadImage(venueId, name, full, small) {
      const base = `${venueId}/${Date.now().toString(36)}-${name.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`
      const up = async (path: string, blob: Blob) => {
        const { error } = await sb.storage.from('media').upload(path, blob, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' })
        if (error) throw toApiError(error)
      }
      await up(`${base}.webp`, full)
      await up(`${base}-sm.webp`, small)
      return sb.storage.from('media').getPublicUrl(`${base}.webp`).data.publicUrl
    },

    async platformOverview() { return rpc<PlatformVenue[]>('platform_overview') },

    // Solo lo usan los paneles del staff. El teléfono del cliente consulta my_status cada pocos segundos.
    subscribe(venueId, onChange) {
      // Junta ráfagas (un cobro toca varias filas) en una sola recarga.
      let t: ReturnType<typeof setTimeout> | undefined
      const kick = () => { clearTimeout(t); t = setTimeout(onChange, 120) }
      const f = `venue_id=eq.${venueId}`
      const ch = sb.channel(`venue-${venueId}-${Math.random().toString(36).slice(2, 8)}`)
      for (const table of ['orders', 'service_requests', 'payments', 'table_occupancies'])
        ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: f }, kick)
      // Si el socket no conecta (wifi del local, datos móviles), se consulta seguido hasta que vuelva.
      let live = false
      ch.subscribe((st) => { const was = live; live = st === 'SUBSCRIBED'; if (live && !was) kick() })
      // Sin socket: cada 4 s. Con socket: un repaso cada 20 s por las dudas.
      let ticks = 0
      const poll = setInterval(() => {
        ticks++
        if (document.visibilityState === 'visible' && (!live || ticks % 5 === 0)) kick()
      }, 4_000)
      const onVisible = () => { if (document.visibilityState === 'visible') kick() }
      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener('sazona:changed', kick)
      window.addEventListener('online', kick)
      return () => {
        clearTimeout(t); clearInterval(poll)
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener('sazona:changed', kick); window.removeEventListener('online', kick)
        sb.removeChannel(ch)
      }
    },
  }
}
