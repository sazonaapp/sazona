import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { EMBEDDED, choiceNames, lineTotal, loadRemembered, money, unitPrice } from '../../lib/util'
import type { CartLine, MenuItem, MyStatus, Order, Table, VenueBundle } from '../../lib/types'
import type { CartApi } from './Mesa'
import type { HomeNotice } from './HomeView'
import { SazonaMark } from '../../components/SazonaLogo'
import { faltan, sellos, useT } from './i18n'

/**
 * Carta del cliente con la estética "che" (venue.theme.style = 'che'): la app tal cual la página de CHE.
 * Pestañas Carta · Club · Pedido · Favoritos · Local, detalle a pantalla completa, llamados flotantes,
 * barra fucsia con la bolsa al medio y bienvenida con toldo. La lógica (pedir, pagar, club) la maneja Mesa.tsx.
 */
export type CheTab = 'carta' | 'club' | 'pedido' | 'favs' | 'local'
const TABS: CheTab[] = ['carta', 'club', 'pedido', 'favs', 'local']

const P: Record<string, string> = {
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  club: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10.5h18M7 15h4"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  bag: '<path d="M5 8h14l-1.4 11.2a1 1 0 0 1-1 .8H7.4a1 1 0 0 1-1-.8z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
  filter: '<path d="M4 7h9M18 7h2M4 17h4M13 17h7"/><circle cx="15.5" cy="7" r="2.3"/><circle cx="10.5" cy="17" r="2.3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  share: '<path d="M12 4v11M7 9l5-5 5 5"/><path d="M5 14v5h14v-5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  paw: '<circle cx="6.5" cy="10" r="1.7"/><circle cx="10.5" cy="6.5" r="1.7"/><circle cx="15.5" cy="7" r="1.7"/><circle cx="18" cy="11.5" r="1.7"/><path d="M8 17.5c0-3 2.4-5.2 4.5-5.2s4.5 2.1 4.5 4.6c0 2-1.6 2.8-3 2.3-1-.4-2-.4-3 0-1.5.6-3-.1-3-1.7z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  chef: '<path d="M7 18h10v3H7z"/><path d="M7 18v-4a4 4 0 1 1 1.5-7.7 4 4 0 0 1 7 0A4 4 0 1 1 17 14v4"/>',
  star: '<path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6L8.2 13.3l-4-3.7 5.4-.6z"/>',
  ig: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.5"/><circle cx="16.8" cy="7.2" r=".8" fill="currentColor"/>',
  gift: '<path d="M3 8h18v4H3zM12 8v13M19 12v8H5v-8M7.5 8a2.5 2.5 0 110-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 110 5"/>',
}
const Ic = ({ n, className = '' }: { n: string; className?: string }) => (
  <svg className={`c-ic ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: P[n] ?? '' }} />
)

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const favKey = (v: string) => `sazona-favs-${v}`
const loadFavs = (v: string): string[] => { try { return JSON.parse(localStorage.getItem(favKey(v)) ?? '[]') } catch { return [] } }
const saveFavs = (v: string, ids: string[]) => { try { localStorage.setItem(favKey(v), JSON.stringify(ids)) } catch { /* sin storage */ } }
const lastTableKey = (v: string) => `sazona-ultima-mesa-${v}`

/** Foto del producto o, si no tiene, un cartelito con el logo (como en la página de CHE). */
function Art({ item, logo }: { item: MenuItem | null; logo: string }) {
  const [bad, setBad] = useState(false)
  const src = item?.image_url
  if (src && !bad) return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />
  const soon = item?.tags?.includes('Muy pronto')
  return (
    <svg className="c-gen" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="300" height="300" fill={soon ? '#f9d3de' : '#fde8ef'} />
      {soon && <rect x="18" y="18" width="264" height="264" rx="22" fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeDasharray="7 7" />}
      <text x="150" y="128" textAnchor="middle" fontFamily="var(--font-display, cursive)" fontSize="86" fill="var(--accent)">{logo}</text>
      <text x="150" y="180" textAnchor="middle" fontFamily="var(--font-body, sans-serif)" fontWeight="700" fontSize="22" fill="var(--brand)">
        {(item?.name ?? '').replace(new RegExp(`^${logo}\\s+`, 'i'), '').toUpperCase().slice(0, 16)}</text>
      {!soon && <g fill="var(--brand)">{Array.from({ length: 22 }, (_, i) => <rect key={i} x={i * 14} y={i % 2 ? 258 : 272} width="14" height="14" />)}</g>}
    </svg>
  )
}

export default function CheApp(props: {
  bundle: VenueBundle; table: Table; takeaway: boolean; status: MyStatus | null
  cart: CartLine[]; setCart: Dispatch<SetStateAction<CartLine[]>>; cartApi: CartApi
  tab: CheTab; setTab: (t: CheTab) => void; notice: HomeNotice
  payState: null | { kind: 'pay' | 'waiting'; total: number; method?: string }
  clubInvite: boolean; done: null | { t: string; p: string }; clearDone: () => void
  onSend: (name: string, phone: string) => Promise<void>
  onWaiter: () => void; onBill: () => void; onPay: () => void
  onJoin: (name: string, phone: string, optIn: boolean, consent: string) => Promise<void>
  onPrivacy: () => void; toast: (msg: string, o?: { icon?: string; tone?: 'bad'; ms?: number }) => void
}) {
  const { bundle, table, takeaway, status, cart, setCart, cartApi, tab, setTab, payState } = props
  const { t } = useT()
  const navigate = useNavigate()
  const { venue, categories, items } = bundle
  const theme = venue.theme ?? {}
  const [first, ...rest] = venue.name.split(' ')
  const logo = first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
  const club = venue.club?.enabled ? venue.club : null
  const cs = status?.club ?? null

  // ───────── estado de la carta ─────────
  const [cat, setCat] = useState('todo')
  const [q, setQ] = useState('')
  const [fl, setFl] = useState<string[]>([])
  const [fpop, setFpop] = useState(false)
  const [favs, setFavs] = useState<string[]>(() => loadFavs(venue.id))
  const [detail, setDetail] = useState<null | { item: MenuItem; reward: boolean }>(null)
  const [bump, setBump] = useState(0)
  const [splash, setSplash] = useState(() => {
    if (!theme.splash || EMBEDDED) return false
    try { return !sessionStorage.getItem('sazona-splash-' + venue.id) } catch { return true }
  })
  useEffect(() => {
    if (!splash) return
    try { sessionStorage.setItem('sazona-splash-' + venue.id, '1') } catch { /* */ }
    const tm = setTimeout(() => setSplash(false), 2300); return () => clearTimeout(tm)
  }, [splash, venue.id])
  useEffect(() => { if (!takeaway) try { sessionStorage.setItem(lastTableKey(venue.id), String(table.number)) } catch { /* */ } }, [takeaway, table.number, venue.id])
  useEffect(() => { window.scrollTo(0, 0) }, [tab])
  useEffect(() => { if (props.done) { const tm = setTimeout(props.clearDone, 1900); return () => clearTimeout(tm) } }, [props.done]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFav = (id: string) => setFavs((f) => { const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]; saveFavs(venue.id, n); return n })
  const openItem = (item: MenuItem, reward = false) => setDetail({ item, reward })
  const visible = items
  const drinkCat = (categories.find((c) => /bebid|trago|drink/i.test(c.name)) ?? categories.find((c) => c.station === 'barra'))?.id
  const comboCats = categories.filter((c) => /combo|para dos|compart/i.test(c.name)).map((c) => c.id)
  const filters = theme.filters ?? []
  const list = useMemo(() => {
    let l = visible.filter((i) => cat === 'todo' || i.category_id === cat)
    if (q.trim()) { const n = norm(q.trim()); l = visible.filter((i) => norm(`${i.name} ${i.subtitle ?? ''} ${i.description ?? ''} ${(i.tags ?? []).join(' ')}`).includes(n)) }
    if (fl.length) l = l.filter((i) => fl.every((label) => (filters.find((f) => f.label === label)?.tags ?? []).some((tg) => i.tags?.includes(tg))))
    return l
  }, [visible, cat, q, fl, filters])
  const cats = categories.filter((c) => items.some((i) => i.category_id === c.id))
  const count = cart.reduce((s, l) => s + l.qty, 0)
  useEffect(() => { if (count) setBump((b) => b + 1) }, [count])

  // ───────── carrusel ─────────
  const promos = (theme.promos ?? []).filter((p) => p.active)
  const slidesRef = useRef<HTMLDivElement>(null)
  const hold = useRef(0)
  const [slide, setSlide] = useState(0)
  useEffect(() => {
    if (tab !== 'carta' || promos.length < 2) return
    const iv = setInterval(() => {
      const el = slidesRef.current; if (!el || Date.now() - hold.current < 6000 || detail || splash) return
      const w = el.clientWidth - 28; const i = Math.round(el.scrollLeft / w)
      el.scrollTo({ left: ((i + 1) % promos.length) * w, behavior: 'smooth' })
    }, 4200)
    return () => clearInterval(iv)
  }, [tab, promos.length, detail, splash])

  const where = takeaway ? t('retiro') : `${t('mesa')} ${table.number}`
  const lastMesa = (() => { try { return sessionStorage.getItem(lastTableKey(venue.id)) } catch { return null } })()
  const reqOpen = (type: 'mozo' | 'cuenta') => (status?.requests ?? []).some((r) => r.type === type && r.status === 'abierto')

  return (
    <div className="cheapp">
      {/* ───────── vistas ───────── */}
      <main className="c-view" key={tab}>
        {tab === 'carta' && <>
          <div className="c-hd">
            <p className="c-logo" aria-label={venue.name}>{logo}{rest.length > 0 && <small>{rest.join(' ')}</small>}</p>
            {venue.takeaway_enabled ? (
              <div className="c-seg" role="group" aria-label="Cómo pedís">
                <span className={`c-pill ${takeaway ? 'r' : ''}`} />
                <button aria-pressed={!takeaway} disabled={takeaway && !lastMesa} onClick={() => takeaway && lastMesa && navigate(`/${venue.slug}/mesa/${lastMesa}`)}>{takeaway ? (lastMesa ? `${t('mesa')} ${lastMesa}` : t('mesa')) : where}</button>
                <button aria-pressed={takeaway} onClick={() => !takeaway && navigate(`/${venue.slug}/retirar`)}>Para llevar</button>
              </div>
            ) : <span className="c-where">{where}</span>}
          </div>
          {api.mode === 'demo' && !EMBEDDED && <button className="c-exit" onClick={() => navigate('/')}>{t('salir')}</button>}
          <p className="c-sub">{status?.name ? `Hola, ${status.name.split(' ')[0]}. ` : ''}{t('queTeTienta')}</p>

          <div className="c-srow">
            <label className="c-search"><Ic n="search" /><input type="search" placeholder={t('buscar')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('buscar')} autoComplete="off" /></label>
            {filters.length > 0 && <>
              <button className={`c-fbtn ${fpop ? 'on' : ''}`} onClick={() => setFpop(!fpop)} aria-label="Filtros" aria-expanded={fpop}><Ic n="filter" />{fl.length > 0 && <b>{fl.length}</b>}</button>
              <div className={`c-fpop ${fpop ? 'on' : ''}`}><p>Mostrame</p><div>
                {filters.map((f) => <button key={f.label} className="c-chip" aria-pressed={fl.includes(f.label)} onClick={() => setFl((x) => x.includes(f.label) ? x.filter((y) => y !== f.label) : [...x, f.label])}>{f.label}</button>)}
              </div></div>
            </>}
          </div>

          <Notices {...{ notice: props.notice, payState, status, takeaway, onPay: props.onPay, goPedido: () => setTab('pedido') }} />

          {!q && promos.length > 0 && <>
            <div className="c-slides" ref={slidesRef} onPointerDown={() => { hold.current = Date.now() }}
              onScroll={(e) => { const el = e.currentTarget; setSlide(Math.round(el.scrollLeft / Math.max(1, el.clientWidth - 28))) }}>
              {promos.map((p) => {
                const it = p.item_id ? items.find((i) => i.id === p.item_id) : null
                return (
                  <button key={p.id} className="c-slide" style={{ background: p.gradient || 'var(--brand)' }} aria-label={p.title}
                    onClick={() => it ? openItem(it) : p.kicker.toLowerCase().includes('pronto') ? setTab('club') : null}>
                    <small>{p.kicker}</small><h3>{p.title}</h3><p>{p.text}</p>
                    <span className="go">{it ? 'Ver' : 'Ver la carta'}</span>
                    {p.image_url ? <img src={p.image_url} alt="" /> : <span className="c-slide-art"><Art item={{ name: p.title, tags: ['Muy pronto'] } as MenuItem} logo={logo} /></span>}
                  </button>
                )
              })}
            </div>
            <div className="c-dots">{promos.map((p, i) => (
              <button key={p.id} aria-label={`Destacado ${i + 1}`} aria-current={i === slide}
                onClick={() => { const el = slidesRef.current; hold.current = Date.now(); el?.scrollTo({ left: i * (el.clientWidth - 28), behavior: 'smooth' }) }} />
            ))}</div>
          </>}

          {!q && <div className="c-chips" role="group" aria-label={t('laCarta')}>
            <button className="c-chip" aria-pressed={cat === 'todo'} onClick={() => setCat('todo')}>{t('todo')}</button>
            {cats.map((c) => <button key={c.id} className="c-chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.name}</button>)}
          </div>}

          <div className="c-grid">
            {list.length === 0
              ? <Empty icon="search" title="No encontramos ese antojo" text="Probá con otra palabra o sacá los filtros." btn="Ver toda la carta" onBtn={() => { setQ(''); setFl([]); setCat('todo') }} />
              : list.map((i, k) => <Card key={i.id} item={i} k={k} fav={favs.includes(i.id)} onFav={() => toggleFav(i.id)} onOpen={() => openItem(i)} currency={venue.currency} venue={venue} logo={logo} />)}
          </div>
          <p className="c-foot">Pan brioche y salsitas de elaboración propia.{venue.photos_illustrative ? <><br />{t('ilustrativas')}</> : null}</p>
        </>}

        {tab === 'club' && club && <ClubView {...{ club, cs, status, invite: props.clubInvite, venue, items, logo, onJoin: props.onJoin, onPrivacy: props.onPrivacy, onReward: (i: MenuItem) => openItem(i, true), toast: props.toast, promos }} />}
        {tab === 'club' && !club && <><h2 className="c-h2">{t('club')}</h2><Empty icon="club" title="Este local todavía no tiene club" text="Preguntale al mozo por las promos." btn={t('volverCarta')} onBtn={() => setTab('carta')} /></>}

        {tab === 'pedido' && <PedidoView {...{ venue, takeaway, table, status, cart, setCart, payState, club, cs, logo, onPay: props.onPay, onSend: props.onSend, goCarta: () => setTab('carta'), goClub: () => setTab('club') }} />}

        {tab === 'favs' && <>
          <h2 className="c-h2">Tus favoritos</h2>
          {favs.length
            ? <div className="c-grid">{items.filter((i) => favs.includes(i.id)).map((i, k) => <Card key={i.id} item={i} k={k} fav onFav={() => toggleFav(i.id)} onOpen={() => openItem(i)} currency={venue.currency} venue={venue} logo={logo} />)}</div>
            : <Empty icon="heart" title="Todavía no guardaste nada" text="Tocá el corazón de tus antojos para tenerlos a mano." btn="Ver la carta" onBtn={() => setTab('carta')} />}
        </>}

        {tab === 'local' && <>
          <h2 className="c-h2">El local</h2>
          <div className="c-lhero">{venue.cover_image_url && <img src={venue.cover_image_url} alt="" />}<div><b>{theme.place_title ?? venue.name}</b><span>{theme.place_subtitle ?? venue.tagline}</span></div></div>
          {venue.address && <div className="c-info"><span className="c-fi"><Ic n="pin" /></span><div><b>{venue.address.split(',').slice(0, -1).join(',') || venue.address}</b><small>{venue.address.split(',').slice(-1)[0]?.trim()}</small></div>
            <a className="c-btn sm" href={`https://maps.google.com/?q=${encodeURIComponent(venue.address)}`} target="_blank" rel="noreferrer">Ir</a></div>}
          {theme.hours && <div className="c-info"><span className="c-fi"><Ic n="clock" /></span><div><b>{theme.hours.split('·')[0].trim()}</b><small>{theme.hours.split('·').slice(1).join('·').trim()}</small></div></div>}
          {(theme.perks ?? []).map((p) => (
            <div key={p.title} className="c-info"><span className="c-fi o"><Ic n="paw" /></span><div><b>{p.title}</b><small>{p.text}</small></div>
              {p.action === 'agua' && !takeaway && <button className="c-btn sm ol" onClick={() => { props.onWaiter(); props.toast('Ya va el agua para tu compañero', { icon: 'bell' }) }}>Pedir agua</button>}</div>
          ))}
          {theme.instagram && <div className="c-info"><span className="c-fi"><Ic n="ig" /></span><div><b>@{theme.instagram}</b><small>Novedades y lanzamientos</small></div>
            <a className="c-btn sm dk" href={`https://www.instagram.com/${theme.instagram}/`} target="_blank" rel="noreferrer">Ver</a></div>}
          <p className="c-center"><button className="c-link" onClick={props.onPrivacy}>{t('privacidad')}</button>{theme.splash && <> · <button className="c-link" onClick={() => setSplash(true)}>Ver la intro de nuevo</button></>}</p>
          <p className="c-foot c-by">Hecho con <SazonaMark size={13} /> <b>Sazona</b></p>
        </>}
      </main>

      {/* ───────── llamados + barra ───────── */}
      <div className={`c-dock ${detail ? 'hide' : ''}`}>
        {!takeaway && (
          <div className={`c-calls ${tab === 'pedido' && count > 0 ? 'off' : ''}`}>
            <button className={`c-call ${reqOpen('mozo') ? 'wait' : ''}`} onClick={props.onWaiter}><Ic n="bell" />{reqOpen('mozo') ? 'Llamando…' : 'Llamar al mozo'}</button>
            <button className={`c-call ${reqOpen('cuenta') ? 'wait' : ''}`} onClick={props.onBill}><Ic n="receipt" />{reqOpen('cuenta') ? 'Pidiendo…' : 'Pedir la cuenta'}</button>
          </div>
        )}
        <nav className="c-nav" aria-label="Secciones">
          {TABS.map((k) => k === 'pedido'
            ? <button key={k} className={`c-bag ${bump % 2 ? 'bump' : 'bump2'}`} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)} aria-label={`${t('pedido')}${count ? `, ${count}` : ''}`}>
                <Ic n="bag" /><b className={count ? 'on' : ''}>{count}</b></button>
            : <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
                <Ic n={{ carta: 'home', club: 'club', favs: 'heart', local: 'pin' }[k]} /><span>{{ carta: 'Carta', club: club?.name ?? 'Club', favs: 'Favoritos', local: 'El local' }[k]}</span></button>)}
        </nav>
      </div>

      {detail && <Detail {...{ item: detail.item, reward: detail.reward, venue, items, logo, drinkCat, comboCats, fav: favs.includes(detail.item.id), onFav: () => toggleFav(detail.item.id), enabled: cartApi.enabled,
        onClose: () => setDetail(null),
        onAdd: (qty: number, opts: string[], sides: MenuItem[]) => {
          cartApi.add(detail.item, detail.reward ? 1 : qty, undefined, opts, detail.reward)
          sides.forEach((s) => cartApi.add(s, 1, undefined, []))
          props.toast(detail.reward ? `${t('clubPremioLinea', { x: club?.name ?? '' })}: ${detail.item.name}` : `${qty > 1 ? qty + '× ' : ''}${detail.item.name} al pedido`, { icon: detail.reward ? 'gift' : 'bag' })
          setDetail(null)
          if (detail.reward) setTab('pedido')
        } }} />}

      <div className={`c-done ${props.done ? 'on' : ''}`} aria-hidden={!props.done}>
        <div><svg viewBox="0 0 100 100" fill="none" strokeLinecap="round" strokeLinejoin="round"><circle cx="50" cy="50" r="45" stroke="var(--brand)" strokeWidth="6" /><path d="M30 52l13 13 27-29" stroke="var(--brand)" strokeWidth="7" /></svg>
          <h3>{props.done?.t}</h3><p>{props.done?.p}</p></div>
      </div>

      {splash && (
        <div className="c-splash" onClick={() => setSplash(false)} role="button" aria-label="Entrar">
          <div className="c-awn" />
          <div className="c-sl"><b>{logo}</b>{rest.length > 0 && <small>{rest.join(' ')}</small>}<span>{(venue.tagline ?? '').split('·')[0].trim()}</span></div>
          {items.filter((i) => i.featured && i.image_url).slice(0, 2).map((i, k) => <div key={i.id} className={`c-sph ${k ? 'b' : 'a'}`}><img src={i.image_url!} alt="" /></div>)}
        </div>
      )}
    </div>
  )
}

/* ───────── avisos arriba de la carta ───────── */
function Notices({ notice, payState, status, takeaway, onPay, goPedido }: {
  notice: HomeNotice; payState: null | { kind: 'pay' | 'waiting'; total: number; method?: string }; status: MyStatus | null; takeaway: boolean
  onPay: () => void; goPedido: () => void
}) {
  const { t } = useT()
  const live = (status?.orders ?? []).filter((o) => ['pendiente', 'preparando', 'listo'].includes(o.status))
  const NOT = { thanks: ['thanksT', 'thanksH'], paid: ['paidT', 'paidH'], paused: ['pausedT', 'pausedH'], unconfirmed: ['unconfT', 'unconfH'] } as const
  return <>
    {notice && <div className="c-hint"><Ic n="bell" /><span><b>{t(NOT[notice][0])}</b> {t(NOT[notice][1])}</span></div>}
    {payState?.kind === 'pay' && <button className="c-alert" onClick={onPay}><Ic n="receipt" /><span><b>{t('faltaPagar')} · {money(payState.total, 'ARS')}</b><small>{t('faltaPagarH')}</small></span></button>}
    {payState?.kind === 'waiting' && <button className="c-alert soft" onClick={goPedido}><Ic n="bell" /><span><b>{t('esperandoMozo')}</b><small>{t('esperandoMozoH', { x: payState.method ?? '' })}</small></span></button>}
    {status?.pickup && <button className="c-alert soft" onClick={goPedido}><Ic n="bag" /><span><b>{t('retiroCodigo')}: {status.pickup.code}</b><small>{status.pickup.ready_at ? t('retiroListoA', { x: new Date(status.pickup.ready_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) }) : t('retiroEsperando')}</small></span></button>}
    {!takeaway && live.length > 0 && !payState && <button className="c-alert soft" onClick={goPedido}><Ic n="chef" /><span><b>{live.some((o) => o.status === 'listo') ? 'Tu pedido va camino a la mesa' : 'Tu pedido está en la cocina'}</b><small>Tocá para seguirlo</small></span></button>}
  </>
}

function Empty({ icon, title, text, btn, onBtn }: { icon: string; title: string; text: string; btn: string; onBtn: () => void }) {
  return <div className="c-empty"><div className="c-ring"><Ic n={icon} /></div><h3>{title}</h3><p>{text}</p><button className="c-btn" onClick={onBtn}>{btn}</button></div>
}

/* ───────── tarjeta de la grilla ───────── */
function Card({ item: i, k, fav, onFav, onOpen, currency, venue, logo }: {
  item: MenuItem; k: number; fav: boolean; onFav: () => void; onOpen: () => void; currency: string; venue: VenueBundle['venue']; logo: string
}) {
  const soon = i.tags?.includes('Muy pronto')
  const off = !i.available && !soon
  const tag = i.compare_at_price ? 'Oferta' : i.tags?.[0]
  const green = !!i.compare_at_price || ['Veggie', 'Bebida del mes', 'Muy pronto'].includes(tag ?? '')
  const [pop, setPop] = useState(false)
  return (
    <article className={`c-pc ${off ? 'off' : ''}`} style={{ ['--d' as string]: `${Math.min(k, 8) * 45}ms` }}>
      <button className="c-pimg" onClick={onOpen} aria-label={`Ver ${i.name}`}><Art item={i} logo={logo} /></button>
      {off && <span className="c-sold">AGOTADO HOY</span>}
      {tag && <span className={`c-tag ${green ? 'g' : ''}`}>{tag}</span>}
      <button className={`c-heart ${pop ? 'pop' : ''}`} aria-pressed={fav} aria-label={`Favorito: ${i.name}`} onClick={() => { onFav(); setPop(false); requestAnimationFrame(() => setPop(true)) }}><Ic n="heart" /></button>
      <button className="c-ptx" onClick={onOpen}><b>{i.name}</b><span>{i.subtitle ?? i.description}</span></button>
      <div className="c-prow">
        <span className="c-price">{soon ? 'Pronto' : <>{i.compare_at_price ? <s>{money(i.compare_at_price, currency)}</s> : null}{money(unitPrice(i, venue), currency)}</>}</span>
        {soon ? <button className="c-add ol" onClick={onOpen} aria-label={`Ver ${i.name}`}><Ic n="bell" /></button>
          : <button className="c-add" onClick={onOpen} aria-label={`Elegir opciones de ${i.name}`} disabled={off}>+</button>}
      </div>
    </article>
  )
}

/* ───────── detalle a pantalla completa ───────── */
const SPICE_GROUP = /picante|salsa|picor/i
function Detail({ item: i, reward, venue, items, logo, drinkCat, comboCats, fav, onFav, enabled, onClose, onAdd }: {
  item: MenuItem; reward: boolean; drinkCat?: string; comboCats: string[]; venue: VenueBundle['venue']; items: MenuItem[]; logo: string; fav: boolean; enabled: boolean
  onFav: () => void; onClose: () => void; onAdd: (qty: number, opts: string[], sides: MenuItem[]) => void
}) {
  const { t } = useT()
  const groups = i.options ?? []
  const spice = groups.find((g) => SPICE_GROUP.test(g.name) && g.max === 1 && g.choices.length >= 3)
  const [qty, setQty] = useState(1)
  const [picked, setPicked] = useState<string[]>(() => groups.filter((g) => g.min >= 1 && g.max === 1)
    .map((g) => (g === spice ? g.choices[Math.min(2, g.choices.length - 1)] : g.choices[0])?.id).filter(Boolean) as string[])
  const [sides, setSides] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => { requestAnimationFrame(() => setOpen(true)); document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = '' } }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && close(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }) // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setOpen(false); setTimeout(onClose, 380) }
  const soon = i.tags?.includes('Muy pronto')
  const off = !i.available
  const sideItems = !reward && drinkCat && i.category_id !== drinkCat && !comboCats.includes(i.category_id) ? items.filter((x) => x.category_id === drinkCat && x.available && !(x.options ?? []).some((g) => g.min > 0)).slice(0, 4) : []
  const toggle = (gid: string, cid: string) => {
    const g = groups.find((x) => x.id === gid)!
    setPicked((p) => {
      const inG = g.choices.map((c) => c.id)
      if (g.max === 1) return [...p.filter((x) => !inG.includes(x)), cid]
      if (p.includes(cid)) return p.filter((x) => x !== cid)
      if (p.filter((x) => inG.includes(x)).length >= g.max) return p
      return [...p, cid]
    })
  }
  const unit = unitPrice(i, venue, picked)
  const valid = groups.every((g) => { const n = g.choices.filter((c) => picked.includes(c.id)).length; return n >= (g.min ?? 0) && n <= (g.max ?? 99) })
  const total = reward ? 0 : unit * qty + sideItems.filter((s) => sides.includes(s.id)).reduce((a, s) => a + unitPrice(s, venue), 0)
  const spIdx = spice ? Math.max(0, spice.choices.findIndex((c) => picked.includes(c.id))) : 0
  const meta = [i.tags?.[0], ...(i.tags ?? []).slice(1, 3)].filter(Boolean) as string[]
  return (
    <div className={`c-detail ${open ? 'on' : ''}`} role="dialog" aria-modal="true" aria-label={i.name}>
      <div className="c-dimg"><Art item={i} logo={logo} />
        <button className="c-gb l" onClick={close} aria-label="Volver"><Ic n="back" /></button>
        <button className="c-gb r" aria-pressed={fav} onClick={onFav} aria-label="Favorito"><Ic n="heart" /></button>
      </div>
      <div className="c-dbody">
        <h3>{i.name}</h3>
        <div className="c-meta">{meta.map((m, k) => <span key={m} className={k ? '' : (['Veggie', 'Bebida del mes'].includes(m) ? 'g' : '')}>{m}</span>)}{reward && <span className="g">{t('clubPremioLinea', { x: venue.club?.name ?? '' })}</span>}</div>
        {i.description && <p className="c-desc">{i.description}</p>}
        {soon ? <p className="c-hint"><Ic n="bell" /><span>Muy pronto en la carta. Seguinos en Instagram para enterarte el día que sale.</span></p> : <>
          <div className="c-ctrl">
            {spice ? <div>
              <label htmlFor="c-sp">{spice.name}</label>
              <input className="c-rng" id="c-sp" type="range" min={0} max={spice.choices.length - 1} step={1} value={spIdx}
                style={{ ['--v' as string]: `${(spIdx / (spice.choices.length - 1)) * 100}%` }} aria-valuetext={spice.choices[spIdx]?.name}
                onChange={(e) => toggle(spice.id, spice.choices[+e.target.value].id)} />
              <div className="c-rlab"><span>{spice.choices[0].name}</span><b>{spice.choices[spIdx]?.name}</b><span>{spice.choices[spice.choices.length - 1].name}</span></div>
            </div> : <div />}
            {!reward && <div><span className="c-lbl">Cantidad</span><div className="c-step">
              <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Uno menos">−</button><b>{qty}</b><button onClick={() => setQty(Math.min(20, qty + 1))} aria-label="Uno más">+</button></div></div>}
          </div>
          {groups.filter((g) => g !== spice).map((g) => (
            <div key={g.id}>
              <span className="c-lbl">{g.max > 1 && g.min === 0 ? '¿Le sumamos algo?' : g.name}{g.min > 0 && g.max === 1 ? '' : g.max > 1 ? ` · hasta ${g.max}` : ''}</span>
              <div className="c-xs">{g.choices.map((c) => (
                <button key={c.id} className="c-x" aria-pressed={picked.includes(c.id)} onClick={() => toggle(g.id, c.id)}>{c.name}{c.price > 0 && <small>+{money(c.price, venue.currency)}</small>}</button>
              ))}</div>
            </div>
          ))}
          {sideItems.length > 0 && <>
            <span className="c-lbl">¿Lo acompañás con algo para tomar?</span>
            <div className="c-xs">{sideItems.map((s) => (
              <button key={s.id} className="c-x c-sd2" aria-pressed={sides.includes(s.id)} onClick={() => setSides((x) => x.includes(s.id) ? x.filter((y) => y !== s.id) : [...x, s.id])}>
                <span className="c-sth"><Art item={s} logo={logo} /></span><span>{s.name}<small>+{money(unitPrice(s, venue), venue.currency)}</small></span></button>
            ))}</div>
          </>}
          <button className="c-share" onClick={async () => { try { await navigator.clipboard.writeText(`Mirá la carta de ${venue.name}: ${location.href}`) } catch { /* */ } }}><Ic n="share" />Mandáselo a quien vendría con vos</button>
        </>}
      </div>
      {!soon && <div className="c-dbar"><span className="c-pp">{money(total, venue.currency)}</span>
        {off ? <button className="c-btn dk" disabled>Agotado por hoy</button>
          : !enabled ? <button className="c-btn dk" disabled>Pedí al mozo</button>
          : <button className="c-btn dk" disabled={!valid} onClick={() => onAdd(qty, picked, sideItems.filter((s) => sides.includes(s.id)))}>{reward ? 'Agregar mi premio' : valid ? 'Agregar al pedido' : t('completaOpciones')}</button>}
      </div>}
    </div>
  )
}

/* ───────── Club ───────── */
function ClubView({ club, cs, status, invite, venue, items, logo, onJoin, onPrivacy, onReward, toast, promos }: {
  club: NonNullable<VenueBundle['venue']['club']>; cs: MyStatus['club'] | null; status: MyStatus | null; invite: boolean
  venue: VenueBundle['venue']; items: MenuItem[]; logo: string
  onJoin: (name: string, phone: string, optIn: boolean, consent: string) => Promise<void>; onPrivacy: () => void
  onReward: (i: MenuItem) => void; toast: (m: string, o?: { icon?: string }) => void; promos: NonNullable<NonNullable<VenueBundle['venue']['theme']>['promos']>
}) {
  const { t, lang } = useT()
  const rem = loadRemembered(venue.id)
  const [name, setName] = useState(status?.name ?? rem?.name ?? '')
  const [phone, setPhone] = useState(rem?.phone ?? '')
  const [optIn, setOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const member = !!cs?.member
  const st = cs?.stamps ?? 0
  const consent = t('consent', { v: venue.name })
  const rewardItems = items.filter((i) => i.available && club.category_ids.includes(i.category_id))
  const soon = promos.filter((p) => !p.item_id && /pronto/i.test(p.kicker))
  const Stamps = () => (
    <div className="c-stamps">{Array.from({ length: club.goal }, (_, k) => member && k < st
      ? <span key={k} className="on"><Ic n="check" /></span>
      : k === club.goal - 1 ? <span key={k} className="gift">Gratis</span> : <span key={k} />)}</div>
  )
  return <>
    <h2 className="c-h2">{club.name}</h2>
    {!member ? <>
      <div className="c-ccard"><p className="c-logo w">{club.name}</p><p>{club.reward}.</p><Stamps /></div>
      <form className="c-form" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('')
        try { await onJoin(name.trim(), phone.trim(), optIn, consent) } catch (x) { setErr((x as Error).message?.includes('TELEFONO') ? t('telInvalido') : 'No se pudo. Probá de nuevo.') } finally { setBusy(false) }
      }}>
        {invite && <p className="c-ctit"><Ic n="star" />{t('clubSumaPedido')}</p>}
        {invite && (cs?.earnedNow ?? 0) > 0 && <p className="c-mut">{t('clubSumaPedidoH', { x: sellos(cs!.earnedNow, lang) })}</p>}
        <label className="c-fld">Nombre<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" placeholder="¿Cómo te llamás?" /></label>
        <label className="c-fld">WhatsApp<input required value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="2920 …" /></label>
        <label className="c-chk"><input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} /><span>{consent}</span></label>
        {err && <p className="c-err">{err}</p>}
        <button className="c-btn w" disabled={busy || name.trim().length < 2 || phone.replace(/\D/g, '').length < 8}>{busy ? t('unSegundo') : 'Quiero mi tarjeta'}</button>
        <p className="c-foot">Sin apps para descargar: tu tarjeta vive en este link. {t('guardaLocal', { v: venue.legal_name || venue.name })} <button type="button" className="c-link" onClick={onPrivacy}>{t('comoUsamos')}</button></p>
      </form>
    </> : <>
      <div className="c-ccard">
        <div className="c-ccrow"><p className="c-logo w">{club.name}</p><span className="c-badge">Socio</span></div>
        {status?.name && <p style={{ fontWeight: 600 }}>Hola, {status.name.split(' ')[0]}</p>}
        <Stamps />
        <p className="c-small">{cs?.canRedeem ? '¡Tenés un antojo gratis! Elegilo acá abajo.' : `${faltan(Math.max(0, club.goal - st), lang)} para tu antojo gratis.`}</p>
      </div>
      {cs?.canRedeem && <>
        <span className="c-lbl">{t('clubCanjear')}</span>
        {rewardItems.map((i) => (
          <div key={i.id} className="c-perk"><span className="c-th"><Art item={i} logo={logo} /></span><div><b>{i.name}</b><small><s>{money(i.price, venue.currency)}</s> · gratis</small></div>
            <button className="c-btn sm" onClick={() => onReward(i)}>Elegir</button></div>
        ))}
      </>}
    </>}
    {soon.map((p) => (
      <div key={p.id} className="c-perk"><span className="c-th"><Art item={{ name: p.title, tags: ['Muy pronto'] } as MenuItem} logo={logo} /></span><div><b>{p.title}</b><small>{p.text}</small></div></div>
    ))}
    <div className="c-perk"><span className="c-th"><Art item={items.find((x) => /waffle|compart/i.test(x.name + (x.tags ?? []).join(' ')) && x.image_url) ?? null} logo={logo} /></span>
      <div><b>¿Con quién venís?</b><small>Mandale la carta a esa persona con la que compartirías hasta el último tequeño.</small></div>
      <button className="c-btn sm dk" onClick={async () => { try { await navigator.clipboard.writeText(`Mirá la carta de ${venue.name}: ${location.origin}${location.pathname}`); toast('Link copiado, mandáselo', { icon: 'check' }) } catch { toast('Copiá el link y mandáselo') } }}>Enviar</button></div>
  </>
}

/* ───────── Pedido: seguimiento + carrito + quién pide ───────── */
function PedidoView({ venue, takeaway, table, status, cart, setCart, payState, club, cs, logo, onPay, onSend, goCarta, goClub }: {
  venue: VenueBundle['venue']; takeaway: boolean; table: Table; status: MyStatus | null; cart: CartLine[]; setCart: Dispatch<SetStateAction<CartLine[]>>
  payState: null | { kind: 'pay' | 'waiting'; total: number; method?: string }; club: VenueBundle['venue']['club'] | null; cs: MyStatus['club'] | null; logo: string
  onPay: () => void; onSend: (name: string, phone: string) => Promise<void>; goCarta: () => void; goClub: () => void
}) {
  const { t, lang } = useT()
  const rem = loadRemembered(venue.id)
  const [name, setName] = useState(status?.name ?? rem?.name ?? '')
  const [phone, setPhone] = useState(rem?.phone ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<'' | 'n' | 'p'>('')
  useEffect(() => { if (status?.name && !name) setName(status.name) }, [status?.name]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = cart.reduce((s, l) => s + lineTotal(l, venue), 0)
  const prepay = !!venue.prepay && !takeaway
  // pedidos agrupados (la parte de cocina y la de barra son el mismo pedido)
  const groups = useMemo(() => {
    const m = new Map<string, Order[]>()
    for (const o of status?.orders ?? []) { if (o.status === 'cancelado') continue; const k = (o as Order & { client_request_id?: string }).client_request_id ?? o.id; m.set(k, [...(m.get(k) ?? []), o]) }
    return [...m.values()].sort((a, b) => b[0].created_at.localeCompare(a[0].created_at))
  }, [status?.orders])
  const RANK: Record<string, number> = { por_pagar: -1, pendiente: 0, preparando: 1, listo: 2, entregado: 3 }
  const steps = ['Recibido', 'En cocina', takeaway ? 'Listo para retirar' : 'En camino a tu mesa']
  const send = async () => {
    const needPhone = takeaway
    if (name.trim().length < 2) { setErr('n'); return }
    if ((needPhone || phone.trim()) && phone.replace(/\D/g, '').length < 8) { setErr('p'); return }
    setErr(''); setBusy(true)
    try { await onSend(name.trim(), phone.trim()) } finally { setBusy(false) }
  }
  return <>
    <h2 className="c-h2">{cart.length ? (takeaway ? 'Para llevar' : `Tu pedido · ${t('mesa')} ${table.number}`) : 'Tu pedido'}</h2>
    {payState?.kind === 'pay' && <button className="c-alert" onClick={onPay}><Ic n="receipt" /><span><b>{t('faltaPagar')} · {money(payState.total, venue.currency)}</b><small>{t('faltaPagarH')}</small></span></button>}
    {payState?.kind === 'waiting' && <div className="c-alert soft"><Ic n="bell" /><span><b>{t('esperandoMozo')}</b><small>{t('esperandoMozoH', { x: payState.method ?? '' })}</small></span></div>}
    {status?.pickup && <div className="c-alert soft"><Ic n="bag" /><span><b>{t('retiroCodigo')}: {status.pickup.code}</b><small>{status.pickup.ready_at ? t('retiroListoA', { x: new Date(status.pickup.ready_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) }) : t('retiroEsperando')}</small></span></div>}
    {groups.map((g) => {
      const st = Math.min(...g.map((o) => RANK[o.status] ?? 0))
      const sum = g.reduce((a, o) => a + o.total, 0)
      return (
        <div key={g[0].id} className="c-trk">
          <div className="c-trh"><b>{g.flatMap((o) => o.items).length} {g.flatMap((o) => o.items).length === 1 ? 'producto' : 'productos'} · {money(sum, venue.currency)}</b>
            <span>{st < 0 ? t('faltaPagar') : st >= 3 ? '¡Que lo disfrutes!' : steps[Math.min(st, 2)]}</span></div>
          <p>{g.flatMap((o) => o.items).map((i) => `${i.qty}× ${i.name}${i.comp ? ' (premio)' : ''}`).join(' · ')}</p>
          <div className="c-tbar"><i style={{ width: `${st < 0 ? 4 : [8, 50, 100, 100][st]}%` }} /></div>
          <div className="c-tst">{steps.map((s, k) => <span key={s} className={st >= k ? 'on' : ''}>{s}</span>)}</div>
        </div>
      )
    })}
    {!cart.length ? (groups.length
      ? <p className="c-mut c-center">¿Algo más? <button className="c-link" onClick={goCarta}>Volver a la carta</button></p>
      : <Empty icon="bag" title="Tu pedido está vacío" text={t('queTeTienta')} btn="Ver la carta" onBtn={goCarta} />) : <>
      {cart.map((l, k) => {
        const notes = choiceNames(l.item, l.options, lang)
        return (
          <div key={l.key} className="c-ln" style={{ ['--d' as string]: `${k * 50}ms` }}>
            <span className="c-th"><Art item={l.item} logo={logo} /></span>
            <div><b>{l.item.name}</b>{(notes.length > 0 || l.reward) && <small>{[l.reward ? t('clubPremioLinea', { x: club?.name ?? '' }) : '', ...notes].filter(Boolean).join(' · ')}</small>}
              <span className="c-price">{money(lineTotal(l, venue), venue.currency)}</span></div>
            <div className="c-step sm">
              <button aria-label="Uno menos" onClick={() => setCart((c) => c.map((x) => x.key === l.key ? { ...x, qty: x.qty - 1 } : x).filter((x) => x.qty > 0))}>−</button><b>{l.qty}</b>
              <button aria-label="Uno más" disabled={l.reward} onClick={() => setCart((c) => c.map((x) => x.key === l.key ? { ...x, qty: Math.min(50, x.qty + 1) } : x))}>+</button></div>
          </div>
        )
      })}
      <div className="c-tot"><span>{t('total')}</span><b>{money(total, venue.currency)}</b></div>
      {club && (cs?.member
        ? <p className="c-hint ok"><Ic n="check" />Este pedido te suma sellos en el {club.name}</p>
        : <p className="c-hint"><Ic n="club" /><span>Sumate al <button className="c-link" onClick={goClub}>{club.name}</button> y este pedido te suma sellos.</span></p>)}
      <div className="c-form c-contact">
        <p className="c-ctit"><Ic n="user" />Confirmá quién pide</p>
        <label className="c-fld">Nombre<input className={err === 'n' ? 'err' : ''} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" placeholder="¿Cómo te llamás?" /></label>
        <label className="c-fld"><span>WhatsApp{!takeaway && <span className="c-mut" style={{ fontWeight: 500 }}> (opcional)</span>}</span><input className={err === 'p' ? 'err' : ''} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="2920 …" /></label>
        <p className="c-foot" style={{ margin: 0, textAlign: 'left' }}>Lo usamos solo para este pedido y para avisarte cuando esté.</p>
      </div>
      <p className="c-mut" style={{ fontSize: 14, margin: '0 0 12px' }}>{takeaway ? 'El pedido le llega al local con todo armado. Te avisamos cuando lo acepten.'
        : prepay ? `Lo pagás ahora (Mercado Pago, efectivo o tarjeta) y entra directo a la cocina para la ${t('mesa').toLowerCase()} ${table.number}.`
        : `Va directo a la cocina para la ${t('mesa').toLowerCase()} ${table.number}. Lo pagás cuando pidas la cuenta.`}</p>
      <button className="c-btn w dk" disabled={busy} onClick={send}>{busy ? t('enviando') : takeaway ? `Confirmar y encargar · ${money(total, venue.currency)}`
        : prepay && total > 0 ? `${t('enviarYPagar')} · ${money(total, venue.currency)}` : `Confirmar y mandar a la cocina · ${money(total, venue.currency)}`}</button>
    </>}
  </>
}
