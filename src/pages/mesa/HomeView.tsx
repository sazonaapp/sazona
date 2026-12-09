import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import Media from '../../components/Media'
import Icon from '../../components/Icon'
import Stepper from '../../components/Stepper'
import { EMBEDDED, hhPct, money, tr, unitPrice } from '../../lib/util'
import type { Lang, Order, Table, VenueBundle } from '../../lib/types'
import type { CartApi } from './Mesa'
import { useScrolled } from './useScrolled'
import { LANG_LABEL, STATUS_T, useT, type TKey } from './i18n'

export type HomeNotice = null | 'thanks' | 'paid' | 'paused' | 'unconfirmed'
const NOTICE: Record<Exclude<HomeNotice, null>, { title: TKey; hint: TKey; icon: string }> = {
  thanks: { title: 'thanksT', hint: 'thanksH', icon: 'sparkle' },
  paid: { title: 'paidT', hint: 'paidH', icon: 'check' },
  paused: { title: 'pausedT', hint: 'pausedH', icon: 'clock' },
  unconfirmed: { title: 'unconfT', hint: 'unconfH', icon: 'bell' },
}

export default function HomeView({ bundle, table, base, cart, openOrders, notice, takeaway, langs, pickup, onOrders, onPrivacy }: {
  bundle: VenueBundle; table: Table; base: string; cart: CartApi; openOrders: Order[]; notice: HomeNotice; takeaway: boolean; langs: Lang[]
  pickup: { code: string; ready_at: string | null } | null; onOrders: () => void; onPrivacy: () => void
}) {
  const { t, lang, setLang } = useT()
  const { venue, categories, items } = bundle
  const scrolled = useScrolled(70)
  const available = items.filter((i) => i.available)
  const featured = available.filter((i) => i.featured)
  const cats = categories.map((c) => ({ c, n: available.filter((i) => i.category_id === c.id).length })).filter((x) => x.n)
  const live = openOrders.filter((o) => o.status !== 'entregado')
  const h = new Date().getHours()
  const hello = t(h >= 6 && h < 13 ? 'buenosDias' : h >= 13 && h < 20 ? 'buenasTardes' : 'buenasNoches')
  const where = takeaway ? t('retiro') : `${t('mesa')} ${table.number}`
  const hhCats = categories.filter((c) => hhPct(venue, c.id) > 0)

  return (
    <>
      <header className={`navbar ${scrolled ? 'solid' : ''}`}>
        {/* Solo en la demo y fuera del modo presentación: un cliente real no tiene adónde "salir". */}
        {api.mode === 'demo' && !EMBEDDED
          ? <Link to="/" className="demo-exit">{t('salir')}</Link>
          : <span />}
        <span className="nav-title">{venue.name}</span>
        {langs.length > 1 ? (
          <div className="lang-switch" role="radiogroup" aria-label={t('idioma')}>
            {langs.map((l) => <button key={l} role="radio" aria-checked={lang === l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>{LANG_LABEL[l]}</button>)}
          </div>
        ) : <span className="nav-chip">{where}</span>}
      </header>

      <div className="large-title">
        <p className="eyebrow">{hello} · {where}</p>
        <h1>{venue.logo_url && <img className="venue-logo" src={venue.logo_url} alt="" />}{venue.name}</h1>
        {takeaway ? <p className="subtitle">{t('retiroTitulo')}. {t('retiroSub')}</p> : venue.tagline && <p className="subtitle">{venue.tagline}</p>}
      </div>

      <div className="pad">
        <Media className="hero" image={venue.cover_image_url} video={venue.cover_video_url} label={venue.name} eager />
      </div>

      {notice && (
        <div className="pad">
          <div className={`status-card notice n-${notice}`} role="status">
            <span className="notice-icon"><Icon name={NOTICE[notice].icon} size={18} /></span>
            <span className="status-txt"><b>{t(NOTICE[notice].title)}</b><small>{t(NOTICE[notice].hint)}</small></span>
          </div>
        </div>
      )}

      {pickup && (
        <div className="pad">
          <button className="status-card pickup-mini" onClick={onOrders}>
            <span className="pickup-code">{pickup.code}</span>
            <span className="status-txt"><b>{t('retiroCodigo')}</b><small>{pickup.ready_at ? t('retiroListoA', { x: new Date(pickup.ready_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) }) : t('retiroEsperando')}</small></span>
            <Icon name="chevron" size={18} />
          </button>
        </div>
      )}

      {!pickup && live.length > 0 && (
        <div className="pad">
          <button className="status-card" onClick={onOrders}>
            <span className={`status-dot s-${live[0].status}`} />
            <span className="status-txt">
              <b>{STATUS_T[live[0].status][0][lang]}</b>
              <small>{live.length > 1 ? `${live.length} ${t('enCurso')}` : STATUS_T[live[0].status][1][lang]}</small>
            </span>
            <Icon name="chevron" size={18} />
          </button>
        </div>
      )}

      {hhCats.length > 0 && (
        <div className="pad">
          <Link className="hh-banner" to={`${base}/${hhCats[0].slug ?? hhCats[0].id}`}>
            <b>{t('happyHour')} −{hhPct(venue, hhCats[0].id)}%</b>
            <span>{hhCats.map((c) => tr(c, 'name', lang)).join(', ')} · {venue.happy_hour?.from}–{venue.happy_hour?.to}</span>
          </Link>
        </div>
      )}

      {featured.length > 0 && (
        <section className="block">
          <h2 className="section-h pad">{t('recomendados')}</h2>
          <div className="hscroll">
            {featured.map((i) => (
              <article key={i.id} className="feat" onClick={() => cart.openItem(i)}>
                <Media className="feat-media" image={i.image_url} fallback={i.fallback_image_url} label={i.name} small />
                {i.model_url && <span className="badge-3d" aria-label="3D">3D</span>}
                <div className="feat-info">
                  <b>{tr(i, 'name', lang)}</b>
                  <span>{money(unitPrice(i, venue), venue.currency)}</span>
                </div>
                {cart.enabled && (
                  <div className="feat-add">
                    <Stepper qty={cart.qtyOf(i.id)} onAdd={() => cart.add(i)} onRemove={() => cart.add(i, -1)} label={tr(i, 'name', lang)} />
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="block">
        <h2 className="section-h pad">{t('laCarta')}</h2>
        <div className="cat-grid pad">
          {cats.map(({ c, n }) => (
            <Link key={c.id} to={`${base}/${c.slug ?? c.id}`} className="cat-tile">
              <Media className="cat-media" image={c.image_url} video={c.video_url} label={c.name} small />
              <div className="cat-info">
                <b>{tr(c, 'name', lang)}</b>
                <span>{n} {n === 1 ? t('opcion') : t('opciones')}</span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <p className="powered"><button className="text-link" onClick={onPrivacy}>{t('privacidad')}</button> · Sazona
        {venue.photos_illustrative && <><br />{t('ilustrativas')}</>}</p>
    </>
  )
}
